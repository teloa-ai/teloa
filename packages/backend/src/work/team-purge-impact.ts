import type {Pool,PoolClient} from 'pg'
import {WorkError,readTeamPurgeImpactRequest,readTeamPurgeImpact,readTeamPurgeNativeInventory,teamPurgeAreas,teamPurgeRetainedAreas,type TeamPurgeImpact,type TeamPurgeNativeInventory} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import {teamConfigurationHash as hash} from './team-configuration-composition.ts'
import {teamPurgeOpenSecurityActionsSql,teamPurgeRetainedMethodsSql,teamPurgeSecurityReferencesSql} from './team-purge-business-records.ts'
import {teamPurgeSessionReferenceCtes,teamPurgeGroupedReferencesSql,teamPurgeUnhandledSessionReferencesSql,readTeamPurgeSessionReferences,type TeamPurgeSessionReference} from './team-purge-session-references.ts'
export type TeamPurgeNativeInspectionPort=(input:{scope:string;references:readonly TeamPurgeSessionReference[]})=>Promise<TeamPurgeNativeInventory>

// 只读取真实业务归属，原生会话正文和宿主文件仍必须经其各自存储核对。
const scopeFacts=`
 with ${teamPurgeSessionReferenceCtes}, loads as materialized(select * from teloa_industry_loads where owner_id=$1 and scope=$2),
 roles as materialized(select *,jsonb_array_length(definition->'scopes')=1 exclusive from teloa_roles where owner_id=$1 and definition->>'kind'='employee' and definition->'scopes' ? $2),
 tasks as materialized(select * from teloa_tasks where owner_id=$1 and definition->>'scope'=$2),
 runs as materialized(select r.* from teloa_task_runs r join tasks t on t.id=r.task_id and t.owner_id=r.owner_id),
 plans as materialized(select * from teloa_plans where owner_id=$1 and scope=$2),
 projects as materialized(select * from teloa_projects where owner_id=$1 and definition->>'scope'=$2),
 knowledge as materialized(select *,jsonb_array_length(spec->'scopeIds')=1 exclusive from teloa_resources where owner_id=$1 and spec->'scopeIds' ? $2),
 knowledge_sources as materialized(select *,jsonb_array_length(scope_ids)=1 exclusive from teloa_knowledge_items where owner_id=$1 and scope_ids ? $2),
 memories as materialized(select m.*,r.exclusive and jsonb_array_length(m.visibility->'scopeIds')=1 exclusive from teloa_role_memories m join roles r on r.id=m.role_id and r.owner_id=m.owner_id where m.visibility->'scopeIds' ? $2),
 logs as materialized(select *,jsonb_array_length(scope_ids)=1 exclusive from teloa_role_daily_logs where owner_id=$1 and scope_ids ? $2),
 artifacts as materialized(select a.* from teloa_artifacts a where a.owner_id=$1 and exists(select 1 from teloa_artifact_versions v where v.owner_id=a.owner_id and v.artifact_id=a.id and v.source->>'scope'=$2)),
 recoveries as materialized(select * from teloa_team_configuration_revisions where owner_id=$1 and scope=$2),
 connections as materialized(select c.* from teloa_application_connections c where c.owner_id=$1 and (exists(select 1 from teloa_team_configuration_connection_refs f where f.owner_id=c.owner_id and f.scope=$2 and f.connection_id=c.id) or exists(select 1 from teloa_application_bindings b join roles r on 'employee:'||r.id::text=b.subject_key and r.owner_id=b.owner_id where b.owner_id=c.owner_id and b.connection_id=c.id))),
 credentials as materialized(select k.* from teloa_application_credentials k join connections c on c.owner_id=k.owner_id and c.id=k.connection_id),
 skill_refs as materialized(select distinct installation_id from teloa_skill_install_usages where owner_id=$1 and load_id in(select id from loads) union select installation_id from teloa_team_configuration_skill_refs where owner_id=$1 and scope=$2),
 project_shares as materialized(select s.* from teloa_project_context_shares s join teloa_projects source on source.id=s.source_project_id and source.owner_id=$1
  join teloa_projects target on target.id=s.target_project_id and target.owner_id=$1 where not s.revoked
  and ((source.definition->>'scope'=$2) is distinct from (target.definition->>'scope'=$2))),
 publications as materialized(select p.* from teloa_artifact_publications p where p.owner_id=$1 and p.request_spec->'target'->>'scope'<>$2 and (p.source_artifact_id in(select id from artifacts) or p.source_record->>'scope'=$2)),
 other_recoveries as materialized(select r.* from teloa_team_configuration_revisions r where r.owner_id=$1 and r.scope<>$2 and (
 exists(select 1 from jsonb_array_elements(r.snapshot->'employees') e join roles employee on employee.id::text=e->>'roleId') or
 exists(select 1 from teloa_team_configuration_plan_refs p join plans target on target.id=p.plan_id where p.owner_id=r.owner_id and p.scope=r.scope and p.version=r.version) or
 exists(select 1 from teloa_team_configuration_knowledge_refs k join knowledge target on target.id=k.resource_id where k.owner_id=r.owner_id and k.scope=r.scope and k.version=r.version)))
`
const selections={
 'loads':'select * from loads',
 'employees':'select * from roles where exclusive',
 'tasks':'select * from tasks',
 'task-runs':'select * from runs',
 'plans':'select * from plans',
 'projects':'select * from projects',
 'groups':"select * from teloa_groups where owner_id=$1 and definition->>'scope'=$2",
 'business-records':'select * from teloa_business_record_heads where owner_id=$1 and scope_id=$2',
 'artifacts':'select * from artifacts',
 'security-actions':'select * from teloa_security_actions where owner_id=$1 and scope_id=$2',
 'method-drafts':`select r.* from teloa_method_reuse_requests r join teloa_page_create_drafts d on d.owner_id=r.owner_id and d.id=r.draft_id
  where r.owner_id=$1 and coalesce(d.scope_id,d.management_scope)=$2`,
 'employee-memories':'select * from memories where exclusive',
 'employee-logs':'select * from logs where exclusive',
 'project-context':'select c.* from teloa_project_context_entries c join projects p on p.id=c.project_id',
 'knowledge':'select * from knowledge where exclusive',
 'knowledge-sources':'select * from knowledge_sources where exclusive',
 'native-links':'select session_id from native_scope_sessions',
 'nativeReferences':'select * from native_reference_facts where session_id in(select session_id from native_scope_sessions)',
 'unhandledNativeReferences':teamPurgeUnhandledSessionReferencesSql,
 'foreignTaskConversations':"select 1 from teloa_object_conversations c join teloa_tasks t on t.id=c.object_id and t.owner_id=c.owner_id where c.owner_id=$1 and c.kind='task' and (c.scope_id=$2 and t.definition->>'scope'<>$2 or t.definition->>'scope'=$2 and c.scope_id<>$2) limit 1",
 'shared-employees':'select * from roles where not exclusive',
 'shared-knowledge':'select * from knowledge where not exclusive',
 'shared-knowledge-sources':'select * from knowledge_sources where not exclusive',
 'shared-memories':'select * from memories where not exclusive',
 'shared-logs':'select * from logs where not exclusive',
 'skill-installations':'select i.* from teloa_skill_installations i join skill_refs f on f.installation_id=i.id where i.owner_id=$1',
 'application-connections':'select * from connections',
 'application-credentials':'select * from credentials',
 'published-copies':'select * from publications',
 'method-references':teamPurgeRetainedMethodsSql,
 'security-references':teamPurgeSecurityReferencesSql,
 'recoveries':'select * from recoveries',
 'projectShares':'select * from project_shares',
 'otherTeamRecoveryPoints':'select * from other_recoveries',
 'activeLoads':"select * from loads where status='active'",
 'openTasks':"select * from tasks where state not in ('completed','cancelled')",
 'openRuns':"select * from runs where state in ('prepared','submitting','accepted','active')",
 'nativeInputs':"select * from teloa_team_native_work where owner_id=$1 and $2=any(scopes) and state in ('reserved','accepted')",
 'dataSyncs':'select * from teloa_team_data_work where owner_id=$1 and scope=$2 and finished_at is null',
 'securityActions':teamPurgeOpenSecurityActionsSql,
 // 正文版本单独存储，变化不能被头记录计数掩盖；只用于证据摘要，不重复计算对象数。
 'memoryVersions':'select v.* from teloa_role_memory_versions v join memories m on m.owner_id=v.owner_id and m.id=v.memory_id',
 'artifactVersions':'select v.* from teloa_artifact_versions v join artifacts a on a.owner_id=v.owner_id and a.id=v.artifact_id',
 'projectContexts':'select c.* from teloa_project_contexts c join projects p on p.id=c.project_id',
 'projectContextVersions':'select v.* from teloa_project_context_revisions v join teloa_project_context_entries e on e.id=v.entry_id join projects p on p.id=e.project_id',
 'knowledgeVersions':'select v.* from teloa_knowledge_versions v join knowledge_sources k on k.owner_id=v.owner_id and k.id=v.knowledge_id',
 'groupMessages':"select m.* from teloa_group_messages m join teloa_groups g on g.owner_id=m.owner_id and g.id=m.group_id where m.owner_id=$1 and g.definition->>'scope'=$2",
 'groupResources':"select r.* from teloa_group_resource_versions r join teloa_groups g on g.owner_id=r.owner_id and g.id=r.group_id where r.owner_id=$1 and g.definition->>'scope'=$2",
 'configurationHeads':'select * from teloa_business_configuration_heads where owner_id=$1 and scope_id=$2',
 'configurationDrafts':'select * from teloa_business_configuration_drafts where owner_id=$1 and scope_id=$2',
 'configurationRuntime':'select * from teloa_business_runtime where owner_id=$1 and scope_id=$2',
 'configurationResponsibilities':'select * from teloa_business_responsibilities where owner_id=$1 and scope_id=$2',
 'configurationSyncRules':'select * from teloa_business_sync_rules where owner_id=$1 and scope_id=$2',
 'employeeReceipts':"select h.* from teloa_role_configuration_revisions h join roles r on r.id=h.role_id and r.owner_id=h.owner_id where r.exclusive",
 'localDefinitions':'select * from teloa_business_local_definition_heads where owner_id=$1 and scope_id=$2',
 'localDefinitionDrafts':'select * from teloa_business_definition_drafts where owner_id=$1 and scope_id=$2',
 'objectSnapshots':'select * from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2',
} as const
// 正文只在数据库内摘要；回包无密钥、记忆正文、任务目标或文件路径。每类扫描一次，摘要覆盖行身份，不能用相同数量掩盖替换。
const inventoryRows=Object.entries(selections).map(([kind,sql])=>`select '${kind}' kind,count(*)::text count,encode(sha256(convert_to(coalesce(string_agg(digest,'' order by digest),''),'UTF8')),'hex') digest from (select encode(sha256(convert_to(to_jsonb(row)::text,'UTF8')),'hex') digest from (${sql}) row) facts`).join(' union all ')
const inventorySql=scopeFacts+inventoryRows
// 同一物化引用集合同时供计数、证据摘要和原生父链核对；不为后者重新扫描任务正文及历史。
const nativeInventorySql=scopeFacts+`, inventory as (${inventoryRows}) select kind,count,digest,null::jsonb native_references from inventory union all
 select '__native',null,null,coalesce(jsonb_agg(to_jsonb(r) order by session_id),'[]'::jsonb) from (${teamPurgeGroupedReferencesSql}) r`

export async function readTeamPurgeDatabaseImpact(db:PoolClient,ownerId:string,scope:string,withNative=false){
 const row=(await db.query('select s.title,g.state,g.request_id,g.checked_at from teloa_business_scopes s left join teloa_team_work_gates g on g.owner_id=s.owner_id and g.scope=s.scope where s.owner_id=$1 and s.scope=$2',[ownerId,scope])).rows[0]
 if(!row)throw new WorkError('teloa/forbidden','业务不存在或不属于当前本人。')
 if(row.state!=='archived')throw new WorkError('teloa/conflict','请先完成团队归档，再核对永久清除影响。')
 const rows=(await db.query(withNative?nativeInventorySql:inventorySql,[ownerId,scope])).rows
 const references=withNative?readTeamPurgeSessionReferences(rows.find(r=>r.kind==='__native')?.native_references):null
 const facts=rows.filter(r=>r.kind!=='__native').map(({kind,count,digest})=>({kind,count,digest})).sort((a,b)=>String(a.kind).localeCompare(String(b.kind))),byKind=new Map(facts.map(f=>[f.kind,f]))
 const number=(kind:string)=>{const value=Number(byKind.get(kind)?.count);if(!Number.isSafeInteger(value)||value<0)throw new WorkError('teloa/storage-corrupt','清除影响计数不完整。');return value}
 const items=(await db.query('select version,record_hash,created_at from teloa_team_configuration_revisions where owner_id=$1 and scope=$2 order by version desc limit 20',[ownerId,scope])).rows.map(r=>({version:r.version,hash:r.record_hash,createdAt:r.created_at.toISOString()}))
 const body:Omit<TeamPurgeImpact,'impactHash'|'native'>={ownerId,scope,title:row.title,archiveRequestId:row.request_id,archivedAt:row.checked_at.toISOString(),affected:teamPurgeAreas.map(kind=>({kind,count:number(kind)})),retained:teamPurgeRetainedAreas.map(kind=>({kind,count:number(kind)})),recoveryPoints:{total:number('recoveries'),items},references:{projectShares:number('projectShares'),otherTeamRecoveryPoints:number('otherTeamRecoveryPoints')},pending:{activeLoads:number('activeLoads'),openTasks:number('openTasks'),openRuns:number('openRuns'),nativeInputs:number('nativeInputs'),dataSyncs:number('dataSyncs'),securityActions:number('securityActions')},externalChecks:['native-store','managed-files'],evidenceHash:hash(facts)}
 return {body,references,hasUnhandledSessions:['unhandledNativeReferences','foreignTaskConversations'].some(kind=>number(kind)>0)}
}

export class TeamPurgeImpactService{
 readonly pool:Pool
 readonly native:TeamPurgeNativeInspectionPort|undefined
 constructor(pool:Pool,native?:TeamPurgeNativeInspectionPort){this.pool=pool;this.native=native}
 async inspect(actor:TeamConfigurationActor,input:unknown):Promise<TeamPurgeImpact>{
  const {scope}=readTeamPurgeImpactRequest(input)
  if(!actor||typeof actor.ownerId!=='string'||!actor.ownerId.trim()||actor.ownerId.length>128||!Array.isArray(actor.scopeIds)||!actor.scopeIds.includes(scope))throw new WorkError('teloa/forbidden','只能核对本人所选团队的清除影响。')
  const db=await this.pool.connect()
  let body:Omit<TeamPurgeImpact,'impactHash'|'native'>,references:readonly TeamPurgeSessionReference[]|null=null
  try{
   await db.query('begin isolation level repeatable read read only')
   const snapshot=await readTeamPurgeDatabaseImpact(db,actor.ownerId,scope,!!this.native)
   body=snapshot.body;references=snapshot.references
   await db.query('commit')
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
  // 外部目录观察不占用数据库连接。盘点不是跨存储事务或后续删除许可。
  const native=readTeamPurgeNativeInventory(!this.native?{state:'unavailable',reason:'not-connected'}:references===null?{state:'unavailable',reason:'limit'}:await this.native({scope,references}))
  const complete={...body,native};return readTeamPurgeImpact({...complete,impactHash:hash(complete)})
 }
}
