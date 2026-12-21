-- Direct conversation delivery and unread state. All fixtures roll back.
begin;
grant usage on schema public,auth to authenticated,anon;
grant select on public.direct_messages to authenticated;
grant insert on public.direct_messages,public.member_blocks to authenticated;
insert into auth.users(id,email,raw_user_meta_data) values
 ('85400001-0000-4000-8000-000000000001','dm-seek-a@example.test','{"display_name":"Seek A"}'),
 ('85400002-0000-4000-8000-000000000002','dm-seek-b@example.test','{"display_name":"Seek B"}'),
 ('85400003-0000-4000-8000-000000000003','dm-seek-c@example.test','{"display_name":"Seek C"}');
update public.profiles set allow_direct_messages=true where id in
 ('85400001-0000-4000-8000-000000000001','85400002-0000-4000-8000-000000000002');
insert into public.communities(id,slug,name,category,visibility,created_by)
values ('85401000-0000-4000-8000-000000000001','dm-seek','Seek Circle','markets','private',
 '85400001-0000-4000-8000-000000000001');
insert into public.memberships(community_id,user_id)
values ('85401000-0000-4000-8000-000000000001','85400002-0000-4000-8000-000000000002');

set local role anon;
do $$
begin
  perform public.direct_conversation_v1('85400001-0000-4000-8000-000000000001');
  raise exception 'Signed-out caller opened a direct conversation';
exception when insufficient_privilege then null;
end;
$$;
reset role;
set local role authenticated;
select set_config('request.jwt.claim.sub','85400001-0000-4000-8000-000000000001',true);
insert into public.direct_messages(id,sender_id,recipient_id,body,created_at,delivery_order) values
 ('85402000-0000-4000-8000-000000000001',auth.uid(),'85400002-0000-4000-8000-000000000002',
   'First readable message','2024-06-01T10:02Z',9000000000000),
 ('85402000-0000-4000-8000-000000000002',auth.uid(),'85400002-0000-4000-8000-000000000002',
   'Second readable message','2024-06-01T10:01Z',1),
 ('85402000-0000-4000-8000-000000000003',auth.uid(),'85400002-0000-4000-8000-000000000002',
   'Buy this memecoin immediately and make 100x returns','2024-06-01T10:00Z',2);

do $$
begin
  if public.mark_direct_conversation_read_v1(
    '85400002-0000-4000-8000-000000000002','85402000-0000-4000-8000-000000000002') then
    raise exception 'Sender acknowledged their outgoing message';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub','85400002-0000-4000-8000-000000000002',true);
do $$
declare
  peer constant uuid := '85400001-0000-4000-8000-000000000001';
  first_id constant uuid := '85402000-0000-4000-8000-000000000001';
  second_id constant uuid := '85402000-0000-4000-8000-000000000002';
  hidden_id constant uuid := '85402000-0000-4000-8000-000000000003';
  first_order bigint;
  second_order bigint;
  batch jsonb;
begin
  select delivery_order into first_order from public.direct_messages where id=first_id;
  select delivery_order into second_order from public.direct_messages where id=second_id;
  if first_order>=second_order or first_order=9000000000000 then
    raise exception 'Client identifiers or timestamps controlled delivery order';
  end if;
  if (select unread from public.direct_unread_counts_v1(array[peer]))<>2 then
    raise exception 'Expected two unread visible messages';
  end if;
  batch:=public.direct_conversation_v1(peer,first_order::text,array[first_id,second_id,hidden_id],1);
  if (batch #>> '{items,0,id}') is distinct from second_id::text
     or (batch->>'next_order') is distinct from second_order::text
     or jsonb_array_length(batch->'retained_ids')<>2 or batch->'more'<>'false'::jsonb then
    raise exception 'Cursor batch or retained scope incorrect: %',batch;
  end if;
  if public.mark_direct_conversation_read_v1(peer,hidden_id) then
    raise exception 'Could mark a quarantined message';
  end if;
  if not public.mark_direct_conversation_read_v1(peer,second_id) then
    raise exception 'Recipient could not acknowledge a visible message';
  end if;
  perform public.mark_direct_conversation_read_v1(peer,first_id);
  if (select unread from public.direct_unread_counts_v1(array[peer]))<>0 then
    raise exception 'Read cursor was not persisted monotonically';
  end if;
  begin
    perform public.direct_unread_counts_v1(array_fill(peer,array[101]));
    raise exception 'Oversized unread request accepted';
  exception when invalid_parameter_value then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub','85400003-0000-4000-8000-000000000003',true);
do $$
declare
  peer constant uuid := '85400001-0000-4000-8000-000000000001';
begin
  if public.direct_conversation_v1(peer)->'items'<>'[]'::jsonb
    or exists(select 1 from private.dm_read_cursors)
    or (select unread from public.direct_unread_counts_v1(array[peer]))<>0
    or public.mark_direct_conversation_read_v1(peer,'85402000-0000-4000-8000-000000000002') then
    raise exception 'Unrelated member accessed a conversation or read state';
  end if;
end;
$$;

select set_config('request.jwt.claim.sub','85400001-0000-4000-8000-000000000001',true);
select public.delete_chat_message_v1('direct','85402000-0000-4000-8000-000000000001');
select set_config('request.jwt.claim.sub','85400002-0000-4000-8000-000000000002',true);
do $$
begin
  if jsonb_array_length(public.direct_conversation_v1('85400001-0000-4000-8000-000000000001',
       null,array['85402000-0000-4000-8000-000000000001','85402000-0000-4000-8000-000000000002']::uuid[]
    )->'retained_ids')<>1 then
    raise exception 'Deleted message remained retained';
  end if;
end;
$$;

insert into public.member_blocks(blocker_id,blocked_id)
values (auth.uid(),'85400001-0000-4000-8000-000000000001');
do $$
begin
  if public.direct_conversation_v1('85400001-0000-4000-8000-000000000001',
       '1',array['85402000-0000-4000-8000-000000000002']::uuid[]
    )->'retained_ids'<>'[]'::jsonb then
    raise exception 'Blocked conversation remained cached';
  end if;
end;
$$;
rollback;
