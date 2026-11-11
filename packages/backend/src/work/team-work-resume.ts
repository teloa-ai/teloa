import type {Pool,PoolClient} from 'pg'
import {WorkError,readTeamWorkResumeRequest,readTeamWorkResumeConfirm,readTeamWorkResumePreview,readTeamWorkResumeReceipt,type TeamWorkResumeConfirm,type TeamWorkResumePreview,type TeamWorkResumeReceipt} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {IndustryLoadService} from './industry-loads.ts'
import type {RoleReadinessService} from './role-readiness.ts'
import {inspectTeamWorkReadiness,type TeamWorkReadinessPorts} from './team-work-readiness.ts'
import {assertTeamLoadChange,lockTeamWorkLifecycle} from './team-work-lifecycle.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {readTeamConfigurationCompositionInTransaction,teamConfigurationHash as hash} from './team-configuration-composition.ts'
import {resumeTeamPlanBoundaries} from './team-plan-recovery.ts'
import type {WorkAccessLease} from './work-access.ts'
import {assertTeamPurgeAbsent} from './team-purge-command-state.ts'

export type TeamWorkResumeAuthority={authorize:(actor:TeamConfigurationActor,request:Readonly<TeamWorkResumeConfirm>)=>Promise<WorkAccessLease>}
const corrupt=()=>new WorkError('teloa/storage-corrupt','团队恢复接单回执不完整。')
const stale=()=>new WorkError('teloa/version-conflict','团队配置或就绪情况已变化，请重新检查后恢复。')
function authorize(actor:TeamConfigurationActor,scope:string){if(!actor||typeof actor.ownerId!=='string'||!actor.ownerId.trim()||actor.ownerId.length>128||!actor.scopeIds.includes(scope))throw new WorkError('teloa/forbidden','只能恢复本人已有业务的接单状态。')}

/** 恢复当前团队身份的接单状态；配置采用、员工启用、补跑和权限授予各自独立。 */
export class TeamWorkResumeService{
 readonly pool:Pool;readonly identity:{now:()=>string};readonly loads:Pick<IndustryLoadService,'getInTransaction'>;readonly roles:RoleReadinessService;readonly ports:TeamWorkReadinessPorts;readonly authority:TeamWorkResumeAuthority|undefined
 constructor(pool:Pool,identity:{now:()=>string},loads:Pick<IndustryLoadService,'getInTransaction'>,roles:RoleReadinessService,ports:TeamWorkReadinessPorts={},authority?:TeamWorkResumeAuthority){this.pool=pool;this.identity=identity;this.loads=loads;this.roles=roles;this.ports=ports;this.authority=authority}
 private async inspect(db:PoolClient,actor:TeamConfigurationActor,scope:string):Promise<TeamWorkResumePreview>{
  const gate=(await db.query('select * from teloa_team_work_gates where owner_id=$1 and scope=$2 for share',[actor.ownerId,scope])).rows[0]
  if(!gate||gate.state!=='archived')throw new WorkError('teloa/conflict','团队当前不处于已归档状态，请核对最新状态。')
  const before=hash(await readTeamConfigurationCompositionInTransaction(db,actor.ownerId,scope))
  const readiness=await inspectTeamWorkReadiness(db,actor.ownerId,scope,this.loads,this.roles,this.ports)
  if(before!==hash(await readTeamConfigurationCompositionInTransaction(db,actor.ownerId,scope)))throw stale()
  const body={ownerId:actor.ownerId,scope,archiveRequestId:gate.request_id,archiveLoadId:gate.load_id,archivedAt:new Date(gate.checked_at).toISOString(),configurationHash:before,...readiness}
  return readTeamWorkResumePreview({...body,previewHash:hash(body)})
 }
 async preview(actor:TeamConfigurationActor,input:unknown):Promise<TeamWorkResumePreview>{
  const {scope}=readTeamWorkResumeRequest(input);authorize(actor,scope);const db=await this.pool.connect()
  try{
   await db.query('begin');await assertTeamLoadChange(db,actor.ownerId,scope);await lockBusinessConfiguration(db,actor.ownerId,scope,'shared')
   const result=await this.inspect(db,actor,scope);await db.query('commit');return result
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }
 private async receipt(db:PoolClient,actor:TeamConfigurationActor,request:TeamWorkResumeConfirm):Promise<TeamWorkResumeReceipt|undefined>{
  const row=(await db.query('select * from teloa_team_work_resumptions where owner_id=$1 and request_id=$2',[actor.ownerId,request.requestId])).rows[0]
  if(!row)return
  let receipt:TeamWorkResumeReceipt
  try{
   receipt=readTeamWorkResumeReceipt(row.receipt);const {receiptHash,...body}=receipt,{previewHash,...preview}=receipt.preview
   if(receiptHash!==row.receipt_hash||receiptHash!==hash(body)||previewHash!==hash(preview)||receipt.preview.ownerId!==actor.ownerId||receipt.request.requestId!==row.request_id||receipt.request.scope!==row.scope||receipt.preview.archiveRequestId!==row.archive_request_id||hash(receipt.request)!==hash(row.request_spec)||receipt.resumedAt!==new Date(row.created_at).toISOString())throw corrupt()
  }catch{throw corrupt()}
  if(hash(receipt.request)!==hash(request))throw new WorkError('teloa/conflict','同一恢复请求不能更换团队或检查结果。')
  return receipt
 }
 async confirm(actor:TeamConfigurationActor,input:unknown):Promise<TeamWorkResumeReceipt>{
  const request=readTeamWorkResumeConfirm(input);authorize(actor,request.scope)
  if(!this.authority)throw new WorkError('teloa/forbidden','恢复接单需要本人在页面确认。')
  const seal=await this.authority.authorize(actor,Object.freeze(request));seal.assertCurrent();const db=await this.pool.connect()
  try{
   await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['team-work-resume',actor.ownerId,request.requestId])])
   const previous=await this.receipt(db,actor,request);if(previous){seal.assertCurrent();await db.query('commit');return previous}
   await lockTeamWorkLifecycle(db,actor.ownerId,request.scope);await lockBusinessConfiguration(db,actor.ownerId,request.scope)
   await assertTeamPurgeAbsent(db,actor.ownerId,[request.scope])
   const preview=await this.inspect(db,actor,request.scope)
   if(preview.previewHash!==request.previewHash)throw stale()
   if(preview.blockers.length)throw new WorkError('teloa/conflict','团队仍有未就绪项，保持归档状态。')
   const resumedAt=new Date(Math.max(Date.parse(this.identity.now()),Date.parse(preview.archivedAt))).toISOString()
   await resumeTeamPlanBoundaries(db,actor.ownerId,request.scope,resumedAt)
   const deleted=await db.query("delete from teloa_team_work_gates where owner_id=$1 and scope=$2 and state='archived' and request_id=$3",[actor.ownerId,request.scope,preview.archiveRequestId]);if(deleted.rowCount!==1)throw stale()
   const body={request,preview,resumedAt},receipt=readTeamWorkResumeReceipt({...body,receiptHash:hash(body)})
   await db.query('insert into teloa_team_work_resumptions values($1,$2,$3,$4,$5,$6,$7,$8)',[actor.ownerId,request.requestId,request.scope,preview.archiveRequestId,JSON.stringify(request),JSON.stringify(receipt),receipt.receiptHash,resumedAt])
   seal.assertCurrent();await db.query('commit');return receipt
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }
}
