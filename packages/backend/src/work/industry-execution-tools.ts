import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {createIndustryInstanceKit,industryBindingSpec,industryDetachedState,type IndustryInstanceKit,type IndustryInstanceManagement,industryPredicates,type IndustryInstanceListError,type IndustryInstanceStored} from './industry-instance-kit.ts'
import type {IndustryExecutionToolSource,IndustryExecutionToolSourceSnapshot} from './industry-execution-tool-source.ts'
import type {IndustryLoadService} from './industry-loads.ts'
import {initializeTeamConfigurationRevisions} from './team-configuration-revisions.ts'
import type {IndustryConnectionReadiness} from './role-industry-connection-readiness.ts'

export type IndustryExecutionToolBinding={adapterId:'security-action-http';tools:['security.endpoint.isolate'];definitionHash:string}
/** `drift` 只出现在读路径投影上：固定来源已变化时状态回落为初始态，已冻结的绑定仍保留供核对。 */
export type IndustryExecutionToolInstance={id:string;ownerId:string;loadId:string;itemInstanceId:string;itemLocalId:string;contentId:string;contentHash:string;itemVersion:string;scope:string;state:'needs_authorization'|'active'|'detached';revision:number;binding:IndustryExecutionToolBinding|null;createdAt:string;updatedAt:string;drift?:true}
export type IndustryExecutionToolPage={items:IndustryExecutionToolInstance[];errors?:IndustryInstanceListError[]}
export type IndustryExecutionToolReadiness={ready:(tool:string,signal:AbortSignal)=>Promise<{ready:true}|{ready:false;reason:string}>}
type Stored=IndustryExecutionToolInstance&{mappingDigest:string;bindingHash:string|null}&IndustryInstanceStored

const {hash,exact,same}=industryPredicates
const invalid=()=>new WorkError('teloa/invalid-input','行业执行工具请求格式不正确。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','行业执行工具实例记录损坏，已停止读取。')
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value)
const definitionHash=(value:IndustryExecutionToolSourceSnapshot)=>createHash('sha256').update(JSON.stringify([value.loadId.toLowerCase(),value.itemInstanceId.toLowerCase(),value.itemLocalId,value.contentId.toLowerCase(),value.contentHash,value.itemVersion,value.fileHash,value.definition])).digest('hex')
const binding=(value:IndustryExecutionToolSourceSnapshot):IndustryExecutionToolBinding=>({adapterId:value.definition.adapterId,tools:[...value.definition.tools],definitionHash:definitionHash(value)})

function readBinding(value:unknown):IndustryExecutionToolBinding{
 const row=exact(value,['adapterId','tools','definitionHash'],invalid)
 if(row.adapterId!=='security-action-http'||!Array.isArray(row.tools)||row.tools.length!==1||row.tools[0]!=='security.endpoint.isolate'||!hash(row.definitionHash))throw corrupt()
 return {adapterId:'security-action-http',tools:['security.endpoint.isolate'],definitionHash:row.definitionHash}
}

export async function initializeIndustryExecutionTools(pool:Pool):Promise<void>{
 await pool.query(`
  create table if not exists teloa_industry_execution_tool_instances(
   id uuid primary key,owner_id text not null,load_id uuid not null references teloa_industry_loads(id),item_instance_id uuid not null,item_local_id text not null,
   content_id uuid not null,content_hash text not null check(content_hash ~ '^[a-f0-9]{64}$'),item_version text not null,scope text not null,
   state text not null,revision integer not null,binding jsonb,binding_hash text,mapping_digest text not null check(mapping_digest ~ '^[a-f0-9]{64}$'),created_at timestamptz not null,updated_at timestamptz not null,
   unique(owner_id,load_id,item_instance_id)
  );
  alter table teloa_industry_execution_tool_instances add column if not exists binding jsonb;
  alter table teloa_industry_execution_tool_instances add column if not exists binding_hash text;
  alter table teloa_industry_execution_tool_instances drop constraint if exists teloa_industry_execution_tool_instances_state_check;
  alter table teloa_industry_execution_tool_instances drop constraint if exists teloa_industry_execution_tool_instances_revision_check;
  alter table teloa_industry_execution_tool_instances drop constraint if exists teloa_industry_execution_tool_instances_binding_check;
  alter table teloa_industry_execution_tool_instances add constraint teloa_industry_execution_tool_instances_state_check check(state in ('needs_authorization','active','detached'));
  alter table teloa_industry_execution_tool_instances add constraint teloa_industry_execution_tool_instances_revision_check check(revision>=1);
  alter table teloa_industry_execution_tool_instances add constraint teloa_industry_execution_tool_instances_binding_check check(
   (state='needs_authorization' and binding is null and binding_hash is null) or
   (state='active' and jsonb_typeof(binding)='object' and binding_hash ~ '^[a-f0-9]{64}$') or
   (state='detached' and ((binding is null and binding_hash is null) or (jsonb_typeof(binding)='object' and binding_hash ~ '^[a-f0-9]{64}$')))
  );
  create table if not exists teloa_industry_execution_tool_create_requests(
   owner_id text not null,request_id uuid not null,request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),instance_id uuid not null references teloa_industry_execution_tool_instances(id),primary key(owner_id,request_id)
  );
  create table if not exists teloa_industry_execution_tool_authorize_requests(
   owner_id text not null,request_id uuid not null,request_spec jsonb not null check(jsonb_typeof(request_spec)='object'),instance_id uuid not null references teloa_industry_execution_tool_instances(id),result_revision integer not null check(result_revision>=2),primary key(owner_id,request_id)
  );
 `)
 await initializeTeamConfigurationRevisions(pool)
}

export class IndustryExecutionToolService{
 private readonly source:Pick<IndustryExecutionToolSource,'read'>
 private readonly readiness:IndustryExecutionToolReadiness
 private readonly kit:IndustryInstanceKit<Stored,IndustryExecutionToolInstance,IndustryExecutionToolSourceSnapshot>
 constructor(pool:Pool,identity:{id:()=>string;now:()=>string},loads:Pick<IndustryLoadService,'get'|'getInTransaction'|'storedItemStatus'>,source:Pick<IndustryExecutionToolSource,'read'>,readiness:IndustryExecutionToolReadiness){
  this.source=source;this.readiness=readiness
  this.kit=createIndustryInstanceKit<Stored,IndustryExecutionToolInstance,IndustryExecutionToolSourceSnapshot>({
   kind:'execution-tool',table:'teloa_industry_execution_tool_instances',createRequests:'teloa_industry_execution_tool_create_requests',advanceRequests:'teloa_industry_execution_tool_authorize_requests',
   lockPrefix:'industry-execution-tool',advanceName:'authorize',initialState:'needs_authorization',states:['needs_authorization','active',industryDetachedState],
   messages:{forbidden:'行业执行工具实例不存在或不属于当前本人。',conflictCreate:'同一请求不能登记不同的行业执行工具。',notInstantiable:'目标不是可登记的行业执行工具。',conflictAdvance:'同一请求不能授权不同的行业执行工具状态。',versionConflict:'行业执行工具授权状态已变化，请刷新后重试。',drift:'执行工具固定来源已变化，停止使用当前授权。'},
   invalid,corrupt,
   ...industryBindingSpec<IndustryExecutionToolBinding,Stored>(readBinding),
   sameSource:(value,fixed)=>same(value.binding,binding(fixed)),
  },{pool,identity,loads,source})
 }

 async instantiate(ownerId:string,input:unknown,management?:IndustryInstanceManagement):Promise<IndustryExecutionToolInstance>{
  return this.kit.instantiate(ownerId,input,{columns:()=>({binding:null,binding_hash:null})},management)
 }

 async authorize(ownerId:string,input:unknown,signal:AbortSignal,management?:IndustryInstanceManagement):Promise<IndustryExecutionToolInstance>{
  return this.kit.advance<IndustryExecutionToolBinding,void>(ownerId,input,signal,{
   preview:async(db,current)=>binding(await this.source.read(db,current.ownerId,{loadId:current.loadId,itemInstanceId:current.itemInstanceId})),
   probe:async preview=>{
    for(const tool of preview.tools){signal.throwIfAborted();const result=await this.readiness.ready(tool,signal);if(!result.ready)throw new WorkError('teloa/dependency-unavailable','执行器尚未连接或未通过就绪核验：'+result.reason)}
   },
   write:async(db,context)=>{
    const fresh=binding(await this.source.read(db,context.ownerId,{loadId:context.current.loadId,itemInstanceId:context.current.itemInstanceId}))
    if(!same(fresh,context.preview))throw new WorkError('teloa/source-unavailable','执行工具固定来源在核验期间发生变化，请重新授权。')
    return (await db.query("update teloa_industry_execution_tool_instances set state='active',revision=revision+1,binding=$3,binding_hash=$4,updated_at=$5 where id=$1 and owner_id=$2 and state='needs_authorization' and revision=$6 returning *",[context.instanceId,context.ownerId,JSON.stringify(fresh),fresh.definitionHash,context.now(),context.expectedRevision])).rows[0]
   },
  },management)
 }

 /**
  * 业务动作展示及创建任务时核对已授权的工具。没有本项绑定时，可使用同业务独立采用的同一发行。
  */
 async activeBindingForItemInTransaction(db:PoolClient,ownerId:string,input:{loadId:string;itemInstanceId:string;tool:string}):Promise<IndustryExecutionToolBinding|null>{
  if(!uuid(input.loadId)||!uuid(input.itemInstanceId)||input.tool!=='security.endpoint.isolate')throw invalid()
  const requested=(await db.query(`select binding.*,l.scope requested_scope,
   coalesce(fixed."definitionSource"->>'contentId',l.content_id::text) requested_content_id,
   coalesce(fixed."definitionSource"->>'resourceId',i.local_id) requested_local_id,i.version requested_version
   from teloa_industry_loads l
   join teloa_industry_load_items i on i.load_id=l.id and i.kind='execution-tool' and i.status='pending-adapter'
   left join lateral jsonb_to_recordset(l.source_snapshot->'resources') fixed("localId" text,"definitionSource" jsonb) on fixed."localId"=i.local_id
   left join lateral (
    select x.* from teloa_industry_execution_tool_instances x
    join teloa_industry_loads source on source.owner_id=x.owner_id and source.scope=x.scope and source.id=x.load_id and source.status<>'unloaded'
    where x.owner_id=l.owner_id and x.scope=l.scope and x.item_instance_id=coalesce(i.carried_from,i.instance_id) and x.state='active'
   ) binding on true
   where l.owner_id=$1 and l.id=$2 and i.instance_id=$3 and l.status='active'`,[ownerId,input.loadId,input.itemInstanceId])).rows[0]
  if(!requested)return null
  const direct=requested.id!==null
  const row=direct?requested:await this.independentBinding(db,ownerId,{
   scope:requested.requested_scope,contentId:requested.requested_content_id,localId:requested.requested_local_id,version:requested.requested_version,
  })
  if(!row)return null
  const stored=this.kit.stored(row)
  const fixed=await this.source.read(db,ownerId,{loadId:stored.loadId,itemInstanceId:stored.itemInstanceId},false)
  if(fixed.itemLocalId!==stored.itemLocalId||fixed.itemVersion!==stored.itemVersion||fixed.contentId!==stored.contentId||fixed.contentHash!==stored.contentHash)throw corrupt()
  if(!direct&&!same((await this.source.read(db,ownerId,input,false)).definition,fixed.definition))return null
  if(!stored.binding||!same(stored.binding,binding(fixed))||!stored.binding.tools.includes(input.tool))return null
  return stored.binding
 }

 private async independentBinding(db:PoolClient,ownerId:string,input:{scope:string;contentId:string;localId:string;version:string}){
  const {rows}=await db.query(`
   select x.*
   from teloa_market_resource_sources expected
   join teloa_market_resource_sources selected using(owner_id,namespace,name,version)
   join teloa_industry_loads l on l.owner_id=selected.owner_id and l.content_id=selected.content_id and l.scope=$2 and l.status='active'
   join teloa_industry_load_items i on i.load_id=l.id and i.kind='execution-tool' and i.status='pending-adapter'
    and l.standalone_resource_id=i.local_id and i.local_id=selected.local_id and i.version=selected.version
   join teloa_industry_execution_tool_instances x on x.owner_id=l.owner_id and x.scope=l.scope and x.item_instance_id=coalesce(i.carried_from,i.instance_id)
   join teloa_industry_loads source on source.owner_id=x.owner_id and source.scope=x.scope and source.id=x.load_id and source.status<>'unloaded'
   where expected.owner_id=$1 and expected.content_id=$3 and expected.local_id=$4 and expected.version=$5 and x.state='active'
   order by x.id limit 2`,[ownerId,input.scope,input.contentId,input.localId,input.version])
  const [row,other]=rows
  if(other)throw new WorkError('teloa/conflict','此业务中有多个已授权的执行工具采用，请先核对目标发行。')
  return row
 }

 async readinessInTransaction(db:PoolClient,owner:string,itemInstanceId:string,scope:string,signal:AbortSignal):Promise<IndustryConnectionReadiness>{
  const active=await this.kit.activeSourceForItem(db,owner,itemInstanceId,scope)
  if(!active)return 'configuration'
  for(const tool of active.source.definition.tools)if(!(await this.readiness.ready(tool,signal)).ready)return 'unavailable'
  return 'ready'
 }
 async get(ownerId:string,input:unknown,management?:IndustryInstanceManagement):Promise<IndustryExecutionToolInstance>{return this.kit.get(ownerId,input,management)}
 async list(ownerId:string,input:unknown,management?:IndustryInstanceManagement):Promise<IndustryExecutionToolPage>{return this.kit.list(ownerId,input,management)}
}
