import {isDeepStrictEqual} from 'node:util'
import {createHash,randomUUID} from 'node:crypto'
import type {BusinessWorkEventFacts,BusinessWorkEventProducers} from './business-work-event-source.ts'
import type {BusinessWorkSourceRef,BusinessSyncRecovery} from '@teloa/contract'
import type {Pool,PoolClient} from 'pg'
import {beginTeamDataWork,finishTeamDataWork,initializeTeamDataWork,teamAcceptingDataWork} from './team-data-work.ts'
import {assertTeamExistingWork,assertTeamNewWork} from './team-work-lifecycle.ts'
import {
 WorkError,businessScopeKeyRule,isBusinessScopeKey,isRecord,evaluateJsonPath,usesBusinessTaskResultContext,nextBusinessSyncOccurrence,readBusinessSyncRun,
 businessDashboardLimits,businessSourceMappingLimits,businessSyncTriggers,businessRecordValueLimits,
 businessObjectTypeV2LegacyShape,
 type BusinessObjectTypeDefinition,type BusinessSourceMappingDefinition,type BusinessSyncRun,type BusinessSyncStatus,type WorkErrorCode,
} from '@teloa/contract'
import {businessObjectSnapshotHash,readBusinessObjectSnapshot,type BusinessObjectSnapshot} from './business-data.ts'
import type {BusinessDefinitionSourceReader} from './business-definition-source.ts'
import type {BusinessWarehouseService} from './business-warehouse.ts'
import {BusinessRuntimeGateError,assertScheduledSync,scheduledSyncAllowed,invokeScheduledSync,lockBusinessRuntime,businessRuntimeStateInTransaction} from './business-runtime.ts'
import {BusinessSyncRuleService} from './business-sync-rules.ts'
import {businessSyncRecoveryFor,readBusinessSyncRecoveries} from './business-sync-recovery.ts'
import {initializeBusinessSyncBaselines,ensureBusinessSyncBaseline,assertBusinessSyncBaseline,businessSyncPreviousAuthority,businessSyncCursorBasis as cursorBasis,readBusinessSyncCursor as cursorOf,type BusinessSyncCursorState as CursorState} from './business-sync-baseline.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {assertBusinessRecordFieldValue} from './business-record-values.ts'
import {markBusinessDataChanged} from './business-data.ts'
import type {BusinessObjectReference} from '@teloa/contract'
import type {BusinessSyncFetchPage} from './business-sync-sources.ts'
import type {BusinessSyncSourceResolver,BusinessSyncSourcePort} from './business-sync-sources.ts'
import {objectTimestamp,objectCursorBasis,trustedObjectTimestamp,sameObjectContent,objectCursorConflict,type ObjectTimestamp} from './business-sync-object-cursor.ts'
import {businessSyncSourceIdentity as sourceIdentity,initializeBusinessMappingMigrations,mappingReplacementProof,storedMappingMigrationKeys,prepareMappingObjectMigration,applyMappingObjectMigration,type PreparedMappingObjectMigration} from './business-sync-mapping-migration.ts'

export type {BusinessSyncRun,BusinessSyncStatus} from '@teloa/contract'
export type BusinessSyncActor={ownerId:string;scopeIds:string[]}
export type BusinessSyncTrigger='schedule'|'manual'|'tool'
/** 宿主在本次写事务内核验的执行身份，绝不从模型参数接收。 */
export type BusinessTaskResultMapping={mapping:BusinessSourceMappingDefinition;objectType:BusinessObjectTypeDefinition;definitionHash:string;objectTypeDefinitionHash:string}
export type BusinessTaskResultExecution={runId:string;taskId:string;sessionId:string;roleId:string;createdAt:string;reference:BusinessObjectReference;resultMappings?:BusinessTaskResultMapping[]}

type MappedSnapshot=Omit<BusinessObjectSnapshot,'snapshotHash'|'version'>
type Snapshot=Omit<BusinessObjectSnapshot,'snapshotHash'>
type ResolvedMapping=BusinessTaskResultMapping
type Outcome={fetched:number;upserted:number;tombstoned:number;nextCursor?:string}
type Fetched={key:string;entries:Array<{item:unknown;capturedAt:string}>;cursor?:string;basis?:string;withCurrent?:BusinessSyncSourcePort['withCurrent']}

const text=(value:unknown,max:number):value is string=>typeof value==='string'&&!!value.trim()&&value===value.trim()&&value.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(value)
const localId=/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/
const safeId=/^[\p{L}\p{N}][\p{L}\p{N}._:@/+ -]{0,199}$/u
const epoch='1970-01-01T00:00:00.000Z'
function nextSyncAt(schedule:BusinessSourceMappingDefinition['schedule'],state?:CursorState,recovery?:BusinessSyncRecovery){
 const last=state?.lastOkAt??epoch
 return nextBusinessSyncOccurrence(schedule,recovery&&recovery.resumedAt>last?recovery.resumedAt:last)
}
/** 单次同步最多翻这么多页：防来源分页不收敛（游标每页都变却永不结束）让一次同步无限跑下去；取 1000 是因为每页 ≤100 条，1000 页即单次至多 10 万条，已远超一个映射的正常增量，再多应改增量水位。 */
const maxPages=1000
/** 每个映射只留最近这么多条同步记录：简报与契约没有给同步记录的保留参数，按条数封顶。 */
const runsPerMapping=200
/** 退避：第 n 次连续失败等 60 秒·2^(n-1)，上限 1 小时。 */
const backoffBaseMs=60_000,backoffMaxMs=3_600_000
const invalidInput=(message:string)=>new WorkError('teloa/invalid-input',message)
const forbidden=()=>new WorkError('teloa/forbidden','当前主体未获准读取此业务范围。')
const unavailable=(message:string)=>new WorkError('teloa/source-unavailable',message)
const corrupt=(message:string)=>new WorkError('teloa/storage-corrupt',message)
const iso=(value:unknown):string|undefined=>value instanceof Date?value.toISOString():value===null||value===undefined?undefined:new Date(String(value)).toISOString()

/** 控制字符换空格、去首尾空白、按上限截断；截断后再去一次尾部空白，保证过得了快照读取器的 trim 判据。 */
function clean(value:string,max:number):string{return value.replace(/[\x00-\x1f\x7f]/g,' ').trim().slice(0,max).trim()}
/** 源里取出的值变成字段文本：数值、布尔 String()，对象与数组 JSON；null / 缺失 / 空白视为没有。 */
function valueText(value:unknown,max:number):string|undefined{
 if(value===undefined||value===null)return undefined
 const raw=typeof value==='object'?JSON.stringify(value):String(value)
 const cleaned=clean(raw,max)
 return cleaned||undefined
}
/** 员工成果是本人可复核的正文：只验证完整原值，不能沿外部同步的清洗路径静默截断或抹掉换行。 */
function roleResultText(value:unknown,field:string,max:number):string|undefined{
 if(value===undefined||value===null)return undefined
 const raw=typeof value==='object'?JSON.stringify(value):String(value)
 if(raw.length>max)throw new WorkError('teloa/invalid-input','成果字段「'+field+'」长度为 '+raw.length+'，最多 '+max+'（按 UTF-16 代码单元计）；未写入，请精简该字段，完整报告可保存在工作成果中。',{reason:'field-value-too-long',field,actualLength:raw.length,maxLength:max,lengthUnit:'utf16-code-units'})
 if(raw!==raw.trim()||/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(raw))throw new WorkError('teloa/invalid-input','成果字段「'+field+'」不能包含首尾空白或不允许的控制字符；内部换行和制表符可保留，未写入。',{reason:'field-value-format',field})
 return raw||undefined
}
function sourceLabel(mapping:BusinessSourceMappingDefinition):string{
 const source=mapping.source
 return clean(source.kind==='business-data-port'?source.sourceId:source.kind==='mcp-tool'?source.serverName+'/'+source.tool:'role-result',120)
}
/**
 * 纯函数：一条原始条目 → 快照（不含 version/hash）。字段取值全部转文本（数值 42 → "42"，对象与数组取 JSON）；
 * 快照 `fields[].label` 取对象类型字段的 `from`（台账与改写器都按它匹配）。缺主键 → 跳过；observedAt 缺省 capturedAt，
 * 晚于 capturedAt 的钳到 capturedAt（快照读取器要求 receivedAt ≥ observedAt）。必填字段缺任一即 quality 'missing'。
 */
export function mapSourceItem(mapping:BusinessSourceMappingDefinition,objectType:BusinessObjectTypeDefinition,item:unknown,capturedAt:string):{snapshot:MappedSnapshot;deleted:boolean}|{skipped:'missing-primary-key'|'not-object'}{
 if(!isRecord(item))return {skipped:'not-object'}
 const values=new Map<string,string>()
 for(const {path,field} of mapping.mapping){
  const input=evaluateJsonPath(item,path),limit=field==='title'?businessRecordValueLimits.title:field==='summary'?businessRecordValueLimits.summary:businessRecordValueLimits.field
  const value=mapping.source.kind==='role-result'?roleResultText(input,field,objectType.fields.some(declaration=>declaration.name===field)?Math.min(limit,businessRecordValueLimits.field):limit):valueText(input,field==='summary'?4000:2000)
  if(value!==undefined)values.set(field,value)
 }
 const keys=mapping.primaryKey.map(key=>values.get(key))
 if(keys.some(key=>key===undefined))return {skipped:'missing-primary-key'}
 const parts=keys as string[]
 const id=parts.length===1&&safeId.test(parts[0]!)?parts[0]!:createHash('sha256').update(parts.join('\u001f')).digest('hex').slice(0,32)
 const labels=new Set<string>(),fields:Array<{label:string;value:string}>=[]
 for(const field of objectType.fields){
  const value=values.get(field.name)
  if(value===undefined||labels.has(field.from))continue
  labels.add(field.from);fields.push({label:field.from,value})
 }
 const observed=values.get('observedAt'),parsed=observed===undefined?Number.NaN:Date.parse(observed)
 const observedAt=Number.isFinite(parsed)&&new Date(parsed).toISOString()<capturedAt?new Date(parsed).toISOString():capturedAt
 const deletedValue=mapping.deletionSemantics==='tombstone'&&mapping.deletedAtPath!==undefined?evaluateJsonPath(item,mapping.deletedAtPath):undefined
 return {
  snapshot:{
   scope:mapping.domain,type:objectType.id,id,
   title:(mapping.source.kind==='role-result'?roleResultText(values.get('title')??parts.join(' · '),'title',businessRecordValueLimits.title):clean(values.get('title')??parts.join(' · '),240))||id,
   source:sourceLabel(mapping),observedAt,receivedAt:capturedAt,
   quality:objectType.fields.every(field=>!field.required||values.has(field.name))?'complete':'missing',
   summary:values.get('summary')??'',fields,
  },
  deleted:deletedValue!==undefined&&deletedValue!==null&&deletedValue!==''&&deletedValue!==false,
 }
}

/** 来源记录身份、同步记录与游标；追加写，同步记录不改写。 */
export async function initializeBusinessSync(pool:Pool):Promise<void>{
 await initializeTeamDataWork(pool)
 await pool.query(`create table if not exists teloa_business_sync_object_ids (
   owner_id text not null,scope_id text not null,object_type text not null,source_key text not null,external_key text not null,object_id text not null,source_id text,
   primary key(owner_id,scope_id,object_type,source_key,external_key),
   unique(owner_id,scope_id,object_type,object_id)
 )`)
 // 旧试点身份未固定实际来源时保持不可读；下次受管同步核验后补上，不猜来源。
 await pool.query('alter table teloa_business_sync_object_ids add column if not exists source_id text')
 // 旧行保持 NULL：只有同事务核验的来源时间与快照头才能建立对象级基线。
 await pool.query('alter table teloa_business_sync_object_ids add column if not exists source_cursor text, add column if not exists source_cursor_basis text')
 await pool.query(`create table if not exists teloa_business_sync_runs (
   owner_id text not null, scope_id text not null, mapping_id text not null, run_id uuid not null,
   trigger text not null check(trigger in ('schedule','manual','tool')),
   started_at timestamptz not null, finished_at timestamptz not null,
   status text not null check(status in ('ok','failed','throttled')),
   fetched integer not null check(fetched>=0), upserted integer not null check(upserted>=0), tombstoned integer not null check(tombstoned>=0),
   duration_ms integer not null check(duration_ms>=0), error_code text, error_reason text, next_cursor text, throttled boolean not null,
   primary key(owner_id,scope_id,mapping_id,run_id)
 )`)
 await pool.query('create index if not exists teloa_business_sync_runs_recent on teloa_business_sync_runs(owner_id,scope_id,mapping_id,started_at desc)')
 await pool.query('alter table teloa_business_sync_runs add column if not exists baseline_generation bigint')
 await pool.query(`create table if not exists teloa_business_sync_cursors (
   owner_id text not null, scope_id text not null, mapping_id text not null, cursor text,
   consecutive_failures integer not null default 0 check(consecutive_failures>=0), backoff_until timestamptz, last_ok_at timestamptz, updated_at timestamptz not null,
   primary key(owner_id,scope_id,mapping_id)
 )`)
 // 水位口径：算出水位时的来源与 incrementalCursor 摘要（见 `cursorBasis`）。旧行没有这一列即视为口径不明，下次从头拉一次。
 await pool.query('alter table teloa_business_sync_cursors add column if not exists cursor_basis text')
 await pool.query(`create table if not exists teloa_business_task_result_receipts(
  owner_id text not null,run_id uuid not null,mapping_id text not null,request_hash text not null,result jsonb not null,execution jsonb not null,
  primary key(owner_id,run_id,mapping_id));
 create table if not exists teloa_business_task_result_heads(
  owner_id text not null,scope_id text not null,mapping_id text not null,object_type text not null,object_id text not null,
  source_version integer not null,run_id uuid not null,run_created_at timestamptz not null,
  primary key(owner_id,scope_id,mapping_id,object_type,object_id));
 create table if not exists teloa_business_task_result_references(
  owner_id text not null,scope_id text not null,run_id uuid not null,mapping_id text not null,object_type text not null,object_id text not null,object_version integer not null,
  primary key(owner_id,run_id,mapping_id,object_type,object_id,object_version),
  foreign key(owner_id,run_id,mapping_id) references teloa_business_task_result_receipts(owner_id,run_id,mapping_id),
  foreign key(owner_id,scope_id,object_type,object_id,object_version) references teloa_business_object_snapshots(owner_id,scope_id,object_type,object_id,object_version));`)
 await initializeBusinessMappingMigrations(pool)
 await initializeBusinessSyncBaselines(pool)
}

function actorOf(actor:BusinessSyncActor):void{
 if(!text(actor?.ownerId,128)||!Array.isArray(actor.scopeIds)||new Set(actor.scopeIds).size!==actor.scopeIds.length||actor.scopeIds.some(scope=>!text(scope,120)))throw new WorkError('teloa/forbidden','需要有效的同步主体。')
}
function exactInput(value:unknown,required:readonly string[],optional:readonly string[]=[]):Record<string,unknown>{
 if(!isRecord(value)||required.some(key=>!(key in value))||Object.keys(value).some(key=>!required.includes(key)&&!optional.includes(key)))throw invalidInput('业务同步参数不正确。')
 return value
}
function scopeOf(actor:BusinessSyncActor,scope:unknown):string{
 if(!isBusinessScopeKey(scope)||scope==='general')throw invalidInput('需要明确的业务数据范围：'+businessScopeKeyRule+'，general 一律拒绝。')
 if(!actor.scopeIds.includes(scope))throw forbidden()
 return scope
}
function mappingIdOf(value:unknown):string{
 if(typeof value!=='string'||!localId.test(value))throw invalidInput('数据源映射标识不合法。')
 return value
}
function failureOf(error:unknown):{code:WorkErrorCode;reason:string}{
 if(error instanceof WorkError){
  // 旧读取器的 source-invalid 不扩散：同步记录只落八个正式码与既有 source-conflict。
  if(error.code==='teloa/source-invalid')return {code:'teloa/source-unavailable',reason:'数据源返回了不符合约定的数据；未写入。'}
  return {code:error.code,reason:clean(error.message,2000)||'同步失败。'}
 }
 return {code:'teloa/dependency-unavailable',reason:'同步暂时失败，请稍后再试。'}
}
/** 增量水位比较：timestamp 按时刻、sequence 按整数（长度优先，免大数失真）。取不出、不可比或超长的值不推进水位（多拉不丢）。 */
function watermark(kind:'timestamp'|'sequence',current:string|undefined,value:unknown):string|undefined{
 if(typeof value!=='string'&&typeof value!=='number')return current
 const candidate=String(value)
 if(!text(candidate,512))return current
 if(kind==='timestamp'){
  if(!Number.isFinite(Date.parse(candidate)))return current
  return current===undefined||!Number.isFinite(Date.parse(current))||Date.parse(candidate)>Date.parse(current)?candidate:current
 }
 if(!/^\d+$/.test(candidate))return current
 const a=candidate.replace(/^0+(?=\d)/,''),b=current?.replace(/^0+(?=\d)/,'')
 return b===undefined||!/^\d+$/.test(b)||a.length>b.length||(a.length===b.length&&a>b)?candidate:current
}

/**
 * 业务数据同步器（规格 §4.1）：按数据源映射把来源条目落到唯一真源快照表（追加版本、tombstone 版本），
 * 并写同步记录与游标。同一映射同时只跑一次（advisory 锁：同步用会话级、成果写入用事务级，取不到即 throttled / conflict，不排队）；
 * 失败只记录与退避，不推进游标——快照表本就追加，上一次成功的快照原样留着。
 */
export class BusinessSyncService{
 readonly rules:BusinessSyncRuleService
 private readonly pool:Pool
 private readonly identity:{id:()=>string;now:()=>string}
 private readonly definitions:Pick<BusinessDefinitionSourceReader,'forScope'>&Partial<Pick<BusinessDefinitionSourceReader,'forScopeVersioned'>>
 private readonly warehouse:BusinessWarehouseService
 private readonly events:(Pick<BusinessWorkEventProducers,'sync'>&Partial<Pick<BusinessWorkEventProducers,'object'>>)|undefined
 private readonly resolve:BusinessSyncSourceResolver
 constructor(pool:Pool,identity:{id:()=>string;now:()=>string},definitions:Pick<BusinessDefinitionSourceReader,'forScope'>&Partial<Pick<BusinessDefinitionSourceReader,'forScopeVersioned'>>,warehouse:BusinessWarehouseService,resolve:BusinessSyncSourceResolver,events?:Pick<BusinessWorkEventProducers,'sync'>&Partial<Pick<BusinessWorkEventProducers,'object'>>){
  this.pool=pool;this.identity=identity;this.definitions=definitions;this.warehouse=warehouse;this.resolve=resolve;this.events=events
  this.rules=new BusinessSyncRuleService(pool,identity,async(db,owner,scope,mappingId)=>{
   const known=(await db.query('select 1 from teloa_business_scopes where owner_id=$1 and scope=$2',[owner,scope])).rowCount
   if(!known)return undefined
   const runtime=await businessRuntimeStateInTransaction(db,owner,scope)
   const mapping=(await this.scopeMappings(db,owner,scope)).find(row=>row.mapping.id===mappingId)
   return mapping&&mapping.mapping.source.kind!=='role-result'?{definitionHash:mapping.definitionHash,managed:runtime.managed}:undefined
  })
 }

 /** 事件观察与执行复核复用真实映射、同事务同步收据；不把一次失败或空轮次当成功变更。 */
 async workEventSourceInTransaction(db:PoolClient,owner:string,source:Extract<BusinessWorkSourceRef,{kind:'business-sync'}>,version?:string):Promise<BusinessWorkEventFacts>{
  const scope=scopeOf({ownerId:owner,scopeIds:[source.scope]},source.scope)
  await lockBusinessConfiguration(db,owner,scope,'shared')
  const rows=(await this.scopeMappings(db,owner,scope)).filter(row=>row.mapping.id===source.mappingId)
  if(rows.length!==1)throw unavailable('业务事件映射不存在或来源不唯一。')
  const resolved=rows[0]!,bundles=this.definitions.forScopeVersioned?await this.definitions.forScopeVersioned(db,owner,scope):await this.definitions.forScope(db,owner,scope)
  const origins=bundles.filter(bundle=>bundle.mappings.some(row=>row.definition.id===source.mappingId)).map(bundle=>bundle.origin)
  if(origins.length!==1)throw unavailable('业务事件映射配置不唯一。')
  const definition={mappingHash:resolved.definitionHash,objectTypeHash:resolved.objectTypeDefinitionHash,configuration:origins[0]!}
  const latest=(await db.query("select * from teloa_business_sync_runs where owner_id=$1 and scope_id=$2 and mapping_id=$3 and status='ok' and upserted+tombstoned>0 order by started_at desc,run_id desc limit 2",[owner,scope,source.mappingId])).rows
  if(latest[1]&&latest[0].started_at.getTime()===latest[1].started_at.getTime())throw unavailable('业务事件同步版本顺序不唯一。')
  const row=latest[0]
  if(!row){if(version!==undefined)throw unavailable('业务事件尚无成功变更收据。');return {sourceVersion:resolved.definitionHash,basisHash:resolved.definitionHash,active:true,data:definition}}
  const run=runOf(row,scope)
  if(version!==undefined&&run.id!==version)throw new WorkError('teloa/version-conflict','业务同步已经有更新结果。')
  const execution=(await db.query('select execution from teloa_business_task_result_receipts where owner_id=$1 and run_id=$2 and mapping_id=$3',[owner,run.id,source.mappingId])).rows[0]?.execution
  if(execution&&(execution.runId!==run.id||typeof execution.taskId!=='string'))throw corrupt('业务成果同步原始收据损坏。')
  const data={...definition,run},basisHash=createHash('sha256').update(JSON.stringify(data)).digest('hex')
  return {sourceVersion:run.id,basisHash,active:true,data,...(execution?{originRunId:run.id}:{})}
 }

 /**
 * 已核对同步归属对象的事件事实：只认 `teloa_business_sync_object_ids` 登记、由同一来源写入的固定快照；
 * 与本地记录读口同一判据——版本不得越过当前头、连续历史完整、中间无实质变更、摘要逐版核对。本地记录头存在的对象不走这里。
 */
 async objectEventSourceInTransaction(db:PoolClient,owner:string,source:Extract<BusinessWorkSourceRef,{kind:'business-object'}>,version?:string):Promise<BusinessWorkEventFacts>{
  const scope=scopeOf({ownerId:owner,scopeIds:[source.scope]},source.scope)
  await lockBusinessConfiguration(db,owner,scope,'shared')
  const owned=(await db.query('select source_id from teloa_business_sync_object_ids where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=$4',[owner,scope,source.type,source.id])).rows[0]
  if(!owned||typeof owned.source_id!=='string')throw new WorkError('teloa/forbidden','业务对象不是已核对的同步归属，不能作为事件来源。')
  const definition=await this.objectTypeBasis(db,owner,scope,source.type)
  const head=Number((await db.query('select max(object_version) as v from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=$4',[owner,scope,source.type,source.id])).rows[0]?.v)
  if(!Number.isSafeInteger(head)||head<1)throw unavailable('业务对象尚无固定快照。')
  const fixed=version===undefined?head:Number(version)
  if(!Number.isSafeInteger(fixed)||fixed<1||String(fixed)!==(version??String(fixed))||fixed>head)throw new WorkError('teloa/version-conflict','业务对象版本不匹配。')
  if(head-fixed>maxEventNoopVersions)throw unavailable('业务事件连续版本超过可核对范围，请重新准备。')
  const rows=(await db.query('select object_id,object_version,source_id,snapshot_hash,snapshot from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=$4 and object_version between $5 and $6 order by object_version',[owner,scope,source.type,source.id,fixed,head])).rows as Array<Record<string,unknown>>
  if(rows.length!==head-fixed+1)throw unavailable('业务事件连续历史已不可用。')
  const snapshots=rows.map(row=>{if(row.source_id!==owned.source_id)throw new WorkError('teloa/forbidden','业务对象快照不属于已核对的同步来源。');return {...storedSnapshot(row,scope,source.type),snapshotHash:String(row.snapshot_hash)}})
  const object=snapshots[0]!
  if(snapshots.some(value=>eventContentChanged(object,value)))throw new WorkError('teloa/version-conflict','业务记录中间已有实质变更，请基于当前版本重新准备。')
  return {sourceVersion:String(object.version),basisHash:object.snapshotHash,active:object.deletedAt===undefined,data:{object,definitionHash:definition.objectTypeHash,configuration:definition.configuration}}
 }

 /** 类型级订阅的来源事实：只核对该对象类型在本范围有唯一生效声明；它不是事件本体，没有版本。 */
 async objectTypeSourceInTransaction(db:PoolClient,owner:string,source:Extract<BusinessWorkSourceRef,{kind:'business-object-type'}>):Promise<BusinessWorkEventFacts>{
  const scope=scopeOf({ownerId:owner,scopeIds:[source.scope]},source.scope)
  await lockBusinessConfiguration(db,owner,scope,'shared')
  const definition=await this.objectTypeBasis(db,owner,scope,source.type)
  return {sourceVersion:definition.objectTypeHash,basisHash:definition.objectTypeHash,active:true,data:{objectTypeHash:definition.objectTypeHash,configuration:definition.configuration}}
 }

 private async objectTypeBasis(db:PoolClient,owner:string,scope:string,type:string):Promise<{objectTypeHash:string;configuration:unknown}>{
  const bundles=this.definitions.forScopeVersioned?await this.definitions.forScopeVersioned(db,owner,scope):await this.definitions.forScope(db,owner,scope)
  const matches=bundles.flatMap(bundle=>bundle.objectTypes.filter(row=>row.definition.id===type).map(row=>({hash:row.source.definitionHash,origin:bundle.origin})))
  if(matches.length!==1)throw unavailable(matches.length?'业务对象类型声明不唯一。':'业务对象类型不存在或未生效。')
  return {objectTypeHash:matches[0]!.hash,configuration:matches[0]!.origin}
 }

 /** 列出范围内生效的 source-mapping 声明（模板 + 本地当前版本，同 forScope 口径）。 */
 async mappings(actor:BusinessSyncActor,scope:string):Promise<BusinessSourceMappingDefinition[]>{
  actorOf(actor)
  const checked=scopeOf(actor,scope)
  return (await this.readOnly(db=>this.scopeMappings(db,actor.ownerId,checked))).map(row=>row.mapping)
 }

 /** 与成果写口共用生效定义及配置锁；只公开本对象、当前员工可用的固定对象成果目标。 */
 async taskResultMappingsInTransaction(db:PoolClient,actor:BusinessSyncActor,input:{reference:BusinessObjectReference;roleId:string}):Promise<BusinessTaskResultMapping[]>{
  actorOf(actor)
  const scope=scopeOf(actor,input.reference.scope)
  await lockBusinessConfiguration(db,actor.ownerId,scope,'shared')
  return (await this.scopeMappings(db,actor.ownerId,scope)).filter(({mapping})=>mapping.source.kind==='role-result'&&(mapping.source.roleId===undefined||mapping.source.roleId===input.roleId)&&mapping.objectType!==input.reference.type&&mapping.mapping.length>0&&mapping.primaryKey.length===1&&mapping.mapping.some(field=>field.path==='$.object.id'&&field.field===mapping.primaryKey[0])).sort((a,b)=>a.mapping.id.localeCompare(b.mapping.id,'en'))
 }

 /**
  * 跑一次同步：见类注释。锁键双参 `(hashtext(owner),hashtext(scope‖\u001f‖mappingId))`，与刷新锁、既有单参锁键不撞。
  * 远端拉取在事务之外完成：锁用会话级 advisory 锁，跨过「读游标 → 拉取 → 写入」三段；拉取期间只占这一条空闲连接，
  * 不开事务（不持快照、不持行锁）。读游标与写入各是一个短事务；写入失败回到保存点记录失败与退避。结束一律解锁。
  */
 async run(actor:BusinessSyncActor,input:{scope:string;mappingId:string;trigger:BusinessSyncTrigger},signal?:AbortSignal):Promise<BusinessSyncRun>{
  actorOf(actor)
  const row=exactInput(input,['scope','mappingId','trigger'])
  const scope=scopeOf(actor,row.scope),mappingId=mappingIdOf(row.mappingId)
  if(!(businessSyncTriggers as readonly string[]).includes(row.trigger as string))throw invalidInput('同步触发方式不合法。')
  const trigger=row.trigger as BusinessSyncTrigger,owner=actor.ownerId
  signal?.throwIfAborted()
  const runId=this.identity.id(),startedAt=this.identity.now()
  const db=await this.pool.connect()
  let locked=false,broken:unknown,teamWork=false
  try{
   locked=await this.tryLock(db,owner,scope,mappingId,'session')
   if(!locked){
    await db.query('begin')
    await assertTeamNewWork(db,owner,[scope])
    const run=await this.record(db,owner,scope,mappingId,{runId,trigger,startedAt,status:'throttled',outcome:{fetched:0,upserted:0,tombstoned:0},error:{code:'teloa/conflict',reason:'同一数据源映射正在同步，本次跳过。'}})
    await db.query('commit')
    await this.settle(owner,scope,mappingId)
    return run
   }
   await db.query('begin')
   await assertTeamNewWork(db,owner,[scope])
   await lockBusinessConfiguration(db,owner,scope,'shared')
   const resolved=await this.resolveMapping(db,owner,scope,mappingId)
   if(resolved.mapping.source.kind==='role-result')throw invalidInput('AI 员工成果映射只由成果工具写入，不参与同步。')
   const runtime=trigger==='schedule'?await assertScheduledSync(db,owner,scope):undefined
   const rule=runtime===undefined?undefined:await this.rules.assertEnabled(db,owner,scope,mappingId)
   if(rule&&resolved.definitionHash!==rule.definitionHash)throw new BusinessRuntimeGateError('teloa/conflict','业务映射声明与启用规则不一致，本次执行已停止。')
   const state=await this.cursorState(db,owner,scope,mappingId)
   if(runtime!==undefined){
    const recovery=businessSyncRecoveryFor(await readBusinessSyncRecoveries(db,owner,scope,mappingId),mappingId)
    if(recovery&&nextSyncAt(resolved.mapping.schedule,state,recovery)>startedAt)
     throw new BusinessRuntimeGateError('teloa/conflict','数据源等待恢复后的下一次周期同步。',{reason:'sync-resume-boundary'})
   }
   const generation=await ensureBusinessSyncBaseline(db,owner,scope,resolved.mapping,this.identity.now())
   const authority=state?.lastOkAt?state:await businessSyncPreviousAuthority(db,owner,scope,resolved.mapping)
   if(state?.backoffUntil!==undefined&&state.backoffUntil>startedAt){
    const run=await this.record(db,owner,scope,mappingId,{runId,trigger,startedAt,status:'throttled',outcome:{fetched:0,upserted:0,tombstoned:0},error:{code:'teloa/source-unavailable',reason:'数据源连续失败，退避至 '+state.backoffUntil+' 后再试。'}})
    await db.query('commit')
    await this.settle(owner,scope,mappingId)
    return run
   }
   teamWork=true
   await beginTeamDataWork(db,owner,{id:runId,scope,mappingId,now:startedAt})
   await db.query('commit')
   // 只沿用同一口径下算出的水位（见 `cursorBasis`）；口径变了或映射不再增量即从头拉，失败也不会反复带着旧值重试。
   // 失败只记录与退避：锁仍在本会话手里，记录与退避不会被另一次同步插队。
   const fail=async(error:unknown)=>{
    // 暂停先于来源失败返回时同样丢弃旧请求，不把主动停用计入退避。
    if(runtime!==undefined){
     await lockBusinessRuntime(db,owner,scope,'shared')
     await assertScheduledSync(db,owner,scope,runtime.revision)
     await this.rules.assertEnabled(db,owner,scope,mappingId,rule!.revision,rule!.definitionHash)
    }
    signal?.throwIfAborted()
    const failure=failureOf(error),failures=(state?.consecutiveFailures??0)+1,finishedAt=this.identity.now()
    const backoffUntil=new Date(Date.parse(finishedAt)+Math.min(backoffBaseMs*2**(failures-1),backoffMaxMs)).toISOString()
    await db.query(`insert into teloa_business_sync_cursors(owner_id,scope_id,mapping_id,cursor,consecutive_failures,backoff_until,last_ok_at,updated_at) values($1,$2,$3,null,$4,$5,null,$6)
      on conflict(owner_id,scope_id,mapping_id) do update set consecutive_failures=excluded.consecutive_failures,backoff_until=excluded.backoff_until,updated_at=excluded.updated_at`,[owner,scope,mappingId,failures,backoffUntil,finishedAt])
    const run=await this.record(db,owner,scope,mappingId,{runId,trigger,startedAt,finishedAt,status:'failed',outcome:{fetched:0,upserted:0,tombstoned:0},error:failure,generation})
    await db.query('commit')
    await this.settle(owner,scope,mappingId)
    return run
   }
   let fetched:Fetched
   try{fetched=await this.fetchAll(scope,resolved,state,signal,runtime===undefined?undefined:invoke=>invokeScheduledSync(db,owner,scope,runtime.revision,invoke,error=>{broken=error},()=>this.rules.assertEnabled(db,owner,scope,mappingId,rule!.revision,rule!.definitionHash).then(()=>{})),authority)}
   catch(error){
    if(signal?.aborted||error instanceof BusinessRuntimeGateError)throw error
    await db.query('begin')
    await this.assertCurrentMapping(db,owner,scope,mappingId,resolved)
    await assertBusinessSyncBaseline(db,owner,scope,resolved.mapping,generation)
    return await fail(error)
   }
   const commitFetched=async(assertCurrent:()=>Promise<void>)=>{
    await db.query('begin')
    await this.assertCurrentMapping(db,owner,scope,mappingId,resolved)
    await assertBusinessSyncBaseline(db,owner,scope,resolved.mapping,generation)
    if(runtime!==undefined){
     await lockBusinessRuntime(db,owner,scope,'shared')
     await assertScheduledSync(db,owner,scope,runtime.revision)
     await this.rules.assertEnabled(db,owner,scope,mappingId,rule!.revision,rule!.definitionHash)
    }
    await db.query('savepoint teloa_business_sync')
    let outcome:Outcome
    try{outcome=await this.apply(db,owner,scope,resolved,fetched.cursor,fetched,generation,signal)}
    catch(error){
     if(signal?.aborted||error instanceof BusinessRuntimeGateError)throw error
     await db.query('rollback to savepoint teloa_business_sync')
     return await fail(error)
    }
    const finishedAt=this.identity.now()
    await db.query(`insert into teloa_business_sync_cursors(owner_id,scope_id,mapping_id,cursor,cursor_basis,consecutive_failures,backoff_until,last_ok_at,updated_at) values($1,$2,$3,$4,$6,0,null,$5,$5)
      on conflict(owner_id,scope_id,mapping_id) do update set cursor=excluded.cursor,cursor_basis=excluded.cursor_basis,consecutive_failures=0,backoff_until=null,last_ok_at=excluded.last_ok_at,updated_at=excluded.updated_at`,[owner,scope,mappingId,outcome.nextCursor??null,finishedAt,fetched.basis??null])
    const run=await this.record(db,owner,scope,mappingId,{runId,trigger,startedAt,finishedAt,status:'ok',outcome,generation})
    if(outcome.upserted+outcome.tombstoned>0)await this.events?.sync(db,owner,{kind:'business-sync',scope,mappingId},run.id)
    await assertCurrent()
    await db.query('commit')
    return run
   }
   const run=fetched.withCurrent?await fetched.withCurrent(commitFetched):await commitFetched(async()=>{})
   // 保留清理在提交之后单独跑：它按批删、可取消，不占着这次写入的事务。
   await this.settle(owner,scope,mappingId,{objectType:resolved.objectType.id,retentionDays:resolved.mapping.retentionDays??businessDashboardLimits.retentionDays},signal)
   return run
  }catch(error){await db.query('rollback').catch(()=>{});throw error}
  finally{
   // 会话级锁不随事务结束释放：解锁失败的连接直接销毁（连接关闭即释放锁），不带着锁回池。
   if(locked&&!broken)await db.query('select pg_advisory_unlock(hashtext($1),hashtext($2))',[owner,scope+'\u001f'+mappingId]).catch((error:unknown)=>{broken=error instanceof Error?error:Error('解锁失败')})
   db.release(broken as Error|undefined)
   if(teamWork)await finishTeamDataWork(this.pool,owner,runId,this.identity.now())
  }
 }

 /** 直接写入一批已映射前的原始条目（AI 员工成果工具用）；同一事务内映射 + 配额 + 落库，记一条 trigger 'tool' 的同步记录。 */
 async ingest(actor:BusinessSyncActor,input:{scope:string;mappingId:string;items:unknown[];sourceId:string},signal?:AbortSignal):Promise<{upserted:number;tombstoned:number}>{
  actorOf(actor)
  const row=exactInput(input,['scope','mappingId','items','sourceId'])
  const scope=scopeOf(actor,row.scope),mappingId=mappingIdOf(row.mappingId),owner=actor.ownerId
  if(!Array.isArray(row.items)||!row.items.length||row.items.length>100)throw invalidInput('成果条目必须是 1 到 100 条。')
  if(!text(row.sourceId,120))throw invalidInput('成果来源标识不合法。')
  const items=row.items as unknown[],sourceId=row.sourceId
  signal?.throwIfAborted()
  const runId=this.identity.id(),startedAt=this.identity.now()
  const db=await this.pool.connect()
  try{
   await db.query('begin')
   await assertTeamNewWork(db,owner,[scope])
   await lockBusinessConfiguration(db,owner,scope,'shared')
   if(!await this.tryLock(db,owner,scope,mappingId))throw new WorkError('teloa/conflict','同一数据源映射正在写入，请稍后再记录。')
   const resolved=await this.resolveMapping(db,owner,scope,mappingId)
   if(resolved.mapping.source.kind!=='role-result')throw invalidInput('只有 AI 员工成果映射接受直接写入。')
   if(usesBusinessTaskResultContext(resolved.mapping))throw new WorkError('teloa/forbidden','固定对象成果必须通过宿主绑定的任务成果写口记录。')
   const outcome=await this.write(db,owner,scope,resolved,sourceId,items.map(item=>({item,capturedAt:startedAt})),false,signal)
   await this.record(db,owner,scope,mappingId,{runId,trigger:'tool',startedAt,status:'ok',outcome})
   await db.query('commit')
   await this.settle(owner,scope,mappingId)
   return {upserted:outcome.upserted,tombstoned:outcome.tombstoned}
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }

 /** 固定对象的一轮结构化成果；事务内复核执行、原快照、映射、回执与版本顺序。 */
 async ingestTaskResult(actor:BusinessSyncActor,input:{scope:string;mappingId:string;result:Record<string,unknown>},authorize:(db:PoolClient)=>Promise<BusinessTaskResultExecution>,signal?:AbortSignal):Promise<{upserted:number;tombstoned:number}>{
  actorOf(actor)
  const row=exactInput(input,['scope','mappingId','result']),scope=scopeOf(actor,row.scope),mappingId=mappingIdOf(row.mappingId),owner=actor.ownerId
  if(!isRecord(row.result)||Buffer.byteLength(JSON.stringify(row.result))>64*1024)throw invalidInput('需要一份不超过 64 KiB 的结构化成果。')
  const requestHash=createHash('sha256').update(JSON.stringify(row.result,(_key,value)=>isRecord(value)?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a<b?-1:a>b?1:0)):value)).digest('hex')
  const db=await this.pool.connect()
  try{
   await db.query('begin')
   signal?.throwIfAborted()
   const execution=await authorize(db),reference=execution.reference
   if(reference.scope!==scope||!Number.isFinite(Date.parse(execution.createdAt)))throw forbidden()
   await lockBusinessConfiguration(db,owner,scope,'shared')
   if(!await this.tryLock(db,owner,scope,mappingId))throw new WorkError('teloa/conflict','同一数据源映射正在写入，请稍后再记录。')
   const resolved=await this.resolveMapping(db,owner,scope,mappingId),{mapping,objectType}=resolved
   if(execution.resultMappings!==undefined){
    const fixed=execution.resultMappings.find(item=>item.mapping.id===mappingId)
    if(!fixed)throw forbidden()
    if(fixed.definitionHash!==resolved.definitionHash||fixed.objectTypeDefinitionHash!==resolved.objectTypeDefinitionHash||!isDeepStrictEqual(fixed.mapping,mapping)||!isDeepStrictEqual(fixed.objectType,objectType))throw new WorkError('teloa/version-conflict','成果映射或字段声明已变化，请基于当前配置重新处理。')
   }
   if(mapping.source.kind!=='role-result'||mapping.source.roleId!==undefined&&mapping.source.roleId!==execution.roleId)throw forbidden()
   // 成果独立于原始事实；固定主键由宿主提供，模型无法另选对象。
   const identityFields=mapping.mapping.filter(field=>field.path==='$.object.id').map(field=>field.field)
   if(mapping.objectType===reference.type||mapping.mapping.length===0||mapping.primaryKey.length!==1||!identityFields.includes(mapping.primaryKey[0]!))throw invalidInput('成果映射必须以 $.object.id 为唯一主键，且使用独立的成果对象类型。')
   const prior=(await db.query('select request_hash,result,execution from teloa_business_task_result_receipts where owner_id=$1 and run_id=$2 and mapping_id=$3',[owner,execution.runId,mappingId])).rows[0]
   if(prior){
    if(prior.request_hash!==requestHash||['scope','type','id','version','snapshotHash'].some(key=>(prior.execution.reference as Record<string,unknown>)[key]!==reference[key as keyof BusinessObjectReference]))throw new WorkError('teloa/conflict','本轮已经记录其他成果。')
    await db.query('commit');return prior.result
   }
   await assertTeamExistingWork(db,owner,[scope])
   const source=(await db.query('select object_version,snapshot_hash,snapshot,source_restricted from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=$4 order by object_version desc limit 1 for share',[owner,scope,reference.type,reference.id])).rows[0]
   if(!source||source.source_restricted)throw forbidden()
   if(source.object_version!==reference.version||source.snapshot_hash!==reference.snapshotHash||source.snapshot.deletedAt!==undefined)throw new WorkError('teloa/version-conflict','业务对象已更新，请基于当前版本重新处理。')
   const original=readBusinessObjectSnapshot(source.snapshot,scope)
   if(businessObjectSnapshotHash(original)!==reference.snapshotHash)throw corrupt('原始业务快照与摘要不一致。')
   const previous=(await db.query('select source_version,run_created_at from teloa_business_task_result_heads where owner_id=$1 and scope_id=$2 and mapping_id=$3 and object_type=$4 and object_id=$5',[owner,scope,mappingId,reference.type,reference.id])).rows[0]
   if(previous&&(previous.source_version>reference.version||previous.source_version===reference.version&&previous.run_created_at.toISOString()>=execution.createdAt))throw new WorkError('teloa/version-conflict','已有更新轮次的成果，旧轮次未覆盖。')
   // 声明采用成果标题但模型省略时，继承已核验原对象名称；模型明确标题和原始请求摘要不改写。
   const resultFields=row.result.title===undefined?{...row.result,title:original.title}:row.result
   const capturedAt=this.identity.now(),entry={object:reference,task:{id:execution.taskId},run:{id:execution.runId},employee:{id:execution.roleId},result:resultFields}
   const candidate=mapSourceItem(mapping,objectType,entry,capturedAt)
   if('skipped' in candidate||candidate.deleted)throw invalidInput('成果字段不完整，或包含不允许的删除标记。')
   for(const field of objectType.fields)assertBusinessRecordFieldValue(field,candidate.snapshot.fields.find(value=>value.label===field.from)?.value)
   // 同一来源类型的同一映射跨员工/会话沿用身份，不再以会话短码拆出重复成果。
   const sourceId='role-result:'+createHash('sha256').update(JSON.stringify([mappingId,reference.type])).digest('hex')
   const outcome=await this.write(db,owner,scope,resolved,sourceId,[{item:entry,capturedAt}],false,signal,true)
   // 与原成果回执一起固定精确快照；工作读侧只引用它，不重复生产结构化成果。
   const resultId=await this.objectId(db,owner,scope,objectType.id,sourceIdentity({...mapping,source:{kind:'role-result'}},sourceId),sourceId,reference.id,false)
   const saved=(await db.query('select snapshot from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=$4 order by object_version desc limit 1',[owner,scope,objectType.id,resultId])).rows[0]
   const snapshot=readBusinessObjectSnapshot(saved.snapshot,scope)
   const resultReferences=[{scope,type:snapshot.type,id:snapshot.id,version:snapshot.version,snapshotHash:businessObjectSnapshotHash(snapshot)}]
   const result={upserted:outcome.upserted,tombstoned:outcome.tombstoned}
   await this.record(db,owner,scope,mappingId,{runId:execution.runId,trigger:'tool',startedAt:capturedAt,status:'ok',outcome})
   await db.query('insert into teloa_business_task_result_receipts values($1,$2,$3,$4,$5,$6)',[owner,execution.runId,mappingId,requestHash,JSON.stringify(result),JSON.stringify({...execution,resultReferences})])
   await db.query('insert into teloa_business_task_result_references values($1,$2,$3,$4,$5,$6,$7)',[owner,scope,execution.runId,mappingId,snapshot.type,snapshot.id,snapshot.version])
   await db.query(`insert into teloa_business_task_result_heads values($1,$2,$3,$4,$5,$6,$7,$8)
    on conflict(owner_id,scope_id,mapping_id,object_type,object_id) do update set source_version=excluded.source_version,run_id=excluded.run_id,run_created_at=excluded.run_created_at`,[owner,scope,mappingId,reference.type,reference.id,reference.version,execution.runId,execution.createdAt])
   if(outcome.upserted+outcome.tombstoned>0)await this.events?.sync(db,owner,{kind:'business-sync',scope,mappingId},execution.runId)
   signal?.throwIfAborted()
   await db.query('commit');return result
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }

 /** 外部拉取不持配置锁；落库或记录退避前锁住当前配置并拒绝过期映射。 */
 private async assertCurrentMapping(db:PoolClient,owner:string,scope:string,mappingId:string,original:ResolvedMapping):Promise<void>{
  await lockBusinessConfiguration(db,owner,scope,'shared')
  const current=(await this.scopeMappings(db,owner,scope)).find(row=>row.mapping.id===mappingId)
  if(!current||current.definitionHash!==original.definitionHash||JSON.stringify(current.mapping)!==JSON.stringify(original.mapping)||JSON.stringify(current.objectType)!==JSON.stringify(original.objectType))throw new BusinessRuntimeGateError('teloa/conflict','业务映射在拉取期间已变更，本次同步未写入。')
 }

 async status(actor:BusinessSyncActor,scope:string):Promise<BusinessSyncStatus[]>{
  actorOf(actor)
  const checked=scopeOf(actor,scope),owner=actor.ownerId
  return this.readOnly(async db=>{
   const mappings=await this.scopeMappings(db,owner,checked)
   // 旧基线的最后成功不能冒充新来源已经完成采集；历史仍由 runs 入口读取。
   const runs=(await db.query(`with baselines as(select mapping_id,max(generation) generation from teloa_business_sync_baselines where owner_id=$1 and scope_id=$2 group by mapping_id)
    select distinct on(r.mapping_id) r.* from teloa_business_sync_runs r left join baselines b on b.mapping_id=r.mapping_id
    where r.owner_id=$1 and r.scope_id=$2 and r.baseline_generation is not distinct from b.generation order by r.mapping_id,r.started_at desc,r.run_id`,[owner,checked])).rows as Array<Record<string,unknown>>
   const cursors=new Map<string,CursorState>()
   for(const row of (await db.query('select * from teloa_business_sync_cursors where owner_id=$1 and scope_id=$2',[owner,checked])).rows as Array<Record<string,unknown>>)cursors.set(String(row.mapping_id),cursorOf(row))
   const recoveries=await readBusinessSyncRecoveries(db,owner,checked)
   const accepting=await teamAcceptingDataWork(db,owner,checked)
   const rows=await this.warehouse.scopeRowCount(db,owner,checked)
   // 成果映射只接受员工工具写入；同步状态也是界面手动同步的来源清单。
   return mappings.filter(({mapping})=>mapping.source.kind!=='role-result').map(({mapping})=>{
    const lastRow=runs.find(row=>row.mapping_id===mapping.id),state=cursors.get(mapping.id),recovery=businessSyncRecoveryFor(recoveries,mapping.id)
    let nextRunAt:string|undefined
    if(accepting){
     // 算不出下一次（如闰日 cron 碰上不闰的世纪年）只让这一条不带 nextRunAt，不拖垮整个范围的状态页。
     try{nextRunAt=nextSyncAt(mapping.schedule,state,recovery)}catch(error){if(!(error instanceof WorkError))throw error}
     if(nextRunAt!==undefined&&state?.backoffUntil!==undefined&&state.backoffUntil>nextRunAt)nextRunAt=state.backoffUntil
    }
    return {
     mappingId:mapping.id,...(lastRow?{lastRun:runOf(lastRow,checked)}:{}),...(nextRunAt!==undefined?{nextRunAt}:{}),...(recovery?{recovery}:{}),
     consecutiveFailures:state?.consecutiveFailures??0,...(state?.backoffUntil!==undefined?{backoffUntil:state.backoffUntil}:{}),
     quota:{rows,limit:businessDashboardLimits.scopeRowQuota},
    }
   })
  })
 }

 async runs(actor:BusinessSyncActor,input:{scope:string;mappingId?:string;limit:number}):Promise<BusinessSyncRun[]>{
  actorOf(actor)
  const row=exactInput(input,['scope','limit'],['mappingId'])
  const scope=scopeOf(actor,row.scope),mappingId=row.mappingId===undefined?undefined:mappingIdOf(row.mappingId)
  if(!Number.isSafeInteger(row.limit)||Number(row.limit)<1||Number(row.limit)>100)throw invalidInput('同步记录条数必须在 1 到 100 之间。')
  const rows=(await this.pool.query(`select * from teloa_business_sync_runs where owner_id=$1 and scope_id=$2 and ($3::text is null or mapping_id=$3) order by started_at desc,run_id limit $4`,[actor.ownerId,scope,mappingId??null,row.limit])).rows as Array<Record<string,unknown>>
  return rows.map(item=>runOf(item,scope))
 }

 /**
  * 调度器用：从最近成功或恢复位置中较晚的一处继续，期间仍遵守失败退避。
  * 哪些范围有映射：一期映射只来自本地声明（模板来源恒空），因此取本地当前指针里的 source-mapping 所在范围，
  * 再并上已有游标的范围；每个范围仍按 forScope 口径读出生效映射。某个范围读不出（声明损坏、超出映射上限）
  * 只跳过这一个范围——它的状态页会直接报出原因，不拖住其它范围的同步。AI 员工成果映射不参与调度。
  */
 async due(ownerId:string,now:string):Promise<Array<{scope:string;mappingId:string}>>{
  if(!text(ownerId,128)||!Number.isFinite(Date.parse(now)))throw invalidInput('到期判定参数不合法。')
  const scopes=(await this.pool.query(`select scope_id from teloa_business_local_definition_heads where owner_id=$1 and kind='source-mapping' and version is not null
    union select scope_id from teloa_business_sync_cursors where owner_id=$1 order by scope_id`,[ownerId])).rows.map(row=>String(row.scope_id))
  const result:Array<{scope:string;mappingId:string}>=[]
  for(const scope of scopes){
   let rows:Array<{mappingId:string;due:boolean}>
   try{
    rows=await this.readOnly(async db=>{
     if(!await teamAcceptingDataWork(db,ownerId,scope)||!await scheduledSyncAllowed(db,ownerId,scope))return []
     const mappings=await this.scopeMappings(db,ownerId,scope),states=new Map<string,CursorState>()
     for(const row of (await db.query('select * from teloa_business_sync_cursors where owner_id=$1 and scope_id=$2',[ownerId,scope])).rows as Array<Record<string,unknown>>)states.set(String(row.mapping_id),cursorOf(row))
     const recoveries=await readBusinessSyncRecoveries(db,ownerId,scope)
     const due:Array<{mappingId:string;due:boolean}>=[]
     for(const {mapping} of mappings.filter(({mapping})=>mapping.source.kind!=='role-result')){
      if(!await this.rules.allowed(db,ownerId,scope,mapping.id))continue
      const state=states.get(mapping.id)
      if(state?.backoffUntil!==undefined&&state.backoffUntil>now){due.push({mappingId:mapping.id,due:false});continue}
      // 单条映射算不出下一次只跳过这一条，同范围其它映射照常调度。
      try{due.push({mappingId:mapping.id,due:nextSyncAt(mapping.schedule,state,businessSyncRecoveryFor(recoveries,mapping.id))<=now})}
      catch(error){if(error instanceof WorkError)due.push({mappingId:mapping.id,due:false});else throw error}
     }
     return due
    })
   }catch(error){if(error instanceof WorkError)continue;throw error}
   for(const row of rows)if(row.due)result.push({scope,mappingId:row.mappingId})
  }
  return result
 }

 /**
  * 提交之后的清理：成功那次按映射保留天数清对象历史版本，每次都把本映射的同步记录截到最近 200 条。
  * 同步本身已经提交，清理失败不改变这次同步的结论：不抛给调用方，只按既有码记一行日志（不带表名与约束名），下次再清。
  */
 private async settle(owner:string,scope:string,mappingId:string,objects?:{objectType:string;retentionDays:number},signal?:AbortSignal):Promise<void>{
  const quietly=async(work:()=>Promise<unknown>)=>{
   try{await work()}catch(error){console.warn('[teloa] 业务同步已提交，提交后的保留清理失败（'+failureOf(error).code+'），下次同步再清：范围 '+scope+'，映射 '+mappingId+'。')}
  }
  if(objects)await quietly(()=>this.warehouse.prune(owner,scope,objects.objectType,objects.retentionDays,signal))
  await quietly(()=>this.pool.query(`delete from teloa_business_sync_runs where owner_id=$1 and scope_id=$2 and mapping_id=$3 and run_id in (
    select run_id from teloa_business_sync_runs where owner_id=$1 and scope_id=$2 and mapping_id=$3 order by started_at desc,run_id offset ${runsPerMapping})`,[owner,scope,mappingId]))
 }

 /** 事务级（ingest）与会话级（run）同属一个锁空间：任一方持有，另一方即取不到。 */
 private async tryLock(db:PoolClient,owner:string,scope:string,mappingId:string,mode:'xact'|'session'='xact'):Promise<boolean>{
  return (await db.query(`select ${mode==='xact'?'pg_try_advisory_xact_lock':'pg_try_advisory_lock'}(hashtext($1),hashtext($2)) as locked`,[owner,scope+'\u001f'+mappingId])).rows[0].locked===true
 }

 private async readOnly<T>(run:(db:PoolClient)=>Promise<T>):Promise<T>{
  const db=await this.pool.connect()
  try{await db.query('begin isolation level repeatable read read only');const result=await run(db);await db.query('commit');return result}
  catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }

 /** 范围内生效映射与其目标对象类型；超过 `mappingsPerScope` 不截断，整范围拒绝同步（生效时已拦，这里是兜底）。 */
 private async scopeMappings(db:PoolClient,owner:string,scope:string):Promise<ResolvedMapping[]>{
  const bundles=this.definitions.forScopeVersioned?await this.definitions.forScopeVersioned(db,owner,scope):await this.definitions.forScope(db,owner,scope)
  const result:ResolvedMapping[]=[]
  for(const bundle of bundles)for(const record of bundle.mappings){
   const objectType=bundle.objectTypes.find(row=>row.definition.id===record.definition.objectType)
   if(!objectType)throw unavailable('数据源映射引用的对象类型不在同一加载内。')
   const definition=objectType.definition
   if(definition.format==='teloa.business-object-type/v2'&&definition.fields.some(field=>'format' in field))throw unavailable('旧数据源映射尚不支持富字段对象类型，已停止同步。')
   result.push({mapping:record.definition,objectType:definition.format==='teloa.business-object-type/v2'?businessObjectTypeV2LegacyShape(definition):definition,definitionHash:record.source.definitionHash,objectTypeDefinitionHash:objectType.source.definitionHash})
  }
  if(result.length>businessSourceMappingLimits.mappingsPerScope)throw invalidInput('业务范围 '+scope+' 的数据源映射超过 '+businessSourceMappingLimits.mappingsPerScope+' 个，已停止同步；请先回退多出的映射。')
  return result
 }

 private async resolveMapping(db:PoolClient,owner:string,scope:string,mappingId:string):Promise<ResolvedMapping>{
  const found=(await this.scopeMappings(db,owner,scope)).find(row=>row.mapping.id===mappingId)
  if(!found)throw invalidInput('数据源映射不存在于本业务范围。')
  return found
 }

 private async cursorState(db:PoolClient,owner:string,scope:string,mappingId:string):Promise<CursorState|undefined>{
  const row=(await db.query('select * from teloa_business_sync_cursors where owner_id=$1 and scope_id=$2 and mapping_id=$3 for update',[owner,scope,mappingId])).rows[0] as Record<string,unknown>|undefined
  return row?cursorOf(row):undefined
 }

 /**
  * 拉取在事务外进行；自动同步每页经短共享运行锁核验后发起请求，再解锁等待。每页都带上次水位 `cursor`（无水位即全量）；续页另带上一页回包的 nextCursor 作 `pageToken`，穷尽分页。
  * 「不前进」= 回包游标已在本条分页链出现过（含刚带出的 pageToken）；业务数据端口的水位与续页共用端口的同一个 cursor 参数，
  * 所以端口来源的水位也算「出现过」，首页就回水位即判出。受管 MCP 工具的水位与续页是两个参数、两套取值，不混比。页数上限见 `maxPages`。
  */
 private async fetchAll(scope:string,resolved:ResolvedMapping,state:CursorState|undefined,signal?:AbortSignal,invoke?:((fetch:()=>Promise<BusinessSyncFetchPage>)=>Promise<BusinessSyncFetchPage>),authority:CursorState|undefined=state):Promise<Fetched>{
  const source=await this.resolve(resolved.mapping)
  const prefix=source.bindingKey===undefined?undefined:'binding/'+source.bindingKey+'/'
  if(authority?.cursorBasis?.startsWith('binding/')&&prefix===undefined)throw new WorkError('teloa/source-conflict','来源缺少已固定的账号证据，未发起同步。')
  if(prefix!==undefined){
   if(!/^[a-f0-9]{64}$/.test(source.bindingKey!))throw unavailable('来源授权摘要不合法；未发起同步。')
   if(authority?.cursorBasis?.startsWith('binding/')&&!authority.cursorBasis.startsWith(prefix))throw new WorkError('teloa/source-conflict','来源授权已变化；请以新映射绑定本人来源，原映射的记录与成果仍保留。')
   if(authority?.lastOkAt&&!authority.cursorBasis?.startsWith('binding/'))throw new WorkError('teloa/source-conflict','旧映射缺少可核实的授权归属；请以新映射绑定本人来源，原记录与成果仍保留。')
  }
  const mappingBasis=cursorBasis(resolved.mapping),basis=prefix===undefined?mappingBasis:prefix+(mappingBasis??'full')
  const cursor=mappingBasis!==undefined&&state?.cursorBasis===basis?state?.cursor:undefined
  const pageSize=resolved.mapping.pageSize??50,entries:Array<{item:unknown;capturedAt:string}>=[],seen=new Set<string>()
  if(cursor!==undefined&&resolved.mapping.source.kind==='business-data-port')seen.add(cursor)
  let next:string|undefined
  for(let page=1;;page+=1){
   signal?.throwIfAborted()
   const fetch=()=>{signal?.throwIfAborted();return source.fetch({scope,pageSize,...(cursor===undefined?{}:{cursor}),...(next===undefined?{}:{pageToken:next}),...(signal?{signal}:{})})}
   const result=await (invoke?invoke(fetch):fetch())
   if(!isRecord(result)||!Array.isArray(result.items)||result.items.length>pageSize||typeof result.capturedAt!=='string'||!Number.isFinite(Date.parse(result.capturedAt))||new Date(result.capturedAt).toISOString()!==result.capturedAt||(result.nextCursor!==undefined&&!text(result.nextCursor,1024)))
    throw unavailable('数据源返回了不符合约定的数据；未写入。')
   for(const item of result.items)entries.push({item,capturedAt:result.capturedAt})
   if(result.nextCursor===undefined)break
   if(seen.has(result.nextCursor))throw unavailable('数据源分页游标没有前进；未写入。')
   if(page>=maxPages)throw unavailable('数据源分页超过 '+maxPages+' 页；未写入。')
   seen.add(result.nextCursor);next=result.nextCursor
  }
  return {key:source.key,entries,...(cursor===undefined?{}:{cursor}),...(basis===undefined?{}:{basis}),...(source.withCurrent?{withCurrent:source.withCurrent}: {})}
 }

 /** 写入（在调用方事务内）：全量 + compare 才对比缺席；增量映射按本批条目推进水位。 */
 private async apply(db:PoolClient,owner:string,scope:string,resolved:ResolvedMapping,cursor:string|undefined,fetched:Fetched,generation:number,signal?:AbortSignal):Promise<Outcome>{
  const {key,entries}=fetched
  const outcome=await this.write(db,owner,scope,resolved,key,entries,cursor===undefined&&resolved.mapping.deletionSemantics==='compare',signal,false,fetched.basis,generation)
  const incremental=resolved.mapping.incrementalCursor
  if(!incremental)return outcome
  let mark=cursor
  for(const entry of entries)mark=watermark(incremental.kind,mark,isRecord(entry.item)?evaluateJsonPath(entry.item,incremental.path):undefined)
  return {...outcome,...(mark===undefined?{}:{nextCursor:mark})}
 }

 /** 只有端口原样来源能由旧 source_id 证明归属；MCP 参数与成果来源的旧行均保守留存。 */
 private async objectId(db:PoolClient,owner:string,scope:string,type:string,sourceKey:string,sourceId:string,externalKey:string,allowLegacy:boolean):Promise<string>{
  // 不同映射可能同时拉到同一外部键；按键锁并由调用方按键排序，避免双写和交叉死锁。
  await db.query("select pg_advisory_xact_lock(hashtext($1),hashtext($2))",[owner+'\u001f'+scope+'\u001f'+type,externalKey])
  const params=[owner,scope,type,sourceKey,externalKey]
  const found=(await db.query(`select object_id,source_id from teloa_business_sync_object_ids
    where owner_id=$1 and scope_id=$2 and object_type=$3 and source_key=$4 and external_key=$5`,params)).rows[0] as {object_id:string;source_id:string|null}|undefined
  if(found){
   if(found.source_id!==null&&found.source_id!==sourceId)throw new WorkError('teloa/source-conflict','来源身份与已有固定快照归属冲突；已停止同步。')
   const foreign=await db.query(`select 1 from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=$4 and (source_id<>$5 or snapshot->>'source'='本地记录') limit 1`,[owner,scope,type,found.object_id,sourceId])
   if(!safeId.test(found.object_id)||foreign.rowCount)throw new WorkError('teloa/source-conflict','来源身份与已有固定快照归属冲突；已停止同步。')
   if(found.source_id===null)await db.query('update teloa_business_sync_object_ids set source_id=$6 where owner_id=$1 and scope_id=$2 and object_type=$3 and source_key=$4 and external_key=$5',[...params,sourceId])
   return found.object_id
  }
  const available=async(id:string)=>{
   const reserved=await db.query(`select 1 from teloa_business_sync_object_ids where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=$4 limit 1`,[owner,scope,type,id])
   if(reserved.rowCount)return false
   const foreign=await db.query(`select 1 from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=$4 and ($6::boolean=false or source_id<>$5 or snapshot->>'source'='本地记录') limit 1`,[owner,scope,type,id,sourceId,allowLegacy])
   return !foreign.rowCount
  }
  let id=externalKey
  if(!await available(id)){do{id=randomUUID()}while(!await available(id))}
  await db.query(`insert into teloa_business_sync_object_ids(owner_id,scope_id,object_type,source_key,external_key,object_id,source_id)
    values($1,$2,$3,$4,$5,$6,$7)`,[...params,id,sourceId])
  return id
 }

 /**
  * 一批条目落库：先全部规划（读当前版本、判去重与冲突），配额按"将新增的行数"只查一次，再写。
  * 两条版本路径：映射路径同对象 max+1、内容与当前版本相同不写；原样路径（business-data-port 且映射为空）
  * 端口是版本权威，(对象,版本) 已在且摘要相同跳过、摘要不同 source-conflict、不在则直接插入端口版本；
  * 对象一旦有过 tombstone 即与端口版本号脱钩，此后按内容去重、max+1 写入。
  */
 private async write(db:PoolClient,owner:string,scope:string,resolved:ResolvedMapping,sourceId:string,entries:Array<{item:unknown;capturedAt:string}>,compare:boolean,signal?:AbortSignal,fixedObjectResult=false,timestampBasis?:string,generation?:number):Promise<Omit<Outcome,'nextCursor'>>{
  const {mapping,objectType}=resolved,raw=mapping.mapping.length===0,type=objectType.id,sourceKey=sourceIdentity(fixedObjectResult?{...mapping,source:{kind:'role-result'}}:mapping,sourceId)
  const ordered=!raw&&mapping.source.kind!=='role-result'&&mapping.incrementalCursor?.kind==='timestamp'&&timestampBasis!==undefined
  const proof=ordered?await mappingReplacementProof(db,this.pool,owner,scope,mapping,objectType,timestampBasis):undefined
  const resetBaselines=new Set<string>();let migrationUpserted=0,migrationTombstoned=0
  type Candidate={snapshot:MappedSnapshot&{version?:number};deleted:boolean;capturedAt:string;timestamp?:ObjectTimestamp}
  const external=new Map<string,Candidate>()
  for(const {item,capturedAt} of entries){
   if(raw){
    let parsed:Snapshot
    try{parsed=readBusinessObjectSnapshot(item,scope)}catch{throw unavailable('数据源返回了不符合约定的数据；未写入。')}
    if(parsed.deletedAt!==undefined||parsed.type!==type||parsed.receivedAt>capturedAt)throw unavailable('数据源返回了不符合约定的数据；未写入。')
    external.set(parsed.id,{snapshot:parsed,deleted:false,capturedAt})
   }else{
    const mapped=mapSourceItem(mapping,objectType,item,capturedAt)
    if('skipped' in mapped)continue
    const timestamp=ordered?objectTimestamp(evaluateJsonPath(item,mapping.incrementalCursor!.path)):undefined
    const previous=external.get(mapped.snapshot.id)
    if(ordered&&previous){
     const same=sameObjectContent({...previous.snapshot,...(previous.deleted?{deletedAt:previous.capturedAt}:{})},mapped.deleted,mapped.snapshot)
     if(previous.timestamp&&timestamp){
      if(timestamp.time<previous.timestamp.time)continue
      if(timestamp.time===previous.timestamp.time&&!same)throw objectCursorConflict()
     }else if(!same)throw objectCursorConflict()
     else if(previous.timestamp&&!timestamp)continue
    }
    external.set(mapped.snapshot.id,{...mapped,capturedAt,...(timestamp?{timestamp}:{})})
   }
  }
  signal?.throwIfAborted()
  const plannedKeys=new Set(external.keys())
  if(proof)for(const key of await storedMappingMigrationKeys(db,owner,scope,type,sourceId,sourceKey,proof))plannedKeys.add(key)
  const sortedKeys=[...plannedKeys].sort(),internalIds=new Map<string,string>(),migrations:PreparedMappingObjectMigration[]=[]
  // 配额锁之后不得再领取下一个键或来源 head：先规划整批真实锁，再按投影计算总写入量。
  for(const key of sortedKeys)await db.query("select pg_advisory_xact_lock(hashtext($1),hashtext($2))",[owner+'\u001f'+scope+'\u001f'+type,key])
  for(const key of sortedKeys){
   const plan=proof?await prepareMappingObjectMigration({db,pool:this.pool,owner,scope,type,externalKey:key,sourceId,sourceKey,proof,timestampBasis:timestampBasis!,now:this.identity.now()}):undefined
   if(plan){
    migrations.push(plan);internalIds.set(key,plan.canonicalId)
    if(plan.resetBaseline){if(!external.has(key))throw corrupt('来源迁移缺少建立新基线的真实条目。');resetBaselines.add(plan.canonicalId)}
    migrationUpserted+=plan.upserted;migrationTombstoned+=plan.tombstoned
   }else{
    internalIds.set(key,await this.objectId(db,owner,scope,type,sourceKey,sourceId,key,mapping.source.kind==='business-data-port'))
   }
  }
  const candidates=new Map<string,Candidate>()
  for(const externalId of [...external.keys()].sort()){
   const candidate=external.get(externalId)!,id=internalIds.get(externalId)!
   candidates.set(id,{...candidate,snapshot:id===externalId?candidate.snapshot:{...candidate.snapshot,id}})
  }
  const ids=[...candidates.keys()]
  const latest=new Map<string,{version:number;hash:string;snapshot:Snapshot}>()
  for(const row of (await db.query(`select distinct on (object_id) object_id,object_version,snapshot_hash,snapshot from teloa_business_object_snapshots
    where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=any($4::text[]) order by object_id,object_version desc`,[owner,scope,type,ids])).rows as Array<Record<string,unknown>>){
   latest.set(String(row.object_id),{version:Number(row.object_version),hash:String(row.snapshot_hash),snapshot:storedSnapshot(row,scope,type)})
  }
  // 尚未写出的迁移只作为本事务规划投影；实际 apply 与后续普通版本仍在同一总 quota 之后。
  for(const plan of migrations)latest.set(plan.canonicalId,plan.selected)
  const objectCursors=new Map<string,{source_cursor:unknown;source_cursor_basis:unknown}>()
  if(ordered)for(const row of (await db.query('select object_id,source_cursor,source_cursor_basis from teloa_business_sync_object_ids where owner_id=$1 and scope_id=$2 and object_type=$3 and source_key=$4 and source_id=$5 and object_id=any($6::text[]) for update',[owner,scope,type,sourceKey,sourceId,ids])).rows)objectCursors.set(String(row.object_id),row)
  for(const plan of migrations)objectCursors.set(plan.canonicalId,plan.cursor)
  const exact=new Map<string,string>(),decoupled=new Set<string>()
  if(raw&&ids.length){
   const versions=ids.map(id=>candidates.get(id)!.snapshot.version!)
   for(const row of (await db.query(`select s.object_id,s.snapshot_hash from teloa_business_object_snapshots s join unnest($4::text[],$5::int[]) as w(object_id,object_version) on w.object_id=s.object_id and w.object_version=s.object_version
     where s.owner_id=$1 and s.scope_id=$2 and s.object_type=$3`,[owner,scope,type,ids,versions])).rows)exact.set(String(row.object_id),String(row.snapshot_hash))
   for(const row of (await db.query(`select distinct object_id from teloa_business_object_snapshots
     where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=any($4::text[]) and snapshot->>'deletedAt' is not null`,[owner,scope,type,ids])).rows)decoupled.add(String(row.object_id))
  }
  const inserts:Array<{item:Snapshot;capturedAt:string}>=[],tombstones:string[]=[],cursorUpdates=new Map<string,ObjectTimestamp>()
  for(const [id,candidate] of candidates){
   const current=latest.get(id),alive=current!==undefined&&current.snapshot.deletedAt===undefined
   if(ordered){
    const row=objectCursors.get(id)
    if(!row)throw corrupt('来源对象的固定身份不存在。')
    if(!current&&(row.source_cursor!==null||row.source_cursor_basis!==null))throw corrupt('来源对象的时间记录缺少对应快照。')
    const previous=current?trustedObjectTimestamp(row,objectCursorBasis(sourceKey,timestampBasis!,current)):undefined
    const same=current!==undefined&&sameObjectContent(current.snapshot,candidate.deleted,candidate.snapshot)
    if(resetBaselines.has(id)){if(!candidate.timestamp)throw objectCursorConflict()}
    else if(current){
     if(previous&&candidate.timestamp){
      if(candidate.timestamp.time<previous.time)continue
      if(candidate.timestamp.time===previous.time&&!same)throw objectCursorConflict()
     }else if(!same)throw objectCursorConflict()
     // 旧行/口径变化且正文未变时不凭本次响应建立基线；必须显式新映射。
     if(!previous)continue
    }
    if(candidate.timestamp&&(!previous||candidate.timestamp.time>previous.time)&&(!candidate.deleted||current))cursorUpdates.set(id,candidate.timestamp)
   }
   if(candidate.deleted){if(alive)tombstones.push(id);continue}
   const next=(current?.version??0)+1
   if(raw&&!decoupled.has(id)){
    const snapshot=candidate.snapshot as Snapshot,stored=exact.get(id)
    if(stored!==undefined){
     if(stored===businessObjectSnapshotHash(snapshot))continue
     throw new WorkError('teloa/source-conflict','来源改写了既有对象版本；已拒绝覆盖固定快照。')
    }
    inserts.push({item:snapshot,capturedAt:candidate.capturedAt})
   }else if(raw){
    if(alive&&businessObjectSnapshotHash(readBusinessObjectSnapshot({...candidate.snapshot,version:current.version},scope))===current.hash)continue
    inserts.push({item:readBusinessObjectSnapshot({...candidate.snapshot,version:next},scope),capturedAt:candidate.capturedAt})
   }else{
    const same=alive&&current.snapshot.title===candidate.snapshot.title&&current.snapshot.summary===candidate.snapshot.summary&&JSON.stringify(current.snapshot.fields)===JSON.stringify(candidate.snapshot.fields)
    if(same)continue
    inserts.push({item:readBusinessObjectSnapshot({...candidate.snapshot,version:next},scope),capturedAt:candidate.capturedAt})
   }
  }
  // 全量一条有效条目也没有：多半是来源故障而非真的清空，不拿它去对比缺席（否则整类对象一次全被 tombstone）。
  if(compare&&!candidates.size)console.warn('[teloa] 业务同步全量拉取没有得到有效条目（0 条），已跳过缺席对比：范围 '+scope+'，映射 '+mapping.id+'。')
  else if(compare){
   // 只对比本映射已固定身份的当前版本；旧记录归属未可证时留存，不据缺席推断删除。
   const present=new Set((await db.query(`select c.object_id from ${currentVersionOf()} as c join teloa_business_sync_object_ids m
     on m.owner_id=$1 and m.scope_id=$2 and m.object_type=$3 and m.object_id=c.object_id
     where c.snapshot->>'deletedAt' is null and m.source_key=$4 and m.source_id=$5 and c.source_id=$5
      and exists(select 1 from teloa_business_sync_baseline_objects b where b.owner_id=$1 and b.scope_id=$2 and b.mapping_id=$6 and b.generation=$7 and b.object_type=$3 and b.object_id=c.object_id)
     order by c.object_id`,[owner,scope,type,sourceKey,sourceId,mapping.id,generation??null])).rows.map(row=>String(row.object_id)))
   for(const plan of migrations)if(plan.duplicate)present.delete(plan.duplicate.tracking.object_id)
   const absent=[...present].filter(id=>!candidates.has(id)),heads=new Map<string,{version:number;hash:string}>()
   if(absent.length){
    // 普通 compare 的拟归档 head 也在 quota 前锁住；不与成果入口的 source-share→quota 顺序倒置。
    for(const row of (await db.query(`select s.object_id,s.object_version,s.snapshot_hash,s.snapshot from teloa_business_object_snapshots s
     where s.owner_id=$1 and s.scope_id=$2 and s.object_type=$3 and s.object_id=any($4::text[]) and s.object_version=(select max(h.object_version) from teloa_business_object_snapshots h where h.owner_id=s.owner_id and h.scope_id=s.scope_id and h.object_type=s.object_type and h.object_id=s.object_id)
     order by s.object_id for update of s`,[owner,scope,type,absent])).rows){storedSnapshot(row,scope,type);heads.set(String(row.object_id),{version:Number(row.object_version),hash:String(row.snapshot_hash)})}
    for(const plan of migrations)if(absent.includes(plan.canonicalId))heads.set(plan.canonicalId,plan.selected)
   }
   if(ordered&&absent.length){
    // 缺席不带对象时间，不能绕过旧 NULL / 授权口径 / 快照头核验；可信同口径全量 compare 仍沿原删除语义。
    const cursors=new Map((await db.query('select object_id,source_cursor,source_cursor_basis from teloa_business_sync_object_ids where owner_id=$1 and scope_id=$2 and object_type=$3 and source_key=$4 and source_id=$5 and object_id=any($6::text[]) for update',[owner,scope,type,sourceKey,sourceId,absent])).rows.map(row=>[String(row.object_id),row] as const))
    for(const plan of migrations)if(absent.includes(plan.canonicalId))cursors.set(plan.canonicalId,plan.cursor)
    for(const [id,row] of cursors){
     const head=heads.get(id)
     if(!head)throw corrupt('来源对象的当前快照不存在。')
     const previous=trustedObjectTimestamp(row,objectCursorBasis(sourceKey,timestampBasis!,head))
     if(!previous)throw objectCursorConflict()
     // 仅把同一来源时间重新绑定到真实 tombstone head，不从缺席、接收时间或水位发明新时间。
     cursorUpdates.set(id,previous)
    }
    if(absent.some(id=>!cursorUpdates.has(id)))throw corrupt('来源对象的固定身份不存在。')
   }
   for(const id of absent)tombstones.push(id)
  }
  signal?.throwIfAborted()
  await this.warehouse.assertQuota(db,owner,scope,inserts.length+tombstones.length+migrationUpserted+migrationTombstoned)
  for(const plan of migrations)await applyMappingObjectMigration(plan,this.warehouse,this.events?.object?async(id,version)=>{await this.events!.object!(db,owner,{kind:'business-object',scope,type,id},String(version))}:undefined)
  for(const {item,capturedAt} of inserts){
   const inserted=await db.query(`insert into teloa_business_object_snapshots(owner_id,scope_id,object_type,object_id,object_version,snapshot_hash,snapshot,source_id,first_seen_at)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9) on conflict do nothing`,[owner,scope,type,item.id,item.version,businessObjectSnapshotHash(item),JSON.stringify(item),sourceId,capturedAt])
   if(inserted.rowCount!==1)throw new WorkError('teloa/conflict','业务对象版本被并发写入；本次同步未写入。')
   // 逐对象正式事件与写入同事务：只在标题/摘要/字段/删除位实质变化时发，与本地记录写口同一判据；普通重叠拉取（同值新版本）不制造事件。
   // 同步批次事件（events.sync）在调用方按本轮 run 另发，两者并存。
   if(this.events?.object&&eventContentChanged(latest.get(item.id)?.snapshot,item))await this.events.object(db,owner,{kind:'business-object',scope,type,id:item.id},String(item.version))
  }
  let tombstoned=0
  for(const id of tombstones)if(await this.warehouse.tombstone(db,owner,scope,type,id,sourceId)){
   tombstoned+=1
   if(this.events?.object){
    const version=(await db.query('select max(object_version) as v from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=$4',[owner,scope,type,id])).rows[0]?.v
    if(Number.isSafeInteger(Number(version)))await this.events.object(db,owner,{kind:'business-object',scope,type,id},String(version))
   }
  }
  if(cursorUpdates.size){
   const heads=(await db.query('select distinct on (object_id) object_id,object_version,snapshot_hash,snapshot from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=any($4::text[]) order by object_id,object_version desc',[owner,scope,type,[...cursorUpdates.keys()]])).rows
   for(const row of heads){
    storedSnapshot(row,scope,type)
    const id=String(row.object_id),timestamp=cursorUpdates.get(id)!,basis=objectCursorBasis(sourceKey,timestampBasis!,{version:Number(row.object_version),hash:String(row.snapshot_hash)})
    const updated=await db.query('update teloa_business_sync_object_ids set source_cursor=$7,source_cursor_basis=$8 where owner_id=$1 and scope_id=$2 and object_type=$3 and source_key=$4 and source_id=$5 and object_id=$6',[owner,scope,type,sourceKey,sourceId,id,timestamp.value,basis])
    if(updated.rowCount!==1)throw corrupt('来源对象的固定身份发生变化。')
   }
   if(heads.length!==cursorUpdates.size)throw corrupt('来源对象的当前快照不存在。')
  }
  // 实际收到的相同内容也登记为本轮已观察；仅登记成员不生成快照或工作事件。
  if(generation!==undefined&&ids.length)await db.query(`insert into teloa_business_sync_baseline_objects(owner_id,scope_id,mapping_id,generation,object_type,object_id)
   select $1,$2,$3,$4,$5,unnest($6::text[]) on conflict do nothing`,[owner,scope,mapping.id,generation,type,ids])
  if(inserts.length||tombstoned||migrationUpserted||migrationTombstoned)await markBusinessDataChanged(db,owner,scope)
  return {fetched:entries.length,upserted:inserts.length+migrationUpserted,tombstoned:tombstoned+migrationTombstoned}
 }

 private async record(db:PoolClient,owner:string,scope:string,mappingId:string,run:{runId:string;trigger:BusinessSyncTrigger;startedAt:string;finishedAt?:string;status:BusinessSyncRun['status'];outcome:Omit<Outcome,'nextCursor'>&{nextCursor?:string};error?:{code:WorkErrorCode;reason:string};generation?:number}):Promise<BusinessSyncRun>{
  const finishedAt=run.finishedAt??this.identity.now(),durationMs=Math.max(0,Date.parse(finishedAt)-Date.parse(run.startedAt))
   const row=(await db.query(`insert into teloa_business_sync_runs(owner_id,scope_id,mapping_id,run_id,trigger,started_at,finished_at,status,fetched,upserted,tombstoned,duration_ms,error_code,error_reason,next_cursor,throttled,baseline_generation)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,coalesce($17,(select max(generation) from teloa_business_sync_baselines where owner_id=$1 and scope_id=$2 and mapping_id=$3))) returning *`,
   [owner,scope,mappingId,run.runId,run.trigger,run.startedAt,finishedAt,run.status,run.outcome.fetched,run.outcome.upserted,run.outcome.tombstoned,durationMs,run.error?.code??null,run.error?.reason??null,run.outcome.nextCursor??null,run.status==='throttled',run.generation??null])).rows[0] as Record<string,unknown>
  return runOf(row,scope)
 }
}

/** 事件事实的连续核对上限，与本地记录读口同值。 */
const maxEventNoopVersions=100
/** 与本地记录写口同一「实质变化」判据：标题、摘要、字段、删除位；来源时间戳等不算。 */
function eventContentChanged(previous:Snapshot|undefined,next:Snapshot):boolean{
 return !previous||previous.title!==next.title||previous.summary!==next.summary||!isDeepStrictEqual(previous.fields,next.fields)||(previous.deletedAt??null)!==(next.deletedAt??null)
}

/** 当前版本（含 tombstone）子查询：compare 需要先取最大版本再看是否已删、是否本来源写入，与 `currentVersionSubquery` 同一口径。 */
function currentVersionOf():string{
 return '(select distinct on (object_id) object_id,snapshot,source_id from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2 and object_type=$3 order by object_id,object_version desc)'
}

function storedSnapshot(row:Record<string,unknown>,scope:string,type:string):Snapshot{
 let stored:Snapshot
 try{stored=readBusinessObjectSnapshot(row.snapshot,scope)}catch{throw corrupt('固定业务对象快照格式不正确。')}
 if(stored.type!==type||stored.id!==row.object_id||stored.version!==Number(row.object_version)||businessObjectSnapshotHash(stored)!==row.snapshot_hash)throw corrupt('固定业务对象快照与摘要不一致。')
 return stored
}

/** 库里读出的同步记录过契约读取器；读取器的回包码在这里一律改成 storage-corrupt（坏的是存储，不是宿主）。 */
function runOf(row:Record<string,unknown>,scope:string):BusinessSyncRun{
 try{
  return readBusinessSyncRun({
   id:row.run_id,mappingId:row.mapping_id,scope:row.scope_id,startedAt:iso(row.started_at),finishedAt:iso(row.finished_at),status:row.status,
   upserted:row.upserted,tombstoned:row.tombstoned,fetched:row.fetched,durationMs:row.duration_ms,
   ...(row.error_code===null?{}:{error:{code:row.error_code,reason:row.error_reason}}),
   ...(row.next_cursor===null?{}:{nextCursor:row.next_cursor}),trigger:row.trigger,
  },scope)
 }catch{throw corrupt('同步记录损坏，已停止读取。')}
}
