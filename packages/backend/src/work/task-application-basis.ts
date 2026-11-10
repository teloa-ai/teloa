import type {PoolClient} from 'pg'
import {WorkError,applicationKey,applicationSubjectKey,parseApplicationTargetReferences,singleEmployeeMention} from '@teloa/contract'
import {readRunTaskTargets,readTaskTargets,assertTaskApplicationTargets} from './application-targets.ts'
import {readStoredConversationWorkRequest} from './conversation-work.ts'
import {conversationTaskChildRole} from './conversation-work-task-protection.ts'
import {readReassignmentTaskApplicationBasis} from './business-reassignment-applications.ts'
import {applicationInstructionId,conversationApplicationTargets} from './application-instruction-targets.ts'
import {readRunBindings} from './application-run-bindings.ts'

type Db=Pick<PoolClient,'query'>
const unavailable=()=>new WorkError('teloa/dependency-unavailable','原交办指定了应用目标，但这次工作缺少可核验的选择依据。请在任务详情明确配置目标，再准备新的运行；旧回执和旧运行保持不变。',{reason:'application-access-unconfigured'})
const corrupt=()=>new WorkError('teloa/storage-corrupt','任务的应用目标与原交办身份不一致，请核对原工作。')
/** 回执只证明工作存在。执行沿自身固定依据；明确配置只能修复新的准备，不能复活旧运行。 */
export async function assertTaskApplicationBasis(db:Db,owner:string,taskId:string,mode:{runId?:string;fresh?:true}={}):Promise<void>{
 const fixed=mode.runId?await readRunTaskTargets(db,owner,mode.runId,taskId):undefined
 if(fixed&&fixed.version>0)return
 // 旧独立任务可没有父请求存储；有父表但缺索引等依赖时不吞掉错误。
 if((await db.query("select to_regclass('teloa_conversation_work_requests') as relation")).rows[0]?.relation===null)return
 const rows=(await db.query(`select p.*,t.request_id application_child_request_id,t.assignee_role_id application_role_id,t.assignee_role_version application_role_version
  from teloa_tasks t join teloa_conversation_work_task_parents c on c.owner_id=t.owner_id and c.child_request_id=t.request_id
  join teloa_conversation_work_requests p on p.owner_id=c.owner_id and p.request_id=c.request_id
  where t.owner_id=$1 and t.id=$2`,[owner,taskId])).rows
 if(rows.length>1)throw corrupt()
 const row=rows[0];if(!row)return
 const roleId=conversationTaskChildRole(row,row.application_child_request_id)
 if(roleId!==row.application_role_id)throw corrupt()
 const request=readStoredConversationWorkRequest(row),configured=mode.fresh&&(await readTaskTargets(db,owner,taskId)).version>0
 if(roleId&&request.targets.find(target=>target.roleId===roleId)?.roleVersion!==row.application_role_version)throw corrupt()
 const reassignment=await readReassignmentTaskApplicationBasis(db,owner,request,configured)
 if(configured)return
 const references=parseApplicationTargetReferences(request.sourceText??'')
 if(reassignment===undefined&&!references.length)return
 if(reassignment?.length===0)return
 if(!mode.runId)throw unavailable()
 const employee=singleEmployeeMention(request.sourceText??'')
 if(reassignment===undefined&&employee&&(employee.roleId!==roleId||employee.roleVersion!==row.application_role_version))throw corrupt()
 const targets=reassignment??await conversationApplicationTargets(db,owner,request.sessionId,references,{instructionId:applicationInstructionId(owner,request.sessionId,request.messageId,request.messageSeq),...(employee?{employee}:{}),claim:false,requireClaim:true})
 const run=(await db.query(`select r.task_id,r.role_id,r.tool_argument_rules,b.subject_key,b.value from teloa_task_runs r
  left join teloa_application_run_bindings b on b.owner_id=r.owner_id and b.run_id=r.id where r.owner_id=$1 and r.id=$2`,[owner,mode.runId])).rows[0]
 if(!run||run.task_id!==taskId||run.role_id!==roleId)throw corrupt()
 if(run.subject_key!==applicationSubjectKey(roleId?{kind:'employee',id:roleId}:{kind:'owner'})||run.value===null)throw unavailable()
 const bindings=readRunBindings(run.value)
 if(targets.some(target=>!bindings.some(binding=>applicationKey(binding.connection.definition)===target.application&&binding.connection.id===target.connectionId)))throw unavailable()
 assertTaskApplicationTargets(run.tool_argument_rules??undefined,targets)
 // 只验证旧原指令与原固定绑定，不改写历史配置、占用引用或补造运行依据。
}
