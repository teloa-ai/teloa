import type {Pool,PoolClient} from 'pg'
import {WorkError,isBusinessScopeKey,isRecord} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import {lockTeamWorkLifecycle} from './team-work-lifecycle.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {assertTeamPurgeAbsent} from './team-purge-command-state.ts'
import {teamConfigurationHash as hash} from './team-configuration-composition.ts'
import {requireTeamPurgeManifest,type TeamPurgeManifest} from './team-purge-manifests.ts'

export type TeamPurgeCommandRequest=Readonly<{requestId:string;scope:string;archiveRequestId:string;impactHash:string;manifestHash:string}>
export type TeamPurgeCommand=Readonly<{ownerId:string;request:TeamPurgeCommandRequest;reservedAt:string;recordHash:string;state:'reserved'|'started'|'cancelled';phaseAt?:string;phaseHash?:string}>
export type TeamPurgeCommandPorts={
 /** 来自本人确认或原持久命令的执行授权；不是客户端传入的布尔值。 */
 authorize:(actor:TeamConfigurationActor,request:TeamPurgeCommandRequest,action:'reserve'|'start'|'cancel')=>Promise<WorkAccessLease>
 /** 固定清单已由服务从数据库读取并校验；端口在同一事务中核对其与当前引用、内容及权限的一致性。 */
 verifyManifest:(db:PoolClient,actor:TeamConfigurationActor,request:TeamPurgeCommandRequest,manifest:TeamPurgeManifest)=>Promise<WorkAccessLease>
}
const invalid=()=>new WorkError('teloa/invalid-input','团队清除请求格式不正确。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','团队清除请求或阶段记录损坏。')
const conflict=()=>new WorkError('teloa/conflict','同一清除请求不能更换团队、归档身份或固定清单。')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const digest=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
function request(value:unknown):TeamPurgeCommandRequest{
 const keys=['requestId','scope','archiveRequestId','impactHash','manifestHash']
 if(!isRecord(value)||Object.keys(value).length!==keys.length||keys.some(k=>!Object.hasOwn(value,k))||!uuid(value.requestId)||!uuid(value.archiveRequestId)||!isBusinessScopeKey(value.scope)||value.scope==='general'||!digest(value.impactHash)||!digest(value.manifestHash))throw invalid()
 return Object.freeze({requestId:value.requestId,scope:value.scope,archiveRequestId:value.archiveRequestId,impactHash:value.impactHash,manifestHash:value.manifestHash})
}
function authorizeActor(actor:TeamConfigurationActor,scope:string){if(!actor||typeof actor.ownerId!=='string'||!actor.ownerId.trim()||actor.ownerId.length>128||!Array.isArray(actor.scopeIds)||!actor.scopeIds.includes(scope))throw new WorkError('teloa/forbidden','只能处理本人所选团队的清除请求。')}
function assertLease(lease:WorkAccessLease){
 if(!lease||typeof lease.assertCurrent!=='function')throw new WorkError('teloa/forbidden','清除操作缺少当前许可。')
 const result:unknown=lease.assertCurrent();if(result!==undefined){void Promise.resolve(result).catch(()=>{});throw new WorkError('teloa/forbidden','清除操作需要同步的当前许可。')}
}
const body=(ownerId:string,input:TeamPurgeCommandRequest,reservedAt:string)=>({ownerId,request:input,reservedAt})
const phaseBody=(recordHash:string,state:'started'|'cancelled',phaseAt:string)=>({recordHash,state,phaseAt})

/** 仅记录不可改写的清单身份和开始边界，不删除数据、不宣称完成。未连接最终清单核对时拒绝所有写操作。 */
export class TeamPurgeCommandService{
 readonly pool:Pool;readonly identity:{now:()=>string};readonly ports:TeamPurgeCommandPorts|undefined
 constructor(pool:Pool,identity:{now:()=>string},ports?:TeamPurgeCommandPorts){this.pool=pool;this.identity=identity;this.ports=ports}
 private async read(db:Pick<PoolClient,'query'>,owner:string,input:TeamPurgeCommandRequest):Promise<TeamPurgeCommand|undefined>{
  const row=(await db.query(`select c.*,p.kind,p.created_at phase_at,p.record_hash phase_hash,
   exists(select 1 from teloa_team_purge_fences f where f.owner_id=c.owner_id and f.scope=c.scope and f.request_id=c.request_id) fenced
   from teloa_team_purge_commands c left join teloa_team_purge_command_phases p using(owner_id,request_id) where c.owner_id=$1 and c.request_id=$2`,[owner,input.requestId])).rows[0]
  if(!row)return
  let saved:TeamPurgeCommand
  try{
   const fixed=request({requestId:row.request_id,scope:row.scope,archiveRequestId:row.archive_request_id,impactHash:row.impact_hash,manifestHash:row.manifest_hash}),reservedAt=row.created_at.toISOString(),state=row.kind??'reserved'
   if(hash(body(owner,fixed,reservedAt))!==row.record_hash||!['reserved','started','cancelled'].includes(state)||row.fenced!==(state!=='cancelled'))throw corrupt()
   saved={...body(owner,fixed,reservedAt),recordHash:row.record_hash,state}
   if(state!=='reserved'){
    const phaseAt=row.phase_at.toISOString()
    if(phaseAt<reservedAt||hash(phaseBody(row.record_hash,state,phaseAt))!==row.phase_hash)throw corrupt()
    saved={...saved,phaseAt,phaseHash:row.phase_hash}
   }else if(row.phase_at!==null||row.phase_hash!==null)throw corrupt()
  }catch{throw corrupt()}
  if(hash(saved.request)!==hash(input))throw conflict()
  return saved
 }
 async get(actor:TeamConfigurationActor,value:unknown):Promise<TeamPurgeCommand|undefined>{const input=request(value);authorizeActor(actor,input.scope);return this.read(this.pool,actor.ownerId,input)}
 private async archive(db:PoolClient,actor:TeamConfigurationActor,input:TeamPurgeCommandRequest):Promise<void>{
  const row=(await db.query('select g.state,g.request_id from teloa_business_scopes s join teloa_team_work_gates g using(owner_id,scope) where s.owner_id=$1 and s.scope=$2 for share of g',[actor.ownerId,input.scope])).rows[0]
  if(!row||row.state!=='archived'||row.request_id!==input.archiveRequestId)throw new WorkError('teloa/version-conflict','团队或原归档状态已变化，请重新核对清除计划。')
 }
 private async change(actor:TeamConfigurationActor,value:unknown,action:'reserve'|'start'|'cancel'):Promise<TeamPurgeCommand>{
  const input=request(value);authorizeActor(actor,input.scope)
  if(!this.ports?.authorize||!this.ports.verifyManifest)throw new WorkError('teloa/forbidden','清除协调器尚未提供完整清单核对与操作授权。')
  const seal=await this.ports.authorize(actor,input,action);assertLease(seal)
  const db=await this.pool.connect()
  try{
   await db.query('begin')
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/team-purge-request',actor.ownerId,input.requestId])])
   await lockTeamWorkLifecycle(db,actor.ownerId,input.scope);await lockBusinessConfiguration(db,actor.ownerId,input.scope)
   const previous=await this.read(db,actor.ownerId,input)
   if(previous&&(action==='reserve'||action==='start'&&previous.state==='started'||action==='cancel'&&previous.state==='cancelled')){assertLease(seal);await db.query('commit');return previous}
   if(action!=='reserve'&&!previous)throw new WorkError('teloa/not-found','原清除请求不存在。')
   if(previous?.state==='cancelled')throw new WorkError('teloa/conflict','该清除请求已经取消，不能重新开始。')
   if(previous?.state==='started')throw new WorkError('teloa/conflict','清除已经开始，不能取消或按未执行处理。',{reason:'team-purge-started',scope:input.scope})
   await this.archive(db,actor,input)
   if(action==='reserve')await assertTeamPurgeAbsent(db,actor.ownerId,[input.scope])
   let verified:WorkAccessLease|undefined
   if(action!=='cancel'){
    const manifest=await requireTeamPurgeManifest(db,actor,input)
    verified=await this.ports.verifyManifest(db,actor,input,manifest);assertLease(verified)
   }
   const now=new Date(Math.max(Date.parse(this.identity.now()),previous?Date.parse(previous.reservedAt):0)).toISOString()
   if(action==='reserve'){
    const recordHash=hash(body(actor.ownerId,input,now))
    await db.query('insert into teloa_team_purge_commands values($1,$2,$3,$4,$5,$6,$7,$8)',[actor.ownerId,input.requestId,input.scope,input.archiveRequestId,input.impactHash,input.manifestHash,now,recordHash])
    await db.query('insert into teloa_team_purge_fences values($1,$2,$3)',[actor.ownerId,input.scope,input.requestId])
    // 更新稳定范围行的 MVCC 版本而不改变业务定义；运行写入会锁读此行，使保留前的 RR 快照失效。
    await db.query('update teloa_business_scopes set title=title where owner_id=$1 and scope=$2',[actor.ownerId,input.scope])
   }else{
    const state=action==='start'?'started':'cancelled',phaseHash=hash(phaseBody(previous!.recordHash,state,now))
    await db.query('insert into teloa_team_purge_command_phases values($1,$2,$3,$4,$5)',[actor.ownerId,input.requestId,state,now,phaseHash])
    if(state==='cancelled')await db.query('delete from teloa_team_purge_fences where owner_id=$1 and scope=$2 and request_id=$3',[actor.ownerId,input.scope,input.requestId])
   }
   const result=await this.read(db,actor.ownerId,input);if(!result)throw corrupt()
   if(verified)assertLease(verified);assertLease(seal);await db.query('commit');return result
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }
 reserve(actor:TeamConfigurationActor,input:unknown):Promise<TeamPurgeCommand>{return this.change(actor,input,'reserve')}
 /** 必须先提交此边界再产生不可逆副作用；started 本身不是任何删除步骤的成功回执。 */
 start(actor:TeamConfigurationActor,input:unknown):Promise<TeamPurgeCommand>{return this.change(actor,input,'start')}
 cancel(actor:TeamConfigurationActor,input:unknown):Promise<TeamPurgeCommand>{return this.change(actor,input,'cancel')}
}
