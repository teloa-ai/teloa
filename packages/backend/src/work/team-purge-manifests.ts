import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,isBusinessScopeKey,isRecord} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {TeamPurgeCommandRequest} from './team-purge-commands.ts'
import {lockTeamWorkLifecycle} from './team-work-lifecycle.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {assertTeamPurgeAbsent} from './team-purge-command-state.ts'

const blockers=['not-scanned','unknown-reference','source-changed','active-writer','missing-content','unsupported-store','limit'] as const
type Blocker=typeof blockers[number]
type Evidence=Readonly<{evidenceHash:string;blockedBy:readonly Blocker[]}>
/** 表名和主键只标识核对事实，不能直接拼成 SQL；执行仍须使用对应资源的固定适配器。 */
export type TeamPurgeDatabaseRow=Readonly<{table:string;key:Readonly<Record<string,string|number>>;rowHash:string;action:'purge'|'retain';referenceHash:string}>
export type TeamPurgeNativeFile=Readonly<{name:string;bytes:number;sha256:string}>
export type TeamPurgeNativeSnapshot=Readonly<{snapshotHash:string;manifestHash:string;files:readonly TeamPurgeNativeFile[]}>
export type TeamPurgeNativeTarget=Readonly<{sessionId:string;referenceHash:string}> & (
 |Readonly<{action:'purge';snapshot:TeamPurgeNativeSnapshot}>
 |Readonly<{action:'retain';snapshot:TeamPurgeNativeSnapshot|null}>
)
/** 文件别名和共享原件分别列项；只有 native-file 使用显示文件名作为物理身份的一部分。 */
export type TeamPurgeManagedFile=Readonly<{store:'native-image'|'native-file'|'native-file-object'|'artifact-snapshot'|'managed-file'|'markdown-knowledge';id:string;name:string|null;bytes:number;sha256:string;action:'purge'|'retain';referenceHash:string}>
/** 内部执行清单，不能从客户端摘要或目录计数推导；每个存储的准备器负责真实归属与完整性。 */
export type TeamPurgeManifestBody=Readonly<{
 schema:'teloa.team-purge-manifest/v1';ownerId:string;requestId:string;scope:string;archiveRequestId:string;impactHash:string
 database:Evidence&Readonly<{rows:readonly TeamPurgeDatabaseRow[]}>
 native:Evidence&Readonly<{sessions:readonly TeamPurgeNativeTarget[]}>
 files:Evidence&Readonly<{items:readonly TeamPurgeManagedFile[]}>
}>
export type TeamPurgeManifest=Readonly<{body:TeamPurgeManifestBody;manifestHash:string;preparedAt:string;recordHash:string}>
export type TeamPurgeNativeManifest=TeamPurgeManifestBody['native']
const invalid=()=>new WorkError('teloa/invalid-input','团队清除固定清单格式不完整。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','团队清除固定清单已损坏。')
const changed=()=>new WorkError('teloa/conflict','同一清除请求不能更换固定清单。')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const text=(v:unknown,n=512):v is string=>typeof v==='string'&&v.length>0&&v.length<=n&&!/[\x00-\x1f]/.test(v)
const count=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>=0
const action=(v:unknown):v is 'purge'|'retain'=>v==='purge'||v==='retain'
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0
function exact(value:unknown,keys:readonly string[]):Record<string,unknown>{if(!isRecord(value)||Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))throw invalid();return value}
function freeze<T>(value:T):T{if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value)}return value}
// 本清单和原生 SDK 同用 UTF-16 码元排序，避免机器 locale 改变持久摘要；数组保留次序。
const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):isRecord(value)?Object.fromEntries(Object.entries(value).sort(([a],[b])=>compare(a,b)).map(([key,child])=>[key,canonical(child)])):value
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex')
export const teamPurgeManifestEvidenceHash=hash
function evidence(value:Record<string,unknown>):Evidence{
 if(!digest(value.evidenceHash)||!Array.isArray(value.blockedBy)||value.blockedBy.length>blockers.length||new Set(value.blockedBy).size!==value.blockedBy.length||value.blockedBy.some(v=>!blockers.includes(v as Blocker)))throw invalid()
 return {evidenceHash:value.evidenceHash,blockedBy:[...value.blockedBy].sort() as Blocker[]}
}
function entries<T>(value:unknown,read:(v:unknown)=>T,key:(v:T)=>string):T[]{
 if(!Array.isArray(value)||value.length>10000)throw invalid()
 const rows=value.map(read).sort((a,b)=>compare(key(a),key(b)))
 if(rows.some((row,i)=>i>0&&key(rows[i-1]!)===key(row)))throw invalid()
 return rows
}
function databaseRow(value:unknown):TeamPurgeDatabaseRow{
 const r=exact(value,['table','key','rowHash','action','referenceHash'])
 if(typeof r.table!=='string'||!/^teloa_[a-z][a-z0-9_]{0,100}$/.test(r.table)||!isRecord(r.key)||Object.keys(r.key).length<1||Object.keys(r.key).length>8||!digest(r.rowHash)||!digest(r.referenceHash)||!action(r.action))throw invalid()
 const key:Record<string,string|number>={}
 for(const [name,v]of Object.entries(r.key).sort(([a],[b])=>compare(a,b))){if(!/^[a-z][a-z0-9_]{0,63}$/.test(name)||!(text(v)||typeof v==='number'&&Number.isSafeInteger(v)))throw invalid();key[name]=v}
 return {table:r.table,key,rowHash:r.rowHash,action:r.action,referenceHash:r.referenceHash}
}
function nativeTarget(value:unknown):TeamPurgeNativeTarget{
 const r=exact(value,['sessionId','referenceHash','action','snapshot'])
 if(typeof r.sessionId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(r.sessionId)||!digest(r.referenceHash)||!action(r.action))throw invalid()
 if(r.snapshot===null){if(r.action!=='retain')throw invalid();return {sessionId:r.sessionId,referenceHash:r.referenceHash,action:'retain',snapshot:null}}
 const s=exact(r.snapshot,['snapshotHash','manifestHash','files'])
 if(!digest(s.snapshotHash)||!digest(s.manifestHash)||!Array.isArray(s.files)||s.files.length!==1)throw invalid()
 const f=exact(s.files[0],['name','bytes','sha256'])
 if(typeof f.name!=='string'||!/^session\.v4\.jsonl(?:\.zstd)?$/.test(f.name)||!count(f.bytes)||f.bytes===0||!digest(f.sha256))throw invalid()
 const files=[{name:f.name,bytes:f.bytes,sha256:f.sha256}]
 if(hash({sessionId:r.sessionId,snapshotHash:s.snapshotHash,files})!==s.manifestHash)throw invalid()
 return {sessionId:r.sessionId,referenceHash:r.referenceHash,action:r.action,snapshot:{snapshotHash:s.snapshotHash,manifestHash:s.manifestHash,files}}
}
function managedFile(value:unknown):TeamPurgeManagedFile{
 const r=exact(value,['store','id','name','bytes','sha256','action','referenceHash'])
 if(typeof r.store!=='string'||!['native-image','native-file','native-file-object','artifact-snapshot','managed-file','markdown-knowledge'].includes(r.store)||typeof r.id!=='string'||!/^[a-zA-Z0-9_.:-]{1,512}$/.test(r.id)||r.id==='.'||r.id==='..'||!count(r.bytes)||!digest(r.sha256)||!digest(r.referenceHash)||!action(r.action))throw invalid()
 if(r.store==='native-file'?(!text(r.name,255)||/[\\/]/.test(r.name)||r.name==='.'||r.name==='..'):r.name!==null)throw invalid()
 if(r.store.startsWith('native-')&&r.id!=='sha256:'+r.sha256||r.store==='native-image'&&r.bytes===0||r.store==='artifact-snapshot'&&!digest(r.id))throw invalid()
 if(r.store==='markdown-knowledge'){
  const [workspace,knowledge,sha256,...extra]=r.id.split(':')
  if(!workspace||!/^[a-zA-Z0-9_-]{1,128}$/.test(workspace)||!uuid(knowledge)||sha256!==r.sha256||extra.length||r.action!=='purge'||r.bytes<1||r.bytes>2097152)throw invalid()
 }
 return {store:r.store as TeamPurgeManagedFile['store'],id:r.id,name:r.name as string|null,bytes:r.bytes,sha256:r.sha256,action:r.action,referenceHash:r.referenceHash}
}
/** 原生准备器与完整清单共用同一格式和真实文件摘要校验。 */
export function readTeamPurgeNativeManifest(value:unknown):TeamPurgeNativeManifest{
 const n=exact(value,['evidenceHash','blockedBy','sessions'])
 return freeze({...evidence(n),sessions:entries(n.sessions,nativeTarget,row=>row.sessionId)})
}
/** 只验证完整格式、重复身份与原生摘要，绝不把格式正确当成归属授权。 */
export function readTeamPurgeManifestBody(value:unknown):TeamPurgeManifestBody{
 const r=exact(value,['schema','ownerId','requestId','scope','archiveRequestId','impactHash','database','native','files'])
 if(r.schema!=='teloa.team-purge-manifest/v1'||!text(r.ownerId,128)||!r.ownerId.trim()||!uuid(r.requestId)||!uuid(r.archiveRequestId)||!isBusinessScopeKey(r.scope)||r.scope==='general'||!digest(r.impactHash))throw invalid()
 const d=exact(r.database,['evidenceHash','blockedBy','rows']),f=exact(r.files,['evidenceHash','blockedBy','items'])
 const body:TeamPurgeManifestBody={schema:r.schema,ownerId:r.ownerId,requestId:r.requestId,scope:r.scope,archiveRequestId:r.archiveRequestId,impactHash:r.impactHash,
  database:{...evidence(d),rows:entries(d.rows,databaseRow,row=>JSON.stringify([row.table,row.key]))},
  native:readTeamPurgeNativeManifest(r.native),
  files:{...evidence(f),items:entries(f.items,managedFile,row=>JSON.stringify([row.store,row.id,row.name]))}}
 if(Buffer.byteLength(JSON.stringify(body))>8*1024*1024)throw invalid()
 return freeze(body)
}
function actorScope(actor:TeamConfigurationActor,scope:string){if(!actor||!text(actor.ownerId,128)||!actor.ownerId.trim()||!Array.isArray(actor.scopeIds)||!actor.scopeIds.includes(scope))throw new WorkError('teloa/forbidden','只能读取或保存本人所选团队的清除清单。')}
function record(body:TeamPurgeManifestBody,preparedAt:string):TeamPurgeManifest{
 const manifestHash=hash(body);return freeze({body,manifestHash,preparedAt,recordHash:hash({manifestHash,preparedAt})})
}
export function teamPurgeManifestCommand(value:TeamPurgeManifest):TeamPurgeCommandRequest{
 const {requestId,scope,archiveRequestId,impactHash}=value.body;return Object.freeze({requestId,scope,archiveRequestId,impactHash,manifestHash:value.manifestHash})
}
function readRow(row:Record<string,any>):TeamPurgeManifest{
 try{
  const body=readTeamPurgeManifestBody(row.body),value=record(body,row.created_at.toISOString())
  if(row.owner_id!==body.ownerId||row.request_id!==body.requestId||row.scope!==body.scope||row.archive_request_id!==body.archiveRequestId||row.impact_hash!==body.impactHash||row.manifest_hash!==value.manifestHash||row.record_hash!==value.recordHash)throw corrupt()
  return value
 }catch{throw corrupt()}
}
export async function readTeamPurgeManifestInTransaction(db:Pick<PoolClient,'query'>,owner:string,requestId:string):Promise<TeamPurgeManifest|undefined>{
 const row=(await db.query('select * from teloa_team_purge_manifests where owner_id=$1 and request_id=$2',[owner,requestId])).rows[0];return row?readRow(row):undefined
}
/** 命令必须绑定已落盘的完整清单；各存储仍须在实际操作边界重新核验当前引用和权限。 */
export async function requireTeamPurgeManifest(db:Pick<PoolClient,'query'>,actor:TeamConfigurationActor,input:TeamPurgeCommandRequest):Promise<TeamPurgeManifest>{
 actorScope(actor,input.scope)
 const saved=await readTeamPurgeManifestInTransaction(db,actor.ownerId,input.requestId)
 if(!saved)throw new WorkError('teloa/not-found','完整固定清单尚未保存，不能接受清除请求。')
 if(hash(teamPurgeManifestCommand(saved))!==hash(input))throw changed()
 if([saved.body.database,saved.body.native,saved.body.files].some(part=>part.blockedBy.length))throw new WorkError('teloa/conflict','清单仍有未核对的内容或引用，不能开始清除。',{reason:'team-purge-manifest-incomplete'})
 return saved
}

/** 只供宿主准备器保存核对事实，无模型工具或客户端任意上传入口；保存不产生清除许可。 */
export class TeamPurgeManifestStore{
 readonly pool:Pool;readonly identity:{now:()=>string}
 constructor(pool:Pool,identity:{now:()=>string}){this.pool=pool;this.identity=identity}
 async get(actor:TeamConfigurationActor,input:unknown):Promise<TeamPurgeManifest|undefined>{
  const r=exact(input,['requestId','scope']);if(!uuid(r.requestId)||!isBusinessScopeKey(r.scope)||r.scope==='general')throw invalid();actorScope(actor,r.scope)
  const found=await readTeamPurgeManifestInTransaction(this.pool,actor.ownerId,r.requestId)
  if(found&&found.body.scope!==r.scope)throw changed();return found
 }
 async save(actor:TeamConfigurationActor,value:unknown):Promise<TeamPurgeManifest>{
  const body=readTeamPurgeManifestBody(value);actorScope(actor,body.scope)
  if(actor.ownerId!==body.ownerId)throw new WorkError('teloa/forbidden','固定清单不能更换本人身份。')
  const db=await this.pool.connect()
  try{
   await db.query('begin')
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/team-purge-request',actor.ownerId,body.requestId])])
   await lockTeamWorkLifecycle(db,actor.ownerId,body.scope);await lockBusinessConfiguration(db,actor.ownerId,body.scope)
   const previous=await readTeamPurgeManifestInTransaction(db,actor.ownerId,body.requestId)
   if(previous){if(previous.manifestHash!==hash(body))throw changed();await db.query('commit');return previous}
   await assertTeamPurgeAbsent(db,actor.ownerId,[body.scope])
   const gate=(await db.query('select g.state,g.request_id from teloa_business_scopes s join teloa_team_work_gates g using(owner_id,scope) where s.owner_id=$1 and s.scope=$2 for share of g',[actor.ownerId,body.scope])).rows[0]
   if(!gate||gate.state!=='archived'||gate.request_id!==body.archiveRequestId)throw new WorkError('teloa/version-conflict','团队或原归档状态已变化，请重新核对清除清单。')
   const at=this.identity.now();if(typeof at!=='string'||!Number.isFinite(Date.parse(at))||new Date(at).toISOString()!==at)throw invalid()
   const saved=record(body,at)
   await db.query('insert into teloa_team_purge_manifests values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[body.ownerId,body.requestId,body.scope,body.archiveRequestId,body.impactHash,saved.manifestHash,JSON.stringify(body),at,saved.recordHash])
   const result=await readTeamPurgeManifestInTransaction(db,actor.ownerId,body.requestId);if(!result)throw corrupt()
   await db.query('commit');return result
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }
}
