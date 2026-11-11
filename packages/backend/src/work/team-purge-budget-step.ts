import type {Pool} from 'pg'
import {WorkError} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {TeamPurgeArtifactStepPorts} from './team-purge-artifact-step.ts'
import {TeamPurgeCommandService} from './team-purge-commands.ts'
import {requireTeamPurgeManifest,teamPurgeManifestEvidenceHash as hash} from './team-purge-manifests.ts'
import {lockTeamWorkLifecycle} from './team-work-lifecycle.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {assertTeamPurgeBudgetSchema,readTeamPurgeBudgetRecords,assertTeamPurgeBudgetLease as current} from './team-purge-budget-records.ts'
import {readTeamPurgeStepReceipt,writeTeamPurgeStepReceipt,type TeamPurgeStepReceipt} from './team-purge-step-receipts.ts'

const step='budget-records/v1' as const
export type TeamPurgeBudgetReceipt=TeamPurgeStepReceipt<typeof step>

/** 详细回执删除与最小用量、永久去重身份、步骤回执原子提交；不清空本人累计额度。 */
export class TeamPurgeBudgetStepService{
 readonly pool:Pool;readonly identity:{now:()=>string};readonly ports:TeamPurgeArtifactStepPorts|undefined
 constructor(pool:Pool,identity:{now:()=>string},ports?:TeamPurgeArtifactStepPorts){this.pool=pool;this.identity=identity;this.ports=ports}
 async execute(actor:TeamConfigurationActor,input:unknown,signal:AbortSignal):Promise<TeamPurgeBudgetReceipt>{
  signal.throwIfAborted()
  if(!actor||typeof actor.ownerId!=='string'||!Array.isArray(actor.scopeIds))throw new WorkError('teloa/forbidden','需要当前本人范围。')
  actor=Object.freeze({ownerId:actor.ownerId,scopeIds:Object.freeze([...actor.scopeIds])})
  const command=await new TeamPurgeCommandService(this.pool,this.identity).get(actor,input)
  if(!command)throw new WorkError('teloa/not-found','原清除命令不存在。')
  Object.freeze(command)
  if(command.state!=='started')throw new WorkError('teloa/conflict','原清除命令尚未持久开始。')
  if(!this.ports?.authorize||!this.ports.verifyReferences)throw new WorkError('teloa/forbidden','预算清除尚未装配当前本人授权和全局引用核对。')
  const authorized=await this.ports.authorize(actor,command),check=()=>{signal.throwIfAborted();current(authorized);signal.throwIfAborted()};check()
  const db=await this.pool.connect(),{ownerId}=actor,{scope,requestId,manifestHash}=command.request
  try{
   await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/team-purge-request',ownerId,requestId])])
   await lockTeamWorkLifecycle(db,ownerId,scope);await lockBusinessConfiguration(db,ownerId,scope);check()
   const manifest=await requireTeamPurgeManifest(db,actor,command.request),rows=manifest.body.database.rows.filter(row=>row.table==='teloa_work_budget_reservations'&&row.action==='purge')
   if(manifest.body.database.rows.some(row=>row.action==='purge'&&row.table.startsWith('teloa_work_budget_')&&!['teloa_work_budget_reservations','teloa_work_budget_accounts','teloa_work_budget_changes'].includes(row.table)))throw new WorkError('teloa/invalid-input','预算最小用量凭据不得纳入清除，未知预算表需要独立适配。')
   for(const row of rows)if(Object.keys(row.key).join(',')!=='id'||typeof row.key.id!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(row.key.id))throw new WorkError('teloa/invalid-input','预算回执清除身份不正确。')
   const expected={ownerId,requestId,step,manifestHash,selectionHash:hash(rows),deletedCount:rows.length},prior=await readTeamPurgeStepReceipt(db,expected)
   if(prior){check();await db.query('commit');check();return prior}
   // 普通预算先锁本人总额。这里不反向等待持有预算锁的恢复事务；沿原请求稍后重试。
   if((await db.query('select pg_try_advisory_xact_lock(hashtextextended($1,0)) locked',['teloa/work-budget/'+ownerId])).rows[0]?.locked!==true)throw new WorkError('teloa/conflict','预算正在结算，请沿原清除请求重试。',{reason:'budget-changing'})
   await db.query('lock table public.teloa_work_budget_reservations,public.teloa_work_budget_record_lifecycle,public.teloa_work_budget_accounts,public.teloa_work_controls in row exclusive mode')
   check();await assertTeamPurgeBudgetSchema(db,check)
   const actual=await readTeamPurgeBudgetRecords(db,ownerId,scope,check,true)
   if(actual.blockedBy.length)throw new WorkError('teloa/conflict','工作或预算回执尚未结清，不能清除。',{reason:'budget-records-unsettled',blockedBy:actual.blockedBy})
   const fixed=new Map(rows.map(row=>[row.key.id,row]))
   if(actual.rows.length!==rows.length||actual.rows.some(row=>!fixed.has(row.key.id)||hash(row)!==hash(fixed.get(row.key.id))))throw new WorkError('teloa/version-conflict','预算回执的原集合、用量或单轮来源已变化。')
   const verified=await this.ports.verifyReferences(db,actor,manifest),validate=()=>{check();current(verified);check()};validate()
   await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step',$4,true)",[ownerId,requestId,manifestHash,step])
   if(rows.length){
    const result=await db.query(`delete from public.teloa_work_budget_reservations r using jsonb_to_recordset($2::jsonb) fixed(id uuid,hash text)
     where r.owner_id=$1 and r.id=fixed.id and encode(sha256(convert_to(to_jsonb(r)::text,'UTF8')),'hex')=fixed.hash`,[ownerId,JSON.stringify(rows.map(row=>({id:row.key.id,hash:row.rowHash})))])
    validate();if(result.rowCount!==rows.length)throw new WorkError('teloa/version-conflict','预算回执在清除期间发生变化。')
   }
   const receipt=await writeTeamPurgeStepReceipt(db,expected,this.identity.now(),command.phaseAt!)
   validate();await db.query('commit');check();return receipt
  }catch(error){await db.query('rollback').catch(()=>{});if((error as {code?:unknown})?.code==='55P03')throw new WorkError('teloa/conflict','预算回执正在结算，请沿原请求重试。',{reason:'budget-changing'});throw error}finally{db.release()}
 }
}
