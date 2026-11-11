import type {Pool,PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import {TeamPurgeCommandService,type TeamPurgeCommand} from './team-purge-commands.ts'
import {requireTeamPurgeManifest,teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifest} from './team-purge-manifests.ts'
import {lockTeamWorkLifecycle} from './team-work-lifecycle.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {teamPurgeArtifactRows} from './team-purge-artifact-adapters.ts'
import {teamPurgeTaskAdapters} from './team-purge-task-adapters.ts'
import {lockTeamPurgeArtifactRecords} from './team-purge-artifact-transaction.ts'
import {readTeamPurgeStepReceipt,type TeamPurgeStepReceipt} from './team-purge-step-receipts.ts'

const step='artifact-records/v1' as const
export type TeamPurgeArtifactReceipt=TeamPurgeStepReceipt<typeof step>
export type TeamPurgeArtifactStepPorts={
 authorize:(actor:TeamConfigurationActor,command:TeamPurgeCommand)=>Promise<WorkAccessLease>
 /** 在持有原请求、生命周期和实际行锁时，核对完整清单的当前引用；不得把摘要相同当作授权。 */
 verifyReferences:(db:PoolClient,actor:TeamConfigurationActor,manifest:TeamPurgeManifest)=>Promise<WorkAccessLease>
}
function current(lease:WorkAccessLease){
 if(!lease||typeof lease.assertCurrent!=='function')throw new WorkError('teloa/forbidden','成果清除需要当前执行许可。')
 const value:unknown=lease.assertCurrent();if(value!==undefined){void Promise.resolve(value).catch(()=>{});throw new WorkError('teloa/forbidden','成果清除许可必须同步核验。')}
}

/** 一次事务只完成固定的成果记录步骤；删除及回执原子提交，不能据此宣称整个团队已清除。 */
export class TeamPurgeArtifactStepService{
 readonly pool:Pool;readonly identity:{now:()=>string};readonly ports:TeamPurgeArtifactStepPorts|undefined
 constructor(pool:Pool,identity:{now:()=>string},ports?:TeamPurgeArtifactStepPorts){this.pool=pool;this.identity=identity;this.ports=ports}
 async execute(actor:TeamConfigurationActor,input:unknown,signal:AbortSignal):Promise<TeamPurgeArtifactReceipt>{
  signal.throwIfAborted()
  if(!actor||typeof actor.ownerId!=='string'||!Array.isArray(actor.scopeIds))throw new WorkError('teloa/forbidden','需要当前本人范围。')
  actor=Object.freeze({ownerId:actor.ownerId,scopeIds:Object.freeze([...actor.scopeIds])})
  const command=await new TeamPurgeCommandService(this.pool,this.identity).get(actor,input)
  if(!command)throw new WorkError('teloa/not-found','原清除命令不存在。')
  Object.freeze(command)
  if(command.state!=='started')throw new WorkError('teloa/conflict','清除命令尚未持久开始，不能删除成果记录。')
  if(!this.ports?.authorize||!this.ports.verifyReferences)throw new WorkError('teloa/forbidden','成果清除尚未装配执行授权和当前引用核对。')
  const authorized=await this.ports.authorize(actor,command)
  const check=()=>{signal.throwIfAborted();current(authorized);signal.throwIfAborted()};check()
  const db=await this.pool.connect(),{ownerId}=actor,{scope,requestId,manifestHash}=command.request
  try{
   check();await db.query('begin')
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/team-purge-request',ownerId,requestId])])
   await lockTeamWorkLifecycle(db,ownerId,scope);await lockBusinessConfiguration(db,ownerId,scope);check()
   const manifest=await requireTeamPurgeManifest(db,actor,command.request),rows=teamPurgeArtifactRows(manifest),selectionHash=hash(rows)
   const expected={ownerId,requestId,step,manifestHash,selectionHash,deletedCount:rows.length},prior=await readTeamPurgeStepReceipt(db,expected)
   if(prior){check();await db.query('commit');check();return prior}
   if(manifest.body.database.rows.some(row=>row.action==='purge'&&teamPurgeTaskAdapters.some(adapter=>adapter.table===row.table)))throw new WorkError('teloa/conflict','原清单包含任务，请在同一事务中清除任务、结项与成果。',{reason:'task-artifact-step-required'})
   const records=await lockTeamPurgeArtifactRecords(db,manifest,check)
   const verified=await this.ports.verifyReferences(db,actor,manifest)
   const validate=()=>{check();current(verified);check()};validate()
   const receipt=records.prior??await records.remove!(validate,this.identity.now(),command.phaseAt!)
   validate();await db.query('commit');check();return receipt
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }
}
