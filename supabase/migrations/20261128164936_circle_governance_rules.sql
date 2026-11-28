begin;

create table public.circle_charter_versions (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  version integer not null check (version>0),
  author_id uuid not null references public.profiles(id),
  charter_text text not null check (length(btrim(charter_text)) between 30 and 5000),
  quorum_percent smallint not null check (quorum_percent between 1 and 100),
  support_percent smallint not null check (support_percent between 51 and 100),
  created_at timestamptz not null default now(),
  unique (community_id,version)
);

create table public.circle_poll_rules (
  proposal_id uuid primary key references public.proposals(id) on delete cascade,
  charter_id uuid not null references public.circle_charter_versions(id) on delete cascade,
  charter_version integer not null check (charter_version>0),
  eligible_count bigint not null check (eligible_count>=0),
  quorum_percent smallint not null check (quorum_percent between 1 and 100),
  support_percent smallint not null check (support_percent between 51 and 100),
  captured_at timestamptz not null default now()
);

create table public.circle_poll_electorate (
  proposal_id uuid not null references public.circle_poll_rules(proposal_id) on delete cascade,
  voter_id uuid not null references public.profiles(id) on delete cascade,
  primary key (proposal_id,voter_id)
);
create index circle_poll_electorate_voter_idx on public.circle_poll_electorate(voter_id);

alter table public.circle_charter_versions enable row level security;
alter table public.circle_poll_rules enable row level security;
alter table public.circle_poll_electorate enable row level security;
revoke all on public.circle_charter_versions, public.circle_poll_rules, public.circle_poll_electorate
  from public,anon,authenticated;
grant select on public.circle_charter_versions, public.circle_poll_rules, public.circle_poll_electorate
  to authenticated;

create policy charter_versions_read_private_members on public.circle_charter_versions
  for select to authenticated using (
    public.is_member(community_id,(select auth.uid())) and exists (
      select 1 from public.communities c
      where c.id=circle_charter_versions.community_id and c.visibility='private'
    )
  );
create policy circle_poll_rules_read_members on public.circle_poll_rules
  for select to authenticated using (
    exists (select 1 from public.proposals p
      where p.id=circle_poll_rules.proposal_id
        and public.is_member(p.community_id,(select auth.uid())))
  );
create policy circle_poll_roster_read_self on public.circle_poll_electorate
  for select to authenticated using (
    voter_id=(select auth.uid()) and exists (
      select 1 from public.circle_poll_rules r where r.proposal_id=circle_poll_electorate.proposal_id
    )
  );

-- Existing vote policies still require a current member and an open poll.
-- These clauses additionally enforce the snapshot when one was taken.
create policy circle_poll_vote_in_initial_roster on public.proposal_votes
  as restrictive for insert to authenticated with check (
    not exists (select 1 from public.circle_poll_rules r where r.proposal_id=proposal_votes.proposal_id)
    or exists (select 1 from public.circle_poll_electorate e where e.proposal_id=proposal_votes.proposal_id
      and e.voter_id=(select auth.uid()))
  );
create policy circle_poll_change_in_initial_roster on public.proposal_votes
  as restrictive for update to authenticated with check (
    not exists (select 1 from public.circle_poll_rules r where r.proposal_id=proposal_votes.proposal_id)
    or exists (select 1 from public.circle_poll_electorate e where e.proposal_id=proposal_votes.proposal_id
      and e.voter_id=(select auth.uid()))
  );

-- Only this narrow owner-scoped RPC may append a charter. Both the owner
-- check and proposal snapshot are deliberately local to private circles.
create function public.publish_circle_charter_v1(
  circle uuid, expected_version integer, charter text, quorum integer, support integer
) returns integer
language plpgsql security definer set search_path=''
as $$
declare
  actor uuid := auth.uid();
  recent integer;
begin
  perform 1 from public.communities c join public.memberships m on m.community_id=c.id
    where c.id=circle and c.visibility='private' and m.user_id=actor and m.role='owner'
    for share of c,m;
  if not found then
    raise exception 'Current private circle ownership required' using errcode='42501';
  end if;
  if expected_version is null or expected_version<0 or charter is null
    or length(btrim(charter)) not between 30 and 5000
    or quorum is null or quorum not between 1 and 100
    or support is null or support not between 51 and 100 then
    raise exception 'Invalid charter limits or text' using errcode='22023';
  end if;
  if cardinality(private.fraud_signals(charter))>0 then
    raise exception 'Charter text matches investment safety rules' using errcode='23514';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(circle::text,781532));
  select coalesce(max(v.version),0) into recent
    from public.circle_charter_versions v where v.community_id=circle;
  if recent<>expected_version then
    raise exception 'A newer charter version exists' using errcode='40001';
  end if;
  insert into public.circle_charter_versions
    (community_id,version,author_id,charter_text,quorum_percent,support_percent)
  values (circle,recent+1,actor,btrim(charter),quorum,support);
  return recent+1;
end;
$$;

create trigger common_enforce_charter_publication before insert on public.circle_charter_versions
  for each row execute function private.enforce_account_posting();

create function private.capture_circle_poll_roster()
returns trigger language plpgsql security definer set search_path=''
as $$
declare
  charter_row public.circle_charter_versions;
  eligible bigint;
begin
  select v.* into charter_row
  from public.circle_charter_versions v join public.communities c on c.id=v.community_id
  where v.community_id=new.community_id and c.visibility='private'
  order by v.version desc limit 1;
  if not found then return new; end if;

  insert into public.circle_poll_rules
    (proposal_id,charter_id,charter_version,eligible_count,quorum_percent,support_percent)
  values (new.id,charter_row.id,charter_row.version,0,charter_row.quorum_percent,charter_row.support_percent);
  insert into public.circle_poll_electorate(proposal_id,voter_id)
  select new.id, m.user_id from public.memberships m where m.community_id=new.community_id;
  get diagnostics eligible=row_count;
  update public.circle_poll_rules set eligible_count=eligible where proposal_id=new.id;
  return new;
end;
$$;
revoke all on function private.capture_circle_poll_roster() from public,anon,authenticated;
create trigger common_snapshot_proposal_roster after insert on public.proposals
  for each row execute function private.capture_circle_poll_roster();

create function public.circle_poll_rules_v1(poll uuid)
returns jsonb language sql stable security invoker set search_path=''
as $$
  select jsonb_build_object(
    'version',r.charter_version,'eligible_count',r.eligible_count,
    'quorum_percent',r.quorum_percent,'support_percent',r.support_percent,'captured_at',r.captured_at,
    'viewer_eligible',exists (
      select 1 from public.circle_poll_electorate e where e.proposal_id=r.proposal_id and e.voter_id=(select auth.uid())
    )
  )
  from public.circle_poll_rules r where r.proposal_id=poll;
$$;
revoke all on function public.publish_circle_charter_v1(uuid,integer,text,integer,integer),
  public.circle_poll_rules_v1(uuid) from public,anon,authenticated;
grant execute on function public.publish_circle_charter_v1(uuid,integer,text,integer,integer),
  public.circle_poll_rules_v1(uuid) to authenticated;

commit;
