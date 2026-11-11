import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,industryUpdateCanonical,readBusinessSourceMappingDefinition,type BusinessRecordBaseline,type BusinessRecordBaselineList,type BusinessRecordBaselinePage,type BusinessRecordTarget,type BusinessSourceMappingDefinition,type BusinessSyncBaselinePlan} from '@teloa/contract'
import {prepareBusinessDefinition} from './business-definition-write.ts'
import {BusinessRuntimeGateError,lockBusinessRuntime} from './business-runtime.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'

type Mapping=BusinessSourceMappingDefinition
export const businessSyncMappings=(definitions:ReadonlyArray<{kind:string;definition:unknown}>):Mapping[]=>definitions.filter(d=>d.kind==='source-mapping').map(d=>readBusinessSourceMappingDefinition(d.definition))
export type BusinessSyncCursorState={cursor?:string;cursorBasis?:string;consecutiveFailures:number;backoffUntil?:string;lastOkAt?:string}
type Previous={definition:Mapping|null;progress:BusinessSyncCursorState|null}
type Baseline={generation:number;definition:Mapping|null;semantics:string|null;previous:Previous}
type Rule={definition_hash:string;enabled:boolean;revision:string|number}
type Change={before:Mapping|null;after:Mapping|null;baseline:Baseline|undefined;progress:BusinessSyncCursorState|null;rule:Rule|null}
export type PreparedBusinessSyncBaselines={preview:BusinessSyncBaselinePlan}
const writes=new WeakMap<PreparedBusinessSyncBaselines,{db:PoolClient;owner:string;scope:string;changes:Change[];tables:{cursors:boolean;rules:boolean}}>()
const hash=(v:unknown)=>createHash('sha256').update(industryUpdateCanonical(v)).digest('hex')
const corrupt=()=>new WorkError('teloa/storage-corrupt','数据源同步基线或历史进度不完整。')
const changed=()=>new BusinessRuntimeGateError('teloa/conflict','数据源同步基线已变化，本次拉取未写入。')
const external=(v:Mapping|undefined|null):v is Mapping=>!!v&&v.source.kind!=='role-result'
const definitionHash=(v:Mapping)=>prepareBusinessDefinition(v.domain,'source-mapping',v).definitionHash
const connection=(v:Mapping|null)=>v?hash(v.source.kind==='mcp-tool'?['mcp',v.source.serverName]:v.source.kind==='business-data-port'?['port',v.source.sourceId]:['role-result']):null
/** 标题、版本、调度和保留期不改变取数口径；游标推进和相对时间窗口也不修改声明。 */
export const businessSyncSemantics=(v:Mapping)=>hash({domain:v.domain,objectType:v.objectType,source:v.source,primaryKey:v.primaryKey,mapping:v.mapping,incrementalCursor:v.incrementalCursor??null,deletionSemantics:v.deletionSemantics,deletedAtPath:v.deletedAtPath??null})
export function businessSyncCursorBasis(mapping:Mapping):string|undefined{return mapping.incrementalCursor?createHash('sha256').update(JSON.stringify([mapping.source,mapping.incrementalCursor])).digest('hex').slice(0,32):undefined}
export function readBusinessSyncCursor(row:Record<string,unknown>):BusinessSyncCursorState{
 const failures=Number(row.consecutive_failures)
 if(!Number.isSafeInteger(failures)||failures<0||row.cursor!=null&&(typeof row.cursor!=='string'||row.cursor.length>1024)||row.cursor_basis!=null&&(typeof row.cursor_basis!=='string'||row.cursor_basis.length>256))throw corrupt()
 const date=(value:unknown)=>{if(value==null)return undefined;const d=value instanceof Date?value:new Date(String(value));if(!Number.isFinite(d.getTime()))throw corrupt();return d.toISOString()}
 const backoffUntil=date(row.backoff_until),lastOkAt=date(row.last_ok_at)
 return {...typeof row.cursor==='string'?{cursor:row.cursor}:{},...typeof row.cursor_basis==='string'?{cursorBasis:row.cursor_basis}:{},consecutiveFailures:failures,...backoffUntil?{backoffUntil}:{},...lastOkAt?{lastOkAt}:{}}
}
function readProgress(value:unknown):BusinessSyncCursorState|null{
 if(value===null)return null
 if(!value||typeof value!=='object'||Array.isArray(value))throw corrupt()
 const p=value as Record<string,unknown>,checked=readBusinessSyncCursor({cursor:p.cursor,cursor_basis:p.cursorBasis,consecutive_failures:p.consecutiveFailures,backoff_until:p.backoffUntil,last_ok_at:p.lastOkAt})
 if(hash(p)!==hash(checked))throw corrupt()
 return checked
}
function readBaseline(row:Record<string,unknown>,scope:string,mappingId:string):Baseline{
 try{
  const generation=Number(row.generation),definition=row.definition===null?null:readBusinessSourceMappingDefinition(row.definition),previous=row.previous_state as Previous
  if(!Number.isSafeInteger(generation)||generation<1||!previous||Object.keys(previous).length!==2)throw corrupt()
  const before=previous.definition===null?null:readBusinessSourceMappingDefinition(previous.definition),progress=readProgress(previous.progress)
  for(const value of [definition,before])if(value&&(value.domain!==scope||value.id!==mappingId||!external(value)))throw corrupt()
  if(row.semantics_hash!==(definition?businessSyncSemantics(definition):null)||row.previous_connection!==connection(before)||row.state_hash!==hash({generation,definition,previous:{definition:before,progress}}))throw corrupt()
  return {generation,definition,semantics:row.semantics_hash as string|null,previous:{definition:before,progress}}
 }catch{throw corrupt()}
}
/** 进度在切换时追加留档；不受最近 200 条运行日志的清理影响。 */
export async function initializeBusinessSyncBaselines(pool:Pool):Promise<void>{
 await pool.query(`create table if not exists teloa_business_sync_baselines(
 owner_id text not null,scope_id text not null,mapping_id text not null,generation bigint not null check(generation>0 and generation<=9007199254740991),
 definition jsonb,semantics_hash text,previous_state jsonb not null,previous_connection text,state_hash text not null,created_at timestamptz not null,
 primary key(owner_id,scope_id,mapping_id,generation));
 create index if not exists teloa_business_sync_baseline_connections on teloa_business_sync_baselines(owner_id,scope_id,mapping_id,previous_connection,generation desc);
 create index if not exists teloa_business_sync_baseline_directory on teloa_business_sync_baselines
  (owner_id,scope_id,(definition->>'objectType'),created_at desc,mapping_id desc,generation desc) where definition is not null;
 create table if not exists teloa_business_sync_baseline_objects(
 owner_id text not null,scope_id text not null,mapping_id text not null,generation bigint not null,object_type text not null,object_id text not null,
 primary key(owner_id,scope_id,mapping_id,generation,object_type,object_id),
 foreign key(owner_id,scope_id,mapping_id,generation) references teloa_business_sync_baselines(owner_id,scope_id,mapping_id,generation));
 create index if not exists teloa_business_sync_baseline_object_lookup on teloa_business_sync_baseline_objects(owner_id,scope_id,object_type,object_id,mapping_id,generation);`)
}
/** 只批量读取当前已采用映射的基线；退休映射只算历史，旧记录不按名称猜测归属。 */
export async function businessSyncCollectionBasis(db:PoolClient,owner:string,scope:string,mappings:Mapping[]){
 const active=mappings.filter(external).sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:0)
 const rows=active.length?(await db.query('select distinct on(mapping_id) * from teloa_business_sync_baselines where owner_id=$1 and scope_id=$2 and mapping_id=any($3::text[]) order by mapping_id,generation desc',[owner,scope,active.map(v=>v.id)])).rows:[]
 const heads=new Map(rows.map(row=>[row.mapping_id,readBaseline(row,scope,row.mapping_id)]))
 const current=active.flatMap(mapping=>{
  const head=heads.get(mapping.id)
  if(!head)return []
  if(head.semantics!==businessSyncSemantics(mapping))throw corrupt()
  return [{mappingId:mapping.id,generation:head.generation}]
 })
 return {current,basis:hash({current,semantics:active.map(mapping=>[mapping.id,businessSyncSemantics(mapping)])})}
}
export async function listBusinessSyncBaselines(
 db:PoolClient,owner:string,input:BusinessRecordBaselineList,currentBaselines:readonly BusinessRecordBaseline[],
):Promise<BusinessRecordBaselinePage>{
 const {scope,type,limit,cursor}=input,context=['teloa.record-baselines/v1',owner,scope,type]
 let position:[string,string,number]|undefined
 if(cursor!==undefined){
  try{
   const value:unknown=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'))
   if(!Array.isArray(value)||value.length!==7||JSON.stringify(value.slice(0,4))!==JSON.stringify(context))throw Error()
   const [at,id,generation]=value.slice(4)
   if(typeof at!=='string'||new Date(at).toISOString()!==at||typeof id!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(id)||
    typeof generation!=='number'||!Number.isSafeInteger(generation)||generation<1)throw Error()
   position=[at,id,generation]
  }catch{throw new WorkError('teloa/invalid-input','同步基线分页与当前业务或记录类型不一致。')}
 }
 const rows=(await db.query(`select * from teloa_business_sync_baselines
  where owner_id=$1 and scope_id=$2 and definition is not null and definition->>'objectType'=$3
  ${position?'and (created_at,mapping_id,generation)<($5::timestamptz,$6::text,$7::bigint)':''}
  order by created_at desc,mapping_id desc,generation desc limit $4`,[owner,scope,type,limit+1,...position??[]])).rows
 const active=new Map(currentBaselines.map(row=>[row.mappingId,row.generation]))
 const items=rows.slice(0,limit).map(row=>{
  const mappingId=String(row.mapping_id),{generation,definition}=readBaseline(row,scope,mappingId)
  if(!definition||definition.objectType!==type||definition.source.kind==='role-result'||!(row.created_at instanceof Date))throw corrupt()
  const source=definition.source.kind==='mcp-tool'?definition.source.serverName+'/'+definition.source.tool:definition.source.sourceId
  return {mappingId,generation,title:definition.title,source,createdAt:row.created_at.toISOString(),current:active.get(mappingId)===generation}
 })
 const last=items.at(-1)
 return {scope,type,items,...last&&rows.length>limit?{nextCursor:Buffer.from(JSON.stringify([...context,last.createdAt,last.mappingId,last.generation])).toString('base64url')}:{}}
}
export async function businessRecordBaselineHash(db:PoolClient,owner:string,target:BusinessRecordTarget,baseline:BusinessRecordBaseline):Promise<string>{
 const row=(await db.query('select * from teloa_business_sync_baselines where owner_id=$1 and scope_id=$2 and mapping_id=$3 and generation=$4',
  [owner,target.scope,baseline.mappingId,baseline.generation])).rows[0]
 if(!row||readBaseline(row,target.scope,baseline.mappingId).definition?.objectType!==target.type)
  throw new WorkError('teloa/not-found','当前记录类型没有所选同步基线。')
 return row.state_hash as string
}
async function current(db:PoolClient,owner:string,scope:string,mappingId:string):Promise<Baseline|undefined>{
 const row=(await db.query('select * from teloa_business_sync_baselines where owner_id=$1 and scope_id=$2 and mapping_id=$3 order by generation desc limit 1',[owner,scope,mappingId])).rows[0]
 return row?readBaseline(row,scope,mappingId):undefined
}
async function append(db:PoolClient,owner:string,scope:string,mappingId:string,generation:number,definition:Mapping|null,previous:Previous,now:string):Promise<void>{
 if(!Number.isSafeInteger(generation)||generation<1)throw changed()
 await db.query('insert into teloa_business_sync_baselines(owner_id,scope_id,mapping_id,generation,definition,semantics_hash,previous_state,previous_connection,state_hash,created_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[owner,scope,mappingId,generation,definition===null?null:JSON.stringify(definition),definition?businessSyncSemantics(definition):null,JSON.stringify(previous),connection(previous.definition),hash({generation,definition,previous}),now])
}
/** 只读预览可批量读取；确认持配置独占锁后再锁运行状态，期间同步提交和启停均不能穿过。 */
export async function prepareBusinessSyncBaselines(db:PoolClient,owner:string,scope:string,before:Mapping[],after:Mapping[],write=false):Promise<PreparedBusinessSyncBaselines>{
 const left=new Map(before.map(v=>[v.id,v])),right=new Map(after.map(v=>[v.id,v]))
 const ids=[...new Set([...left.keys(),...right.keys()])].filter(id=>(external(left.get(id))||external(right.get(id)))&&hash(left.get(id)??null)!==hash(right.get(id)??null)).sort()
 if(write&&ids.length){await lockBusinessConfiguration(db,owner,scope);await lockBusinessRuntime(db,owner,scope,'exclusive')}
 const tables=ids.length?(await db.query("select to_regclass('teloa_business_sync_cursors') is not null as cursors,to_regclass('teloa_business_sync_rules') is not null as rules")).rows[0] as {cursors:boolean;rules:boolean}:{cursors:false,rules:false}
 const params=[owner,scope,ids],heads=new Map<string,Baseline>(),progress=new Map<string,BusinessSyncCursorState>(),rules=new Map<string,Rule>(),counts=new Map<string,number>()
 if(ids.length){
  for(const row of (await db.query('select distinct on(mapping_id) * from teloa_business_sync_baselines where owner_id=$1 and scope_id=$2 and mapping_id=any($3::text[]) order by mapping_id,generation desc',params)).rows)heads.set(row.mapping_id,readBaseline(row,scope,row.mapping_id))
  if(tables.cursors)for(const row of (await db.query('select * from teloa_business_sync_cursors where owner_id=$1 and scope_id=$2 and mapping_id=any($3::text[])',params)).rows)progress.set(row.mapping_id,readBusinessSyncCursor(row))
  if(tables.rules)for(const row of (await db.query('select mapping_id,definition_hash,enabled,revision from teloa_business_sync_rules where owner_id=$1 and scope_id=$2 and mapping_id=any($3::text[])',params)).rows){
   if(typeof row.definition_hash!=='string'||!/^[a-f0-9]{64}$/.test(row.definition_hash)||typeof row.enabled!=='boolean'||!Number.isSafeInteger(Number(row.revision))||Number(row.revision)<1)throw corrupt()
   rules.set(row.mapping_id,{definition_hash:row.definition_hash,enabled:row.enabled,revision:String(row.revision)})
  }
  for(const row of (await db.query('select mapping_id,count(distinct (object_type,object_id))::text as count from teloa_business_sync_baseline_objects where owner_id=$1 and scope_id=$2 and mapping_id=any($3::text[]) group by mapping_id',params)).rows){const count=Number(row.count);if(!Number.isSafeInteger(count)||count<0)throw corrupt();counts.set(row.mapping_id,count)}
 }
 const changes:Change[]=ids.map(id=>({before:external(left.get(id))?left.get(id)!:null,after:external(right.get(id))?right.get(id)!:null,baseline:heads.get(id),progress:progress.get(id)??null,rule:rules.get(id)??null}))
 const rows:BusinessSyncBaselinePlan['changes']=changes.map((change,i)=>{
  const {before,after,baseline,progress,rule}=change,generation=baseline?.generation??0
  if(!before&&!baseline&&progress)throw changed()
  if(baseline&&baseline.semantics!==(before?businessSyncSemantics(before):null))throw changed()
  const action=!after?'retire':before&&businessSyncSemantics(before)===businessSyncSemantics(after)?'retain':!before&&!baseline&&!progress?'create':'restart'
  return {mappingId:ids[i]!,action,generation,nextGeneration:action==='retain'?generation:generation+1,observedRecords:counts.get(ids[i]!)??0,hasCursor:progress?.cursor!==undefined,automatic:'pause',ruleRevision:Number(rule?.revision??0)}
 })
 const result:PreparedBusinessSyncBaselines={preview:{hash:hash({changes:changes.map(c=>({...c,baseline:c.baseline??null})),rows}),changes:rows}}
 if(write)writes.set(result,{db,owner,scope,changes,tables})
 return result
}
export async function applyBusinessSyncBaselines(db:PoolClient,owner:string,scope:string,prepared:PreparedBusinessSyncBaselines,now:string):Promise<void>{
 const fixed=writes.get(prepared)
 if(!fixed||fixed.db!==db||fixed.owner!==owner||fixed.scope!==scope)throw new WorkError('teloa/forbidden','同步基线切换需要同一事务中的准备结果。')
 writes.delete(prepared)
 for(let i=0;i<fixed.changes.length;i++){
  const change=fixed.changes[i]!,row=prepared.preview.changes[i]!
  if(row.action!=='retain'){
   await append(db,owner,scope,row.mappingId,row.nextGeneration,change.after,{definition:change.before,progress:change.progress},now)
   if(fixed.tables.cursors)await db.query('delete from teloa_business_sync_cursors where owner_id=$1 and scope_id=$2 and mapping_id=$3',[owner,scope,row.mappingId])
  }
  if(fixed.tables.rules){
   if(row.ruleRevision>=Number.MAX_SAFE_INTEGER)throw changed()
   const definition=change.after??change.before!
   // 不沿历史定义摘要重新匹配旧 enabled=true；移除和重新采用都产生新的暂停修订。
   await db.query(`insert into teloa_business_sync_rules(owner_id,scope_id,mapping_id,definition_hash,enabled,revision,updated_at) values($1,$2,$3,$4,false,$5,$6)
    on conflict(owner_id,scope_id,mapping_id) do update set definition_hash=excluded.definition_hash,enabled=false,revision=excluded.revision,
     updated_at=greatest(teloa_business_sync_rules.updated_at,excluded.updated_at),
     paused_at=case when teloa_business_sync_rules.enabled then greatest(teloa_business_sync_rules.updated_at,excluded.updated_at)
      else teloa_business_sync_rules.paused_at end`,[owner,scope,row.mappingId,definitionHash(definition),row.ruleRevision+1,now])
  }
 }
}
/** 旧映射首次接入只登记基线；原游标仍须通过既有口径校验，旧行不自动进入缺席比较。 */
export async function ensureBusinessSyncBaseline(db:PoolClient,owner:string,scope:string,mapping:Mapping,now:string):Promise<number>{
 const found=await current(db,owner,scope,mapping.id)
 if(found){if(found.semantics!==businessSyncSemantics(mapping))throw changed();return found.generation}
 await append(db,owner,scope,mapping.id,1,mapping,{definition:null,progress:null},now)
 return 1
}
export async function assertBusinessSyncBaseline(db:PoolClient,owner:string,scope:string,mapping:Mapping,generation:number):Promise<void>{
 const found=await current(db,owner,scope,mapping.id)
 if(!found||found.generation!==generation||found.semantics!==businessSyncSemantics(mapping))throw changed()
}
/** 切换查询或回滚也不能丢掉旧账号证据；相同连接须继续证明同一身份，不能靠清游标换账号。 */
export async function businessSyncPreviousAuthority(db:PoolClient,owner:string,scope:string,mapping:Mapping):Promise<BusinessSyncCursorState|undefined>{
 const row=(await db.query(`select * from teloa_business_sync_baselines where owner_id=$1 and scope_id=$2 and mapping_id=$3 and previous_connection=$4
  and previous_state->'progress'->>'lastOkAt' is not null order by generation desc limit 1`,[owner,scope,mapping.id,connection(mapping)])).rows[0]
 return row?readBaseline(row,scope,mapping.id).previous.progress??undefined:undefined
}
