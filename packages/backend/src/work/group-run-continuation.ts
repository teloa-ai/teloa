import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,groupWorkInput,groupWorkContinuationRunRequestId,type WorkTask} from '@teloa/contract'
import {groupQuotedTaskSql} from './group-work-inputs.ts'
import {readStoredTaskRun,type TaskRun} from './task-runs.ts'
import {readStoredTask} from './tasks.ts'

type Db=Pick<PoolClient,'query'>
const conflict=()=>new WorkError('teloa/version-conflict','群续办的原工作或固定执行已变化，请核对原任务。')

/** 只有完整、正常结束的员工工作可以沿原会话续办；文本/分析另走自己的冻结引用协议。 */
export function groupRunContinuationEligible(run:TaskRun):boolean{
 return run.state==='ended'&&run.evidence?.state==='ended'&&run.evidence.reason==='completed'&&run.stopRequestedAt===null&&
  run.roleSnapshot?.kind==='employee'&&!!run.lineage&&!!run.agentPresetId&&!!run.groupContext&&!run.executor&&!run.textCapability&&!run.analysisScope
}
export function groupContinuationTaskMatches(run:TaskRun,task:WorkTask):boolean{
 const fixed=JSON.parse(run.inputText).task
 return run.taskId===task.id&&run.roleId===task.assigneeRoleId&&run.roleVersion===task.assigneeRoleVersion&&
  fixed.title===task.title&&fixed.goal===task.goal&&fixed.scope===task.scope
}

/** 仅以持久本人消息、确定子请求和登记时观察的 Run 选择原配置；不接受调用者上传原 Run。 */
export async function readGroupContinuationSource(db:Db,owner:string,command:Record<string,unknown>,history=false):Promise<Record<string,unknown>|null>{
 if(!(await db.query("select to_regclass('teloa_group_work_inputs') as relation")).rows[0]?.relation)return null
 const rows=(await db.query('select * from teloa_group_work_inputs where owner_id=$1 and task_id=$2 and task_version=$3 for share',[owner,command.taskId,command.expectedTaskVersion])).rows
 const matches=rows.filter(row=>groupWorkContinuationRunRequestId(owner,row.request_id)===command.requestId)
 if(!matches.length)return null
 if(matches.length!==1)throw new WorkError('teloa/storage-corrupt','群续办请求对应多条原工作记录。')
 const row=matches[0]!
 const {requestId:_requestId,...payload}=groupWorkInput({requestId:row.request_id,groupId:row.group_id,messageId:row.message_id,taskId:row.task_id,expectedTaskVersion:row.expected_task_version,operation:row.operation})
 if(row.payload_sha256!==createHash('sha256').update(JSON.stringify(payload)).digest('hex'))throw new WorkError('teloa/storage-corrupt','群续办固定请求损坏。')
 if(row.operation!=='continue'||!['continued','accepted','unknown'].includes(row.state)||history&&(!command.id||row.run_id!==command.id)||command.id&&row.run_id&&row.run_id!==command.id)throw conflict()
 const message=(await db.query(`select m.author_id,${groupQuotedTaskSql} as quoted_task_id from teloa_group_messages m
  left join teloa_group_messages reply on reply.owner_id=m.owner_id and reply.group_id=m.group_id and reply.id=m.reply_to_message_id
  where m.owner_id=$1 and m.group_id=$2 and m.id=$3`,[owner,row.group_id,row.message_id])).rows[0]
 if(!message||message.author_id!=='self'||message.quoted_task_id&&message.quoted_task_id!==row.task_id)throw new WorkError('teloa/forbidden','群续办必须来自本人对同一原工作的消息。')
 if(!row.observed_run_id)return null
 const prior=(await db.query('select * from teloa_task_runs where owner_id=$1 and task_id=$2 and task_version<$3 order by created_at desc,id desc limit 1 for share',[owner,row.task_id,row.task_version])).rows[0]
 if(!prior||prior.id!==row.observed_run_id)throw conflict()
 const run=readStoredTaskRun(prior)
 if(!groupRunContinuationEligible(run))return null
 if(run.groupContext!.groupId!==row.group_id)throw new WorkError('teloa/forbidden','续办消息不属于原执行所在群。')
 if(!history){
  const task=(await db.query('select * from teloa_tasks where owner_id=$1 and id=$2',[owner,row.task_id])).rows[0]
  if(!task||task.content_version!==row.expected_content_version)throw conflict()
  // 登记前本人已经修改目标或重新交接，仍走当前任务的常规准备，不借原会话和旧配置。
  if(!groupContinuationTaskMatches(run,readStoredTask(task)))return null
 }
 return prior
}
