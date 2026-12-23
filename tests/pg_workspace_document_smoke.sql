begin;
insert into auth.users(id,email) values
 ('88600000-0000-4000-8000-000000000001','ide-owner@example.test'),
 ('88600002-0000-4000-8000-000000000002','ide-other@example.test');

set local role authenticated;
select set_config('request.jwt.claim.sub','88600000-0000-4000-8000-000000000001',true);

do $$
declare
  target uuid := '88600000-0000-4000-8000-000000000011';
  live uuid := '88600000-0000-4000-8000-000000000012';
  experiment uuid := '88600000-0000-4000-8000-000000000021';
  document jsonb := jsonb_build_object('version',1,'name','Private workspace','notes','private notes',
    'files',jsonb_build_array(jsonb_build_object('id','88600000-0000-4000-8000-000000000031')),
    'notebook','[]'::jsonb,'relationshipRuns',jsonb_build_array(jsonb_build_object('id',experiment,'mode','descriptive')));
begin
  if public.save_research_workspace_revision_v1(target,0,true,document) <> 1 then
    raise exception 'Account migration did not create revision one';
  end if;
  if not exists (select 1 from public.research_workspaces where id=target and title='Private workspace') then
    raise exception 'The IDE project did not create a Studio identity';
  end if;
  insert into public.research_workspaces(id,owner_id,title) values (live,'88600000-0000-4000-8000-000000000001','Existing Studio project');
  if public.save_research_workspace_revision_v1(live,0,false,document) <> 1 then
    raise exception 'Could not attach an IDE document to Studio';
  end if;
  for revision in 1..11 loop
    if public.save_research_workspace_revision_v1(target,revision,false,document) <> revision+1 then
      raise exception 'Revision update failed';
    end if;
  end loop;
  if (select count(*) from public.research_workspace_revisions where workspace_id=target)<>8 then
    raise exception 'Expected exactly eight retained revisions';
  end if;
  if public.research_workspace_relationship_v1(target,12,experiment) is distinct from
    jsonb_build_object('id',experiment,'mode','descriptive') then raise exception 'Scoped artifact read failed'; end if;
  for slot in 1..10 loop
    perform public.save_research_workspace_revision_v1(gen_random_uuid(),0,true,document);
  end loop;
  begin
    perform public.save_research_workspace_revision_v1(gen_random_uuid(),0,true,document);
    raise exception 'Account projects exceeded their storage limit';
  exception when program_limit_exceeded then null; end;
  begin
    perform public.save_research_workspace_revision_v1(target,11,false,document);
    raise exception 'Stale writer was accepted';
  exception when serialization_failure then null; end;
  begin
    perform public.save_research_workspace_revision_v1(target,12,false,document||'{"rawCsv":"unapproved"}');
    raise exception 'Unexpected content was accepted';
  exception when invalid_parameter_value then null; end;
  begin
    update public.research_workspace_revisions set payload='{}' where workspace_id=target;
    raise exception 'Direct update was accepted';
  exception when insufficient_privilege then null; end;
end $$;

select set_config('request.jwt.claim.sub','88600002-0000-4000-8000-000000000002',true);
do $$
declare
  target uuid := '88600000-0000-4000-8000-000000000011';
begin
  if exists(select 1 from public.research_workspace_documents where workspace_id=target) or
     exists(select 1 from public.research_workspace_revisions where workspace_id=target) or
     public.research_workspace_relationship_v1(target,12,'88600000-0000-4000-8000-000000000021') is not null then
    raise exception 'Private workspace data leaked';
  end if;
  begin
    perform public.save_research_workspace_revision_v1(target,12,false,
      '{"version":1,"name":"Other visitor","notes":"","files":[],"notebook":[],"relationshipRuns":[]}'::jsonb);
    raise exception 'Foreign-account save was accepted';
  exception when serialization_failure then null; end;
end $$;

select set_config('request.jwt.claim.sub','88600000-0000-4000-8000-000000000001',true);
delete from public.research_workspaces where id='88600000-0000-4000-8000-000000000012';
do $$
begin
  if exists (select 1 from public.research_workspace_documents where workspace_id='88600000-0000-4000-8000-000000000012')
    or exists (select 1 from public.research_workspace_revisions where workspace_id='88600000-0000-4000-8000-000000000012') then
    raise exception 'Deleting the Studio workspace did not remove its IDE revisions';
  end if;
end $$;

set local role anon;
do $$
begin
  if has_table_privilege('anon','public.research_workspace_revisions','select') or
     has_function_privilege('anon','public.research_workspace_relationship_v1(uuid,integer,uuid)','execute') then
    raise exception 'Anonymous access granted';
  end if;
end $$;
rollback;
