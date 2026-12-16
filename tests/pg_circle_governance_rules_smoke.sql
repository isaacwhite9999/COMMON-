begin;
grant usage on schema public,auth to authenticated,anon;
grant select on public.communities,public.proposals,public.memberships to authenticated;
grant insert on public.proposals to authenticated;
grant select,insert,update on public.proposal_votes to authenticated;
insert into auth.users(id,email,raw_user_meta_data) values
 ('a3100001-0000-4000-8000-000000000001','rules-owner@example.test','{"display_name":"Rules Owner"}'),
 ('a3100002-0000-4000-8000-000000000002','rules-member@example.test','{"display_name":"Rules Member"}'),
 ('a3100003-0000-4000-8000-000000000003','rules-new@example.test','{"display_name":"Rules New Member"}'),
 ('a3100004-0000-4000-8000-000000000004','rules-other@example.test','{"display_name":"Rules Outsider"}');
insert into public.communities(id,slug,name,category,visibility,created_by) values
 ('a3110000-0000-4000-8000-000000000001','rules-private','Rules circle','markets','private','a3100001-0000-4000-8000-000000000001');
insert into public.memberships(community_id,user_id) values
 ('a3110000-0000-4000-8000-000000000001','a3100002-0000-4000-8000-000000000002');
insert into public.proposals(id,community_id,author_id,title,rationale)
values ('a3120000-0000-4000-8000-000000000000','a3110000-0000-4000-8000-000000000001',
 'a3100001-0000-4000-8000-000000000001','Legacy circle poll','Review the existing research procedures.');

set local role authenticated;
select set_config('request.jwt.claim.sub','a3100002-0000-4000-8000-000000000002',true);
do $$
begin
  begin
    perform public.publish_circle_charter_v1('a3110000-0000-4000-8000-000000000001',0,
      'Participation rules for current accounting research polls.',60,70);
    raise exception 'An ordinary member published a charter';
  exception when insufficient_privilege then null;
  end;
end;
$$;

select set_config('request.jwt.claim.sub','a3100001-0000-4000-8000-000000000001',true);
do $$
declare
  cid uuid := 'a3110000-0000-4000-8000-000000000001';
begin
  if public.publish_circle_charter_v1(cid,0,'Participation rules for current accounting research polls.',60,70)<>1 then
    raise exception 'First charter version was not recorded';
  end if;
  begin
    perform public.publish_circle_charter_v1(cid,0,'Repeated stale publication note for the charter.',80,80);
    raise exception 'Stale publication replaced or reissued a charter version';
  exception when serialization_failure then null;
  end;
end;
$$;
insert into public.proposals(id,community_id,author_id,title,rationale)
values ('a3120000-0000-4000-8000-000000000001','a3110000-0000-4000-8000-000000000001',auth.uid(),
 'First governed poll','Review the accounting research process.');
select public.publish_circle_charter_v1('a3110000-0000-4000-8000-000000000001',1,
 'Revised rules for future nonbinding accounting research polls.',80,90);

reset role;
insert into public.memberships(community_id,user_id) values
 ('a3110000-0000-4000-8000-000000000001','a3100003-0000-4000-8000-000000000003');
set local role authenticated;
select set_config('request.jwt.claim.sub','a3100001-0000-4000-8000-000000000001',true);
insert into public.proposals(id,community_id,author_id,title,rationale)
values ('a3120000-0000-4000-8000-000000000002','a3110000-0000-4000-8000-000000000001',auth.uid(),
 'Second governed poll','Review a subsequent research accounting process.');

select set_config('request.jwt.claim.sub','a3100003-0000-4000-8000-000000000003',true);
do $$
declare
  first_poll uuid := 'a3120000-0000-4000-8000-000000000001';
  second_poll uuid := 'a3120000-0000-4000-8000-000000000002';
  first_rules jsonb := public.circle_poll_rules_v1(first_poll);
  second_rules jsonb := public.circle_poll_rules_v1(second_poll);
begin
  if first_rules is null or second_rules is null or first_rules->>'eligible_count'<>'2' or first_rules->>'version'<>'1'
     or first_rules->>'support_percent'<>'70' or first_rules->>'viewer_eligible'<>'false'
     or second_rules->>'eligible_count'<>'3' or second_rules->>'version'<>'2'
     or second_rules->>'support_percent'<>'90' or second_rules->>'viewer_eligible'<>'true' then
    raise exception 'Unexpected charter or roster projection: %, %',first_rules,second_rules;
  end if;
  if (select count(*) from public.circle_poll_electorate)<>1 then
    raise exception 'The member saw another member''s original eligibility';
  end if;
  begin
    insert into public.proposal_votes(proposal_id,user_id,choice) values (first_poll,auth.uid(),'support');
    raise exception 'Late member voted on the earlier snapshot';
  exception when insufficient_privilege then null;
  end;
  insert into public.proposal_votes(proposal_id,user_id,choice) values (second_poll,auth.uid(),'abstain');
  insert into public.proposal_votes(proposal_id,user_id,choice)
    values ('a3120000-0000-4000-8000-000000000000',auth.uid(),'oppose');
end;
$$;

select set_config('request.jwt.claim.sub','a3100002-0000-4000-8000-000000000002',true);
insert into public.proposal_votes(proposal_id,user_id,choice)
  values ('a3120000-0000-4000-8000-000000000001',auth.uid(),'support');
select public.leave_community('a3110000-0000-4000-8000-000000000001');
do $$
begin
  if public.circle_poll_rules_v1('a3120000-0000-4000-8000-000000000001') is not null
     or exists(select 1 from public.circle_charter_versions) or exists(select 1 from public.circle_poll_electorate) then
    raise exception 'Former member had access to circle governance data';
  end if;
  begin
    update public.proposal_votes set choice='oppose'
      where proposal_id='a3120000-0000-4000-8000-000000000001' and user_id=auth.uid();
    if found then raise exception 'Former member changed their vote'; end if;
  exception when insufficient_privilege then null;
  end;
end;
$$;
select set_config('request.jwt.claim.sub','a3100001-0000-4000-8000-000000000001',true);
do $$
declare first_poll uuid := 'a3120000-0000-4000-8000-000000000001';
begin
  if public.circle_poll_rules_v1(first_poll)->>'eligible_count'<>'2'
     or (select tally from public.proposal_tally(first_poll) where choice='support') is distinct from 1::bigint then
    raise exception 'A membership departure rewrote the original roster or recorded votes';
  end if;
  begin
    update public.circle_charter_versions set quorum_percent=100 where version=1;
    if found then raise exception 'An account changed an earlier charter version'; end if;
  exception when insufficient_privilege then null;
  end;
end;
$$;
select set_config('request.jwt.claim.sub','a3100004-0000-4000-8000-000000000004',true);
do $$
begin
  if exists(select 1 from public.circle_charter_versions) or exists(select 1 from public.circle_poll_rules)
     or exists(select 1 from public.circle_poll_electorate) then
    raise exception 'Unrelated member can read governance data';
  end if;
end;
$$;
reset role;
rollback;
