-- After the incremental-refresh rollback: its objects are gone and the v2 graph still answers.
do $t$
begin
  if to_regclass('private.ops_ontology_refresh_state') is not null
     or to_regclass('private.ops_ontology_refresh_runs') is not null
     or to_regprocedure('public.ops_ontology_refresh_incremental_service(uuid,text,boolean,uuid)') is not null then
    raise exception 'rollback left incremental refresh objects behind';
  end if;
  perform public.ops_ontology_graph_v2_refresh_service('00000000-0000-4000-8000-000000000001');
  raise notice 'ops_ontology_refresh_incremental after-rollback: passed';
end
$t$;
