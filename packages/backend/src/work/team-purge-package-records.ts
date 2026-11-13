import type {Pool,PoolClient} from 'pg'
import {marketKnowledgeSourcePrefix,WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifest} from './team-purge-manifests.ts'
import {teamConfigurationInstanceTables} from './team-configuration-package-instances.ts'

const adoptionReceipt=`exists(select 1 from jsonb_array_elements(t.receipt->'results') r where r->>'loadId' in(select id::text from loads))`
const outsideAdoptionReceipt=`exists(select 1 from jsonb_array_elements(t.receipt->'results') r where r->>'loadId' not in(select id::text from loads))`
const ownedLoad='t.load_id in(select id from loads)'
const ownedKnowledge='t.resource_id in(select id from knowledge_resources)'
const knowledgeRefs=[
 {table:'teloa_knowledge_adoption_requests',keys:['owner_id','request_id'],scope:adoptionReceipt+' and not '+outsideAdoptionReceipt},
 {table:'teloa_package_knowledge_adoption_history',keys:['owner_id','load_id','item_instance_id','revision'],scope:ownedLoad},
 {table:'teloa_package_knowledge_adoptions',keys:['owner_id','load_id','item_instance_id'],scope:ownedLoad},
 {table:'teloa_industry_knowledge_requests',keys:['owner_id','request_id'],scope:'t.instance_id in(select id from knowledge_instances)'},
 {table:'teloa_industry_knowledge_instances',keys:['id'],scope:'t.id in(select id from knowledge_instances)'},
 {table:'teloa_market_knowledge_preparations',keys:['owner_id','request_id'],scope:"t.request_spec->>'scope'=$2 and t.receipt->>'scope'=$2"},
 {table:'teloa_market_knowledge_versions',keys:['owner_id','scope','library_entry_id'],scope:'t.scope=$2'},
 {table:'teloa_resource_adoptions',keys:['owner_id','request_id','position'],scope:'t.target_scope=$2'},
 {table:'teloa_employee_knowledge_source_retirements',keys:['owner_id','source_id','source_version'],scope:ownedLoad+' and '+ownedKnowledge},
] as const
const knowledgeStorage=[
 {table:'teloa_employee_knowledge_baseline_contents',keys:['owner_id','resource_id'],scope:ownedKnowledge},
 {table:'teloa_resource_drafts',keys:['id'],scope:"t.spec->'scopeIds'=jsonb_build_array($2::text) and t.spec->>'sourceId' in(select source_id from knowledge_origins)"},
 {table:'teloa_retrieval_chunks',keys:['index_id','ordinal'],scope:'t.index_id in(select id from knowledge_indexes)'},
 {table:'teloa_retrieval_indexes',keys:['id'],scope:ownedKnowledge},
 {table:'teloa_retrieval_enrollments',keys:['owner_id','source_id'],scope:`t.source_id in(select source_id from knowledge_origins) and not exists(
  select 1 from teloa_resources r where r.owner_id=$1 and r.spec->>'sourceId'=t.source_id and r.id not in(select id from knowledge_resources)) and not exists(
  select 1 from teloa_retrieval_indexes i where i.owner_id=$1 and i.source_id=t.source_id and i.resource_id not in(select id from knowledge_resources))`},
 {table:'teloa_resources',keys:['id'],scope:'t.id in(select id from knowledge_resources)'},
] as const
const instanceRequests=[
 ['teloa_industry_data_source_instances','teloa_industry_data_source_create_requests','teloa_industry_data_source_authorize_requests'],
 ['teloa_industry_execution_tool_instances','teloa_industry_execution_tool_create_requests','teloa_industry_execution_tool_authorize_requests'],
 ['teloa_industry_mcp_instances','teloa_industry_mcp_create_requests','teloa_industry_mcp_connect_requests'],
 ['teloa_industry_plugin_instances','teloa_industry_plugin_create_requests','teloa_industry_plugin_install_requests'],
] as const
// Order follows the load history foreign keys. Source contents and library entries are shared.
const tables=[
 {table:'teloa_industry_load_restorations',keys:['load_id'],scope:'t.scope=$2 and t.load_id in (select id from loads) and t.source_load_id in (select id from loads)'},
 {table:'teloa_application_adoption_requests',keys:['owner_id','request_id'],scope:adoptionReceipt+' and not '+outsideAdoptionReceipt},
 {table:'teloa_application_adoption_lineage',keys:['owner_id','load_id','item_instance_id'],scope:'t.load_id in (select id from loads) and t.from_load_id in (select id from loads)'},
 {table:'teloa_application_adoption_history',keys:['owner_id','load_id','item_instance_id','revision'],scope:'t.load_id in (select id from loads)'},
 {table:'teloa_application_adoptions',keys:['owner_id','load_id','item_instance_id'],scope:'t.load_id in (select id from loads)'},
 {table:'teloa_skill_adoption_history_refs',keys:['owner_id','request_id','installation_id'],scope:'t.request_id in(select request_id from skill_requests)'},
 {table:'teloa_skill_adoption_requests',keys:['owner_id','request_id'],scope:'t.request_id in(select request_id from skill_requests)'},
 {table:'teloa_skill_install_requests',keys:['owner_id','request_id'],scope:"t.resolved_source->>'loadId' in(select id::text from loads)"},
 {table:'teloa_skill_install_usages',keys:['owner_id','load_id','item_instance_id'],scope:'t.load_id in(select id from loads)'},
 {table:'teloa_business_skill_edits',keys:['owner_id','request_id'],scope:'t.scope=$2'},
 ...instanceRequests.flatMap(([instance,...requests])=>[
  ...requests.map(table=>({table,keys:['owner_id','request_id'],scope:`t.instance_id in(select id from ${instance} where owner_id=$1 and load_id in(select id from loads))`})),
  {table:instance,keys:['id'],scope:"t.load_id in(select id from loads) and t.state='detached' and t.scope=$2"},
 ]),
 ...knowledgeRefs,
 {table:'teloa_industry_role_requests',keys:['owner_id','request_id'],scope:'t.instance_id in (select id from role_instances)'},
 {table:'teloa_industry_role_instances',keys:['id'],scope:'t.id in (select id from role_instances)'},
 {table:'teloa_industry_load_request_repairs',keys:['owner_id','request_id'],scope:'t.original_load_id in (select id from loads) or t.corrected_load_id in (select id from loads)'},
 {table:'teloa_industry_load_upgrade_requests',keys:['owner_id','request_id'],scope:'t.load_id in (select id from loads) or t.successor_load_id in (select id from loads)'},
 {table:'teloa_industry_upgrade_plans',keys:['owner_id','successor_load_id'],scope:'t.load_id in (select id from loads) or t.successor_load_id in (select id from loads)'},
 {table:'teloa_industry_load_requests',keys:['owner_id','request_id'],scope:'t.load_id in (select id from loads)'},
 {table:'teloa_industry_load_unload_requests',keys:['owner_id','request_id'],scope:'t.load_id in (select id from loads)'},
 {table:'teloa_market_team_adoption_requests',keys:['owner_id','request_id'],scope:'t.scope=$2'},
 {table:'teloa_industry_automatic_update_policies',keys:['owner_id','scope','package_key','revision'],scope:'t.scope=$2'},
 {table:'teloa_industry_load_items',keys:['load_id','local_id'],scope:'t.load_id in (select id from loads)'},
 {table:'teloa_industry_loads',keys:['id'],scope:'t.scope=$2'},
] as const
export const teamPurgePackageHistoryTables=[
 'teloa_industry_load_restorations','teloa_industry_upgrade_plans','teloa_application_adoption_requests','teloa_application_adoption_lineage','teloa_application_adoption_history','teloa_application_adoptions',
 'teloa_package_knowledge_adoption_history','teloa_package_knowledge_adoptions','teloa_knowledge_adoption_requests','teloa_market_knowledge_preparations','teloa_market_knowledge_versions',
 'teloa_employee_knowledge_baseline_contents','teloa_employee_knowledge_source_retirements','teloa_resource_adoptions',
] as const
const root=`with loads as materialized(select id from public.teloa_industry_loads where owner_id=$1 and scope=$2),
 items as materialized(select load_id,instance_id,kind from teloa_industry_load_items where load_id in(select id from loads)),
 skill_requests as materialized(select request_id from teloa_skill_adoption_requests t where owner_id=$1 and ${adoptionReceipt} and not ${outsideAdoptionReceipt}),
 role_instances as materialized(select id from public.teloa_industry_role_instances where owner_id=$1 and load_id in(select id from loads)),
 knowledge_instances as materialized(select k.* from teloa_industry_knowledge_instances k where k.owner_id=$1 and k.load_id in(select id from loads)),
 knowledge_origins as materialized(select 'industry_'||load_id::text||'_'||instance_id::text source_id from items where kind='knowledge'
  union select '${marketKnowledgeSourcePrefix}'||resource_id::text from teloa_market_knowledge_versions where owner_id=$1 and scope=$2
  union select source_id from teloa_resource_adoptions where owner_id=$1 and target_scope=$2),
 knowledge_resources as materialized(select r.id from teloa_resources r join knowledge_origins k on k.source_id=r.spec->>'sourceId'
  where r.owner_id=$1 and r.spec->'scopeIds'=jsonb_build_array($2::text)),
 knowledge_indexes as materialized(select id,state from teloa_retrieval_indexes where owner_id=$1 and resource_id in(select id from knowledge_resources))`
const allTables=[...tables,...knowledgeStorage]
type Table=typeof allTables[number]
const fixed=new Set<string>(allTables.map(item=>item.table))
const conflict=()=>new WorkError('teloa/version-conflict','原归档团队的业务包记录已经变化，请核对原清单。')
const ownerClause=(table:string)=>['teloa_industry_load_items','teloa_retrieval_chunks'].includes(table)?'true':'t.owner_id=$1'
const sqlHash="encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex')"

export async function initializeTeamPurgeKnowledgeWrites(pool:Pool){await pool.query(`
 create or replace function teloa_knowledge_purge_write_guard() returns trigger language plpgsql set search_path=pg_catalog,public,pg_temp as $$
 declare affected record;before_row jsonb;after_row jsonb;begin
  after_row:=to_jsonb(new);
  if TG_OP='UPDATE' then before_row:=to_jsonb(old);end if;
  for affected in select distinct row->>'owner_id' owner_id,scopes.scope from jsonb_array_elements(jsonb_build_array(before_row,after_row)) row
   cross join lateral jsonb_array_elements_text(coalesce(row#>'{spec,scopeIds}',row#>'{resource,scopeIds}',row->'scope_ids',jsonb_build_array(coalesce(row->>'scope',row->>'target_scope')))) scopes(scope)
   where scopes.scope<>'general' order by owner_id,scopes.scope loop
   perform teloa_purge_assert_scope_write(affected.owner_id,affected.scope);
  end loop;
  return new;
 end $$;
 ${['teloa_resources','teloa_resource_drafts','teloa_resource_adoptions','teloa_retrieval_indexes','teloa_message_snapshots','teloa_industry_knowledge_instances'].map(table=>
  `create or replace trigger teloa_knowledge_purge_write_guard before insert or update on public.${table} for each row execute function teloa_knowledge_purge_write_guard();`).join('\n')}
 create or replace trigger teloa_resource_input_purge_write_guard before insert on public.teloa_derived_resource_inputs
  for each row execute function teloa_knowledge_purge_write_guard();
`)}

export function teamPurgePackageRows(manifest:TeamPurgeManifest){return manifest.body.database.rows.filter(row=>fixed.has(row.table)&&row.action==='purge')}

export async function verifyTeamPurgePackageRows(db:PoolClient,manifest:TeamPurgeManifest,lock=false){
 const rows=teamPurgePackageRows(manifest),{ownerId,scope}=manifest.body
 const actual=await readTeamPurgePackageRecords(db,ownerId,scope,lock),expected=new Set(rows.map(row=>hash(row)))
 if(actual.length!==expected.size||actual.some(row=>!expected.has(hash(row))))throw conflict()
 return rows
}

export async function readTeamPurgePackageRecords(db:PoolClient,owner:string,scope:string,lock=false){
 const referenceHash=hash({owner,scope})
 const factsSql=(item:Table)=>{
  const key=item.keys.map(column=>`'${column}',t.${column}`).join(',')
  return `select '${item.table}' table_name,jsonb_build_object(${key}) key,${sqlHash} row_hash
   from public.${item.table} t where (${item.scope}) and ${ownerClause(item.table)}
   order by ${item.keys.map(column=>'t.'+column).join(',')} limit 10001${lock?' for update of t nowait':''}`
 }
 const facts=lock?[]:(await db.query(`${root} select * from (${allTables.map(item=>'('+factsSql(item)+')').join(' union all ')}) rows limit 10001`,[owner,scope])).rows
 // Foreign-key writers and cross-team reads must settle before reference checks.
 if(lock)for(const item of [knowledgeStorage.at(-1)!,...tables,...knowledgeStorage.slice(0,-1)]){
  facts.push(...(await db.query(`${root} ${factsSql(item)}`,[owner,scope])).rows)
  if(facts.length>10000)break
 }
 if(facts.length>10000)throw new WorkError('teloa/dependency-unavailable','团队的业务包记录超过单次清除上限。')
 return facts.map(row=>({table:row.table_name as string,key:row.key,rowHash:row.row_hash,action:'purge' as const,referenceHash}))
}

/** Check unsupported runtime instances and shared lineage before a command starts. */
export async function checkTeamPurgePackageReferences(db:PoolClient,owner:string,scope:string){
 const rows=(await db.query(`${root}
  select 'package-instances' reason where
   exists(select 1 from teloa_industry_role_instances r left join teloa_roles e on e.owner_id=r.owner_id and (e.id=r.role_id or e.request_id=r.downstream_request_id)
    where r.id in (select id from role_instances) and (r.phase='needs-recovery' or r.scope<>$2 or r.role_id is not null and e.id is null or e.id is not null and e.definition->'scopes' is distinct from jsonb_build_array($2::text))) or
   exists(select 1 from knowledge_instances where scope<>$2 or phase='needs-recovery' or phase='applying' and resource_id is null
    or resource_id is not null and resource_id not in(select id from knowledge_resources)) or
   ${teamConfigurationInstanceTables.map(({table,refs})=>`exists(select 1 from ${table} i where i.load_id in(select id from loads) and
    (i.owner_id<>$1 or i.scope<>$2 or i.state<>'detached' or exists(select 1 from ${refs} r where r.instance_id=i.id and (r.owner_id,r.scope) is distinct from ($1,$2)))) or`).join('\n   ')}
   exists(select 1 from teloa_industry_knowledge_instances where load_id in(select id from loads) and owner_id<>$1)
  union all select 'knowledge' where
   exists(select 1 from teloa_resources r where r.owner_id=$1 and r.spec->'scopeIds'=jsonb_build_array($2::text) and r.id not in(select id from knowledge_resources))
   or exists(select 1 from teloa_resource_drafts d where d.owner_id=$1 and d.spec->'scopeIds'=jsonb_build_array($2::text) and not exists(select 1 from knowledge_origins k where k.source_id=d.spec->>'sourceId'))
   or exists(select 1 from knowledge_indexes where state='building')
   or exists(select 1 from teloa_knowledge_adoption_requests t where t.owner_id=$1 and ${adoptionReceipt} and ${outsideAdoptionReceipt})
   or exists(select 1 from teloa_knowledge_adoption_requests t join teloa_knowledge_adoption_requests source on source.owner_id=t.owner_id and source.request_id::text=t.request_spec#>>'{source,requestId}'
    where t.owner_id=$1 and not ${adoptionReceipt} and exists(select 1 from jsonb_array_elements(source.receipt->'results') r where r->>'loadId' in(select id::text from loads)))
   or exists(select 1 from teloa_employee_knowledge_source_retirements t where t.owner_id=$1 and (${ownedLoad}) is distinct from (${ownedKnowledge}))
   or exists(select 1 from teloa_market_knowledge_versions m where m.owner_id=$1 and m.scope=$2 and m.resource_id not in(select id from knowledge_resources))
   or exists(select 1 from teloa_market_knowledge_preparations t where t.owner_id=$1 and (t.request_spec->>'scope'=$2) is distinct from (t.receipt->>'scope'=$2))
   or exists(select 1 from teloa_industry_knowledge_requests r join knowledge_instances i on i.id=r.instance_id where r.owner_id<>i.owner_id)
  union all select 'shared-knowledge' where
   exists(select 1 from teloa_package_knowledge_adoption_history h where (h.owner_id<>$1 or h.load_id not in(select id from loads))
    and (h.resource_id in(select id from knowledge_resources) or h.original_resource_id in(select id from knowledge_resources)))
   or exists(select 1 from teloa_roles r where r.owner_id=$1 and (r.definition->>'kind'<>'employee' or r.definition->'scopes' is distinct from jsonb_build_array($2::text))
    and r.definition->'knowledge' ?| array(select id::text from knowledge_resources))
   or exists(select 1 from teloa_employee_knowledge_bindings b where b.origin_resource_id in(select id from knowledge_resources))
   or exists(select 1 from teloa_task_materials m join teloa_tasks t on t.id=m.task_id
    where m.resource_id in(select id from knowledge_resources) and (t.owner_id,t.definition->>'scope') is distinct from ($1,$2))
   or exists(select 1 from teloa_projects p where p.owner_id=$1 and p.definition->>'scope'<>$2 and exists(
    select 1 from jsonb_array_elements(coalesce(p.definition->'references','[]')||coalesce(p.definition->'links','[]')) r
     where r->>'kind'='resource' and r->>'id' in(select id::text from knowledge_resources)))
   or exists(select 1 from teloa_project_runtime_settings s join teloa_projects p on p.id=s.project_id where p.owner_id=$1 and p.definition->>'scope'<>$2
    and exists(select 1 from jsonb_array_elements(s.resources) r where r->>'resourceId' in(select id::text from knowledge_resources)))
   or exists(select 1 from teloa_project_knowledge_reads r join teloa_projects p on p.id=r.project_id where r.owner_id=$1
    and (r.project_resource_id in(select id from knowledge_resources) or r.resource->>'id' in(select id::text from knowledge_resources)) and p.definition->>'scope'<>$2)
  union all select 'skill-adoptions' where exists(select 1 from teloa_skill_adoption_requests t where t.owner_id=$1 and ${adoptionReceipt} and ${outsideAdoptionReceipt})
   or exists(select 1 from teloa_skill_adoption_requests t where t.owner_id=$1 and t.request_id not in(select request_id from skill_requests)
    and t.request_spec#>>'{source,requestId}' in(select request_id::text from skill_requests))
  union all select 'restored-loads' where exists(select 1 from teloa_industry_load_restorations r
   where (r.owner_id=$1 and r.scope=$2 or r.load_id in(select id from loads) or r.source_load_id in(select id from loads))
   and (r.owner_id<>$1 or r.scope<>$2 or r.load_id not in(select id from loads) or r.source_load_id not in(select id from loads)))
  union all select 'shared-loads' where
   exists(select 1 from teloa_industry_loads l where l.id not in (select id from loads) and (l.reloads in (select id from loads) or l.supersedes in (select id from loads) or l.restores in (select id from loads))) or
   exists(select 1 from teloa_industry_load_items i where i.load_id not in (select id from loads) and i.carried_from in (select instance_id from items)) or
   exists(select 1 from teloa_application_adoption_lineage l where (l.load_id in(select id from loads)) is distinct from (l.from_load_id in(select id from loads))) or
   exists(select 1 from teloa_application_adoption_requests t where t.owner_id=$1 and ${adoptionReceipt} and ${outsideAdoptionReceipt}) or
   exists(select 1 from teloa_team_configuration_plan_source_refs where load_id in (select id from loads) and (owner_id,scope) is distinct from ($1,$2))
  order by 1`,[owner,scope])).rows
 return rows.map(row=>row.reason as string)
}

export async function checkTeamPurgeKnowledgeSessionReferences(db:PoolClient,owner:string,scope:string,native:TeamPurgeManifest['body']['native']){
 const sessions=native.sessions.filter(row=>row.action==='purge').map(row=>row.sessionId)
 const outside=await db.query(`${root}
  select 1 from teloa_message_snapshots s where s.owner_id=$1 and not(s.session_id=any($3::text[]))
   and (s.scope_ids=jsonb_build_array($2::text) or s.scope_ids ? $2 and exists(
    select 1 from jsonb_array_elements(s.refs) r where r->>'id' in(select id::text from knowledge_resources)))
  union all select 1 from teloa_derived_resource_inputs r where r.owner_id=$1 and not(r.session_id=any($3::text[]))
   and r.resource_id in(select id from knowledge_resources) limit 1`,[owner,scope,sessions])
 return Boolean(outside.rowCount)
}

/** Run after the configuration and plan steps in the same transaction. */
export async function lockTeamPurgePackageRecords(db:PoolClient,manifest:TeamPurgeManifest,check:()=>void){
 const rows=teamPurgePackageRows(manifest),{ownerId,scope}=manifest.body
 if(!rows.length)return {restorations:[],removeRestorations:async(_validate:()=>void)=>{},remove:async(_validate:()=>void)=>{},removeKnowledge:async(_validate:()=>void)=>{}}
 await verifyTeamPurgePackageRows(db,manifest,true);check()
 if((await checkTeamPurgePackageReferences(db,ownerId,scope)).length)throw conflict()
 check()
 const remove=async(items:readonly Table[],validate:()=>void)=>{
  for(const item of items){
   const selected=rows.filter(row=>row.table===item.table)
   if(!selected.length)continue
   const byKey=item.keys.map(column=>`t.${column}=pinned.${column}`).join(' and ')
   const owned=ownerClause(item.table)!=='true'
   const removed=await db.query(`delete from public.${item.table} t using jsonb_to_recordset($1::jsonb) input(key jsonb,hash text),
    lateral jsonb_populate_record(null::public.${item.table},input.key) pinned
    where ${byKey} and ${sqlHash}=input.hash${owned?' and t.owner_id=$2':''}`,
   [JSON.stringify(selected.map(row=>({key:row.key,hash:row.rowHash}))),...(owned?[ownerId]:[])])
   validate();if(removed.rowCount!==selected.length)throw conflict()
  }
 }
 const admit=()=>db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','package-history/v1',true)",[ownerId,manifest.body.requestId,manifest.manifestHash])
 const restorations=rows.filter(row=>row.table==='teloa_industry_load_restorations')
 return {
  restorations,
  removeRestorations:async(validate:()=>void)=>{
   if(!restorations.length)return
   await admit()
   await remove(tables.slice(0,1),validate)
  },
  remove:async(validate:()=>void)=>{await admit();await remove(tables.slice(1),validate)},
  // Load identities may already be gone. These exact rows were rechecked and locked before any delete.
  removeKnowledge:async(validate:()=>void)=>{await admit();await remove(knowledgeStorage,validate)},
 }
}
