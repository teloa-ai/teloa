import {isDeepStrictEqual} from 'node:util'
import type {Pool,PoolClient} from 'pg'
import {WorkError,isBusinessScopeKey,readIndustryUnloadRequest,resourceId} from '@teloa/contract'
import {initializeTeamWorkLifecycle,assertTeamNewWork} from './team-work-lifecycle.ts'
import {assertRoleAcceptsNewWork} from './role-retirement.ts'

export type TeamNativeInput={sessionId:string;messageId:string;nativeRequestId:string|null;payloadSha256:string;runtimeId:string;replacesSha256?:string}
export type TeamNativeRoot=Omit<TeamNativeInput,'runtimeId'|'replacesSha256'>
export type TeamNativeActor={scopes:readonly string[];binding:string;roleIds?:readonly string[]}
export type TeamNativeReservation=Readonly<{id:string;scopes:readonly string[];reused?:true}>
export type TeamNativeEvidence={seq:number;sha256:string}
export type TeamNativePendingWork=TeamNativeRoot&{id:string;accepted:TeamNativeEvidence|null}
export type TeamNativeRecoveredWork={state:'ended'|'cancelled';accepted:TeamNativeEvidence;terminal:TeamNativeEvidence}
const invalid=()=>new WorkError('teloa/invalid-input','原生工作登记缺少固定输入身份。')
const conflict=()=>new WorkError('teloa/conflict','原输入已有受理记录，请核对原会话，不能重新发布。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','原生工作登记损坏，不能据此完成归档。')
const text=(v:unknown,max=256):v is string=>typeof v==='string'&&v.length>0&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
function root(value:TeamNativeRoot){if(!value||!text(value.sessionId,128)||!text(value.messageId)||value.nativeRequestId!==null&&!text(value.nativeRequestId)||!digest(value.payloadSha256))throw invalid()}
function evidence(value:TeamNativeEvidence){if(!value||!Number.isSafeInteger(value.seq)||value.seq<0||!digest(value.sha256))throw invalid()}
function readPendingWork(row:Record<string,any>):TeamNativePendingWork{
 const result={id:row.id,sessionId:row.session_id,messageId:row.message_id,nativeRequestId:row.native_request_id,payloadSha256:row.payload_sha256,accepted:row.accepted_evidence}
 try{if(!resourceId(result.id))throw invalid();root(result);if(result.accepted!==null)evidence(result.accepted)}catch{throw corrupt()}
 return result
}
function assertRecoveredWork(owner:string,input:TeamNativePendingWork,proof:TeamNativeRecoveredWork):void{
 if(!text(owner,128)||!resourceId(input.id)||!['ended','cancelled'].includes(proof.state))throw invalid()
 root(input);evidence(proof.accepted);evidence(proof.terminal)
 if(proof.terminal.seq<=proof.accepted.seq||input.accepted&&!isDeepStrictEqual(input.accepted,proof.accepted))throw invalid()
}

export async function initializeTeamNativeWork(pool:Pool):Promise<void>{
 await initializeTeamWorkLifecycle(pool)
 await pool.query(`create table if not exists teloa_team_native_work(
  id uuid primary key,owner_id text not null,session_id text not null,message_id text not null,native_request_id text,
  payload_sha256 text not null check(payload_sha256 ~ '^[a-f0-9]{64}$'),runtime_id uuid not null,
  scopes text[] not null check(cardinality(scopes)>0),binding text not null check(binding ~ '^[a-f0-9]{64}$'),
  state text not null check(state in ('reserved','accepted','ended','rejected','cancelled')),replaces_id uuid references teloa_team_native_work(id),
  accepted_evidence jsonb,terminal_evidence jsonb,created_at timestamptz not null,updated_at timestamptz not null,
  check(updated_at>=created_at)
 );alter table teloa_team_native_work add column if not exists role_ids uuid[] not null default '{}';
 create index if not exists teloa_team_native_work_open on teloa_team_native_work(owner_id,id) where state in ('reserved','accepted');
 create index if not exists teloa_team_native_work_message on teloa_team_native_work(owner_id,session_id,message_id);`)
}

/** 先持久登记再发布输入。宿主消失或发布结果不明时保持阻塞，不凭超时、空闲或缺失会话推断结束。 */
export class TeamNativeWorkService{
 readonly pool:Pool;readonly identity:{id:()=>string;now:()=>string}
 private readonly receipts=new WeakMap<TeamNativeReservation,{owner:string;input:TeamNativeInput;replacedId:string|null}>()
 constructor(pool:Pool,identity:{id:()=>string;now:()=>string}){this.pool=pool;this.identity=identity}
 async reserve(owner:string,input:TeamNativeInput,inspect:(db:PoolClient)=>Promise<TeamNativeActor|null>,assertCurrent:()=>void):Promise<TeamNativeReservation|null>{
  if(!text(owner,128)||!resourceId(input.runtimeId)||input.replacesSha256!==undefined&&!digest(input.replacesSha256))throw invalid();root(input)
  const db=await this.pool.connect()
  try{
   await db.query('begin')
   // 与会话归属修改共用锁：首条输入尚未 append 时也不能换业务。
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/conversation-work',owner,'context:'+input.sessionId])])
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/native-work',owner,input.sessionId,input.messageId])])
   const actor=await inspect(db);assertCurrent()
   if(!actor){await db.query('commit');return null}
   const scopes=[...new Set(actor.scopes)].sort(),roleIds=[...new Set(actor.roleIds??[])].sort()
   if(!scopes.length||scopes.length>1000||scopes.some(scope=>!isBusinessScopeKey(scope))||!digest(actor.binding)||roleIds.length>32||roleIds.some(id=>!resourceId(id)))throw invalid()
   for(const roleId of roleIds)await assertRoleAcceptsNewWork(db,owner,roleId)
   const history=(await db.query('select * from teloa_team_native_work where owner_id=$1 and session_id=$2 and message_id=$3 order by id for update',[owner,input.sessionId,input.messageId])).rows
   const open=history.filter(row=>['reserved','accepted'].includes(row.state)),replaced=input.replacesSha256===undefined?undefined:open.find(row=>row.payload_sha256===input.replacesSha256&&row.native_request_id===input.nativeRequestId)
   if(input.replacesSha256!==undefined?open.length!==1||!replaced:history.some(row=>row.state!=='rejected'))throw conflict()
   const previous=history.find(row=>row.state==='rejected'&&row.payload_sha256===input.payloadSha256&&row.native_request_id===input.nativeRequestId&&row.runtime_id===input.runtimeId&&row.replaces_id===(replaced?.id??null)&&row.binding===actor.binding&&isDeepStrictEqual(row.scopes,scopes)&&isDeepStrictEqual(row.role_ids,roleIds))
   if(!replaced&&history.length&&!previous)throw conflict()
   await assertTeamNewWork(db,owner,scopes);assertCurrent()
   // 原文未变的队列编辑沿用同一工作；不制造同身份的第二个待办。
   if(replaced?.payload_sha256===input.payloadSha256){
    if(replaced.binding!==actor.binding||!isDeepStrictEqual(replaced.scopes,scopes)||!isDeepStrictEqual(replaced.role_ids,roleIds))throw conflict()
    await db.query('commit')
    const result=Object.freeze({id:replaced.id,scopes:Object.freeze(scopes),reused:true as const});this.receipts.set(result,{owner,input:structuredClone(input),replacedId:null});return result
   }
   const id=previous?.id??this.identity.id(),now=this.identity.now()
   if(previous)await db.query("update teloa_team_native_work set state='reserved',updated_at=greatest(updated_at,$3) where owner_id=$1 and id=$2",[owner,id,now])
   else await db.query("insert into teloa_team_native_work(id,owner_id,session_id,message_id,native_request_id,payload_sha256,runtime_id,scopes,binding,state,created_at,updated_at,replaces_id,role_ids) values($1,$2,$3,$4,$5,$6,$7,$8,$9,'reserved',$10,$10,$11,$12)",[id,owner,input.sessionId,input.messageId,input.nativeRequestId,input.payloadSha256,input.runtimeId,scopes,actor.binding,now,replaced?.id??null,roleIds])
   assertCurrent();await db.query('commit')
   const result=Object.freeze({id,scopes:Object.freeze(scopes)});this.receipts.set(result,{owner,input:structuredClone(input),replacedId:replaced?.id??null});return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 /** 只有本进程真正取得的登记对象可确认发布或释放未发布输入；序列化对象不能调用此口。 */
 async published(receipt:TeamNativeReservation,accepted:TeamNativeEvidence|null):Promise<void>{
  const proof=this.receipts.get(receipt);if(!proof)throw invalid();if(accepted)evidence(accepted)
  const db=await this.pool.connect()
  try{
   await db.query('begin')
   const found=(await db.query('select * from teloa_team_native_work where owner_id=$1 and id=any($2::uuid[]) order by id for update',[proof.owner,[receipt.id,...proof.replacedId?[proof.replacedId]:[]]])).rows,row=found.find(row=>row.id===receipt.id)
   if(!row||!receipt.reused&&row.runtime_id!==proof.input.runtimeId)throw corrupt()
   if(receipt.reused){
    if(!['reserved','accepted','ended','cancelled'].includes(row.state))throw corrupt()
    if(accepted&&row.state==='reserved')await db.query("update teloa_team_native_work set state='accepted',accepted_evidence=$3,updated_at=greatest(updated_at,$4) where owner_id=$1 and id=$2",[proof.owner,receipt.id,accepted,this.identity.now()])
    await db.query('commit');this.receipts.delete(receipt);return
   }
   if(row.state==='reserved')await db.query('update teloa_team_native_work set state=$3,accepted_evidence=$4,updated_at=greatest(updated_at,$5) where owner_id=$1 and id=$2',[proof.owner,receipt.id,accepted?'accepted':'rejected',accepted,this.identity.now()])
   else{
    if(accepted===null&&!['rejected','cancelled'].includes(row.state)||accepted!==null&&!['accepted','ended','cancelled'].includes(row.state))throw corrupt()
    if(accepted&&row.accepted_evidence&&!isDeepStrictEqual(row.accepted_evidence,accepted))throw corrupt()
    if(accepted&&!row.accepted_evidence)await db.query('update teloa_team_native_work set accepted_evidence=$3 where owner_id=$1 and id=$2',[proof.owner,receipt.id,accepted])
   }
   if(accepted&&proof.replacedId){
    const prior=found.find(row=>row.id===proof.replacedId);if(!prior||!['reserved','accepted','cancelled'].includes(prior.state))throw corrupt()
    await db.query("update teloa_team_native_work set state='cancelled',terminal_evidence=$3,updated_at=greatest(updated_at,$4) where owner_id=$1 and id=$2 and state in ('reserved','accepted')",[proof.owner,proof.replacedId,accepted,this.identity.now()])
   }
   await db.query('commit');this.receipts.delete(receipt)
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 /** 只接真实最终取消回执；领取输入没有 cancelled 事实，不能调用此口。 */
 async cancelled(owner:string,roots:readonly TeamNativeRoot[],proof:TeamNativeEvidence):Promise<void>{
  if(!text(owner,128)||roots.length>1000)throw invalid();roots.forEach(root);evidence(proof)
  const db=await this.pool.connect()
  try{
   await db.query('begin')
   const rows=(await db.query(`select w.id from teloa_team_native_work w join jsonb_to_recordset($2::jsonb) as wanted(session_id text,message_id text,native_request_id text,payload_sha256 text)
    on wanted.session_id=w.session_id and wanted.message_id=w.message_id and wanted.payload_sha256=w.payload_sha256 and wanted.native_request_id is not distinct from w.native_request_id
    where w.owner_id=$1 and w.state in ('reserved','accepted') order by w.id for update of w`,[owner,JSON.stringify(roots.map(r=>({session_id:r.sessionId,message_id:r.messageId,native_request_id:r.nativeRequestId,payload_sha256:r.payloadSha256})))])).rows
   if(rows.length)await db.query("update teloa_team_native_work set state='cancelled',terminal_evidence=$3,updated_at=greatest(updated_at,$4) where owner_id=$1 and id=any($2::uuid[])",[owner,rows.map(row=>row.id),proof,this.identity.now()])
   await db.query('commit')
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 /** 冷恢复仅关联原生登记，不替代原任务或会话的恢复授权，也不创建新输入。 */
 async continuing(owner:string,roots:readonly TeamNativeRoot[]):Promise<TeamNativeRoot[]>{
  if(!text(owner,128)||!Array.isArray(roots)||roots.length>1000)throw invalid();roots.forEach(root)
  const rows=(await this.pool.query(`select w.*,wanted.payload_sha256 as expected_hash,wanted.native_request_id as expected_request from teloa_team_native_work w
   join jsonb_to_recordset($2::jsonb) as wanted(session_id text,message_id text,native_request_id text,payload_sha256 text) on wanted.session_id=w.session_id and wanted.message_id=w.message_id and wanted.payload_sha256=w.payload_sha256
   where w.owner_id=$1`,[owner,JSON.stringify(roots.map(r=>({session_id:r.sessionId,message_id:r.messageId,native_request_id:r.nativeRequestId,payload_sha256:r.payloadSha256})))])).rows
  const active=rows.filter(row=>row.state==='reserved'||row.state==='accepted')
  const key=(row:typeof rows[number])=>JSON.stringify([row.session_id,row.message_id,row.payload_sha256,row.native_request_id])
  const open=new Set(active.map(key))
  for(const row of rows)if(row.payload_sha256!==row.expected_hash||row.native_request_id!==row.expected_request||
   !open.has(key(row)))throw conflict()
  return active.map(row=>({sessionId:row.session_id,messageId:row.message_id,nativeRequestId:row.native_request_id,payloadSha256:row.payload_sha256}))
 }

 /** 宿主只核对仍在等待的原归档，以及阻塞这个团队的实际会话输入。 */
 async pendingForUnload(owner:string,value:unknown):Promise<TeamNativePendingWork[]>{
  if(!text(owner,128))throw invalid()
  const {requestId,loadId,expectedMappingHash}=readIndustryUnloadRequest(value)
  const rows=(await this.pool.query(`select w.id,w.session_id,w.message_id,w.native_request_id,w.payload_sha256,w.accepted_evidence
   from teloa_team_work_gates g join teloa_team_native_work w on w.owner_id=g.owner_id and g.scope=any(w.scopes)
   where g.owner_id=$1 and g.state='draining' and g.request_id=$2 and g.load_id=$3 and g.mapping_hash=$4
    and w.state in ('reserved','accepted') order by w.id limit 100`,[owner,requestId,loadId,expectedMappingHash])).rows
  return rows.map(readPendingWork)
 }
 /** 只由正式持久日志核对端口提供终态。与原发布并发时必须匹配同一受理证据。 */
 async reconcileForUnload(owner:string,value:unknown,input:TeamNativePendingWork,proof:TeamNativeRecoveredWork):Promise<boolean>{
  assertRecoveredWork(owner,input,proof)
  const {requestId,loadId,expectedMappingHash}=readIndustryUnloadRequest(value)
  return !!(await this.pool.query(`with gate as (
    select scope from teloa_team_work_gates where owner_id=$1 and state='draining' and request_id=$2 and load_id=$3 and mapping_hash=$4 for share
   ) update teloa_team_native_work w set state=$10,accepted_evidence=$11,terminal_evidence=$12,updated_at=greatest(updated_at,$13)
   from gate where w.owner_id=$1 and gate.scope=any(w.scopes) and w.id=$5 and w.session_id=$6 and w.message_id=$7
   and w.native_request_id is not distinct from $8 and w.payload_sha256=$9 and w.state in ('reserved','accepted')
   and (w.accepted_evidence is null or w.accepted_evidence=$11::jsonb)`,[owner,requestId,loadId,expectedMappingHash,input.id,input.sessionId,input.messageId,input.nativeRequestId,input.payloadSha256,proof.state,JSON.stringify(proof.accepted),JSON.stringify(proof.terminal),this.identity.now()])).rowCount
 }
 async pendingForRoleRetirement(owner:string,roleId:string):Promise<TeamNativePendingWork[]>{
  if(!text(owner,128)||!resourceId(roleId))throw invalid()
  const rows=(await this.pool.query(`select w.id,w.session_id,w.message_id,w.native_request_id,w.payload_sha256,w.accepted_evidence
   from teloa_roles r join teloa_team_native_work w on w.owner_id=r.owner_id and r.id=any(w.role_ids)
   where r.owner_id=$1 and r.id=$2 and r.state<>'retired' and r.retirement is not null
    and w.state in ('reserved','accepted') order by w.id limit 100`,[owner,roleId])).rows
  return rows.map(readPendingWork)
 }
 async reconcileForRoleRetirement(owner:string,roleId:string,input:TeamNativePendingWork,proof:TeamNativeRecoveredWork):Promise<boolean>{
  if(!resourceId(roleId))throw invalid()
  assertRecoveredWork(owner,input,proof)
  return !!(await this.pool.query(`with role as (
    select id from teloa_roles where owner_id=$1 and id=$2 and state<>'retired' and retirement is not null for share
   ) update teloa_team_native_work w set state=$8,accepted_evidence=$9,terminal_evidence=$10,updated_at=greatest(updated_at,$11)
   from role where w.owner_id=$1 and role.id=any(w.role_ids) and w.id=$3 and w.session_id=$4 and w.message_id=$5
   and w.native_request_id is not distinct from $6 and w.payload_sha256=$7 and w.state in ('reserved','accepted')
   and (w.accepted_evidence is null or w.accepted_evidence=$9::jsonb)`,[owner,roleId,input.id,input.sessionId,input.messageId,input.nativeRequestId,input.payloadSha256,proof.state,JSON.stringify(proof.accepted),JSON.stringify(proof.terminal),this.identity.now()])).rowCount
 }
 /** 只由正式私有检查点调用；按完整受理根批量核对，不从会话标题或当下业务标签反推归属。 */
 async checkpoint(owner:string,roots:readonly TeamNativeRoot[],input:{terminal?:TeamNativeEvidence;required:boolean},assertCurrent:()=>void):Promise<void>{
  if(!text(owner,128)||!Array.isArray(roots)||roots.length>1000)throw invalid();roots.forEach(root);if(input.terminal)evidence(input.terminal)
  if(!roots.length)return
  const db=await this.pool.connect()
  try{
   await db.query('begin');assertCurrent()
   const rows=(await db.query(`select w.*,wanted.payload_sha256 as expected_hash,wanted.native_request_id as expected_request from teloa_team_native_work w
    join jsonb_to_recordset($2::jsonb) as wanted(session_id text,message_id text,native_request_id text,payload_sha256 text) on wanted.session_id=w.session_id and wanted.message_id=w.message_id and wanted.payload_sha256=w.payload_sha256
    where w.owner_id=$1 and w.state not in ('rejected','cancelled') order by w.id for update of w`,[owner,JSON.stringify(roots.map(r=>({session_id:r.sessionId,message_id:r.messageId,native_request_id:r.nativeRequestId,payload_sha256:r.payloadSha256})))])).rows
   if(input.required&&!rows.some(row=>row.state==='reserved'||row.state==='accepted'))throw conflict()
   for(const row of rows)if(row.payload_sha256!==row.expected_hash||row.native_request_id!==row.expected_request||!['reserved','accepted','ended'].includes(row.state))throw corrupt()
   if(rows.length)await db.query("update teloa_team_native_work set state=case when $3::jsonb is null then 'accepted' else 'ended' end,terminal_evidence=coalesce($3::jsonb,terminal_evidence),updated_at=greatest(updated_at,$4) where owner_id=$1 and id=any($2::uuid[]) and state in ('reserved','accepted')",[owner,rows.map(row=>row.id),input.terminal??null,this.identity.now()])
   assertCurrent();await db.query('commit')
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
}
