-- SOCIAL-048. Use disposable accounts and roll back fixtures.
begin;
grant usage on schema public, auth to authenticated, anon;
grant select on public.discussions, public.communities, public.profiles, public.memberships,
  public.discussion_likes to authenticated;
insert into auth.users(id,email) values
 ('86810001-0000-4000-8000-000000000001','bookmark-owner@example.test'),
 ('86810002-0000-4000-8000-000000000002','bookmark-viewer@example.test'),
 ('86810003-0000-4000-8000-000000000003','bookmark-outside@example.test');
insert into public.communities(id,slug,name,visibility,category,created_by) values
 ('86820001-0000-4000-8000-000000000001','bookmark-circle','Bookmark circle','private','markets','86810001-0000-4000-8000-000000000001'),
 ('86820002-0000-4000-8000-000000000002','bookmark-outer','Bookmark outer','private','markets','86810003-0000-4000-8000-000000000003');
insert into public.memberships(community_id,user_id) values
 ('86820001-0000-4000-8000-000000000001','86810002-0000-4000-8000-000000000002');
insert into public.discussions(id,community_id,author_id,title,body,created_at) values
 ('86830001-0000-4000-8000-000000000001','86820001-0000-4000-8000-000000000001','86810001-0000-4000-8000-000000000001','Evidence review','First discussion fixture','2024-01-01'),
 ('86830002-0000-4000-8000-000000000002','86820001-0000-4000-8000-000000000001','86810001-0000-4000-8000-000000000001','Threshold review','Second discussion fixture','2024-01-02'),
 ('86830003-0000-4000-8000-000000000003','86820002-0000-4000-8000-000000000002','86810003-0000-4000-8000-000000000003','Private evidence','Unrelated fixture','2024-01-03');

set local role anon;
do $$
begin
  perform public.account_discussion_feed_v1('saved');
  raise exception 'Signed-out saved feed access';
exception when insufficient_privilege then null;
end $$;
reset role;

set local role authenticated;
select set_config('request.jwt.claim.sub','86810002-0000-4000-8000-000000000002',true);
do $$
declare
  older constant uuid := '86830001-0000-4000-8000-000000000001';
  newer constant uuid := '86830002-0000-4000-8000-000000000002';
  hidden constant uuid := '86830003-0000-4000-8000-000000000003';
  response jsonb;
  page_cursor jsonb;
begin
  if public.adopt_discussion_bookmarks_v1(array[older,older,hidden])<>array[older] then
    raise exception 'Device import failed to deduplicate or exclude inaccessible posts';
  end if;
  perform public.set_discussion_bookmark_v1(older,true);
  perform public.set_discussion_bookmark_v1(newer,true);
  response := public.account_discussion_feed_v1('mine',page_size=>1);
  if response #>> '{items,0,bookmarked}'<>'true' then
    raise exception 'Ordinary feed did not annotate a bookmark';
  end if;
  response := public.account_discussion_feed_v1('saved',page_size=>1);
  page_cursor := response->'next';
  if response #>> '{items,0,id}'<>newer::text or page_cursor is null then
    raise exception 'Saved feed did not retain chronological cursor order';
  end if;
  response := public.account_discussion_feed_v1('saved',before_time=>(page_cursor->>'before_time')::timestamptz,
    before_id=>(page_cursor->>'before_id')::uuid,page_size=>1);
  if response #>> '{items,0,id}'<>older::text or response->'next'<>'null'::jsonb then
    raise exception 'Saved feed cursor lost the older discussion or duplicated a bookmark';
  end if;
  begin
    perform public.set_discussion_bookmark_v1(hidden,true);
    raise exception 'Direct save of inaccessible post succeeded';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.discussion_bookmarks(user_id,discussion_id)
      values('86810001-0000-4000-8000-000000000001',older);
    raise exception 'Member wrote another account bookmark';
  exception when insufficient_privilege then null;
  end;
end $$;

select set_config('request.jwt.claim.sub','86810001-0000-4000-8000-000000000001',true);
do $$
begin
  if exists (select discussion_id from public.discussion_bookmarks)
    or jsonb_array_length(public.account_discussion_feed_v1('saved')->'items')<>0 then
    raise exception 'Bookmark ownership leaked to post author';
  end if;
end $$;
reset role;
insert into public.member_blocks(blocker_id,blocked_id) values
 ('86810001-0000-4000-8000-000000000001','86810002-0000-4000-8000-000000000002');

set local role authenticated;
select set_config('request.jwt.claim.sub','86810002-0000-4000-8000-000000000002',true);
do $$
begin
  if jsonb_array_length(public.account_discussion_feed_v1('saved')->'items')<>0 then
    raise exception 'Saved feed bypassed block';
  end if;
end $$;
reset role;
delete from public.member_blocks where blocker_id='86810001-0000-4000-8000-000000000001';
delete from public.memberships where user_id='86810002-0000-4000-8000-000000000002';

set local role authenticated;
select set_config('request.jwt.claim.sub','86810002-0000-4000-8000-000000000002',true);
do $$
begin
  if jsonb_array_length(public.account_discussion_feed_v1('saved')->'items')<>0 then
    raise exception 'Saved feed bypassed membership revocation';
  end if;
  perform public.set_discussion_bookmark_v1('86830001-0000-4000-8000-000000000001',false);
  perform public.clear_discussion_bookmarks_v1();
  if exists(select discussion_id from public.discussion_bookmarks) then
    raise exception 'Clear could not remove previously visible saved references';
  end if;
end $$;
reset role;

insert into public.memberships(community_id,user_id) values
 ('86820001-0000-4000-8000-000000000001','86810002-0000-4000-8000-000000000002');
insert into public.discussions(id,community_id,author_id,title,body,created_at)
  select md5('bookmark-cap-' || i)::uuid,
    '86820001-0000-4000-8000-000000000001','86810001-0000-4000-8000-000000000001',
    'Capacity fixture','Synthetic capacity fixture', '2024-01-01'::timestamptz
  from generate_series(1,501) as rows(i);
set local role authenticated;
select set_config('request.jwt.claim.sub','86810002-0000-4000-8000-000000000002',true);
do $$
declare
  candidates uuid[] := array(select md5('bookmark-cap-' || i)::uuid from generate_series(1,500) as rows(i));
  overflow uuid := md5('bookmark-cap-501')::uuid;
begin
  if cardinality(public.adopt_discussion_bookmarks_v1(candidates))<>500 then
    raise exception 'Could not import 500 distinct visible bookmarks';
  end if;
  perform public.set_discussion_bookmark_v1(candidates[1],true);
  begin
    perform public.set_discussion_bookmark_v1(overflow,true);
    raise exception 'The account exceeded the hard bookmark capacity';
  exception when invalid_parameter_value then null;
  end;
  perform public.set_discussion_bookmark_v1(candidates[1],false);
  perform public.set_discussion_bookmark_v1(overflow,true);
  if (select count(discussion_id) from public.discussion_bookmarks)<>500 then
    raise exception 'Removal did not free one bookmark slot';
  end if;
end $$;
reset role;
rollback;
select 'PASS account bookmarks: owner isolation, adoption, cursor, blocking, revocation, deletion, and capacity' as result;
