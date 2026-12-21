begin;

-- The Studio identity owns these IDE revisions and all existing Studio conversations.
create table public.research_workspace_documents (
  workspace_id uuid primary key,
  owner_id uuid not null,
  title text not null check (length(btrim(title)) between 1 and 120),
  revision integer not null check (revision > 0),
  updated_at timestamptz not null default now(),
  unique (workspace_id, owner_id),
  foreign key (workspace_id, owner_id) references public.research_workspaces(id, owner_id) on delete cascade
);
create index research_workspace_documents_owner_updated
  on public.research_workspace_documents (owner_id, updated_at desc, workspace_id);

create table public.research_workspace_revisions (
  workspace_id uuid not null,
  owner_id uuid not null,
  revision integer not null check (revision > 0),
  payload jsonb not null,
  created_at timestamptz not null default now(),
  primary key (workspace_id, revision),
  foreign key (workspace_id, owner_id)
    references public.research_workspace_documents(workspace_id, owner_id) on delete cascade
);

alter table public.research_workspace_documents enable row level security;
alter table public.research_workspace_revisions enable row level security;
revoke all on public.research_workspace_documents, public.research_workspace_revisions from public, anon, authenticated;
grant select on public.research_workspace_documents, public.research_workspace_revisions to authenticated;
create policy research_workspace_own_documents on public.research_workspace_documents for select to authenticated
  using (owner_id = (select auth.uid()));
create policy research_workspace_own_revisions on public.research_workspace_revisions for select to authenticated
  using (owner_id = (select auth.uid()));

create function private.valid_workspace_document(document jsonb)
returns boolean language plpgsql immutable set search_path = '' as $$
declare
  field text;
  item jsonb;
begin
  if document is null or pg_catalog.octet_length(document::text) > 600000
    or pg_catalog.jsonb_typeof(document) is distinct from 'object'
    or document->'version' is distinct from '1'::jsonb
    or pg_catalog.jsonb_typeof(document->'name') is distinct from 'string'
    or pg_catalog.length(pg_catalog.btrim(document->>'name')) not between 1 and 120
    or pg_catalog.jsonb_typeof(document->'notes') is distinct from 'string'
    or pg_catalog.length(document->>'notes') > 10000
    or document - array['version','name','notes','files','notebook','sourceRefs','alphaHypothesis','relationshipRuns','pythonRuns']
        <> '{}'::jsonb then return false;
  end if;
  foreach field in array array['files','notebook','relationshipRuns','pythonRuns'] loop
    if field = 'pythonRuns' and not document ? field then continue; end if;
    if pg_catalog.jsonb_typeof(document->field) is distinct from 'array' then return false; end if;
    if pg_catalog.jsonb_array_length(document->field) >
      (case field when 'files' then 30 when 'notebook' then 20 when 'pythonRuns' then 10 else 6 end) then return false; end if;
    for item in select value from pg_catalog.jsonb_array_elements(document->field) loop
      if pg_catalog.jsonb_typeof(item) is distinct from 'object'
        or pg_catalog.jsonb_typeof(item->'id') is distinct from 'string'
        or item->>'id' !~ '^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$' then return false; end if;
    end loop;
  end loop;
  if document ? 'sourceRefs' and
    (pg_catalog.jsonb_typeof(document->'sourceRefs') is distinct from 'object'
     or (document->'sourceRefs') - array['predictor','outcome','calendar','xTransform','yTransform','lag'] <> '{}'::jsonb)
  then return false; end if;
  return not (document ? 'alphaHypothesis') or
    (pg_catalog.jsonb_typeof(document->'alphaHypothesis') = 'string' and pg_catalog.length(document->>'alphaHypothesis') <= 160);
end;
$$;

-- Lock the parent for save/delete races and use the revision as the write precondition.
create function private.save_research_workspace_revision(target uuid, expected integer, create_workspace boolean, document jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  viewer uuid := auth.uid();
  next_revision integer;
  document_title text;
begin
  if viewer is null then raise exception 'Authentication required' using errcode = '42501'; end if;
  if target is null or expected is null or expected < 0 or create_workspace is null
    or (create_workspace and expected <> 0) or not private.valid_workspace_document(document) then
    raise exception 'Invalid research document' using errcode = '22023';
  end if;
  document_title := pg_catalog.btrim(document->>'name');
  if expected = 0 then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('research-ide/' || viewer::text, 0));
    if (select count(*) from public.research_workspace_documents where owner_id = viewer) >= 12 then
      raise exception 'Account IDE project limit reached' using errcode = '54000';
    end if;
  end if;
  if create_workspace then
    insert into public.research_workspaces(id, owner_id, title)
      values (target, viewer, case when pg_catalog.length(document_title) < 3 then document_title || ' · Research'
                                    else pg_catalog.left(document_title, 110) end)
      on conflict (id) do nothing;
    if not found then raise exception 'Workspace unavailable or changed' using errcode = '40001'; end if;
  end if;
  perform 1 from public.research_workspaces
    where id = target and owner_id = viewer for update;
  if not found then raise exception 'Workspace unavailable or changed' using errcode = '40001'; end if;

  if expected = 0 then
    insert into public.research_workspace_documents(workspace_id, owner_id, title, revision)
      values (target, viewer, document_title, 1)
      on conflict (workspace_id) do nothing returning revision into next_revision;
  else
    update public.research_workspace_documents as d
      set title = pg_catalog.btrim(document->>'name'), revision = d.revision + 1, updated_at = pg_catalog.now()
      where d.workspace_id = target and d.owner_id = viewer and d.revision = expected
      returning d.revision into next_revision;
  end if;
  if next_revision is null then raise exception 'Workspace unavailable or changed' using errcode = '40001'; end if;

  insert into public.research_workspace_revisions(workspace_id, owner_id, revision, payload)
    values (target, viewer, next_revision, document);
  delete from public.research_workspace_revisions
    where workspace_id = target and owner_id = viewer and revision <= next_revision - 8;
  return next_revision;
end;
$$;

create function public.save_research_workspace_revision_v1(target uuid, expected integer, create_workspace boolean, document jsonb)
returns integer language sql security invoker set search_path = '' as $$
  select private.save_research_workspace_revision(target, expected, create_workspace, document);
$$;

revoke all on function private.valid_workspace_document(jsonb) from public, anon, authenticated;
revoke all on function private.save_research_workspace_revision(uuid,integer,boolean,jsonb) from public, anon, authenticated;
revoke all on function public.save_research_workspace_revision_v1(uuid,integer,boolean,jsonb) from public, anon, authenticated;
grant execute on function private.save_research_workspace_revision(uuid,integer,boolean,jsonb) to authenticated;
grant execute on function public.save_research_workspace_revision_v1(uuid,integer,boolean,jsonb) to authenticated;

-- Canvas reads one approved experiment without receiving source files or notebook code.
create function public.research_workspace_relationship_v1(target uuid, revision_number integer, experiment uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select item
  from public.research_workspace_revisions as r,
    lateral pg_catalog.jsonb_array_elements(r.payload->'relationshipRuns') as item
  where r.workspace_id = target and r.revision = revision_number
    and item->>'id' = experiment::text
  limit 1;
$$;
revoke all on function public.research_workspace_relationship_v1(uuid,integer,uuid) from public, anon, authenticated;
grant execute on function public.research_workspace_relationship_v1(uuid,integer,uuid) to authenticated;

commit;
