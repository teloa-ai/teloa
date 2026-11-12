import type {Pool,PoolClient} from 'pg'
import {initializeTeamPurgeDatabaseAdmission,artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'
import {teamPurgeConfigurationAdapters} from './team-purge-configuration-adapters.ts'
import {WorkError,isBusinessScopeKey,taskInput,roleDefinition,readTeamConfigurationRevision,readTeamConfigurationChange,teamConfigurationSummary,type TeamConfigurationComposition,type TeamConfigurationChange,type TeamConfigurationRevision,type TeamConfigurationHistory} from '@teloa/contract'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {readTeamConfigurationCompositionInTransaction,teamConfigurationHash} from './team-configuration-composition.ts'
import {teamConfigurationInstanceTables} from './team-configuration-package-instances.ts'
import {initializeTeamPurgeCommands,assertTeamPurgeAbsent} from './team-purge-command-state.ts'
import {compareTeamConfiguration,readTeamConfigurationComparison,type TeamConfigurationComparison} from '@teloa/contract'

const corrupt=()=>new WorkError('teloa/storage-corrupt','团队资源组合修订记录不完整。')
const conflict=()=>new WorkError('teloa/version-conflict','团队资源组合在本次变更期间发生变化。')
const positive=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=2147483647
export type TeamConfigurationActor={ownerId:string;scopeIds:readonly string[]}
type ChangeStart={db:PoolClient;owner:string;scope:string;head:TeamConfigurationRevision|null;snapshot:TeamConfigurationComposition}
/** 仅在同一事务中传递；嵌套写口复用外层范围，不追加中间状态。 */
export type TeamConfigurationChangeSet=readonly ChangeStart[]
function authorize(actor:TeamConfigurationActor,scope:unknown):asserts scope is string{
 if(!actor||typeof actor.ownerId!=='string'||!actor.ownerId.trim()||actor.ownerId.length>128||!Array.isArray(actor.scopeIds)||!isBusinessScopeKey(scope)||!actor.scopeIds.includes(scope))throw new WorkError('teloa/forbidden','只能读取获准业务的资源组合修订。')
}

export async function initializeTeamConfigurationRevisions(pool:Pool):Promise<void>{await initializeTeamPurgeCommands(pool);await initializeTeamPurgeDatabaseAdmission(pool);await pool.query(`
 select pg_advisory_xact_lock(hashtextextended('teloa-team-configuration-revisions:'||current_schema(),0));
 create table if not exists teloa_team_configuration_revisions(
  owner_id text not null,scope text not null,version integer not null check(version>0),
  parent_hash text,snapshot jsonb not null,snapshot_hash text not null check(snapshot_hash~'^[a-f0-9]{64}$'),
  change jsonb not null,record_hash text not null check(record_hash~'^[a-f0-9]{64}$'),created_at timestamptz not null,
  primary key(owner_id,scope,version),check((version=1 and parent_hash is null) or (version>1 and parent_hash is not null and parent_hash~'^[a-f0-9]{64}$'))
 );
 create table if not exists teloa_team_configuration_heads(
  owner_id text not null,scope text not null,version integer not null,record_hash text not null,
  primary key(owner_id,scope),foreign key(owner_id,scope,version) references teloa_team_configuration_revisions(owner_id,scope,version)
 );
 create index if not exists teloa_team_configuration_history on teloa_team_configuration_revisions(owner_id,scope,version desc);
 create table if not exists teloa_team_configuration_skill_refs(
  owner_id text not null,scope text not null,version integer not null,installation_id uuid not null,
  primary key(owner_id,scope,version,installation_id),
  foreign key(owner_id,scope,version) references teloa_team_configuration_revisions(owner_id,scope,version)
 );
 create index if not exists teloa_team_configuration_skill_retention on teloa_team_configuration_skill_refs(owner_id,installation_id);
 create table if not exists teloa_team_configuration_knowledge_refs(
  owner_id text not null,scope text not null,version integer not null,resource_id uuid not null,
  primary key(owner_id,scope,version,resource_id),
  foreign key(owner_id,scope,version) references teloa_team_configuration_revisions(owner_id,scope,version)
 );
 create index if not exists teloa_team_configuration_knowledge_retention on teloa_team_configuration_knowledge_refs(owner_id,resource_id);
 create table if not exists teloa_team_configuration_connection_refs(
  owner_id text not null,scope text not null,version integer not null,connection_id uuid not null,
  primary key(owner_id,scope,version,connection_id),
  foreign key(owner_id,scope,version) references teloa_team_configuration_revisions(owner_id,scope,version)
 );
 create index if not exists teloa_team_configuration_connection_retention on teloa_team_configuration_connection_refs(owner_id,connection_id);
 create table if not exists teloa_team_configuration_plan_refs(
  owner_id text not null,scope text not null,version integer not null,plan_id uuid not null,
  primary key(owner_id,scope,version,plan_id),foreign key(owner_id,scope,version) references teloa_team_configuration_revisions(owner_id,scope,version)
 );
 create index if not exists teloa_team_configuration_plan_retention on teloa_team_configuration_plan_refs(owner_id,plan_id);
 create table if not exists teloa_team_configuration_plan_source_refs(
  owner_id text not null,scope text not null,version integer not null,plan_id uuid not null,load_id uuid not null,snapshot_digest text not null,
  primary key(owner_id,scope,version,plan_id),foreign key(owner_id,scope,version) references teloa_team_configuration_revisions(owner_id,scope,version)
 );
 create index if not exists teloa_team_configuration_plan_source_retention on teloa_team_configuration_plan_source_refs(plan_id,load_id);
 create index if not exists teloa_team_configuration_plan_load_retention on teloa_team_configuration_plan_source_refs(load_id);
 ${teamConfigurationInstanceTables.map(({refs})=>`create table if not exists ${refs}(
  owner_id text not null,scope text not null,version integer not null,instance_id uuid not null,
  primary key(owner_id,scope,version,instance_id),foreign key(owner_id,scope,version) references teloa_team_configuration_revisions(owner_id,scope,version)
 );create index if not exists ${refs}_retention on ${refs}(owner_id,instance_id);`).join('\n')}
 do $$ begin
 if to_regclass('teloa_plans') is not null and not exists(select 1 from pg_constraint where conrelid='teloa_team_configuration_plan_refs'::regclass and conname='teloa_team_configuration_plan') then
 alter table teloa_team_configuration_plan_refs add constraint teloa_team_configuration_plan foreign key(plan_id,owner_id) references teloa_plans(id,owner_id);end if;
 if to_regclass('teloa_industry_plan_sources') is not null and not exists(select 1 from pg_constraint where conrelid='teloa_team_configuration_plan_source_refs'::regclass and conname='teloa_team_configuration_plan_source') then
 alter table teloa_team_configuration_plan_source_refs add constraint teloa_team_configuration_plan_source foreign key(plan_id) references teloa_industry_plan_sources(plan_id);end if;
 if to_regclass('teloa_industry_loads') is not null and not exists(select 1 from pg_constraint where conrelid='teloa_team_configuration_plan_source_refs'::regclass and conname='teloa_team_configuration_plan_load') then
 alter table teloa_team_configuration_plan_source_refs add constraint teloa_team_configuration_plan_load foreign key(load_id) references teloa_industry_loads(id);end if;
 if to_regclass('teloa_resources') is not null and not exists(select 1 from pg_constraint where conrelid='teloa_team_configuration_knowledge_refs'::regclass and conname='teloa_team_configuration_knowledge_resource') then
 alter table teloa_team_configuration_knowledge_refs add constraint teloa_team_configuration_knowledge_resource foreign key(resource_id) references teloa_resources(id);
 end if;
 if to_regclass('teloa_application_connections') is not null and not exists(select 1 from pg_constraint where conrelid='teloa_team_configuration_connection_refs'::regclass and conname='teloa_team_configuration_connection') then
 alter table teloa_team_configuration_connection_refs add constraint teloa_team_configuration_connection foreign key(owner_id,connection_id) references teloa_application_connections(owner_id,id);
 end if;
 ${teamConfigurationInstanceTables.map(({table,refs})=>`if to_regclass('${table}') is not null and not exists(select 1 from pg_constraint where conrelid='${refs}'::regclass and conname='${refs}_instance') then
 alter table ${refs} add constraint ${refs}_instance foreign key(instance_id) references ${table}(id);end if;`).join('\n')}
 end $$;
 create or replace function teloa_team_configuration_immutable() returns trigger language plpgsql as $$ begin
  ${teamPurgeConfigurationAdapters.map(a=>`if TG_TABLE_NAME='${a.table}' then ${artifactPurgeDeleteAdmission(a.keys)} end if;`).join('\n')}
  raise exception 'team configuration history is immutable'; end $$;
 do $$ declare relation text; begin
 foreach relation in array array['teloa_team_configuration_revisions','teloa_team_configuration_skill_refs','teloa_team_configuration_knowledge_refs','teloa_team_configuration_connection_refs','teloa_team_configuration_plan_refs','teloa_team_configuration_plan_source_refs',${teamConfigurationInstanceTables.map(({refs})=>`'${refs}'`).join(',')}] loop
 if not exists(select 1 from pg_trigger where tgrelid=relation::regclass and tgname='teloa_team_configuration_immutable') then
 execute format('create trigger teloa_team_configuration_immutable before update or delete on %I for each row execute function teloa_team_configuration_immutable()',relation);
 end if; end loop; end $$;
`)}

const skillReferences=`coalesce((select jsonb_agg(x.plan_id order by x.plan_id) from teloa_team_configuration_plan_refs x where x.owner_id=r.owner_id and x.scope=r.scope and x.version=r.version),'[]'::jsonb) as plan_refs,
 coalesce((select jsonb_agg(x.plan_id||':'||x.load_id||':'||x.snapshot_digest order by x.plan_id) from teloa_team_configuration_plan_source_refs x where x.owner_id=r.owner_id and x.scope=r.scope and x.version=r.version),'[]'::jsonb) as plan_source_refs,
 coalesce((select jsonb_agg(x.installation_id order by x.installation_id) from teloa_team_configuration_skill_refs x where x.owner_id=r.owner_id and x.scope=r.scope and x.version=r.version),'[]'::jsonb) as skill_refs,
 coalesce((select jsonb_agg(x.resource_id order by x.resource_id) from teloa_team_configuration_knowledge_refs x where x.owner_id=r.owner_id and x.scope=r.scope and x.version=r.version),'[]'::jsonb) as knowledge_refs,
 coalesce((select jsonb_agg(x.connection_id order by x.connection_id) from teloa_team_configuration_connection_refs x where x.owner_id=r.owner_id and x.scope=r.scope and x.version=r.version),'[]'::jsonb) as connection_refs,
 (select coalesce(jsonb_agg(ref order by ref),'[]'::jsonb) from (${teamConfigurationInstanceTables.map(({kind,refs})=>`select '${kind}:'||x.instance_id ref from ${refs} x where x.owner_id=r.owner_id and x.scope=r.scope and x.version=r.version`).join(' union all ')}) actual_refs) as instance_refs`
const knowledgeReferences=(snapshot:TeamConfigurationComposition)=>'knowledge'in snapshot?snapshot.knowledge.resources.map(resource=>resource.resourceId).sort():[]
const connectionReferences=(snapshot:TeamConfigurationComposition)=>'applications'in snapshot?snapshot.applications.connections.map(connection=>connection.id).sort():[]
const installationReferences=(snapshot:TeamConfigurationComposition)=>[...new Set(snapshot.skills.map(skill=>skill.installationId))].sort()
const instanceReferences=(snapshot:TeamConfigurationComposition)=>'packageInstances'in snapshot?[...new Set(snapshot.packageInstances.map(instance=>instance.kind+':'+instance.instanceId))].sort():[]

const planReferences=(snapshot:TeamConfigurationComposition)=>'plans'in snapshot?snapshot.plans.map(plan=>plan.planId).sort():[]
const planSourceReferences=(snapshot:TeamConfigurationComposition)=>'plans'in snapshot?snapshot.plans.flatMap(plan=>plan.packageSource?[plan.planId+':'+plan.packageSource.loadId+':'+plan.packageSource.snapshotDigest]:[]).sort():[]

function stored(row:Record<string,any>,owner:string,scope:string):TeamConfigurationRevision{
 try{
  const revision=readTeamConfigurationRevision({ownerId:row.owner_id,scope:row.scope,version:row.version,parentHash:row.parent_hash,snapshot:row.snapshot,snapshotHash:row.snapshot_hash,change:row.change,hash:row.record_hash,createdAt:new Date(row.created_at).toISOString()})
  const {hash,...body}=revision
  if(revision.ownerId!==owner||revision.scope!==scope||revision.snapshotHash!==teamConfigurationHash(revision.snapshot)||hash!==teamConfigurationHash(body))throw corrupt()
  if(JSON.stringify(row.skill_refs)!==JSON.stringify(installationReferences(revision.snapshot)))throw corrupt()
  if(JSON.stringify(row.knowledge_refs)!==JSON.stringify(knowledgeReferences(revision.snapshot)))throw corrupt()
  if(JSON.stringify(row.connection_refs)!==JSON.stringify(connectionReferences(revision.snapshot)))throw corrupt()
  if(JSON.stringify(row.instance_refs)!==JSON.stringify(instanceReferences(revision.snapshot)))throw corrupt()
  if(JSON.stringify(row.plan_refs)!==JSON.stringify(planReferences(revision.snapshot))||JSON.stringify(row.plan_source_refs)!==JSON.stringify(planSourceReferences(revision.snapshot)))throw corrupt()
  return revision
 }catch{throw corrupt()}
}
export async function readTeamConfigurationHeadInTransaction(db:PoolClient,owner:string,scope:string):Promise<TeamConfigurationRevision|null>{
 const row=(await db.query(`select r.*,h.record_hash as head_hash,p.record_hash as previous_hash,${skillReferences},
  (select max(v.version) from teloa_team_configuration_revisions v where v.owner_id=h.owner_id and v.scope=h.scope) as latest_version
  from teloa_team_configuration_heads h left join teloa_team_configuration_revisions r using(owner_id,scope,version)
  left join teloa_team_configuration_revisions p on p.owner_id=h.owner_id and p.scope=h.scope and p.version=h.version-1
  where h.owner_id=$1 and h.scope=$2`,[owner,scope])).rows[0]
 if(!row){if((await db.query('select 1 from teloa_team_configuration_revisions where owner_id=$1 and scope=$2 limit 1',[owner,scope])).rowCount)throw corrupt();return null}
 const revision=stored(row,owner,scope)
 if(row.latest_version!==revision.version||row.head_hash!==revision.hash||(revision.version===1?row.previous_hash!==null:row.previous_hash!==revision.parentHash))throw corrupt()
 return revision
}
async function append(db:PoolClient,start:Pick<ChangeStart,'owner'|'scope'|'head'>,snapshot:TeamConfigurationComposition,change:TeamConfigurationChange,now:string):Promise<TeamConfigurationRevision>{
 const body={ownerId:start.owner,scope:start.scope,version:(start.head?.version??0)+1,parentHash:start.head?.hash??null,snapshot,snapshotHash:teamConfigurationHash(snapshot),change:readTeamConfigurationChange(change),createdAt:new Date(now).toISOString()}
 const revision=readTeamConfigurationRevision({...body,hash:teamConfigurationHash(body)})
 await db.query('insert into teloa_team_configuration_revisions(owner_id,scope,version,parent_hash,snapshot,snapshot_hash,change,record_hash,created_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[start.owner,start.scope,revision.version,revision.parentHash,JSON.stringify(snapshot),revision.snapshotHash,JSON.stringify(change),revision.hash,revision.createdAt])
 const installations=installationReferences(snapshot)
 if(installations.length)await db.query('insert into teloa_team_configuration_skill_refs(owner_id,scope,version,installation_id) select $1,$2,$3,unnest($4::uuid[])',[start.owner,start.scope,revision.version,installations])
 const knowledge=knowledgeReferences(snapshot)
 if(knowledge.length)await db.query('insert into teloa_team_configuration_knowledge_refs(owner_id,scope,version,resource_id) select $1,$2,$3,unnest($4::uuid[])',[start.owner,start.scope,revision.version,knowledge])
 const connections=connectionReferences(snapshot)
 if(connections.length)await db.query('insert into teloa_team_configuration_connection_refs(owner_id,scope,version,connection_id) select $1,$2,$3,unnest($4::uuid[])',[start.owner,start.scope,revision.version,connections])
 const instances=instanceReferences(snapshot)
 for(const {kind,refs} of teamConfigurationInstanceTables){const ids=instances.filter(id=>id.startsWith(kind+':')).map(id=>id.slice(kind.length+1));if(ids.length)await db.query(`insert into ${refs}(owner_id,scope,version,instance_id) select $1,$2,$3,unnest($4::uuid[])`,[start.owner,start.scope,revision.version,ids])}
 const plans=planReferences(snapshot)
 if(plans.length)await db.query('insert into teloa_team_configuration_plan_refs(owner_id,scope,version,plan_id) select $1,$2,$3,unnest($4::uuid[])',[start.owner,start.scope,revision.version,plans])
 const sources='plans'in snapshot?snapshot.plans.flatMap(plan=>plan.packageSource?[{planId:plan.planId,...plan.packageSource}]:[]):[]
 if(sources.length)await db.query('insert into teloa_team_configuration_plan_source_refs(owner_id,scope,version,plan_id,load_id,snapshot_digest) select $1,$2,$3,* from unnest($4::uuid[],$5::uuid[],$6::text[])',[start.owner,start.scope,revision.version,sources.map(source=>source.planId),sources.map(source=>source.loadId),sources.map(source=>source.snapshotDigest)])
 await db.query('insert into teloa_team_configuration_heads(owner_id,scope,version,record_hash) values($1,$2,$3,$4) on conflict(owner_id,scope) do update set version=excluded.version,record_hash=excluded.record_hash',[start.owner,start.scope,revision.version,revision.hash])
 return revision
}

/** 必须先于加载、安装或采用行锁调用。完整运行初始化装入此表，独立适配器夹具可不提供团队存储。 */
export async function beginTeamConfigurationChange(db:PoolClient,owner:string,scopes:readonly string[],outer?:TeamConfigurationChangeSet):Promise<ChangeStart[]>{
 if(!scopes.length||!(await db.query("select to_regclass('teloa_team_configuration_revisions') present")).rows[0]?.present)return []
 if(typeof owner!=='string'||!owner.trim()||scopes.some(scope=>!isBusinessScopeKey(scope)))throw corrupt()
 if(outer){await assertTeamConfigurationChangeScopes(db,owner,scopes,outer);return []}
 const unique=[...new Set(scopes)].sort(),starts:ChangeStart[]=[]
 for(const scope of unique)await lockBusinessConfiguration(db,owner,scope)
 await assertTeamPurgeAbsent(db,owner,unique)
 for(const scope of unique)starts.push({db,owner,scope,head:await readTeamConfigurationHeadInTransaction(db,owner,scope),snapshot:await readTeamConfigurationCompositionInTransaction(db,owner,scope)})
 return starts
}

/** 范围发现先于行锁；拿到行锁后再次核对，范围竞态只能重试，不能晚取另一域的锁。 */
export async function assertTeamConfigurationChangeScopes(db:PoolClient,owner:string,scopes:readonly string[],starts:TeamConfigurationChangeSet):Promise<void>{
 if(!scopes.length)return
 if(!starts.length&&!(await db.query("select to_regclass('teloa_team_configuration_revisions') present")).rows[0]?.present)return
 if(scopes.some(scope=>!starts.some(start=>start.db===db&&start.owner===owner&&start.scope===scope)))throw new WorkError('teloa/version-conflict','员工所属业务范围已变化，请重新准备本次完整变更。')
}

export async function teamConfigurationEmployeeScopes(db:PoolClient,owner:string,roleIds:readonly string[]):Promise<string[]>{
 if(!roleIds.length||!(await db.query("select to_regclass('teloa_roles') present")).rows[0]?.present)return []
 const rows=(await db.query('select definition from teloa_roles where owner_id=$1 and id=any($2::uuid[])',[owner,[...new Set(roleIds)]])).rows
 try{return [...new Set(rows.flatMap(row=>{const definition=roleDefinition(row.definition);return definition.kind==='employee'?definition.scopes:[]}))].sort()}catch{throw corrupt()}
}

/** 计划范围不可变；本人计划不属于团队自动化。调用方须先于请求锁、员工锁、计划锁使用。 */
export async function teamConfigurationPlanScopes(db:PoolClient,owner:string,planId:string):Promise<string[]>{
 const row=(await db.query('select scope from teloa_plans where owner_id=$1 and id=$2 and role_id is not null',[owner,planId])).rows[0]
 return row?[row.scope]:[]
}

/** 包继任项可能仍指向此前建立的员工，按真实实例引用找范围，不根据模板名称猜测。 */
export async function teamConfigurationLoadEmployeeScopes(db:PoolClient,owner:string,loadId:string):Promise<string[]>{
 if(!(await db.query("select to_regclass('teloa_industry_role_instances') present")).rows[0]?.present)return []
 const rows=(await db.query(`select distinct r.role_id from teloa_industry_role_instances r join teloa_industry_load_items i
  on r.item_instance_id=coalesce(i.carried_from,i.instance_id) where r.owner_id=$1 and i.load_id=$2 and r.role_id is not null`,[owner,loadId])).rows
 return teamConfigurationEmployeeScopes(db,owner,rows.map(row=>row.role_id))
}

export async function beginTeamConfigurationChangeForLoads(db:PoolClient,owner:string,loadIds:readonly string[],outer?:TeamConfigurationChangeSet):Promise<ChangeStart[]>{
 if(!loadIds.length||!(await db.query("select to_regclass('teloa_industry_loads') present")).rows[0]?.present)return []
 const rows=(await db.query('select distinct scope from teloa_industry_loads where owner_id=$1 and id=any($2::uuid[])',[owner,[...new Set(loadIds)]])).rows
 return beginTeamConfigurationChange(db,owner,rows.map(row=>row.scope),outer)
}

/** 与实际配置写入同事务追加；旧数据只标为本次观察基线，不伪造过去的完整变更历史。 */
export async function finishTeamConfigurationChange(db:PoolClient,starts:readonly ChangeStart[],change:TeamConfigurationChange,now:string):Promise<TeamConfigurationRevision[]>{
 readTeamConfigurationChange(change)
 const results:TeamConfigurationRevision[]=[]
 for(const start of starts){
  if(start.db!==db)throw conflict()
  const current=await readTeamConfigurationHeadInTransaction(db,start.owner,start.scope)
  if(current?.hash!==start.head?.hash)throw conflict()
  const after=await readTeamConfigurationCompositionInTransaction(db,start.owner,start.scope)
  const beforeHash=teamConfigurationHash(start.snapshot),afterHash=teamConfigurationHash(after)
  // 已完成准备的复读、成功请求重放等没有配置变化，不借机把旧观察补写成一次变更。
  if(afterHash===beforeHash){if(current)results.push(current);continue}
  const hadConfiguration=start.snapshot.packages.length||start.snapshot.skills.length||start.snapshot.businessConfiguration!==null||start.snapshot.format!=='teloa.team-configuration/v1'&&start.snapshot.employees.length||'plans'in start.snapshot&&start.snapshot.plans.length
  let previous=current
  if((current&&current.snapshotHash!==beforeHash)||(!current&&hadConfiguration))previous=await append(db,start,start.snapshot,{kind:'observed',requestId:null},now)
  previous=await append(db,{...start,head:previous},after,change,now)
  if(previous)results.push(previous)
 }
 return results
}

export class TeamConfigurationRevisionService{
 readonly pool:Pool
 constructor(pool:Pool){this.pool=pool}
 private async tx<T>(work:(db:PoolClient)=>Promise<T>):Promise<T>{const db=await this.pool.connect();try{await db.query('begin isolation level repeatable read read only');const result=await work(db);await db.query('commit');return result}catch(error){await db.query('rollback').catch(()=>{});if(error instanceof WorkError)throw error;throw new WorkError('teloa/storage-unavailable','团队资源组合修订暂不可读取。')}finally{db.release()}}
 async current(actor:TeamConfigurationActor,input:unknown):Promise<{revision:TeamConfigurationRevision|null;matchesCurrent:boolean}>{
  const row=taskInput(input,['scope']);authorize(actor,row.scope)
  return this.tx(async db=>{const revision=await readTeamConfigurationHeadInTransaction(db,actor.ownerId,row.scope as string),snapshot=await readTeamConfigurationCompositionInTransaction(db,actor.ownerId,row.scope as string);return {revision,matchesCurrent:!!revision&&revision.snapshotHash===teamConfigurationHash(snapshot)}})
 }
 async get(actor:TeamConfigurationActor,input:unknown):Promise<TeamConfigurationRevision>{
  const row=taskInput(input,['scope','version']);authorize(actor,row.scope);if(!positive(row.version))throw new WorkError('teloa/invalid-input','需要有效的团队配置修订号。')
  return this.tx(db=>this.getInTransaction(db,actor,row))
 }
 /** 比较和后续恢复复用同一事务快照，不在各层分别读取“当前版本”。 */
 async getInTransaction(db:PoolClient,actor:TeamConfigurationActor,input:unknown):Promise<TeamConfigurationRevision>{
   const row=taskInput(input,['scope','version']);authorize(actor,row.scope);if(!positive(row.version))throw new WorkError('teloa/invalid-input','需要有效的团队配置修订号。')
   const latest=await readTeamConfigurationHeadInTransaction(db,actor.ownerId,row.scope as string);if(!latest||Number(row.version)>latest.version)throw new WorkError('teloa/not-found','团队配置修订不存在。')
   const saved=(await db.query(`select r.*,p.record_hash as previous_hash,${skillReferences} from teloa_team_configuration_revisions r
    left join teloa_team_configuration_revisions p on p.owner_id=r.owner_id and p.scope=r.scope and p.version=r.version-1
    where r.owner_id=$1 and r.scope=$2 and r.version=$3`,[actor.ownerId,row.scope,row.version])).rows[0]
   if(!saved)throw corrupt();const revision=stored(saved,actor.ownerId,row.scope as string)
   if(revision.parentHash!==saved.previous_hash)throw corrupt();return revision
 }
 async compare(actor:TeamConfigurationActor,input:unknown):Promise<TeamConfigurationComparison>{
  const row=taskInput(input,['scope','version']);authorize(actor,row.scope);if(!positive(row.version))throw new WorkError('teloa/invalid-input','需要有效的团队配置修订号。')
  return this.tx(db=>this.compareInTransaction(db,actor,row))
 }
 async compareInTransaction(db:PoolClient,actor:TeamConfigurationActor,input:unknown):Promise<TeamConfigurationComparison>{
  const row=taskInput(input,['scope','version']);authorize(actor,row.scope)
  const target=await this.getInTransaction(db,actor,row),current=await readTeamConfigurationCompositionInTransaction(db,actor.ownerId,target.scope),latest=await readTeamConfigurationHeadInTransaction(db,actor.ownerId,target.scope)
  const body={ownerId:actor.ownerId,scope:target.scope,target,current,currentRevisionHash:latest?.hash??null,matchesCurrentRevision:!!latest&&latest.snapshotHash===teamConfigurationHash(current),...compareTeamConfiguration(current,target.snapshot)}
  return readTeamConfigurationComparison({...body,comparisonHash:teamConfigurationHash(body)})
 }
 async history(actor:TeamConfigurationActor,input:unknown):Promise<TeamConfigurationHistory>{
  const row=taskInput(input,['scope','before','limit']);authorize(actor,row.scope)
  const limit=row.limit??20;if(!positive(limit)||limit>100||row.before!==undefined&&!positive(row.before))throw new WorkError('teloa/invalid-input','团队配置历史分页参数不正确。')
  return this.tx(async db=>{
   const latest=await readTeamConfigurationHeadInTransaction(db,actor.ownerId,row.scope as string)
   const rows=(await db.query(`select r.*,${skillReferences} from teloa_team_configuration_revisions r where owner_id=$1 and scope=$2 and ($3::int is null or version<$3) order by version desc limit $4`,[actor.ownerId,row.scope,row.before??null,limit+1])).rows
   const revisions=rows.map(saved=>stored(saved,actor.ownerId,row.scope as string))
   for(let index=1;index<revisions.length;index++)if(revisions[index-1]!.version!==revisions[index]!.version+1||revisions[index-1]!.parentHash!==revisions[index]!.hash)throw corrupt()
   if(revisions.length&&revisions.length<=limit&&revisions.at(-1)!.version!==1||!revisions.length&&latest&&(row.before??2)!==1)throw corrupt()
   const items=revisions.slice(0,limit).map(teamConfigurationSummary)
   return {items,nextBefore:revisions.length>limit?items.at(-1)!.version:null}
  })
 }
}
