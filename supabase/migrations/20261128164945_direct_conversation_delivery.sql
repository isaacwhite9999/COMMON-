begin;

create sequence private.dm_delivery_order;
revoke all on sequence private.dm_delivery_order from public, anon, authenticated;
alter table public.direct_messages add column delivery_order bigint;
with ordered as (
  select id,row_number() over(order by created_at,id) as position from public.direct_messages
)
update public.direct_messages d set delivery_order=ordered.position
from ordered where ordered.id=d.id;
select setval('private.dm_delivery_order',coalesce(max(delivery_order),0)+1,false)
from public.direct_messages;
alter table public.direct_messages alter column delivery_order set not null;
create index direct_messages_delivery_idx on public.direct_messages(sender_id,recipient_id,delivery_order)
  where deleted_at is null;

-- Serialize writes for a pair before issuing a cursor. If an earlier order
-- can commit after a later one, incremental delivery can permanently skip it.
create function private.assign_dm_delivery_order()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is not null and auth.uid()<>new.sender_id then
    raise exception 'Direct message sender must match the caller' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(
    least(new.sender_id,new.recipient_id)::text||greatest(new.sender_id,new.recipient_id)::text,
    387835191
  ));
  new.delivery_order=nextval('private.dm_delivery_order');
  return new;
end;
$$;
revoke all on function private.assign_dm_delivery_order() from public, anon, authenticated;
create trigger assign_dm_delivery_order before insert on public.direct_messages
  for each row execute function private.assign_dm_delivery_order();

create table private.dm_read_cursors (
  member_id uuid not null references public.profiles(id) on delete cascade,
  peer_id uuid not null references public.profiles(id) on delete cascade,
  read_through bigint not null check (read_through>0),
  primary key(member_id,peer_id)
);
alter table private.dm_read_cursors enable row level security;
revoke all on private.dm_read_cursors from public, anon, authenticated;
grant select on private.dm_read_cursors to authenticated;
create policy member_reads_own_dm_cursor on private.dm_read_cursors
  for select to authenticated using (member_id=(select auth.uid()));

create function private.mark_dm_read(peer uuid, latest_message uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  viewer uuid := auth.uid();
  seen_order bigint;
begin
  if viewer is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  select d.delivery_order into seen_order from public.direct_messages d
  where d.id=latest_message and d.sender_id=peer and d.recipient_id=viewer
    and d.deleted_at is null and not public.dm_block_exists(viewer,peer)
    and private.moderation_visible('direct_message',d.id);
  if not found then return false; end if;
  insert into private.dm_read_cursors as c(member_id,peer_id,read_through)
  values(viewer,peer,seen_order)
  on conflict (member_id,peer_id) do update set read_through=excluded.read_through
  where excluded.read_through>c.read_through;
  return true;
end;
$$;
create function public.mark_direct_conversation_read_v1(peer_id uuid, latest_message_id uuid)
returns boolean language sql security invoker set search_path='' as $$
  select private.mark_dm_read(peer_id,latest_message_id);
$$;

create function public.direct_conversation_v1(
  peer_id uuid, after_order text default null, known_ids uuid[] default null, page_size integer default 200
)
returns jsonb language plpgsql stable security invoker
set search_path='' set plan_cache_mode=force_custom_plan as $$
declare
  viewer uuid := auth.uid();
  cursor_order bigint;
  result jsonb;
begin
  if viewer is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if peer_id is null or viewer=peer_id or page_size is null or page_size not between 1 and 200
     or coalesce(cardinality(known_ids),0)>200
     or (after_order is not null and after_order!~'^[1-9][0-9]{0,18}$') then
    raise exception 'Invalid conversation scope or cursor' using errcode='22023';
  end if;
  cursor_order:=after_order::bigint;
  with candidates as materialized (
    select m.* from (values (viewer,peer_id),(peer_id,viewer)) direction(sender,recipient)
    cross join lateral (
      select d.id,d.sender_id,d.recipient_id,d.body,d.created_at,d.delivery_order
      from public.direct_messages d
      where d.sender_id=direction.sender and d.recipient_id=direction.recipient
        and d.deleted_at is null and (cursor_order is null or d.delivery_order>cursor_order)
      order by case when cursor_order is null then d.delivery_order end desc,
               case when cursor_order is not null then d.delivery_order end
      limit page_size+1
    ) m
    order by case when cursor_order is null then m.delivery_order end desc,
             case when cursor_order is not null then m.delivery_order end
    limit page_size+1
  ), page as (
    select * from candidates
    order by case when cursor_order is null then delivery_order end desc,
             case when cursor_order is not null then delivery_order end
    limit page_size
  )
  select jsonb_build_object(
    'items',coalesce(jsonb_agg(to_jsonb(p)-'delivery_order' order by p.delivery_order),'[]'::jsonb),
    'next_order',coalesce(max(p.delivery_order)::text,after_order),
    'more',cursor_order is not null and (select count(*) from candidates)>page_size,
    'retained_ids',coalesce((
      select jsonb_agg(d.id) from public.direct_messages d where d.id=any(known_ids)
        and ((d.sender_id=viewer and d.recipient_id=peer_id)
          or (d.recipient_id=viewer and d.sender_id=peer_id))
    ),'[]'::jsonb)
  ) into result from page p;
  return result;
end;
$$;

create function public.direct_unread_counts_v1(peer_ids uuid[])
returns table(peer_id uuid, unread bigint)
language plpgsql stable security invoker set search_path='' as $$
declare
  viewer uuid := auth.uid();
begin
  if viewer is null then
    raise exception 'Authentication required' using errcode='42501';
  end if;
  if peer_ids is null or cardinality(peer_ids)>100 then
    raise exception 'Invalid peer list' using errcode='22023';
  end if;
  return query
  select peers.id,counting.unread from (select distinct id from unnest(peer_ids) t(id)) peers
  left join private.dm_read_cursors c on c.member_id=viewer and c.peer_id=peers.id
  cross join lateral (
    select count(*) as unread from (
      select 1 from public.direct_messages d
      where d.sender_id=peers.id and d.recipient_id=viewer
        and d.deleted_at is null and d.delivery_order>coalesce(c.read_through,0)
      order by d.delivery_order limit 100
    ) visible
  ) counting where peers.id<>viewer;
end;
$$;

revoke all on function private.mark_dm_read(uuid,uuid), public.mark_direct_conversation_read_v1(uuid,uuid),
  public.direct_conversation_v1(uuid,text,uuid[],integer), public.direct_unread_counts_v1(uuid[])
  from public, anon, authenticated;
grant execute on function private.mark_dm_read(uuid,uuid), public.mark_direct_conversation_read_v1(uuid,uuid),
  public.direct_conversation_v1(uuid,text,uuid[],integer), public.direct_unread_counts_v1(uuid[])
  to authenticated;

commit;
