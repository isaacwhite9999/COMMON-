begin;

create table public.discussion_bookmarks (
  user_id uuid not null references public.profiles(id) on delete cascade,
  discussion_id uuid not null references public.discussions(id) on delete cascade,
  slot integer not null check (slot between 1 and 500),
  primary key (user_id, discussion_id),
  unique (user_id, slot)
);
create index discussion_bookmarks_discussion_idx on public.discussion_bookmarks(discussion_id);
alter table public.discussion_bookmarks enable row level security;
revoke all on public.discussion_bookmarks from public, anon, authenticated;
grant select (user_id, discussion_id), insert (user_id, discussion_id), delete
  on public.discussion_bookmarks to authenticated;

-- Use caller RLS for the post and its circle, matching the feed's visibility rules.
create function private.bookmarkable_discussion(post_id uuid)
returns boolean language sql stable security invoker set search_path='' as $$
  select exists (
    select 1 from public.discussions d join public.communities c on c.id=d.community_id
    where d.id=post_id and d.parent_id is null and d.deleted_at is null
      and not public.dm_block_exists(auth.uid(), d.author_id)
  );
$$;
revoke all on function private.bookmarkable_discussion(uuid) from public, anon;
grant execute on function private.bookmarkable_discussion(uuid) to authenticated;

create policy bookmarks_read_own on public.discussion_bookmarks for select to authenticated
  using (user_id=(select auth.uid()));
create policy bookmarks_insert_own on public.discussion_bookmarks for insert to authenticated
  with check (user_id=(select auth.uid()) and private.bookmarkable_discussion(discussion_id));
create policy bookmarks_delete_own on public.discussion_bookmarks for delete to authenticated
  using (user_id=(select auth.uid()));

-- Assigned slots provide a hard per-account storage bound, including concurrent
-- insertion. Members retain their own references when access temporarily changes.
create function private.assign_discussion_bookmark_slot()
returns trigger language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is distinct from new.user_id then
    raise exception 'Bookmark owner must match current member' using errcode='42501';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('common.discussion-bookmark.' || new.user_id::text,0));
  select b.slot into new.slot from public.discussion_bookmarks b
    where b.user_id=new.user_id and b.discussion_id=new.discussion_id;
  if new.slot is null then
    select candidate.slot into new.slot from generate_series(1,500) as candidate(slot)
      where not exists (
        select 1 from public.discussion_bookmarks b where b.user_id=new.user_id and b.slot=candidate.slot
      )
      order by candidate.slot limit 1;
  end if;
  if new.slot is null then
    raise exception 'Saved research limit reached. Remove a bookmark to save more.' using errcode='22023';
  end if;
  return new;
end;
$$;
revoke all on function private.assign_discussion_bookmark_slot() from public, anon, authenticated;
create trigger assign_discussion_bookmark_slot before insert on public.discussion_bookmarks
  for each row execute function private.assign_discussion_bookmark_slot();

create function public.set_discussion_bookmark_v1(post_id uuid, saved boolean)
returns boolean language plpgsql security invoker set search_path='' as $$
declare viewer uuid := auth.uid();
begin
  if viewer is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if post_id is null or saved is null then raise exception 'Invalid bookmark' using errcode='22023'; end if;
  if saved then
    insert into public.discussion_bookmarks(user_id,discussion_id) values(viewer,post_id)
      on conflict (user_id,discussion_id) do nothing;
  else
    delete from public.discussion_bookmarks where user_id=viewer and discussion_id=post_id;
  end if;
  return saved;
end;
$$;

create function public.adopt_discussion_bookmarks_v1(device_ids uuid[])
returns uuid[] language plpgsql security invoker set search_path='' as $$
declare viewer uuid := auth.uid();
declare visible_ids uuid[];
begin
  if viewer is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if device_ids is null or cardinality(device_ids)>500 then
    raise exception 'Select up to 500 device bookmarks' using errcode='22023';
  end if;
  select coalesce(array_agg(distinct id), '{}'::uuid[]) into visible_ids
    from unnest(device_ids) as candidates(id) where private.bookmarkable_discussion(id);
  insert into public.discussion_bookmarks(user_id,discussion_id)
    select viewer,id from unnest(visible_ids) as candidates(id)
    on conflict (user_id,discussion_id) do nothing;
  return visible_ids;
end;
$$;

create function public.clear_discussion_bookmarks_v1()
returns void language plpgsql security invoker set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
  delete from public.discussion_bookmarks where user_id=(select auth.uid());
end;
$$;

-- Keep the legacy feed RPC callable and reuse its authorization and page ordering.
-- Ordinary pages annotate only results shown to the viewer. Saved pages derive
-- their candidate IDs from the active account and never accept client IDs.
create function public.account_discussion_feed_v1(
  feed_scope text,
  scope_id uuid default null,
  before_time timestamptz default null,
  before_id uuid default null,
  page_size integer default 25
)
returns jsonb language plpgsql stable security invoker set search_path='' as $$
declare viewer uuid := auth.uid();
declare saved_ids uuid[];
declare page jsonb;
declare items jsonb;
begin
  if viewer is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if feed_scope='saved' then
    select coalesce(array_agg(b.discussion_id), '{}'::uuid[]) into saved_ids
      from public.discussion_bookmarks b where b.user_id=viewer;
  end if;
  page := public.discussion_feed_v1(feed_scope,scope_id,saved_ids,before_time,before_id,page_size);
  select coalesce(jsonb_agg(
    item || jsonb_build_object('bookmarked', b.discussion_id is not null) order by position
  ), '[]'::jsonb) into items
    from jsonb_array_elements(page->'items') with ordinality as posts(item,position)
    left join public.discussion_bookmarks b on b.user_id=viewer and b.discussion_id=(item->>'id')::uuid;
  return jsonb_set(page,'{items}',items);
end;
$$;

revoke all on function public.set_discussion_bookmark_v1(uuid,boolean),
  public.adopt_discussion_bookmarks_v1(uuid[]), public.clear_discussion_bookmarks_v1(),
  public.account_discussion_feed_v1(text,uuid,timestamptz,uuid,integer) from public, anon;
grant execute on function public.set_discussion_bookmark_v1(uuid,boolean),
  public.adopt_discussion_bookmarks_v1(uuid[]), public.clear_discussion_bookmarks_v1(),
  public.account_discussion_feed_v1(text,uuid,timestamptz,uuid,integer) to authenticated;

commit;
