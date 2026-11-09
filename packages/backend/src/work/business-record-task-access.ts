import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,isBusinessScopeKey,taskToolArgumentsAllowed} from '@teloa/contract'
import type {TaskRunService} from './task-runs.ts'
import {readGroupTaskBusinessGrant} from './group-task-business-grant.ts'
import {captureWorkSourceProvenance} from './artifact-provenance.ts'
import {assertArtifactAvailable} from './artifact-availability.ts'

export type BusinessRecordTaskGrant={ownerId:string;sessionId:string;runId:string;nativeRequestId:string;taskId:string;taskVersion:number;scope:string;title:string;roleId:string;fingerprint:string;assertCurrent:()=>void}
type Runs=Pick<TaskRunService,'executionAdmissionInTransaction'|'readVerifiedInTransaction'|'toolPolicy'>
const deny=()=>new WorkError('teloa/forbidden','本次工作没有当前业务记录操作权限。')
const restrictedSource=()=>new WorkError('teloa/forbidden','当前工作包含受项目限制的资料，业务记录尚不能保留这些限制。请先保存为项目成果。')
/** 记录读写使用执行主体的固定任务及当前授权；不能由工具参数指定业务或借用本人会话。 */
export class BusinessRecordTaskAccess{
 private readonly pool:Pool
 private readonly runs:Runs
 constructor(pool:Pool,runs:Runs){this.pool=pool;this.runs=runs}
 async authorize(owner:string,sessionId:string,name:string,args:unknown,transaction?:PoolClient):Promise<BusinessRecordTaskGrant>{
  if(!['teloa_business_records_read','teloa_business_records_write'].includes(name))throw deny()
  const db=transaction??await this.pool.connect()
  try{
   if(!transaction)await db.query('begin')
   const hint=(await db.query("select id from teloa_task_runs where owner_id=$1 and session_id=$2 order by (state not in ('ended','withdrawn','configuration_failed','submission_unknown')) desc,created_at desc,id desc limit 1",[owner,sessionId])).rows[0]
   if(!hint)throw deny()
   // 与员工修改、停止、群工作及运行准备保持 岗位→Run→Task 锁序。
   const lease=await this.runs.executionAdmissionInTransaction(db,owner,hint.id),run=await this.runs.readVerifiedInTransaction(db,owner,hint.id)
   if(run.sessionId!==sessionId||!run.roleId||!run.roleSnapshot||!['accepted','active'].includes(run.state)||run.stopRequestedAt!==null||run.textCapability||run.analysisScope||run.executor?.kind==='owner')throw deny()
   const policy=await this.runs.toolPolicy(owner,{sessionId},db)
   if(!policy||policy.stopRequested||policy.textOnly||policy.nativeRequestId!==run.nativeRequestId||!policy.allowedTools.includes(name)||policy.argumentRules!==undefined&&!taskToolArgumentsAllowed(policy.argumentRules,name,args)||policy.currentArgumentRules!==undefined&&!taskToolArgumentsAllowed(policy.currentArgumentRules,name,args))throw deny()
   const task=(await db.query("select version,state,assignee_role_id,definition->>'scope' scope,definition->>'title' title from teloa_tasks where owner_id=$1 and id=$2 for share",[owner,run.taskId])).rows[0]
   if(!task||task.state!=='running'||String(task.assignee_role_id)!==run.roleId||!isBusinessScopeKey(task.scope)||task.scope==='general')throw deny()
   const scope=task.scope as string,label=(await db.query('select title from teloa_business_scopes where owner_id=$1 and scope=$2 for share',[owner,scope])).rows[0]
   if(!label||typeof label.title!=='string'||!label.title.trim())throw deny()
   const group=run.groupContext?await readGroupTaskBusinessGrant(db,owner,sessionId):undefined
   if(group&&group.scope!==scope)throw deny()
   if(name==='teloa_business_records_write'){
    const provenance=await captureWorkSourceProvenance(db,owner,{kind:'task',id:run.taskId,scope,title:task.title,version:run.taskVersion+' · 工作'},[sessionId])
    // 业务记录还未保存来源限制时不能把项目内容写为团队通用记录。保留原成果保存路径。
    if(provenance.projects.length)throw restrictedSource()
    const cache:NonNullable<Parameters<typeof assertArtifactAvailable>[4]>={heads:new Map(),provenance:new Map()}
    for(const parent of provenance.parents)if((await assertArtifactAvailable(db,owner,parent.artifactId,parent.version,cache)).projects.length)throw restrictedSource()
   }
   const facts={ownerId:owner,sessionId,runId:run.id,nativeRequestId:run.nativeRequestId,taskId:run.taskId,taskVersion:task.version as number,scope,roleId:run.roleId}
   const fingerprint=createHash('sha256').update(JSON.stringify(['teloa.business-record-task/v1',facts,group?.fingerprint??null,run.roleSnapshot])).digest('hex')
   lease.assertCurrent();if(!transaction)await db.query('commit');lease.assertCurrent()
   return {...facts,title:label.title,fingerprint,assertCurrent:()=>lease.assertCurrent()}
  }catch(error){if(!transaction)await db.query('rollback');throw error}finally{if(!transaction)db.release()}
 }
}
