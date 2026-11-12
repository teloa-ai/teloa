import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,isBusinessScopeKey,taskToolArgumentsAllowed} from '@teloa/contract'
import type {TaskRunService} from './task-runs.ts'
import {readGroupTaskBusinessGrant} from './group-task-business-grant.ts'

export type BusinessRecordTaskGrant={ownerId:string;sessionId:string;runId:string;nativeRequestId:string;taskId:string;taskVersion:number;scope:string;title:string;roleId:string;fingerprint:string;assertCurrent:()=>void}
type Runs=Pick<TaskRunService,'executionAdmissionInTransaction'|'readVerifiedInTransaction'|'acceptedCompletedInteractionInTransaction'|'toolPolicy'>
type Caller={transaction?:PoolClient;children?:readonly string[];allowOrdinary?:true}
const deny=()=>new WorkError('teloa/forbidden','本次工作没有当前业务记录操作权限。')
/** 记录读写使用执行主体的固定任务及当前授权；不能由工具参数指定业务或借用本人会话。 */
export class BusinessRecordTaskAccess{
 private readonly pool:Pool
 private readonly runs:Runs
 constructor(pool:Pool,runs:Runs){this.pool=pool;this.runs=runs}
 async authorize(owner:string,sessionId:string,name:string,args:unknown,caller:Caller={}):Promise<BusinessRecordTaskGrant|null>{
  if(!['teloa_business_records_read','teloa_business_records_write'].includes(name))throw deny()
  const {transaction,children=[]}=caller
  const db=transaction??await this.pool.connect()
  try{
   if(!transaction)await db.query('begin')
   const hint=(await db.query("select id,state from teloa_task_runs where owner_id=$1 and session_id=$2 order by (state not in ('ended','withdrawn','configuration_failed','submission_unknown')) desc,created_at desc,id desc limit 1",[owner,sessionId])).rows[0]
   if(!hint){
    if(!caller.allowOrdinary||children.length)throw deny()
    if(!transaction)await db.query('commit')
    return null
   }
   // 与员工修改、停止、群工作及运行准备保持 岗位→Run→Task 锁序。
   const interaction=hint.state==='ended'?await this.runs.acceptedCompletedInteractionInTransaction(db,owner,sessionId,hint.id):null
   if(hint.state==='ended'&&(!interaction||children.length))throw deny()
   const lease=interaction?.lease??await this.runs.executionAdmissionInTransaction(db,owner,hint.id)
   const run=interaction?.run??await this.runs.readVerifiedInTransaction(db,owner,hint.id)
   if(run.sessionId!==sessionId||!run.roleId||!run.roleSnapshot||!interaction&&!['accepted','active'].includes(run.state)||run.stopRequestedAt!==null||run.textCapability||run.analysisScope||run.executor?.kind==='owner')throw deny()
   const nativeRequestId=interaction?.requestId??run.nativeRequestId
   const policy=interaction?{allowedTools:interaction.allowedTools,nativeRequestId,argumentRules:interaction.originalRules,currentArgumentRules:interaction.currentRules,stopRequested:false,textOnly:false}:await this.runs.toolPolicy(owner,{sessionId},db)
   if(!policy||policy.stopRequested||policy.textOnly||policy.nativeRequestId!==nativeRequestId||!policy.allowedTools.includes(name)||policy.argumentRules!==undefined&&!taskToolArgumentsAllowed(policy.argumentRules,name,args)||policy.currentArgumentRules!==undefined&&!taskToolArgumentsAllowed(policy.currentArgumentRules,name,args))throw deny()
   const task=(await db.query("select version,state,assignee_role_id,definition->>'scope' scope from teloa_tasks where owner_id=$1 and id=$2 for share",[owner,run.taskId])).rows[0]
   if(!task||task.state!==(interaction?'completed':'running')||String(task.assignee_role_id)!==run.roleId||!isBusinessScopeKey(task.scope)||task.scope==='general')throw deny()
   const scope=task.scope as string,label=(await db.query('select title from teloa_business_scopes where owner_id=$1 and scope=$2 for share',[owner,scope])).rows[0]
   if(!label||typeof label.title!=='string'||!label.title.trim())throw deny()
   const group=run.groupContext&&!interaction?await readGroupTaskBusinessGrant(db,owner,sessionId):undefined
   if(group&&group.scope!==scope)throw deny()
   if(children.length){
    const {rows}=await db.query("select child_session_id,depth from teloa_task_run_subagents where owner_id=$1 and run_id=$2 and state='started' and child_session_id=any($3::text[]) order by depth,child_session_id for share",[owner,run.id,children])
    if(rows.length!==children.length||rows.some((row,index)=>row.depth!==index+1||row.child_session_id!==children[children.length-1-index]))throw deny()
   }
   const facts={ownerId:owner,sessionId,runId:run.id,nativeRequestId,taskId:run.taskId,taskVersion:task.version as number,scope,roleId:run.roleId}
   const fingerprint=createHash('sha256').update(JSON.stringify(['teloa.business-record-task/v1',facts,children,group?.fingerprint??null,run.roleSnapshot])).digest('hex')
   lease.assertCurrent();if(!transaction)await db.query('commit');lease.assertCurrent()
   return {...facts,title:label.title,fingerprint,assertCurrent:()=>lease.assertCurrent()}
  }catch(error){if(!transaction)await db.query('rollback');throw error}finally{if(!transaction)db.release()}
 }
}
