import {isScheduledOccurrenceId as scheduledOccurrenceIdentity} from '@teloa/contract'
import {recordPlanRecovery,eventAfterPlanRecovery,readPlanMissedWorkInTransaction} from './plan-recovery-boundary.ts'
import {initializePlanCatchupRecords,readStoredCatchupBatch,catchupOriginKey,capturePlanCatchupProjects,assertPlanCatchupProjects} from './plan-catchup-records.ts'
import {readPlanCatchupCandidate,type PlanCatchupCandidate} from '@teloa/contract'
import {taskRunTerminalStates,type TaskRunState} from '@teloa/contract'
import {verifyOwnerPlan} from './owner-plans.ts'
import type {OwnerPlanAuthority,OwnerPlanPolicy} from './owner-plan-authority.ts'
import {readStoredPlan} from './plans.ts'
import {assertPlanAcceptsNewTriggers} from './plan-trigger-retirement.ts'
import {readOwnerPlanFields,type OwnerPlanFields,type WorkExecutor} from '@teloa/contract'
import {readRunPlanEventContext,readRunPlanMethodSource,planMethodSourceNotice,type RunPlanContext,type RunPlanGoalEdit,type RunPlanEventContext,type CompletedPlanRunProof} from './task-run-plan-context.ts'
import {ArtifactService} from './artifacts.ts'
import type {WorkEventService} from './work-events.ts'
import {authorizePlanGroupReport,readPlanGroupReport,type PlanGroupReport} from './plan-group-report.ts'
import {lockConversationTaskParent,assertConversationTaskOpen} from './conversation-work-task-protection.ts'
import {initializePlanSchedulerStatus} from './plan-scheduler-status.ts'
import {workAccess,combineWorkAccessLeases,type WorkAccessLease} from './work-access.ts'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import type {Pool,PoolClient} from 'pg'
import {WorkError,isRecord,nextScheduleOccurrence,readScheduleTrigger,roleSupportsScope,taskDefinition,workTaskStates,readTaskCompletionPolicy,type TaskCompletionPolicy,type ScheduleTrigger,type WorkTask} from '@teloa/contract'
import {initializeTasks,TaskService,readStoredTask,taskRequestSpec} from './tasks.ts'
import {readStoredTaskRun} from './task-runs.ts'
import {readUnpublishedCancellationSettled,readUnpublishedFollowingBudgetScope} from './task-run-submission.ts'
import {readTaskRunSourceFollowup} from '@teloa/contract'
import {assertSourceFollowupPlanAdmission,type SourceFollowupPlanAdmission} from './task-run-source-followups.ts'
import {initializePlans,planSource,planNotificationPolicies,verifyPlanSource,receiptPlan,type PersistentPlan,type PlanNotificationPolicy,type PlanSource,type PlanMarketSources} from './plans.ts'
import {readStoredRole} from './roles.ts'
import {assertRoleWorkRole} from './twin-execution-consents.ts'
import {readPlanWorkDefinition,readWorkBudgetPolicy,type PlanWorkDefinition} from '@teloa/contract'
import {planWorkEventMatches,type WorkEvent} from '@teloa/contract'
import {RoleWorkEligibilityService} from './role-work-eligibility.ts'
import {authorizeRoleTaskAssignment} from './role-task-authorization.ts'
import {requireProjectWorkEmployee} from './project-employees.ts'
import {requireProjectNewWork} from './project-work-admission.ts'
import {assertTeamNewWork} from './team-work-lifecycle.ts'
import {assertRoleAcceptsNewWork} from './role-retirement.ts'
import {bindBusinessTaskSourceInTransaction} from './business-tasks.ts'
import {routeBusinessObjectEventToExistingTask,hasBusinessTaskSourceUpdates,businessObjectReferenceOf} from './business-task-source-updates.ts'
import {workEventDigest} from './work-event-digest.ts'
import {readRoleDayEvidence,hasRoleDayEvidence} from './role-day-evidence.ts'
/**
 * 业务事件领取的复核深度：
 * - `live`：原件完整核对之后，再经宿主 `verifyEvent`（businessWorkSourceReader）重算当前业务事实；领取、执行准备、派发前复核必须用它，缺端口即失败。
 * - `stored`：只核对原件完整（事件行哈希、领取链、计划/控制世代、对象级固定快照哈希或同步级回执存在）；供只读取原发生实例固定身份的消费者
 *   （汇报资格、回群、交付声明、日志小结）使用，不替代 live。
 */
export type PlanEventVerification='live'|'stored'

type RoleOccurrenceFields={groupId?:string|null;title:string;goal:string;scope:string;dataScope:string;delivery:string;roleId:string;trigger:ScheduleTrigger;notificationPolicy?:PlanNotificationPolicy;completionPolicy?:TaskCompletionPolicy}
export type PlanOccurrenceFields=RoleOccurrenceFields|OwnerPlanFields
export type PlanOccurrence={event?:RunPlanEventContext;reportGroup?:PlanGroupReport;workDefinition?:PlanWorkDefinition;id:string;ownerId:string;planId:string;planVersion:number;configVersion:number;occurrenceId:string;scheduledAt:string;claimedAt:string;taskRequestId:string;fields:PlanOccurrenceFields;source:PlanSource;roleVersion:number|null;invalidated?:{reason:'plan-paused'|'plan-archived'|'plan-version-changed';observedPlanUpdatedAt:string};taskRequest:{requestId:string;fields:{title:string;goal:string;scope:string;groupId?:string|null;completionPolicy?:TaskCompletionPolicy};assignee?:{roleId:string;expectedVersion:number}}}
export type PlanScheduleSkip={planId:string;planVersion:number;configVersion:number;occurrenceId:string;scheduledAt:string;skippedAt:string;reason:'previous-pending'|'previous-task-unfinished'|'no-work-evidence'|'digest-exists';blockingClaimId:string|null;taskId:string|null}
export type PlanSkipHistoryCursor={skippedAt:string;configVersion:number;occurrenceId:string}
export type PlanSkipHistoryPage={items:PlanScheduleSkip[];errors?:Array<PlanSkipHistoryCursor&{code:'teloa/storage-corrupt'}>;cursor?:PlanSkipHistoryCursor}
export type PlanExecutionCursor={claimedAt:string;claimId:string}
export type PlanExecutionHistoryCursor={claimedAt:string;claimId:string}
export type PlanExecutionHistoryItem={
 claimId:string;planId:string;occurrenceId:string;planVersion:number;configVersion:number;scheduledAt:string;claimedAt:string
 notificationPolicy?:PlanNotificationPolicy
 task:{id:string;state:WorkTask['state']}|null
 run:{id:string;state:TaskRunState;sessionId:string;createdAt:string}|null
}
export type PlanExecutionHistoryPage={items:PlanExecutionHistoryItem[];errors?:{claimId:string;code:'teloa/storage-corrupt'}[];cursor?:PlanExecutionHistoryCursor}
export type PlanExecutionRunState=NonNullable<PlanExecutionHistoryItem['run']>['state']|'not-started'
export type PendingPlanExecution={
 planId:string
 job:{claimId:string;taskId:string;taskCreatedVersion:1;taskTitle:string;roleId:string|null;roleVersion:number|null;executor?:Extract<WorkExecutor,{kind:'owner'}>}
}&({action:'prepare';run:null}|{action:'skip';reason:'task-ended';run:null}|{action:'start'|'reconcile';run:{id:string;state:'prepared'|'submitting'|'accepted'|'active';sessionId:string;nativeRequestId:string}})
type CurrentPlan={triggerRetirement?:import('@teloa/contract').PlanTriggerRetirement;reportGroup?:PlanGroupReport;workDefinition?:PlanWorkDefinition;id:string;ownerId:string;version:number;configVersion:number;state:'paused'|'active'|'archived';updatedAt:string;fields:PlanOccurrenceFields;source:PlanSource;roleVersion:number|null}
type ScheduleState={planId:string;ownerId:string;planVersion:number;configVersion:number;nextAt:string;occurrenceId:string}

const invalid=()=>new WorkError('teloa/invalid-input','持续计划日程领取请求格式不正确。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','持续计划日程游标或领取记录损坏，已停止处理。')
const exact=(value:unknown,keys:readonly string[]):Record<string,unknown>=>{if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key)))throw invalid();return value}
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
const positive=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>0
const text=(value:unknown,max:number):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=max
const hash=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const stableId=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value)
const semver=(value:unknown):value is string=>typeof value==='string'&&value.length<=80&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value)
const stamp=(value:unknown):string=>{if(!(value instanceof Date)||!Number.isFinite(value.getTime()))throw corrupt();return value.toISOString()}
const moment=(value:unknown):string=>{if(typeof value!=='string'||!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value))throw invalid();const parsed=new Date(value),canonical=value.includes('.')?value:value.replace('Z','.000Z');if(!Number.isFinite(parsed.getTime())||parsed.toISOString()!==canonical)throw invalid();return canonical}
const manualOccurrenceIdentity=(value:unknown):value is string=>typeof value==='string'&&/^manual:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
const eventOccurrenceIdentity=(value:unknown):value is string=>typeof value==='string'&&/^event:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
const occurrenceIdentity=(value:unknown):value is string=>typeof value==='string'&&value.length<=100&&(scheduledOccurrenceIdentity(value)||manualOccurrenceIdentity(value)||eventOccurrenceIdentity(value))
const notificationPolicy=(value:unknown):value is PlanNotificationPolicy=>planNotificationPolicies.some(policy=>policy===value)
/** 定时领取的 occurrenceId 形如 `2026-09-21T23:30[Asia/Singapore]`，前十位就是计划时区的当天；不是合法日期就不猜。 */
const scheduleDigestDay=(occurrenceId:string):string|undefined=>{
 if(!scheduledOccurrenceIdentity(occurrenceId))return
 const day=occurrenceId.slice(0,10)
 return new Date(day+'T00:00:00.000Z').toISOString().slice(0,10)===day?day:undefined
}
/** 立即运行没有日期身份，按计划时区的日历日折算（与后端 digestRun 对 manual occurrence 的算法一致）。 */
const localCalendarDay=(iso:string,timezone:ScheduleTrigger['timezone']):string=>{
 const parts=Object.fromEntries(new Intl.DateTimeFormat('en-US',{timeZone:timezone,year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(Date.parse(iso)).filter(part=>part.type!=='literal').map(part=>[part.type,part.value])) as Record<'year'|'month'|'day',string>
 return `${parts.year}-${parts.month}-${parts.day}`
}

function readSource(value:unknown):PlanSource{return planSource(value)}
function readFields(value:unknown):PlanOccurrenceFields{
 if(isRecord(value)&&value.executor!==undefined)return readOwnerPlanFields(value)
 const row=exact(value,['title','goal','scope','dataScope','delivery','roleId','trigger','notificationPolicy','completionPolicy','groupId']),base=taskDefinition({title:row.title,goal:row.goal,scope:row.scope})
 if(!text(row.dataScope,8000)||!text(row.delivery,8000)||!uuid(row.roleId))throw invalid()
 if(row.notificationPolicy!==undefined&&!notificationPolicy(row.notificationPolicy))throw invalid()
 let trigger:ScheduleTrigger;try{trigger=readScheduleTrigger(row.trigger)}catch{throw invalid()}
 if(Object.hasOwn(row,'groupId')&&row.groupId!==null&&!uuid(row.groupId))throw invalid()
 return {...(Object.hasOwn(row,'groupId')?{groupId:row.groupId as string|null}:{}),title:base.title,goal:base.goal,scope:base.scope,dataScope:row.dataScope.trim(),delivery:row.delivery.trim(),roleId:row.roleId,trigger,...(row.notificationPolicy===undefined?{}:{notificationPolicy:row.notificationPolicy}),...(row.completionPolicy===undefined?{}:{completionPolicy:readTaskCompletionPolicy(row.completionPolicy)})}
}
function readSnapshot(value:unknown):{event?:RunPlanEventContext;fields:PlanOccurrenceFields;source:PlanSource;roleVersion:number|null;workDefinition?:PlanWorkDefinition;reportGroup?:PlanGroupReport}{
 const row=exact(value,['fields','source','roleVersion','workDefinition','reportGroup','event']),fields=readFields(row.fields);if(fields.roleId===null?row.roleVersion!==null:!positive(row.roleVersion))throw invalid()
 return {...(row.event===undefined?{}:{event:readRunPlanEventContext(row.event)}),fields,source:readSource(row.source),roleVersion:row.roleVersion as number|null,...(row.workDefinition===undefined?{}:{workDefinition:readPlanWorkDefinition(row.workDefinition)}),...(row.reportGroup===undefined?{}:{reportGroup:readPlanGroupReport(row.reportGroup)})}
}
function snapshotHash(value:ReturnType<typeof readSnapshot>):string{return createHash('sha256').update(JSON.stringify(readSnapshot(value))).digest('hex')}
function same(a:unknown,b:unknown):boolean{return JSON.stringify(a)===JSON.stringify(b)}
function readPlan(row:Record<string,unknown>):CurrentPlan{
 const plan=readStoredPlan(row)
 const fields=readFields(row.definition)
 return {id:plan.id,ownerId:plan.ownerId,version:plan.version,configVersion:plan.configVersion,state:plan.state,updatedAt:plan.updatedAt,fields,source:plan.source,roleVersion:plan.roleVersion,...(plan.workDefinition?{workDefinition:plan.workDefinition}:{}),...(plan.triggerRetirement?{triggerRetirement:plan.triggerRetirement}:{})}
}
/** 领取冻结的任务请求按任务侧唯一规范形核对；默认 groupId/skills 的显式与省略不构成冲突，非默认值仍逐字比较。 */
function frozenTaskRequestSpec(occurrence:PlanOccurrence){return taskRequestSpec(taskDefinition(occurrence.taskRequest.fields),occurrence.taskRequest.assignee??null)}

/** 仅真实业务来源续办采用本人的 goal-only 编辑；原领取、计划目标和创建请求仍不可改写。 */
export async function readBusinessSourceGoalEdit(db:PoolClient,owner:string,task:WorkTask,occurrenceId:string,frozenGoal:string):Promise<RunPlanGoalEdit|undefined>{
 const stored=(await db.query('select * from teloa_tasks where owner_id=$1 and id=$2',[owner,task.id])).rows[0]
 const link=(await db.query('select * from teloa_plan_task_links where owner_id=$1 and task_id=$2',[owner,task.id])).rows[0]
 if(!stored||!link||link.claim_id!==occurrenceId||link.task_request_id!==stored.request_id)return undefined
 const claim=(await db.query('select * from teloa_plan_occurrences where owner_id=$1 and id=$2',[owner,occurrenceId])).rows[0]
 if(!claim)return undefined
 const occurrence=readOccurrence(claim),reference=occurrence.event?.event.sourceRef
 if(reference?.kind!=='business-object'||occurrence.taskRequestId!==stored.request_id||occurrence.fields.goal!==frozenGoal||task.goal===frozenGoal||task.ownerId!==owner||task.scope!==occurrence.fields.scope)return undefined
 const current=readStoredTask(stored),definition=taskDefinition({title:task.title,goal:task.goal,scope:task.scope,groupId:task.groupId,skills:task.skills,...(task.completionPolicy?{completionPolicy:task.completionPolicy}:{})}),expected=taskDefinition({...occurrence.taskRequest.fields,goal:task.goal})
 if(current.version!==task.version||current.contentVersion!==task.contentVersion||!isDeepStrictEqual(taskDefinition(stored.definition),definition)||!isDeepStrictEqual(definition,expected)||(task.contentVersion??1)<2)return undefined
 const spec=frozenTaskRequestSpec(occurrence)
 if(!isDeepStrictEqual(stored.request_spec,spec))return undefined
 // 编辑本身不授权普通计划重复执行；必须有该告警的正式来源更新账本。
 const args=[owner,task.id,occurrence.planId,reference.scope,reference.type,reference.id,task.version]
 let update=(await db.query("select task_version from teloa_business_task_source_updates where owner_id=$1 and task_id=$2 and plan_id=$3 and scope_id=$4 and object_type=$5 and object_id=$6 and state in ('continued','accepted') and task_version<=$7 order by task_version desc limit 1",args)).rows[0]
 if(!update){
  // 正常未发布取消会将同一来源账本结清为 needs-user；只补历史编辑资格，不恢复或重发原 Run。
  const candidate=(await db.query("select * from teloa_business_task_source_updates where owner_id=$1 and task_id=$2 and plan_id=$3 and scope_id=$4 and object_type=$5 and object_id=$6 and state='needs-user' and reason='teloa/run-not-accepted' and task_version<=$7 order by task_version desc limit 1",args)).rows[0]
  if(candidate&&await unpublishedGoalEditSource(db,owner,task,occurrence,candidate))update=candidate
 }
 if(!update)return undefined
 const receipts=(await db.query('select base_version,request_spec,result from teloa_task_edits where task_id=$1',[task.id])).rows.filter(row=>row.result?.content_version===task.contentVersion)
 if(receipts.length!==1)return undefined
 const receipt=receipts[0],raw=receipt.result
 try{
  const saved=readStoredTask({...raw,created_at:new Date(raw.created_at),updated_at:new Date(raw.updated_at)})
  // 回执是完整保存结果，未存 partial 请求形状；内容版本固定，后续状态版本可以更高。
  if(saved.id!==task.id||saved.ownerId!==owner||saved.version!==Number(receipt.base_version)+1||saved.version>task.version||Number(update.task_version)<=saved.version||saved.contentVersion!==task.contentVersion||saved.assigneeRoleId!==task.assigneeRoleId||saved.assigneeRoleVersion!==task.assigneeRoleVersion||!isDeepStrictEqual(taskDefinition(raw.definition),definition)||!isDeepStrictEqual(receipt.request_spec,taskRequestSpec(definition,null).fields))return undefined
  return {taskId:task.id,taskContentVersion:task.contentVersion!,editVersion:saved.version,goal:task.goal,receiptSha256:workEventDigest(receipt)}
 }catch{return undefined}
}
/** 仅识别原来源的 typed 未发布取消；新执行仍须经过 source-followup 的本人确认与当前授权。 */
async function unpublishedGoalEditSource(db:PoolClient,owner:string,task:WorkTask,occurrence:PlanOccurrence,update:Record<string,any>):Promise<boolean>{
 const reference=occurrence.event?.event.sourceRef
 if(reference?.kind!=='business-object'||update.owner_id!==owner||update.task_id!==task.id||update.plan_id!==occurrence.planId||update.scope_id!==reference.scope||update.object_type!==reference.type||update.object_id!==reference.id||update.state!=='needs-user'||update.reason!=='teloa/run-not-accepted')return false
 // 外层可能已持 Task 锁；沿原取消核验器纯读当前终态，不反向领取 Run 锁。
 const row=(await db.query('select * from teloa_task_runs where owner_id=$1 and id=$2',[owner,update.run_id])).rows[0]
 if(!row||row.owner_id!==owner||row.task_id!==task.id||row.task_version!==update.task_version)return false
 try{
  const run=readStoredTaskRun(row),input=JSON.parse(run.inputText),source=input.businessContext?.updates?.at(-1)
  if(run.state!=='withdrawn'||run.evidence!==null||!run.stopRequestedAt||run.sourceFollowup||run.roleId!==task.assigneeRoleId||run.roleVersion!==task.assigneeRoleVersion||input.task.goal!==task.goal||!source||source.scope!==update.scope_id||source.type!==update.object_type||source.id!==update.object_id||source.version!==update.object_version||source.snapshotHash!==update.snapshot_hash)return false
  const saved=(await db.query('select request_id,receipt,audit from teloa_task_run_unpublished_cancellations where owner_id=$1 and run_id=$2',[owner,run.id])).rows[0]
  if(!saved||saved.receipt?.schema!=='teloa.task-run-unpublished-cancellation/v1')return false
  const records=(await db.query('select f.binding from teloa_task_run_source_followups f join teloa_task_runs r on r.owner_id=f.owner_id and r.id=f.run_id where f.owner_id=$1 and r.task_id=$2 and r.session_id=$3 and r.role_id=$4 and r.role_version=$5 and r.task_version<=$6 and f.source_update_id=$7 order by r.task_version desc,r.created_at desc,r.id desc limit 1',[owner,task.id,run.sessionId,run.roleId,run.roleVersion,task.version,update.id])).rows
  const following=records[0]?readTaskRunSourceFollowup(records[0].binding):undefined
  if(following&&(following.taskVersion>task.version||!await readUnpublishedFollowingBudgetScope(db,owner,run,following)))return false
  // 已确认的新 Run 只排除它自己正常占用的预算；unknown 与其它 Run 的在途后果仍由原核验器拒绝。
  return await readUnpublishedCancellationSettled(db,owner,run,run,following)
 }catch(error){if(error instanceof WorkError)return false;throw error}
}
function expectedOccurrence(trigger:ScheduleTrigger,scheduledAt:string){return nextScheduleOccurrence(trigger,new Date(Date.parse(scheduledAt)-1).toISOString())}
function readState(row:Record<string,unknown>,plan:CurrentPlan):ScheduleState{
 try{
  const nextAt=stamp(row.next_at)
  if(!uuid(row.plan_id)||row.plan_id!==plan.id||row.owner_id!==plan.ownerId||!positive(row.plan_version)||!positive(row.config_version)||!occurrenceIdentity(row.occurrence_id))throw Error()
  if(row.plan_version===plan.version&&row.config_version===plan.configVersion){const expected=expectedOccurrence(plan.fields.trigger,nextAt);if(expected.at!==nextAt||expected.occurrenceId!==row.occurrence_id)throw Error()}
  return {planId:row.plan_id,ownerId:row.owner_id,planVersion:row.plan_version,configVersion:row.config_version,nextAt,occurrenceId:row.occurrence_id}
 }catch{throw corrupt()}
}
function readOccurrence(row:Record<string,unknown>):PlanOccurrence{
 try{
  const snapshot=readSnapshot(row.snapshot),scheduledAt=stamp(row.scheduled_at),claimedAt=stamp(row.claimed_at)
  const scheduled=scheduledOccurrenceIdentity(row.occurrence_id),manual=manualOccurrenceIdentity(row.occurrence_id)
  const expected=scheduled?expectedOccurrence(snapshot.fields.trigger,scheduledAt):undefined
  if(!hash(row.snapshot_hash)||row.snapshot_hash!==snapshotHash(snapshot)||!uuid(row.id)||!uuid(row.plan_id)||!text(row.owner_id,128)||!positive(row.plan_version)||!positive(row.config_version)||!uuid(row.task_request_id)||!occurrenceIdentity(row.occurrence_id)||scheduled&&(!expected||expected.at!==scheduledAt||expected.occurrenceId!==row.occurrence_id||claimedAt<scheduledAt)||manual&&(row.occurrence_id!=='manual:'+row.task_request_id||claimedAt!==scheduledAt))throw Error()
  if(snapshot.event&&(row.occurrence_id!=='event:'+snapshot.event.event.id||snapshot.event.event.ownerId!==row.owner_id||snapshot.event.event.sourceRef.scope!==snapshot.fields.scope))throw Error()
  if(eventOccurrenceIdentity(row.occurrence_id)&&(!snapshot.workDefinition||snapshot.workDefinition.definitionVersion!==row.config_version))throw Error()
  if((snapshot.fields.groupId??undefined)!==snapshot.reportGroup?.groupId)throw Error()
  return {...(snapshot.event?{event:snapshot.event}:{}),...(snapshot.reportGroup?{reportGroup:snapshot.reportGroup}:{}),...(snapshot.workDefinition?{workDefinition:snapshot.workDefinition}:{}),id:row.id,ownerId:row.owner_id,planId:row.plan_id,planVersion:row.plan_version,configVersion:row.config_version,occurrenceId:row.occurrence_id,scheduledAt,claimedAt,taskRequestId:row.task_request_id,fields:snapshot.fields,source:snapshot.source,roleVersion:snapshot.roleVersion,taskRequest:{requestId:row.task_request_id,fields:{title:snapshot.fields.title,goal:snapshot.fields.goal,scope:snapshot.fields.scope,...(Object.hasOwn(snapshot.fields,'groupId')?{groupId:snapshot.fields.groupId}:{}),...(snapshot.fields.completionPolicy?{completionPolicy:snapshot.fields.completionPolicy}:{})},...(snapshot.fields.roleId===null?{}:{assignee:{roleId:snapshot.fields.roleId,expectedVersion:snapshot.roleVersion!}})}}
 }catch{throw corrupt()}
}

const occurrenceOverview=`select o.*,p.version as current_plan_version,p.config_version as current_config_version,p.state as current_plan_state,p.updated_at as current_plan_updated_at,
 t.id as actual_task_id,t.state as actual_task_state from teloa_plan_occurrences o
 join teloa_plans p on p.id=o.plan_id and p.owner_id=o.owner_id
 left join teloa_tasks t on t.owner_id=o.owner_id and t.request_id=o.task_request_id`
function observedOccurrence(row:Record<string,unknown>):{occurrence:PlanOccurrence;task:{id:string;state:WorkTask['state']}|null}{
 const occurrence=readOccurrence(row)
 if(!positive(row.current_plan_version)||!positive(row.current_config_version)||!['active','paused','archived'].includes(String(row.current_plan_state)))throw corrupt()
 let task:{id:string;state:WorkTask['state']}|null=null
 if(row.actual_task_id!==null){
  if(!uuid(row.actual_task_id)||!workTaskStates.some(state=>state===row.actual_task_state))throw corrupt()
  task={id:row.actual_task_id,state:row.actual_task_state as WorkTask['state']}
 }else if(row.actual_task_state!==null)throw corrupt()
 // 这是当前计划依据的观察时间，不是首次失效时间；已经创建的任务仍可恢复原关联。
 if(!task&&(row.current_plan_state!=='active'||row.current_plan_version!==occurrence.planVersion||row.current_config_version!==occurrence.configVersion)){
  occurrence.invalidated={reason:row.current_plan_state==='paused'?'plan-paused':row.current_plan_state==='archived'?'plan-archived':'plan-version-changed',observedPlanUpdatedAt:stamp(row.current_plan_updated_at)}
 }
 return {occurrence,task}
}
const skipOverview=`select s.*,o.owner_id as blocking_owner_id,o.plan_id as blocking_plan_id,o.task_request_id as blocking_task_request_id,
 t.owner_id as task_owner_id,t.request_id as actual_request_id from teloa_plan_schedule_skips s
 left join teloa_plan_occurrences o on o.id=s.blocking_claim_id left join teloa_tasks t on t.id=s.task_id`
function readSkip(row:Record<string,unknown>):PlanScheduleSkip{
 if(!uuid(row.plan_id)||!text(row.owner_id,128)||!positive(row.plan_version)||!positive(row.config_version)||!scheduledOccurrenceIdentity(row.occurrence_id))throw corrupt()
 if(row.reason==='no-work-evidence'||row.reason==='digest-exists'){
  if(row.blocking_claim_id!==null||row.task_id!==null)throw corrupt()
 }else if(!uuid(row.blocking_claim_id)||row.blocking_owner_id!==row.owner_id||row.blocking_plan_id!==row.plan_id)throw corrupt()
 if(row.reason==='previous-pending'){if(row.task_id!==null)throw corrupt()}
 else if(row.reason==='previous-task-unfinished'){if(!uuid(row.task_id)||row.task_owner_id!==row.owner_id||row.actual_request_id!==row.blocking_task_request_id)throw corrupt()}
 else if(row.reason!=='no-work-evidence'&&row.reason!=='digest-exists')throw corrupt()
 const scheduledAt=stamp(row.scheduled_at),skippedAt=stamp(row.skipped_at)
 if(skippedAt<scheduledAt)throw corrupt()
 return {planId:row.plan_id,planVersion:row.plan_version,configVersion:row.config_version,occurrenceId:row.occurrence_id,scheduledAt,skippedAt,reason:row.reason,blockingClaimId:row.blocking_claim_id as string|null,taskId:row.task_id as string|null}
}

export async function initializePlanOccurrences(pool:Pool):Promise<void>{
 await initializePlans(pool)
 await initializeTasks(pool)
 await pool.query(`create table if not exists teloa_plan_occurrences(
  id uuid primary key,owner_id text not null,plan_id uuid not null,plan_version integer not null check(plan_version>0),config_version integer not null check(config_version>0),
  occurrence_id text not null check(length(occurrence_id) between 1 and 100),scheduled_at timestamptz not null,claimed_at timestamptz not null,
  task_request_id uuid not null unique,snapshot jsonb not null check(jsonb_typeof(snapshot)='object'),snapshot_hash text not null check(snapshot_hash ~ '^[0-9a-f]{64}$'),
  unique(plan_id,config_version,occurrence_id),foreign key(plan_id,owner_id) references teloa_plans(id,owner_id)
 );
 create table if not exists teloa_plan_task_links(
  claim_id uuid primary key references teloa_plan_occurrences(id),owner_id text not null,
  task_request_id uuid not null unique,task_id uuid not null unique references teloa_tasks(id)
 );
 create table if not exists teloa_plan_schedule_coalesces(owner_id text not null,claim_id uuid not null,first_due_at timestamptz not null,last_due_at timestamptz not null,omitted_count integer not null check(omitted_count>0),primary key(owner_id,claim_id));
 create index if not exists teloa_plan_occurrences_recovery_order on teloa_plan_occurrences(owner_id,claimed_at,id);
 create table if not exists teloa_plan_schedule_skips(
  plan_id uuid not null,owner_id text not null,plan_version integer not null check(plan_version>0),config_version integer not null check(config_version>0),
  occurrence_id text not null,scheduled_at timestamptz not null,skipped_at timestamptz not null check(skipped_at>=scheduled_at),
  reason text not null check(reason in ('previous-pending','previous-task-unfinished')),blocking_claim_id uuid not null references teloa_plan_occurrences(id),task_id uuid references teloa_tasks(id),
  check((reason='previous-pending' and task_id is null) or (reason='previous-task-unfinished' and task_id is not null)),
  primary key(plan_id,config_version,occurrence_id),foreign key(plan_id,owner_id) references teloa_plans(id,owner_id)
 );
 alter table teloa_plan_schedule_skips alter column blocking_claim_id drop not null;
 alter table teloa_plan_schedule_skips drop constraint if exists teloa_plan_schedule_skips_reason_check;
 alter table teloa_plan_schedule_skips drop constraint if exists teloa_plan_schedule_skips_check;
 alter table teloa_plan_schedule_skips drop constraint if exists teloa_plan_schedule_skips_check1;
 alter table teloa_plan_schedule_skips drop constraint if exists teloa_plan_schedule_skips_time;
 alter table teloa_plan_schedule_skips add constraint teloa_plan_schedule_skips_time check(skipped_at>=scheduled_at);
 alter table teloa_plan_schedule_skips drop constraint if exists teloa_plan_schedule_skips_cause;
 alter table teloa_plan_schedule_skips add constraint teloa_plan_schedule_skips_cause check(
  (reason='previous-pending' and blocking_claim_id is not null and task_id is null) or
  (reason='previous-task-unfinished' and blocking_claim_id is not null and task_id is not null) or
  (reason in ('no-work-evidence','digest-exists') and blocking_claim_id is null and task_id is null)
 )`)
 await initializePlanSchedulerStatus(pool)
 await initializePlanCatchupRecords(pool)
}

export class PlanOccurrenceService{
 readonly pool:Pool
 readonly identity:{id:()=>string}
 readonly marketSources:PlanMarketSources|undefined
 readonly ownerPlans:OwnerPlanAuthority|undefined
 readonly verifyEvent:WorkEventService['verifiedSourceInTransaction']|undefined
 constructor(pool:Pool,identity:{id:()=>string},marketSources?:PlanMarketSources,verifyEvent?:WorkEventService['verifiedSourceInTransaction'],ownerPlans?:OwnerPlanAuthority){this.ownerPlans=ownerPlans;this.pool=pool;this.identity=identity;this.marketSources=marketSources;this.verifyEvent=verifyEvent}
 /**
  * Auto Dream 系统小结的当日唯一性判据只读每日日志表：不导入 role-daily-logs，
  * 避免它与本文件互相 import 形成环；表未初始化（旧装配/旧测试）时一律不拦。
  */
 private async digestDayTaken(db:PoolClient,owner:string,plan:CurrentPlan,day:string):Promise<boolean>{
  if(plan.source.kind!=='system-digest')return false
  const table=(await db.query("select to_regclass('teloa_role_daily_logs') as name")).rows[0] as {name:string|null}|undefined
  if(!table?.name)return false
  return (await db.query("select 1 from teloa_role_daily_logs where owner_id=$1 and role_id=$2 and kind='daily-digest' and day=$3::date",[owner,plan.source.roleId,day])).rows[0]!==undefined
 }
 private input(owner:string,value:unknown):{planId:string;now:string}{
  if(!text(owner,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const row=exact(value,['planId','now']);if(!uuid(row.planId))throw invalid();return {planId:row.planId,now:moment(row.now)}
 }
 private async current(db:PoolClient,owner:string,planId:string,exclusiveRole=false):Promise<CurrentPlan&{assertCurrent:()=>void;ownerPlanPolicy?:OwnerPlanPolicy}>{
  const preview=(await db.query('select * from teloa_plans where id=$1 and owner_id=$2',[planId,owner])).rows[0] as Record<string,unknown>|undefined
  if(!preview)throw new WorkError('teloa/forbidden','持续计划不存在或不属于当前本人。')
  const observed=readPlan(preview)
  if(observed.fields.roleId===null){
   const raw=(await db.query('select * from teloa_plans where id=$1 and owner_id=$2 for update',[planId,owner])).rows[0],plan=readStoredPlan(raw)
   if(plan.roleId!==null)throw corrupt()
   const admission=await verifyOwnerPlan(db,owner,plan,this.ownerPlans)
   return {...readPlan(raw),assertCurrent:admission.assertCurrent,ownerPlanPolicy:plan.ownerGrant.policy}
  }
  const role=(await db.query(exclusiveRole?'select * from teloa_roles where id=$1 and owner_id=$2 for update':'select * from teloa_roles where id=$1 and owner_id=$2 for share',[observed.fields.roleId,owner])).rows[0] as Record<string,unknown>|undefined
  if(!role)throw corrupt()
  const locked=readPlan((await db.query('select * from teloa_plans where id=$1 and owner_id=$2 for update',[planId,owner])).rows[0])
  assertPlanAcceptsNewTriggers(locked)
  if(locked.fields.roleId!==observed.fields.roleId)throw corrupt()
  if(locked.state!=='active')throw new WorkError('teloa/conflict','只有已启用的持续计划可以领取日程。')
  const currentRole=readStoredRole(role)
  /**
   * 用户建的计划按创建时固定的岗位版本领取：岗位改过就该由本人重新核对。
   * Auto Dream 的系统计划相反——它随岗位生命周期走，而暂停与复岗本身各把岗位版本加一，
   * 按固定版本核对会让复岗后的小结永远领不到日程（计划回到 active 却次次 version-conflict）。
   * 与 `plans.ts` 的 `enable` 同一口径：系统小结仍限定员工，普通计划核本人当前委托。
   */
  if(locked.source.kind!=='system-digest'&&role.version!==locked.roleVersion)throw new WorkError('teloa/version-conflict','负责员工版本已变化，停止领取计划日程。')
  assertRoleWorkRole(currentRole,locked.source.kind==='system-digest'?currentRole.version:locked.roleVersion!)
  if(locked.source.kind==='system-digest'&&currentRole.kind!=='employee')throw new WorkError('teloa/conflict','Auto Dream 系统小结由在岗员工负责。')
  if(!roleSupportsScope(currentRole.scopes,locked.fields.scope))throw new WorkError('teloa/forbidden','负责角色不再支持计划所属业务。')
  if(locked.workDefinition?.authorization.kind==='owner')throw corrupt()
  await requireProjectWorkEmployee(db,owner,currentRole.id,{planId,groupId:locked.fields.groupId??null})
  const admission=locked.workDefinition?await new RoleWorkEligibilityService(this.pool).authorize(owner,{roleId:currentRole.id,expectedRoleVersion:locked.roleVersion!,scope:locked.fields.scope,inputSchema:'teloa.task-run-input/v2',authorization:locked.workDefinition.authorization,groupId:locked.fields.groupId??null},db):await authorizeRoleTaskAssignment(db,this.pool,owner,currentRole,locked.fields.scope,locked.fields.groupId??undefined)
  if(locked.workDefinition){const c=(await db.query('select * from teloa_work_controls where owner_id=$1 and id=$2 for share',[owner,locked.workDefinition.definitionControlId])).rows[0];if(!c||c.state!=='active'||c.kind!=='definition'||c.budget_account_id!==locked.workDefinition.budgetAccountId||locked.workDefinition.definitionVersion!==locked.configVersion)throw new WorkError('teloa/conflict','长期工作定义已暂停或发生变化。')}
  const reportGroup=await authorizePlanGroupReport(db,owner,locked.fields.groupId,currentRole,locked.fields.scope)
  await verifyPlanSource(owner,locked.source,this.marketSources,db,this.ownerPlans)
  // 系统计划跟随岗位，但本次领取必须固定当前岗位版本；后续建任务及重放都使用这份快照。
  return {...locked,...(reportGroup?{reportGroup}:{}),...(locked.source.kind==='system-digest'?{roleVersion:currentRole.version}:{}),assertCurrent:admission.assertCurrent}
 }
 private async saveState(db:PoolClient,plan:CurrentPlan,after:string):Promise<ScheduleState>{
  const next=nextScheduleOccurrence(plan.fields.trigger,after)
  const row=(await db.query(`insert into teloa_plan_schedule_state(plan_id,owner_id,plan_version,config_version,next_at,occurrence_id,updated_at)
   values($1,$2,$3,$4,$5,$6,$7) on conflict(plan_id) do update set owner_id=excluded.owner_id,plan_version=excluded.plan_version,config_version=excluded.config_version,next_at=excluded.next_at,occurrence_id=excluded.occurrence_id,updated_at=excluded.updated_at returning *`,[plan.id,plan.ownerId,plan.version,plan.configVersion,next.at,next.occurrenceId,after])).rows[0]
  return readState(row,plan)
 }
 async recover(owner:string,input:unknown):Promise<{nextAt:string;occurrenceId:string}>{
  const value=this.input(owner,input),db=await this.pool.connect()
  try{await db.query('begin');const plan=await this.current(db,owner,value.planId),state=await recordPlanRecovery(db,{...plan,trigger:plan.fields.trigger},{now:value.now,reason:'host-recovery'});plan.assertCurrent();await db.query('commit');return state}
  catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async claim(owner:string,input:unknown):Promise<{occurrence:PlanOccurrence|null;dispatch:boolean;skip?:PlanScheduleSkip}>{
  const value=this.input(owner,input),db=await this.pool.connect()
  try{
   await db.query('begin');const plan=await this.current(db,owner,value.planId)
   const row=(await db.query('select * from teloa_plan_schedule_state where plan_id=$1 and owner_id=$2 for update',[plan.id,owner])).rows[0] as Record<string,unknown>|undefined
   let state=row?readState(row,plan):await this.saveState(db,plan,plan.updatedAt)
   if(state.planVersion!==plan.version||state.configVersion!==plan.configVersion)state=await this.saveState(db,plan,plan.updatedAt)
   if(plan.workDefinition&&!plan.workDefinition.triggers.some(t=>t.kind==='schedule')){plan.assertCurrent();await db.query('commit');return {occurrence:null,dispatch:false}}
   if(state.nextAt>value.now){plan.assertCurrent();await db.query('commit');return {occurrence:null,dispatch:false}}
   // 只取尚未结束的候选；未知状态仍落入候选，由读取白名单显式拒绝。
   const history=(await db.query(occurrenceOverview+` where o.owner_id=$1 and o.plan_id=$2 and (
    (t.id is not null and t.state not in ('completed','cancelled')) or
    (t.id is null and p.state='active' and o.plan_version=p.version and o.config_version=p.config_version)
   ) order by o.scheduled_at,o.id limit 1`,[owner,plan.id])).rows.map(observedOccurrence)
   const blocking=history.find(({occurrence,task})=>task?!['completed','cancelled'].includes(task.state):!occurrence.invalidated)
   if(blocking&&plan.workDefinition?.overlap!=='independent'){
    const reason=blocking.task?'previous-task-unfinished':'previous-pending'
    await db.query(`insert into teloa_plan_schedule_skips(plan_id,owner_id,plan_version,config_version,occurrence_id,scheduled_at,skipped_at,reason,blocking_claim_id,task_id)
     values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict(plan_id,config_version,occurrence_id) do nothing`,[plan.id,owner,plan.version,plan.configVersion,state.occurrenceId,state.nextAt,value.now,reason,blocking.occurrence.id,blocking.task?.id??null])
    const skip=readSkip((await db.query(skipOverview+' where s.plan_id=$1 and s.config_version=$2 and s.occurrence_id=$3',[plan.id,plan.configVersion,state.occurrenceId])).rows[0])
    if(!plan.workDefinition)await this.saveState(db,plan,value.now)
    plan.assertCurrent();await db.query('commit');return {occurrence:null,dispatch:false,skip}
   }
   const firstDue=state.nextAt;let omitted=0
   if(plan.workDefinition||plan.source.kind==='system-digest'){while(true){const next=nextScheduleOccurrence(plan.fields.trigger,state.nextAt);if(next.at>value.now)break;if(++omitted>3660)throw new WorkError('teloa/conflict','错过周期过多，请本人核对恢复边界。');state={...state,nextAt:next.at,occurrenceId:next.occurrenceId}}}
   // 精确旧领取沿用原回执和游标推进；不为既有事实重新申请新工作准入。
   const previous=(await db.query('select * from teloa_plan_occurrences where plan_id=$1 and owner_id=$2 and config_version=$3 and occurrence_id=$4 for share',[plan.id,owner,plan.configVersion,state.occurrenceId])).rows[0]
   if(previous){
    const occurrence=readOccurrence(previous),next=nextScheduleOccurrence(plan.fields.trigger,value.now)
    await db.query('update teloa_plan_schedule_state set plan_version=$2,config_version=$3,next_at=$4,occurrence_id=$5,updated_at=$6 where plan_id=$1',[plan.id,plan.version,plan.configVersion,next.at,next.occurrenceId,value.now])
    plan.assertCurrent();await db.query('commit');return {occurrence,dispatch:false}
   }
   // 先完成错过周期合并及既有领取回读，再按本次实际日期核验，空日不产生模型工作。
   const digestDay=scheduleDigestDay(state.occurrenceId)
   if(plan.source.kind==='system-digest'){
    if(!digestDay||plan.fields.roleId!==plan.source.roleId||plan.roleVersion===null)throw corrupt()
    const reason=await this.digestDayTaken(db,owner,plan,digestDay)?'digest-exists':
     hasRoleDayEvidence(await readRoleDayEvidence(this.pool,db,owner,{planId:plan.id,roleId:plan.source.roleId,roleVersion:plan.roleVersion,day:digestDay},()=>value.now))?null:'no-work-evidence'
    if(reason){
     await db.query(`insert into teloa_plan_schedule_skips(plan_id,owner_id,plan_version,config_version,occurrence_id,scheduled_at,skipped_at,reason,blocking_claim_id,task_id)
      values($1,$2,$3,$4,$5,$6,$7,$8,null,null) on conflict(plan_id,config_version,occurrence_id) do nothing`,[plan.id,owner,plan.version,plan.configVersion,state.occurrenceId,state.nextAt,value.now,reason])
     const skip=readSkip((await db.query(skipOverview+' where s.plan_id=$1 and s.config_version=$2 and s.occurrence_id=$3',[plan.id,plan.configVersion,state.occurrenceId])).rows[0])
     await this.saveState(db,plan,value.now)
     plan.assertCurrent();await db.query('commit');return {occurrence:null,dispatch:false,skip}
    }
   }
   if(plan.fields.roleId!==null)await assertRoleAcceptsNewWork(db,owner,plan.fields.roleId)
   await assertTeamNewWork(db,owner,[plan.fields.scope]);await requireProjectNewWork(db,owner,{planId:plan.id,groupId:plan.fields.groupId??null})
   const admission=combineWorkAccessLeases([
    plan,
    await workAccess.authorize({kind:'capability',capability:'automation',ownerId:owner,sessionId:null,objectId:plan.id,operation:'run'}),
    await workAccess.authorize({kind:'plan-occurrence',ownerId:owner,planId:plan.id,occurrenceId:state.occurrenceId,source:'schedule'}),
   ])
   const occurrenceId=this.identity.id(),taskRequestId=this.identity.id()
   if(!uuid(occurrenceId)||!uuid(taskRequestId))throw new WorkError('teloa/storage-unavailable','无法生成稳定的日程领取身份。')
   const snapshot={fields:plan.fields,source:plan.source,roleVersion:plan.roleVersion,...(plan.reportGroup?{reportGroup:plan.reportGroup}:{}),...(plan.workDefinition?{workDefinition:plan.workDefinition}:{})}
   admission.assertCurrent()
   const inserted=(await db.query(`insert into teloa_plan_occurrences(id,owner_id,plan_id,plan_version,config_version,occurrence_id,scheduled_at,claimed_at,task_request_id,snapshot,snapshot_hash)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) on conflict(plan_id,config_version,occurrence_id) do nothing returning *`,[occurrenceId,owner,plan.id,plan.version,plan.configVersion,state.occurrenceId,state.nextAt,value.now,taskRequestId,JSON.stringify(snapshot),snapshotHash(snapshot)])).rows[0] as Record<string,unknown>|undefined
   const saved=inserted??(await db.query('select * from teloa_plan_occurrences where plan_id=$1 and config_version=$2 and occurrence_id=$3 for share',[plan.id,plan.configVersion,state.occurrenceId])).rows[0]
   const occurrence=readOccurrence(saved),next=nextScheduleOccurrence(plan.fields.trigger,value.now)
   if(inserted&&omitted)await db.query('insert into teloa_plan_schedule_coalesces(owner_id,claim_id,first_due_at,last_due_at,omitted_count) values($1,$2,$3,$4,$5)',[owner,occurrence.id,firstDue,state.nextAt,omitted])
   admission.assertCurrent()
   await db.query('update teloa_plan_schedule_state set plan_version=$2,config_version=$3,next_at=$4,occurrence_id=$5,updated_at=$6 where plan_id=$1',[plan.id,plan.version,plan.configVersion,next.at,next.occurrenceId,value.now])
   admission.assertCurrent();await db.query('commit');return {occurrence,dispatch:!!inserted}
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 /** 持久可信事件进入原领取台账；不通过浏览器或模型接口暴露。 */
 async claimEventInTransaction(db:PoolClient,owner:string,input:{planId:string;definitionVersion:number;event:WorkEvent;controlGeneration:number;now:string},checkSource:()=>Promise<void>):Promise<PlanOccurrence|null>{
  return this.claimEvent(db,owner,input,checkSource)
 }
 private async claimEvent(db:PoolClient,owner:string,input:{planId:string;definitionVersion:number;event:WorkEvent;controlGeneration:number;now:string},checkSource:()=>Promise<void>,catchup?:{batchId:string;retain:(lease:WorkAccessLease)=>void}):Promise<PlanOccurrence|null>{
  const event=input.event,identity='event:'+event.id
  if(event.ownerId!==owner)throw new WorkError('teloa/forbidden','事件不属于当前本人。')
  const plan=await this.current(db,owner,input.planId),definition=plan.workDefinition
  if(!definition||definition.definitionVersion!==input.definitionVersion)throw new WorkError('teloa/version-conflict','事件绑定的长期定义已变化。')
  const trigger=definition.triggers.find(t=>planWorkEventMatches(t,event))
  if(!trigger)throw new WorkError('teloa/forbidden','事件不属于当前长期定义。')
  const control=(await db.query('select * from teloa_work_controls where owner_id=$1 and id=$2 for share',[owner,definition.definitionControlId])).rows[0]
  if(!control||control.state!=='active'||control.generation!==input.controlGeneration)throw new WorkError('teloa/version-conflict','长期工作的控制世代已变化。')
  const queued=(await db.query('select * from teloa_plan_work_events where owner_id=$1 and plan_id=$2 and definition_version=$3 and event_id=$4 for update',[owner,plan.id,input.definitionVersion,event.id])).rows[0]
  if(!queued)throw new WorkError('teloa/forbidden','事件未登记到本轮定义。')
  if(queued.state==='superseded')return null
  if(queued.state==='claimed'){const prior=(await db.query('select * from teloa_plan_occurrences where id=$1 and owner_id=$2',[queued.claim_id,owner])).rows[0];if(!prior)throw corrupt();return readOccurrence(prior)}
  if(!catchup&&!await eventAfterPlanRecovery(db,owner,plan.id,input.definitionVersion,event.id)){plan.assertCurrent();return null}
  // 新事件即使只续办已有任务，也属于新的自动触发；原已领取事件在上方按原回执返回。
  if(plan.fields.roleId!==null)await assertRoleAcceptsNewWork(db,owner,plan.fields.roleId)
  await assertTeamNewWork(db,owner,[plan.fields.scope])
  const blocking=(await db.query(occurrenceOverview+` where o.owner_id=$1 and o.plan_id=$2 and ((t.id is not null and t.state not in ('completed','cancelled')) or(t.id is null and o.plan_version=p.version and o.config_version=p.config_version))
   and not exists(select 1 from teloa_plan_catchup_claims c where c.owner_id=o.owner_id and c.claim_id=o.id and c.batch_id=$3::uuid) order by o.scheduled_at,o.id limit 1`,[owner,plan.id,catchup?.batchId??null])).rows
  if(definition.overlap==='forbid'&&blocking.length)return null
  // 即使显式并行也不绕过额度；实际模型调用还会再次预留同一账户。
  const budget=(await db.query('select policy from teloa_work_budget_accounts where owner_id=$1 and id=$2 for share',[owner,definition.budgetAccountId])).rows[0]
  if(!budget)throw new WorkError('teloa/conflict','长期工作额度设置不可用，请重新核对。')
  // 本人可独立确认累计账户的新额度；定义中的预算是创建快照，不能让正式调整封死后续事件。
  const policy=readWorkBudgetPolicy(budget.policy)
  const usage=(await db.query(`with usage as (
   select case when state='settled' then actual_tokens else reserved_tokens end::bigint tokens,reserved_rounds::bigint rounds,
    case when (state='reserved' or state='unknown' and elapsed_terminal is null) and reserved_tokens>0 then 1 else 0 end concurrent
   from teloa_work_budget_reservations where owner_id=$1 and budget_account_id=$2 and state<>'released'
   union all select tokens,rounds,0 from teloa_work_budget_record_lifecycle where owner_id=$1 and budget_account_id=$2 and state='purged'
  ) select coalesce(sum(tokens),0) tokens,coalesce(sum(rounds),0) rounds,coalesce(sum(concurrent),0) concurrent from usage`,[owner,definition.budgetAccountId])).rows[0]
  if(policy.maxTokens!==null&&Number(usage.tokens)>=policy.maxTokens||policy.maxGoalRounds!==null&&Number(usage.rounds)>=policy.maxGoalRounds||policy.maxConcurrent!==null&&Number(usage.concurrent)>=policy.maxConcurrent)throw new WorkError('teloa/conflict','长期工作累计额度已用完。')
  let businessEvent:RunPlanEventContext|undefined
  if(event.schema==='teloa.work-event/v2'){
   if(!this.verifyEvent)throw new WorkError('teloa/source-unavailable','业务事件宿主复核入口不可用。')
   const verified=await this.verifyEvent(db,owner,event.id)
   if(!same(verified.event,event))throw corrupt()
   businessEvent=readRunPlanEventContext({event,controlGeneration:input.controlGeneration,data:verified.payload.data})
   // 同一计划、同一业务对象已有领取：不再新建任务。任务已派发 → 记入来源更新账本（未结束 pending／已结束或来源撤回 needs-user）并把本事件定案；
   // 领取已有但任务尚未派发 → 事件保持待定，下一轮再核。独立对象（首次出现）才继续按原路径新建任务。
   if(event.sourceRef.kind==='business-object'){
    const object=businessObjectReferenceOf(verified.payload.data.object)
    const routed=await routeBusinessObjectEventToExistingTask(db,owner,plan.id,event,object,verified.payload.active!==true,{id:this.identity.id,now:()=>input.now})
    if(routed==='wait'){plan.assertCurrent();return null}
    if(routed==='queued'){await db.query("update teloa_plan_work_events set state='superseded' where owner_id=$1 and plan_id=$2 and definition_version=$3 and event_id=$4",[owner,plan.id,input.definitionVersion,event.id]);plan.assertCurrent();return null}
   }
  }else await checkSource()
  await requireProjectNewWork(db,owner,{planId:plan.id,groupId:plan.fields.groupId??null})
  const admission=combineWorkAccessLeases([await workAccess.authorize({kind:'capability',capability:'automation',ownerId:owner,sessionId:null,objectId:plan.id,operation:'run'}),await workAccess.authorize({kind:'plan-occurrence',ownerId:owner,planId:plan.id,occurrenceId:identity,source:'local-event'})])
  catchup?.retain(combineWorkAccessLeases([plan,admission]))
  const id=this.identity.id(),requestId=this.identity.id(),snapshot={...(businessEvent?{event:businessEvent}:{}),fields:plan.fields,source:plan.source,roleVersion:plan.roleVersion,workDefinition:definition,...(plan.reportGroup?{reportGroup:plan.reportGroup}:{})}
  plan.assertCurrent();admission.assertCurrent()
  const saved=(await db.query('insert into teloa_plan_occurrences(id,owner_id,plan_id,plan_version,config_version,occurrence_id,scheduled_at,claimed_at,task_request_id,snapshot,snapshot_hash) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *',[id,owner,plan.id,plan.version,plan.configVersion,identity,event.createdAt,input.now,requestId,JSON.stringify(snapshot),snapshotHash(snapshot)])).rows[0]
  await db.query("update teloa_plan_work_events set state='claimed',claim_id=$5 where owner_id=$1 and plan_id=$2 and definition_version=$3 and event_id=$4",[owner,plan.id,input.definitionVersion,event.id,id])
  plan.assertCurrent();admission.assertCurrent();return readOccurrence(saved)
 }
 /** 本人补跑预览沿用真实领取准入与锁序，不创建成员、任务或授权。 */
 async inspectCatchupInTransaction(db:PoolClient,owner:string,planId:string){
  const plan=await this.current(db,owner,planId,true)
  if(plan.fields.roleId!==null)await assertRoleAcceptsNewWork(db,owner,plan.fields.roleId)
  await assertTeamNewWork(db,owner,[plan.fields.scope])
  const ids=await requireProjectNewWork(db,owner,{planId,groupId:plan.fields.groupId??null})
  return {...plan,projectBasis:await capturePlanCatchupProjects(db,owner,plan.fields.roleId,ids)}
 }
 async catchupSourceAvailable(db:PoolClient,owner:string,plan:CurrentPlan,candidate:PlanCatchupCandidate,now:string):Promise<boolean>{
  if(candidate.eventId){
   if(!this.verifyEvent)throw new WorkError('teloa/source-unavailable','事件来源核验服务尚未接入。')
   const {event}=await this.verifyEvent(db,owner,candidate.eventId)
   if(event.id!==candidate.eventId||event.ownerId!==owner||event.createdAt!==candidate.scheduledAt||!plan.workDefinition?.triggers.some(t=>planWorkEventMatches(t,event)))throw corrupt()
   // 同一业务对象已有任务走原来源续办；补跑不能把它换成一项新工作。
   if(event.schema==='teloa.work-event/v2'&&event.sourceRef.kind==='business-object')return !(await db.query("select 1 from teloa_plan_occurrences where owner_id=$1 and plan_id=$2 and snapshot #> '{event,event,sourceRef}'=$3::jsonb limit 1",[owner,plan.id,JSON.stringify(event.sourceRef)])).rowCount
   return true
  }
  if(plan.workDefinition&&!plan.workDefinition.triggers.some(t=>t.kind==='schedule'))return false
  if(plan.source.kind!=='system-digest')return true
  const day=scheduleDigestDay(candidate.occurrenceId)
  if(!day||plan.fields.roleId!==plan.source.roleId||plan.roleVersion===null)throw corrupt()
  return !await this.digestDayTaken(db,owner,plan,day)&&hasRoleDayEvidence(await readRoleDayEvidence(this.pool,db,owner,{planId:plan.id,roleId:plan.source.roleId,roleVersion:plan.roleVersion,day},()=>now))
 }
 /** 仅可领取同事务已持久化、本人明确选中的遗漏身份；不移动未来调度位置。 */
 async claimCatchupInTransaction(db:PoolClient,owner:string,batchId:string,value:PlanCatchupCandidate):Promise<{occurrence:PlanOccurrence;assertCurrent:()=>void}>{
  const candidate=readPlanCatchupCandidate(value),stored=(await db.query('select * from teloa_plan_catchup_batches where owner_id=$1 and id=$2',[owner,batchId])).rows[0]
  if(!stored)throw new WorkError('teloa/forbidden','补跑缺少本人确认的固定批次。')
  const batch=readStoredCatchupBatch(stored),request=batch.request.request,plan=await this.current(db,owner,batch.planId,true)
  if(!batch.projectBasis||batch.projectBasis.roleId!==plan.fields.roleId)throw corrupt()
  if(candidate.state!=='available'||candidate.claimId||candidate.key!==catchupOriginKey(owner,plan.id,plan.configVersion,candidate.occurrenceId)||!batch.request.selectedKeys.includes(candidate.key)||batch.planVersion!==plan.version||batch.configVersion!==plan.configVersion||candidate.configVersion!==plan.configVersion||candidate.scheduledAt<request.fromAt||candidate.scheduledAt>request.throughAt||candidate.scheduledAt>batch.createdAt||(request.kind==='event')!==(candidate.eventId!==null))throw new WorkError('teloa/version-conflict','补跑预览或计划已变化，请重新核对。')
  const boundary=(await db.query('select * from teloa_plan_recovery_boundaries where owner_id=$1 and id=$2 and plan_id=$3 and config_version=$4',[owner,candidate.boundaryId,plan.id,plan.configVersion])).rows[0]
  if(!boundary)throw corrupt()
  if(candidate.eventId){
   const evidence=(await db.query(`select e.created_at,q.state,e.event_sequence<=b.event_sequence as missed from teloa_work_events e join teloa_plan_work_events q on q.owner_id=e.owner_id and q.event_id=e.id
    join teloa_plan_recovery_boundaries b on b.owner_id=q.owner_id and b.plan_id=q.plan_id and b.config_version=q.definition_version
    where q.owner_id=$1 and q.plan_id=$2 and q.definition_version=$3 and q.event_id=$4 and b.id=$5`,[owner,plan.id,plan.configVersion,candidate.eventId,candidate.boundaryId])).rows[0]
   if(!evidence||evidence.state!=='pending'||evidence.missed!==true||stamp(evidence.created_at)!==candidate.scheduledAt)throw new WorkError('teloa/conflict','原事件已被处理或不在遗漏范围内。')
  }else{
   const trigger=readScheduleTrigger(boundary.schedule_trigger),expected=expectedOccurrence(trigger,candidate.scheduledAt)
   if(candidate.scheduledAt<stamp(boundary.schedule_from)||candidate.scheduledAt>stamp(boundary.recovered_at)||expected.at!==candidate.scheduledAt||expected.occurrenceId!==candidate.occurrenceId||!isDeepStrictEqual(trigger,plan.fields.trigger))throw corrupt()
  }
  if((await db.query('select 1 from teloa_plan_occurrences where owner_id=$1 and plan_id=$2 and config_version=$3 and occurrence_id=$4',[owner,plan.id,plan.configVersion,candidate.occurrenceId])).rowCount)throw new WorkError('teloa/conflict','原发生项已有领取，请查看原任务。')
  if(plan.workDefinition?.overlap!=='independent'){
   if(request.limits.maxConcurrent!==1)throw new WorkError('teloa/invalid-input','当前计划不允许重叠执行，请将补跑并发上限设为 1。')
   const blocking=(await db.query(occurrenceOverview+` where o.owner_id=$1 and o.plan_id=$2 and ((t.id is not null and t.state not in ('completed','cancelled')) or(t.id is null and o.plan_version=p.version and o.config_version=p.config_version))
    and not exists(select 1 from teloa_plan_catchup_claims c where c.owner_id=o.owner_id and c.claim_id=o.id and c.batch_id=$3) limit 1`,[owner,plan.id,batch.id])).rowCount
   if(blocking)throw new WorkError('teloa/conflict','计划已有尚未结束的工作，请先处理原任务。')
  }
  if(!await this.catchupSourceAvailable(db,owner,plan,candidate,batch.createdAt))throw new WorkError('teloa/source-unavailable','原发生项的来源已不可用。')
  const leases:WorkAccessLease[]=[plan]
  if(candidate.eventId){
   const verified=await this.verifyEvent!(db,owner,candidate.eventId),control=(await db.query('select generation from teloa_work_controls where owner_id=$1 and id=$2 for share',[owner,plan.workDefinition!.definitionControlId])).rows[0]
   const occurrence=await this.claimEvent(db,owner,{planId:plan.id,definitionVersion:plan.configVersion,event:verified.event,controlGeneration:control.generation,now:batch.createdAt},async()=>{await this.verifyEvent!(db,owner,candidate.eventId!)},{batchId:batch.id,retain:lease=>leases.push(lease)})
   if(!occurrence)throw new WorkError('teloa/conflict','原事件当前无法新建任务，请重新核对。')
   return {occurrence,...combineWorkAccessLeases(leases)}
  }
  if(plan.fields.roleId!==null)await assertRoleAcceptsNewWork(db,owner,plan.fields.roleId)
  await assertTeamNewWork(db,owner,[plan.fields.scope]);await requireProjectNewWork(db,owner,{planId:plan.id,groupId:plan.fields.groupId??null})
  leases.push(await workAccess.authorize({kind:'capability',capability:'automation',ownerId:owner,sessionId:null,objectId:plan.id,operation:'run'}),await workAccess.authorize({kind:'plan-occurrence',ownerId:owner,planId:plan.id,occurrenceId:candidate.occurrenceId,source:'schedule'}))
  const lease=combineWorkAccessLeases(leases),snapshot={fields:plan.fields,source:plan.source,roleVersion:plan.roleVersion,...(plan.reportGroup?{reportGroup:plan.reportGroup}:{}),...(plan.workDefinition?{workDefinition:plan.workDefinition}:{})}
  lease.assertCurrent()
  const saved=(await db.query('insert into teloa_plan_occurrences(id,owner_id,plan_id,plan_version,config_version,occurrence_id,scheduled_at,claimed_at,task_request_id,snapshot,snapshot_hash) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) returning *',[this.identity.id(),owner,plan.id,plan.version,plan.configVersion,candidate.occurrenceId,candidate.scheduledAt,batch.createdAt,this.identity.id(),JSON.stringify(snapshot),snapshotHash(snapshot)])).rows[0]
  lease.assertCurrent();return {occurrence:readOccurrence(saved),...lease}
 }
 /** 本人明确点“立即运行”时创建一次独立领取；不前移或改写下一次日程游标。 */
 async trigger(owner:string,input:unknown):Promise<{occurrence:PlanOccurrence;dispatch:boolean}>{
  if(!text(owner,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const row=exact(input,['planId','requestId','expectedVersion','expectedConfigVersion','now'])
  if(!uuid(row.planId)||!uuid(row.requestId)||!positive(row.expectedVersion)||!positive(row.expectedConfigVersion))throw invalid()
  const now=moment(row.now),occurrenceId='manual:'+row.requestId,db=await this.pool.connect()
  try{
   await db.query('begin')
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/plan-manual-trigger',owner,row.planId])])
   // task_request_id 全局唯一：先按请求身份读取，才能把旧版本重放明确报为冲突，
   // 而不是让唯一索引异常穿透成存储故障。
   const priorByRequest=(await db.query('select * from teloa_plan_occurrences where owner_id=$1 and plan_id=$2 and task_request_id=$3 for share',[owner,row.planId,row.requestId])).rows[0] as Record<string,unknown>|undefined
   if(priorByRequest){
    const occurrence=readOccurrence(priorByRequest)
    if(occurrence.occurrenceId!==occurrenceId||occurrence.planVersion!==row.expectedVersion||occurrence.configVersion!==row.expectedConfigVersion)throw new WorkError('teloa/conflict','同一立即运行请求不能更换计划版本或内容。')
    await db.query('commit');return {occurrence,dispatch:false}
   }
   const prior=(await db.query('select * from teloa_plan_occurrences where owner_id=$1 and plan_id=$2 and config_version=$3 and occurrence_id=$4 for share',[owner,row.planId,row.expectedConfigVersion,occurrenceId])).rows[0] as Record<string,unknown>|undefined
   if(prior){
    const occurrence=readOccurrence(prior)
    if(occurrence.planVersion!==row.expectedVersion||occurrence.taskRequestId!==row.requestId)throw new WorkError('teloa/conflict','同一立即运行请求不能更换计划版本或内容。')
    await db.query('commit');return {occurrence,dispatch:false}
   }
   const plan=await this.current(db,owner,row.planId,true)
   if(plan.version!==row.expectedVersion||plan.configVersion!==row.expectedConfigVersion)throw new WorkError('teloa/version-conflict','持续计划已变化，请刷新后再立即运行。')
   if(plan.fields.roleId!==null)await assertRoleAcceptsNewWork(db,owner,plan.fields.roleId)
   // 立即运行与 23:30 定时共用同一条当天小结：已有日志时在领取前就用中文说明，不再建出必被拒的运行。
   if(plan.source.kind==='system-digest'&&await this.digestDayTaken(db,owner,plan,localCalendarDay(now,plan.fields.trigger.timezone)))throw new WorkError('teloa/conflict','今天已经写过小结，本次不再重复运行。')
   if(plan.source.kind==='system-digest'){
    if(plan.fields.roleId!==plan.source.roleId||plan.roleVersion===null)throw corrupt()
    const evidence=await readRoleDayEvidence(this.pool,db,owner,{planId:plan.id,roleId:plan.source.roleId,roleVersion:plan.roleVersion,day:localCalendarDay(now,plan.fields.trigger.timezone)},()=>now)
    if(!hasRoleDayEvidence(evidence))throw new WorkError('teloa/no-work-evidence','今天没有可核对的工作证据，本次小结不产出。')
   }
   const history=(await db.query(occurrenceOverview+` where o.owner_id=$1 and o.plan_id=$2 and (
    (t.id is not null and t.state not in ('completed','cancelled')) or
    (t.id is null and p.state='active' and o.plan_version=p.version and o.config_version=p.config_version)
   ) order by o.claimed_at,o.id limit 1`,[owner,plan.id])).rows.map(observedOccurrence)
   if(history.find(({occurrence,task})=>task?!['completed','cancelled'].includes(task.state):!occurrence.invalidated))throw new WorkError('teloa/conflict','当前计划已有未结束执行，不能再次立即运行。')
   await assertTeamNewWork(db,owner,[plan.fields.scope]);await requireProjectNewWork(db,owner,{planId:plan.id,groupId:plan.fields.groupId??null})
   const admission=combineWorkAccessLeases([
    plan,
    await workAccess.authorize({kind:'capability',capability:'automation',ownerId:owner,sessionId:null,objectId:plan.id,operation:'run'}),
    await workAccess.authorize({kind:'plan-occurrence',ownerId:owner,planId:plan.id,occurrenceId,source:'manual'}),
   ])
   const id=this.identity.id()
   if(!uuid(id))throw new WorkError('teloa/storage-unavailable','无法生成稳定的立即运行身份。')
   const snapshot={fields:plan.fields,source:plan.source,roleVersion:plan.roleVersion,...(plan.reportGroup?{reportGroup:plan.reportGroup}:{}),...(plan.workDefinition?{workDefinition:plan.workDefinition}:{})}
   admission.assertCurrent()
   const saved=(await db.query(`insert into teloa_plan_occurrences(id,owner_id,plan_id,plan_version,config_version,occurrence_id,scheduled_at,claimed_at,task_request_id,snapshot,snapshot_hash)
    values($1,$2,$3,$4,$5,$6,$7,$7,$8,$9,$10) returning *`,[id,owner,plan.id,plan.version,plan.configVersion,occurrenceId,now,row.requestId,JSON.stringify(snapshot),snapshotHash(snapshot)])).rows[0]
   const occurrence=readOccurrence(saved)
   admission.assertCurrent();await db.query('commit');return {occurrence,dispatch:true}
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 private claimIdentity(input:unknown,withTask=false):{claimId:string;taskRequestId:string;taskId?:string}{
  const row=exact(input,withTask?['claimId','taskRequestId','taskId']:['claimId','taskRequestId'])
  if(!uuid(row.claimId)||!uuid(row.taskRequestId)||withTask&&!uuid(row.taskId))throw invalid()
  return {claimId:row.claimId,taskRequestId:row.taskRequestId,...(withTask?{taskId:row.taskId as string}:{})}
 }
 private async storedClaim(db:Pool|PoolClient,owner:string,value:{claimId:string;taskRequestId:string}):Promise<PlanOccurrence>{
  if(!text(owner,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const row=(await db.query('select * from teloa_plan_occurrences where id=$1 and owner_id=$2',[value.claimId,owner])).rows[0]
  if(!row)throw new WorkError('teloa/forbidden','领取记录不存在或不属于当前本人。')
  const claim=readOccurrence(row)
  if(claim.taskRequestId!==value.taskRequestId)throw new WorkError('teloa/conflict','领取请求身份不一致。')
  return claim
 }
 /**
  * 领取时固定的控制世代与当前世代不等时的唯一放行条件（宿主重启暂停 → 本人原生恢复）：
  * - 当前世代只能更高，且 `teloa_work_recovery_requests` 里有本人、本控制、结果为 active 且 generation 等于当前世代的真实已确认 resume 收据；
  * - 原任务下每个 Run 要么在该收据之后创建（恢复后的首次准备或续办），要么已终态，要么持有本人恢复票据（`teloa_work_recovery_tickets`）；
  *   暂停前在途而没有票据的 Run 不借此重放。
  * 不改写事件、领取与任务；缺收据、暂停/停止、撤权、源变化仍按原口径拒绝。
  */
 private async assertResumedGeneration(db:PoolClient,owner:string,claim:PlanOccurrence,control:{id:string;generation:number},taskId:string|undefined,plan?:PersistentPlan,singleOwner?:SourceFollowupPlanAdmission):Promise<void>{
  const changed=()=>new WorkError('teloa/version-conflict','业务事件计划或控制世代已变化。')
  if(!claim.event||control.generation<claim.event.controlGeneration)throw changed()
  const tables=(await db.query("select to_regclass('teloa_work_recovery_requests') as requests,to_regclass('teloa_work_recovery_tickets') as tickets")).rows[0]
  if(!tables?.requests||!tables.tickets)throw changed()
  const receipt=(await db.query("select request_id,created_at,plan_basis from teloa_work_recovery_requests where owner_id=$1 and control_id=$2 and result->>'state'='active' and (result->>'generation')::int=$3 and result->>'id'=$2::text and result->>'ownerId'=$1 order by created_at desc limit 1",[owner,control.id,control.generation])).rows[0]
  if(!receipt||!(receipt.created_at instanceof Date))throw changed()
  if(plan?.state==='paused'&&singleOwner){
   // 本人单次续办使用本世代已确认的原暂停配置，不把它变成自动计划启用回执。
   if(!isDeepStrictEqual(receipt.plan_basis,{planId:claim.planId,planVersion:plan.version,configVersion:claim.configVersion,state:'paused'}))throw changed()
  }else if(plan&&!isDeepStrictEqual(receipt.plan_basis,{planId:claim.planId,planVersion:plan.version,configVersion:claim.configVersion,state:'active'})){
   // 正常UI先恢复工作控制、再启用原暂停计划：只承认恢复时的确切暂停版本及紧邻那笔正式启用回执。
   // 多一次暂停/启用、改配置或仅按墙钟推测，都不能把旧恢复收据延长到当前版本。
   if(!isDeepStrictEqual(receipt.plan_basis,{planId:claim.planId,planVersion:plan.version-1,configVersion:claim.configVersion,state:'paused'}))throw changed()
   const enabled=(await db.query("select request_spec,result from teloa_plan_changes where owner_id=$1 and plan_id=$2 and result->>'version'=$3",[owner,plan.id,String(plan.version)])).rows
   if(enabled.length!==1||!isDeepStrictEqual(enabled[0].request_spec,{planId:plan.id,expectedVersion:plan.version-1,action:'enable'})||!isDeepStrictEqual(receiptPlan(enabled[0].result),plan))throw changed()
  }
  if(!taskId)return
  const runs=(await db.query('select id,state,created_at from teloa_task_runs where owner_id=$1 and task_id=$2',[owner,taskId])).rows
  if(!runs.length)return
  const tickets=(await db.query('select run_id,state from teloa_work_recovery_tickets where owner_id=$1 and run_id=any($2::uuid[]) and request_id=$3',[owner,runs.map(run=>run.id),receipt.request_id])).rows
  if(tickets.some(ticket=>ticket.state==='unknown'))throw new WorkError('teloa/execution-pending','原运行的恢复结果未知，请先核对，不能重新派发。')
  const ticketed=new Set(tickets.filter(ticket=>['reserved','applying','applied'].includes(String(ticket.state))).map(ticket=>String(ticket.run_id)))
  for(const run of runs){
   if(ticketed.has(String(run.id)))continue
   if(run.created_at instanceof Date&&run.created_at.getTime()>=receipt.created_at.getTime())continue
   if(taskRunTerminalStates.includes(String(run.state)))continue
   throw changed()
  }
 }
 private async verifyBusinessEvent(db:PoolClient,owner:string,claim:PlanOccurrence,verification:PlanEventVerification='live',singleOwner?:SourceFollowupPlanAdmission):Promise<void>{
  if(!claim.event){
   if(claim.workDefinition?.schema==='teloa.plan-work/v3'&&eventOccurrenceIdentity(claim.occurrenceId)){
    const source=(await db.query('select event from teloa_work_events where owner_id=$1 and id=$2',[owner,claim.occurrenceId.slice(6)])).rows[0]
    if(!source||source.event?.schema==='teloa.work-event/v2')throw corrupt()
   }
   return
  }
  if(claim.occurrenceId!=='event:'+claim.event.event.id)throw new WorkError('teloa/source-unavailable','业务事件复核入口不可用。')
  const queue=(await db.query("select 1 from teloa_plan_work_events where owner_id=$1 and plan_id=$2 and definition_version=$3 and event_id=$4 and state='claimed' and claim_id=$5",[owner,claim.planId,claim.configVersion,claim.event.event.id,claim.id])).rowCount
  // 首次派发、原任务重放与执行复核统一按角色→计划→控制取锁，不能让重放反向持有计划等角色。
  const role=claim.fields.roleId===null?undefined:(await db.query('select * from teloa_roles where id=$1 and owner_id=$2 for share',[claim.fields.roleId,owner])).rows[0]
  const plan=(await db.query('select * from teloa_plans where owner_id=$1 and id=$2 for share',[owner,claim.planId])).rows[0]
  const current=plan&&readPlan(plan),control=claim.workDefinition&&(await db.query('select id,state,generation from teloa_work_controls where owner_id=$1 and id=$2 for share',[owner,claim.workDefinition.definitionControlId])).rows[0]
  const link=(await db.query('select task_id from teloa_plan_task_links where claim_id=$1 and owner_id=$2',[claim.id,owner])).rows[0]
  if(singleOwner)assertSourceFollowupPlanAdmission(singleOwner,db,owner,String(link?.task_id),claim.id,claim.fields.roleId,claim.roleVersion)
  const pausedSingle=current?.state==='paused'&&singleOwner!==undefined
  if(!queue||!current||current.state!=='active'&&!pausedSingle||current.version<claim.planVersion||current.configVersion!==claim.configVersion||current.roleVersion!==claim.roleVersion||!control||control.state!=='active'||pausedSingle&&(!role||role.state!=='active'||role.version!==claim.roleVersion))throw new WorkError('teloa/version-conflict','业务事件计划或控制世代已变化。')
  const reenabled=current.version!==claim.planVersion
  // 普通自动/旧输入路径仍须重新启用原计划并核对当前恢复收据；本人单次证明只放行同配置的既有任务，不恢复自动调度。
  // 单纯启用、旧恢复收据、尚未派发的旧领取或客户端字段都不能借此取得执行许可。
  if((reenabled||pausedSingle)&&(!link||!pausedSingle&&control.generation<=claim.event.controlGeneration||!isDeepStrictEqual(current.fields,claim.fields)||!isDeepStrictEqual(current.source,claim.source)||!isDeepStrictEqual(current.workDefinition,claim.workDefinition)))throw new WorkError('teloa/version-conflict','业务事件计划或控制世代已变化。')
  if(control.generation!==claim.event.controlGeneration||reenabled&&!pausedSingle)await this.assertResumedGeneration(db,owner,claim,control,link?String(link.task_id):undefined,reenabled||pausedSingle?readStoredPlan(plan):undefined,singleOwner)
  if(claim.reportGroup){
   if(!role||role.version!==claim.roleVersion)throw new WorkError('teloa/version-conflict','原负责员工版本已变化，停止执行与汇报。')
   await authorizePlanGroupReport(db,owner,current.fields.groupId,readStoredRole(role),current.fields.scope,claim.reportGroup)
  }
  // 原件完整核对（不依赖宿主端口）：事件行只追加且带事实摘要；领取快照里的事件与事实必须逐字等于原件；
  // 对象级事件的固定快照哈希必须仍等于事件依据，同步批次级事件的同步回执必须仍存在。
  const stored=(await db.query('select event,payload,payload_hash from teloa_work_events where owner_id=$1 and id=$2',[owner,claim.event.event.id])).rows[0]
  if(!stored||stored.payload_hash!==workEventDigest(stored.payload)||!same(readRunPlanEventContext({event:stored.event,controlGeneration:claim.event.controlGeneration,data:stored.payload?.data}),claim.event))throw new WorkError('teloa/version-conflict','业务事件原件已变化。')
  const sourceRef=claim.event.event.sourceRef
  if(sourceRef.kind==='business-object'){
   const object=businessObjectReferenceOf(claim.event.data.object)
   const snapshot=(await db.query('select snapshot_hash from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2 and object_type=$3 and object_id=$4 and object_version=$5',[owner,object.scope,object.type,object.id,object.version])).rows[0]
   if(!snapshot||snapshot.snapshot_hash!==object.snapshotHash||snapshot.snapshot_hash!==claim.event.event.basisHash)throw new WorkError('teloa/version-conflict','业务事件固定快照已变化。')
  }else if(sourceRef.kind==='business-sync'){
   const present=(await db.query("select to_regclass('teloa_business_sync_runs') as relation")).rows[0]?.relation
   if(!present||!(await db.query('select 1 from teloa_business_sync_runs where owner_id=$1 and scope_id=$2 and mapping_id=$3 and run_id=$4',[owner,sourceRef.scope,sourceRef.mappingId,claim.event.event.sourceVersion])).rowCount)throw new WorkError('teloa/version-conflict','业务同步原回执已不可用。')
  }else throw corrupt()
  // 同一对象的后续实质变化已由来源更新账本显式带入续办 Run（原固定对象 + updates 分开冻结）：此时原件完整即可，
  // 不再要求其后无变化；没有账本的任务在 live 复核下仍按原口径要求连续历史无实质变更。
  const carried=!!link&&sourceRef.kind==='business-object'&&await hasBusinessTaskSourceUpdates(db,owner,String(link.task_id))
  if(verification==='stored'||carried)return
  if(!this.verifyEvent)throw new WorkError('teloa/source-unavailable','业务事件复核入口不可用。')
  const actual=await this.verifyEvent(db,owner,claim.event.event.id)
  if(!same(readRunPlanEventContext({event:actual.event,controlGeneration:claim.event.controlGeneration,data:actual.payload.data}),claim.event))throw new WorkError('teloa/version-conflict','业务事件来源版本或摘要已变化。')
 }
 async revalidate(owner:string,input:unknown):Promise<PlanOccurrence>{
  const value=this.claimIdentity(input),db=await this.pool.connect()
  try{
   await db.query('begin');const claim=await this.storedClaim(db,owner,value),plan=await this.current(db,owner,claim.planId)
   if(plan.version!==claim.planVersion||plan.configVersion!==claim.configVersion||!same(plan.fields,claim.fields)||!same(plan.source,claim.source)||plan.roleVersion!==claim.roleVersion||!same(plan.reportGroup,claim.reportGroup))throw new WorkError('teloa/version-conflict','计划或员工依据已变化，停止派发。')
   await this.verifyBusinessEvent(db,owner,claim)
   plan.assertCurrent();await db.query('commit');return claim
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async pending(owner:string):Promise<PlanOccurrence[]>{
  if(!text(owner,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const rows=await this.pool.query(occurrenceOverview+` where o.owner_id=$1 and not exists(select 1 from teloa_plan_task_links l where l.claim_id=o.id)
   and not exists(select 1 from teloa_plans p join teloa_team_purge_fences f on f.owner_id=p.owner_id and f.scope=p.scope where p.id=o.plan_id and p.owner_id=o.owner_id) order by o.scheduled_at,o.id`,[owner])
  return rows.rows.map(observedOccurrence).filter(({occurrence})=>!occurrence.invalidated).map(({occurrence})=>occurrence)
 }
 async executionHistory(owner:string,input:unknown):Promise<PlanExecutionHistoryPage>{
  if(!text(owner,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const value=exact(input,['planId','limit','cursor','scope','roleId','query','runState'])
  if(value.planId!==undefined&&!uuid(value.planId)||!positive(value.limit)||value.limit>50)throw invalid()
  const scope=value.scope===undefined?undefined:typeof value.scope==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(value.scope)?value.scope:undefined
  if(value.scope!==undefined&&scope===undefined)throw invalid()
  const roleId=value.roleId===undefined?undefined:uuid(value.roleId)?value.roleId:undefined
  if(value.roleId!==undefined&&roleId===undefined)throw invalid()
  const query=value.query===undefined?undefined:typeof value.query==='string'&&!!value.query.trim()&&value.query.trim().length<=240?value.query.trim():undefined
  if(value.query!==undefined&&query===undefined)throw invalid()
  const runStates:readonly PlanExecutionRunState[]=['prepared','submitting','accepted','active','ended','withdrawn','configuration_failed','submission_unknown','not-started']
  const runState=value.runState===undefined?undefined:runStates.includes(value.runState as PlanExecutionRunState)?value.runState as PlanExecutionRunState:undefined
  if(value.runState!==undefined&&runState===undefined)throw invalid()
  let cursor:PlanExecutionHistoryCursor|undefined
  if(value.cursor!==undefined){const row=exact(value.cursor,['claimedAt','claimId']);if(!uuid(row.claimId))throw invalid();cursor={claimId:row.claimId,claimedAt:moment(row.claimedAt)}}
  const db=await this.pool.connect()
  try{
   await db.query('begin isolation level repeatable read read only')
   if(value.planId!==undefined&&!(await db.query('select 1 from teloa_plans where id=$1 and owner_id=$2',[value.planId,owner])).rows[0])throw new WorkError('teloa/forbidden','持续计划不存在或不属于当前本人。')
   if(cursor){
    const prior=(await db.query('select claimed_at from teloa_plan_occurrences where id=$1 and owner_id=$2 and ($3::uuid is null or plan_id=$3)',[cursor.claimId,owner,value.planId??null])).rows[0]
    if(!prior)throw new WorkError('teloa/forbidden',value.planId===undefined?'执行历史游标不存在或不属于当前本人。':'执行历史游标不存在或不属于当前计划。')
    if(stamp(prior.claimed_at)!==cursor.claimedAt)throw invalid()
   }
   const rows=(await db.query(`with page as materialized (
    select o.*,l.owner_id as linked_owner_id,l.task_request_id as linked_request_id,l.task_id as linked_task_id
    from teloa_plan_occurrences o left join teloa_plan_task_links l on l.claim_id=o.id
    where o.owner_id=$1 and ($2::uuid is null or o.plan_id=$2)
      and ($3::timestamptz is null or (o.claimed_at,o.id)<($3::timestamptz,$4::uuid))
      and ($5::text is null or o.snapshot #>> '{fields,scope}'=$5)
      and ($6::uuid is null or o.snapshot #>> '{fields,roleId}'=$6::text)
      and ($7::text is null or position(lower($7) in lower(concat_ws(' ',o.snapshot #>> '{fields,title}',o.plan_id::text,o.id::text,l.task_id::text)))>0)
      and ($8::text is null
       or ($8='not-started' and not exists(select 1 from teloa_task_runs candidate where candidate.owner_id=o.owner_id and candidate.request_id=o.id))
       or ($8<>'not-started' and exists(select 1 from teloa_task_runs candidate where candidate.owner_id=o.owner_id and candidate.request_id=o.id and candidate.state=$8)))
    order by o.claimed_at desc,o.id desc limit $9
   ) select page.*,
    row_to_json(t) as task_record,t.created_at as task_created_at,t.updated_at as task_updated_at,
    row_to_json(r) as run_record,r.created_at as run_created_at,r.stop_requested_at as run_stop_requested_at
    from page left join teloa_tasks t on t.id=page.linked_task_id
    left join teloa_task_runs r on r.owner_id=page.owner_id and r.request_id=page.id
    order by page.claimed_at desc,page.id desc`,[owner,value.planId??null,cursor?.claimedAt??null,cursor?.claimId??null,scope??null,roleId??null,query??null,runState??null,value.limit+1])).rows
   const page=rows.slice(0,value.limit),items:PlanExecutionHistoryItem[]=[],errors:{claimId:string;code:'teloa/storage-corrupt'}[]=[]
   let next:PlanExecutionHistoryCursor|undefined
   for(const row of page){
    if(!uuid(row.id)||row.owner_id!==owner||value.planId!==undefined&&row.plan_id!==value.planId)throw corrupt()
    next={claimId:row.id,claimedAt:stamp(row.claimed_at)}
    try{
     const occurrence=readOccurrence(row)
     const hasLink=row.linked_owner_id!==null||row.linked_request_id!==null||row.linked_task_id!==null
     let task:PlanExecutionHistoryItem['task']=null,run:PlanExecutionHistoryItem['run']=null
     if(hasLink){
      if(row.linked_owner_id!==owner||row.linked_request_id!==occurrence.taskRequestId||!uuid(row.linked_task_id)||!isRecord(row.task_record))throw corrupt()
      const storedTask=readStoredTask({...row.task_record,created_at:row.task_created_at,updated_at:row.task_updated_at})
      const fixedRequest=frozenTaskRequestSpec(occurrence)
      if(storedTask.ownerId!==owner||storedTask.id!==row.linked_task_id||row.task_record.request_id!==occurrence.taskRequestId||!isDeepStrictEqual(row.task_record.request_spec,fixedRequest))throw corrupt()
      task={id:storedTask.id,state:storedTask.state}
     }else if(row.task_record!==null)throw corrupt()
     if(row.run_record!==null){
      if(!task||!isRecord(row.run_record))throw corrupt()
      const storedRun=readStoredTaskRun({...row.run_record,created_at:row.run_created_at,stop_requested_at:row.run_stop_requested_at})
      if(row.run_record.owner_id!==owner||row.run_record.request_id!==occurrence.id||storedRun.taskId!==task.id)throw corrupt()
      run={id:storedRun.id,state:storedRun.state as TaskRunState,sessionId:storedRun.sessionId,createdAt:storedRun.createdAt}
     }
     items.push({claimId:occurrence.id,planId:occurrence.planId,occurrenceId:occurrence.occurrenceId,planVersion:occurrence.planVersion,configVersion:occurrence.configVersion,scheduledAt:occurrence.scheduledAt,claimedAt:occurrence.claimedAt,...(occurrence.fields.notificationPolicy===undefined?{}:{notificationPolicy:occurrence.fields.notificationPolicy}),task,run})
    }catch(error){if(!(error instanceof WorkError)||error.code!=='teloa/storage-corrupt')throw error;errors.push({claimId:row.id,code:'teloa/storage-corrupt'})}
   }
   await db.query('commit')
   return {items,...(errors.length?{errors}:{}),...(rows.length>value.limit&&next?{cursor:next}:{})}
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async recoveryPending(owner:string,input:unknown):Promise<{items:PlanOccurrence[];errors?:{claimId:string;planId?:string;code:'teloa/storage-corrupt'}[];cursor?:PlanExecutionCursor}>{
  if(!text(owner,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const value=exact(input,['limit','cursor'])
  if(!positive(value.limit)||value.limit>100)throw invalid()
  let cursor:PlanExecutionCursor|undefined
  if(value.cursor!==undefined){
   const row=exact(value.cursor,['claimedAt','claimId']);if(!uuid(row.claimId))throw invalid()
   cursor={claimId:row.claimId,claimedAt:moment(row.claimedAt)}
   const prior=(await this.pool.query('select claimed_at from teloa_plan_occurrences where id=$1 and owner_id=$2',[cursor.claimId,owner])).rows[0]
   if(!prior)throw new WorkError('teloa/forbidden','恢复游标不存在或不属于当前本人。')
   if(stamp(prior.claimed_at)!==cursor.claimedAt)throw invalid()
  }
  const rows=(await this.pool.query(occurrenceOverview+` where o.owner_id=$1 and not exists(select 1 from teloa_plan_task_links l where l.claim_id=o.id)
   and not exists(select 1 from teloa_plans p join teloa_team_purge_fences f on f.owner_id=p.owner_id and f.scope=p.scope where p.id=o.plan_id and p.owner_id=o.owner_id)
   and ($2::timestamptz is null or (o.claimed_at,o.id)>($2::timestamptz,$3::uuid)) order by o.claimed_at,o.id limit $4`,[owner,cursor?.claimedAt??null,cursor?.claimId??null,value.limit+1])).rows
  const items:PlanOccurrence[]=[],errors:{claimId:string;planId?:string;code:'teloa/storage-corrupt'}[]=[],page=rows.slice(0,value.limit)
  let next:PlanExecutionCursor|undefined
  for(const row of page){
   if(!uuid(row.id)||row.owner_id!==owner)throw corrupt()
   next={claimId:row.id,claimedAt:stamp(row.claimed_at)}
   try{const {occurrence}=observedOccurrence(row);if(!occurrence.invalidated)items.push(occurrence)}
   catch(error){if(!(error instanceof WorkError)||error.code!=='teloa/storage-corrupt')throw error;errors.push({claimId:row.id,...(uuid(row.plan_id)?{planId:row.plan_id}:{}),code:'teloa/storage-corrupt'})}
  }
  return {items,...(errors.length?{errors}:{}),...(rows.length>value.limit&&next?{cursor:next}:{})}
 }
 /** 只读恢复目录。task-ended 的持久确认由协调器负责，否则后续扫描仍会返回显式 skip。 */
 async pendingExecutions(owner:string,input:unknown):Promise<{items:PendingPlanExecution[];errors?:{claimId:string;planId?:string;code:'teloa/storage-corrupt'}[];cursor?:PlanExecutionCursor}>{
  if(!text(owner,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const value=exact(input,['limit','cursor'])
  if(!positive(value.limit)||value.limit>100)throw invalid()
  let cursor:PlanExecutionCursor|undefined
  if(value.cursor!==undefined){
   const row=exact(value.cursor,['claimedAt','claimId']);if(!uuid(row.claimId))throw invalid()
   cursor={claimId:row.claimId,claimedAt:moment(row.claimedAt)}
   const prior=(await this.pool.query('select claimed_at from teloa_plan_occurrences where id=$1 and owner_id=$2',[cursor.claimId,owner])).rows[0]
   if(!prior)throw new WorkError('teloa/forbidden','恢复游标不存在或不属于当前本人。')
   if(stamp(prior.claimed_at)!==cursor.claimedAt)throw invalid()
  }
  // 以请求身份找执行，再核对 task_id；不能把错配任务的执行通过 JOIN 条件悄悄滤掉。
  // 先截取有界原始页，再检查执行阶段；结束行也消耗页额度并推进游标，避免扫描全部历史。
  const rows=(await this.pool.query(`with page as materialized (
   select o.*,l.owner_id as linked_owner_id,l.task_request_id as linked_request_id,l.task_id as linked_task_id
   from teloa_plan_occurrences o join teloa_plan_task_links l on l.claim_id=o.id
   where o.owner_id=$1 and ($2::timestamptz is null or (o.claimed_at,o.id)>($2::timestamptz,$3::uuid))
    and not exists(select 1 from teloa_plans p join teloa_team_purge_fences f on f.owner_id=p.owner_id and f.scope=p.scope where p.id=o.plan_id and p.owner_id=o.owner_id)
   order by o.claimed_at,o.id limit $4
  ) select page.*,
   row_to_json(t) as task_record,t.created_at as task_created_at,t.updated_at as task_updated_at,
   row_to_json(r) as run_record,r.created_at as run_created_at,r.stop_requested_at as run_stop_requested_at,row_to_json(a) as ack_record,a.acknowledged_at as ack_at
   from page left join teloa_tasks t on t.id=page.linked_task_id
   left join teloa_task_runs r on r.owner_id=page.owner_id and r.request_id=page.id
   left join teloa_plan_scheduler_acks a on a.claim_id=page.id
   order by page.claimed_at,page.id`,[owner,cursor?.claimedAt??null,cursor?.claimId??null,value.limit+1])).rows
  const entries=rows.slice(0,value.limit).map(row=>{
   if(!uuid(row.id)||row.owner_id!==owner)throw corrupt()
   const pageCursor={claimId:row.id,claimedAt:stamp(row.claimed_at)}
   try{
   const occurrence=readOccurrence(row)
   if(row.linked_owner_id!==owner||row.linked_request_id!==occurrence.taskRequestId||!isRecord(row.task_record))throw corrupt()
   const task=readStoredTask({...row.task_record,created_at:row.task_created_at,updated_at:row.task_updated_at})
   const spec=frozenTaskRequestSpec(occurrence)
   if(task.id!==row.linked_task_id||task.ownerId!==owner||row.task_record.request_id!==occurrence.taskRequestId||!isDeepStrictEqual(row.task_record.request_spec,spec))throw corrupt()
   const job={claimId:occurrence.id,taskId:task.id,taskCreatedVersion:1 as const,taskTitle:occurrence.fields.title,roleId:occurrence.fields.roleId,roleVersion:occurrence.roleVersion,...(task.executor?.kind==='owner'?{executor:task.executor}:{})}
   let item:PendingPlanExecution|null
   if(row.run_record===null){
    item=['completed','cancelled'].includes(task.state)?{planId:occurrence.planId,job,action:'skip',reason:'task-ended',run:null}:{planId:occurrence.planId,job,action:'prepare',run:null}
   }else{
    if(!isRecord(row.run_record))throw corrupt()
    const run=readStoredTaskRun({...row.run_record,created_at:row.run_created_at,stop_requested_at:row.run_stop_requested_at})
    if(row.run_record.owner_id!==owner||row.run_record.request_id!==occurrence.id||run.taskId!==task.id||run.taskVersion!==1||run.roleId!==job.roleId||run.roleVersion!==job.roleVersion)throw corrupt()
    if(run.state==='configuration_failed')item=null
    else{
     const snapshot=JSON.parse(run.inputText),context=snapshot.planContext
     if(snapshot.task.title!==job.taskTitle||snapshot.task.goal!==occurrence.fields.goal||snapshot.task.scope!==occurrence.fields.scope||!isRecord(context)||context.occurrenceId!==occurrence.id||context.goal!==occurrence.fields.goal||context.dataScope!==occurrence.fields.dataScope||context.delivery!==occurrence.fields.delivery)throw corrupt()
     item=taskRunTerminalStates.includes(run.state)?null:{planId:occurrence.planId,job,action:run.state==='prepared'?'start':'reconcile',run:{id:run.id,state:run.state as 'prepared'|'submitting'|'accepted'|'active',sessionId:run.sessionId,nativeRequestId:run.nativeRequestId}}
    }
   }
   if(row.ack_record!==null){
    const ack=exact(row.ack_record,['owner_id','claim_id','task_id','reason','acknowledged_at'])
    if(ack.owner_id!==owner||ack.claim_id!==occurrence.id||ack.task_id!==task.id||ack.reason!=='task-ended'||!['completed','cancelled'].includes(task.state)||row.run_record!==null)throw corrupt()
    stamp(row.ack_at)
    item=null
   }
   return {item,cursor:pageCursor}
   }catch(error){
    if(!(error instanceof WorkError)||error.code!=='teloa/storage-corrupt')throw error
    return {item:null,cursor:pageCursor,error:{claimId:row.id,...(uuid(row.plan_id)?{planId:row.plan_id}:{}),code:'teloa/storage-corrupt' as const}}
   }
  })
  const errors=entries.flatMap(entry=>entry.error?[entry.error]:[])
  return {items:entries.flatMap(entry=>entry.item?[entry.item]:[]),...(errors.length?{errors}:{}),...(rows.length>value.limit?{cursor:entries.at(-1)!.cursor}:{})}
 }
 async linkTask(owner:string,input:unknown):Promise<{claimId:string;taskRequestId:string;taskId:string}>{
  const value=this.claimIdentity(input,true),db=await this.pool.connect()
  try{
   await db.query('begin');const claim=await this.storedClaim(db,owner,value)
   const association=await this.associate(db,owner,claim,value.taskId!)
   await db.query('commit');return association
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 private async associate(db:PoolClient,owner:string,claim:PlanOccurrence,taskId:string):Promise<{claimId:string;taskRequestId:string;taskId:string}>{
   await db.query('select id from teloa_plan_occurrences where id=$1 for update',[claim.id])
   const task=(await db.query('select * from teloa_tasks where id=$1 and owner_id=$2 for share',[taskId,owner])).rows[0]
   const spec=frozenTaskRequestSpec(claim)
   const matches=task&&task.request_id===claim.taskRequestId&&(await db.query('select request_spec=$2::jsonb as matches from teloa_tasks where id=$1',[task.id,JSON.stringify(spec)])).rows[0]?.matches
   if(!matches)throw new WorkError('teloa/conflict','任务不属于该次固定领取请求。')
   const prior=(await db.query('select * from teloa_plan_task_links where claim_id=$1',[claim.id])).rows[0]
   if(prior&&(prior.owner_id!==owner||prior.task_request_id!==claim.taskRequestId||prior.task_id!==taskId))throw new WorkError('teloa/conflict','领取记录已关联其他任务。')
   if(!prior)await db.query('insert into teloa_plan_task_links(claim_id,owner_id,task_request_id,task_id) values($1,$2,$3,$4)',[claim.id,owner,claim.taskRequestId,taskId])
  return {claimId:claim.id,taskRequestId:claim.taskRequestId,taskId}
 }
 // 校验、创建与关联共享事务；重试只能找回同一任务，不授予再次执行权限。
 async dispatchTask(owner:string,input:unknown){
  const row=exact(input,['claimId','taskRequestId','now']),value=this.claimIdentity({claimId:row.claimId,taskRequestId:row.taskRequestId}),now=moment(row.now),db=await this.pool.connect()
  try{
   await db.query('begin')
   const occurrence=await this.storedClaim(db,owner,value)
   const parent=await lockConversationTaskParent(db,owner,occurrence.taskRequestId)
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/task-create',owner,occurrence.taskRequestId])])
   const existing=(await db.query('select id from teloa_tasks where owner_id=$1 and request_id=$2',[owner,occurrence.taskRequestId])).rows[0]
   let assignment: {assertCurrent:()=>void}|undefined
   if(!existing){
    assertConversationTaskOpen(parent)
    const plan=await this.current(db,owner,occurrence.planId,true)
    assignment=plan
    if(plan.version!==occurrence.planVersion||plan.configVersion!==occurrence.configVersion||!same(plan.fields,occurrence.fields)||!same(plan.source,occurrence.source)||plan.roleVersion!==occurrence.roleVersion||!same(plan.reportGroup,occurrence.reportGroup))throw new WorkError('teloa/version-conflict','计划或员工依据已变化，停止派发。')
   }
   // 首次建任务先按角色→计划取得排他锁，再复核事件，避免两个告警先占共享锁再互相等待升级。
   // 重放原任务也保留持锁的事件、控制世代和群授权核验；所有写操作都在复核之后。
   await this.verifyBusinessEvent(db,owner,occurrence)
   const tasks=new TaskService(this.pool,{id:this.identity.id,now:()=>now})
   // 首次创建就固定可核的 claim 来源；Task、执行授权、谱系和关联一起提交。
   const task=await tasks.createInTransaction(db,owner,occurrence.taskRequest,{kind:'plan-occurrence',claimId:occurrence.id})
   // 业务对象事件领取的任务同时固定业务对象来源（同 BusinessTaskService.create 的表与摘要）：Run 由此得到冻结的原对象与成果映射，
   // 不把告警正文拼进目标；对象版本与摘要逐字取自已复核的事件事实。
   if(occurrence.event&&occurrence.event.event.sourceRef.kind==='business-object'){
    const assignee=occurrence.taskRequest.assignee
    await bindBusinessTaskSourceInTransaction(db,owner,{task,requestId:occurrence.taskRequestId,reference:businessObjectReferenceOf(occurrence.event.data.object),assignee:assignee?{roleId:assignee.roleId,roleVersion:assignee.expectedVersion}:null,now})
   }
   const association=await this.associate(db,owner,occurrence,task.id)
   assignment?.assertCurrent();await db.query('commit');return {occurrence,task,association}
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 // 调用者已持有任务执行所需的锁；这里只读取固定来源，不再反向锁岗位或计划。
 async executionContext(db:PoolClient,owner:string,taskId:string,completion?:CompletedPlanRunProof,includeMethodSource=false,verification:PlanEventVerification='live',singleOwner?:SourceFollowupPlanAdmission):Promise<RunPlanContext|undefined>{
  if(!text(owner,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  if(!uuid(taskId))throw invalid()
  const taskRow=(await db.query('select * from teloa_tasks where id=$1 and owner_id=$2',[taskId,owner])).rows[0]
  if(!taskRow)throw new WorkError('teloa/forbidden','任务不存在或不属于当前本人。')
  const task=readStoredTask(taskRow),link=(await db.query('select * from teloa_plan_task_links where task_id=$1',[taskId])).rows[0]
  if(!link){
   if((await db.query('select id from teloa_plan_occurrences where task_request_id=$1',[taskRow.request_id])).rowCount)throw corrupt()
   return undefined
  }
  if(link.owner_id!==owner||link.task_id!==task.id||link.task_request_id!==taskRow.request_id||!uuid(link.claim_id))throw corrupt()
  const stored=(await db.query('select * from teloa_plan_occurrences where id=$1',[link.claim_id])).rows[0]
  if(!stored)throw corrupt()
  const occurrence=readOccurrence(stored)
  if(occurrence.ownerId!==owner||occurrence.taskRequestId!==taskRow.request_id||task.scope!==occurrence.fields.scope)throw corrupt()
  await assertPlanCatchupProjects(db,owner,occurrence.id,occurrence.fields.roleId,{taskId})
  const spec=frozenTaskRequestSpec(occurrence)
  if(!(await db.query('select request_spec=$2::jsonb as matches from teloa_tasks where id=$1',[task.id,JSON.stringify(spec)])).rows[0]?.matches)throw corrupt()
  const goalEdit=task.goal===occurrence.fields.goal?undefined:await readBusinessSourceGoalEdit(db,owner,task,occurrence.id,occurrence.fields.goal)
  if(task.goal!==occurrence.fields.goal&&!goalEdit)throw corrupt()
  await this.verifyBusinessEvent(db,owner,occurrence,verification,singleOwner)
  if(occurrence.source.kind==='method-reuse')await verifyPlanSource(owner,occurrence.source,this.marketSources,db,this.ownerPlans)
  if(occurrence.fields.roleId===null){
   if(completion){
    if(completion.kind!=='completed-run'||!uuid(completion.runId)||!uuid(completion.nativeRequestId))throw invalid()
    const raw=(await db.query('select * from teloa_task_runs where owner_id=$1 and id=$2 for share',[owner,completion.runId])).rows[0],run=raw&&readStoredTaskRun(raw)
    if(!run||run.executor?.kind!=='owner'||run.taskId!==task.id||raw.request_id!==occurrence.id||run.nativeRequestId!==completion.nativeRequestId||run.state!=='ended'||run.evidence?.state!=='ended'||run.evidence.reason!=='completed'||run.stopRequestedAt!==null||!positive(raw.task_state_version)||run.lineage?.definition?.planId!==occurrence.planId||run.lineage.definition.definitionVersion!==occurrence.configVersion)throw new WorkError('teloa/forbidden','只有原已受理完成的工作可以落定成果。')
   }
   const raw=(await db.query('select * from teloa_plans where id=$1 and owner_id=$2 for share',[occurrence.planId,owner])).rows[0],plan=readStoredPlan(raw)
   if((completion?plan.version<occurrence.planVersion:plan.version!==occurrence.planVersion)||plan.configVersion!==occurrence.configVersion||!same(plan.workDefinition,occurrence.workDefinition)||!same(task.executor,plan.executor))throw new WorkError('teloa/version-conflict','原本人计划或执行范围已变化。')
   ;(await verifyOwnerPlan(db,owner,plan,this.ownerPlans,completion!==undefined&&plan.state==='paused')).assertCurrent()
  }
  if(occurrence.reportGroup&&!occurrence.event){
   const plan=(await db.query('select state,version,config_version from teloa_plans where id=$1 and owner_id=$2 for share',[occurrence.planId,owner])).rows[0]
   if(!plan||plan.state!=='active'||plan.version!==occurrence.planVersion||plan.config_version!==occurrence.configVersion)throw new WorkError('teloa/version-conflict','原计划已暂停或变化，停止执行与汇报。')
   const roleRow=(await db.query('select * from teloa_roles where id=$1 and owner_id=$2 for share',[occurrence.fields.roleId,owner])).rows[0]
   if(!roleRow||roleRow.version!==occurrence.roleVersion)throw new WorkError('teloa/version-conflict','原负责员工版本已变化，停止执行与汇报。')
   await authorizePlanGroupReport(db,owner,occurrence.fields.groupId,readStoredRole(roleRow),occurrence.fields.scope,occurrence.reportGroup)
  }
   let methodSource:RunPlanContext['methodSource']
   if(includeMethodSource){
    if(occurrence.fields.roleId!==null||occurrence.source.kind!=='method-reuse')throw new WorkError('teloa/forbidden','固定成果资料仅来自本人原方法计划。')
    const fixed=occurrence.source,artifact=await new ArtifactService(this.pool,{id:this.identity.id,now:()=>{throw corrupt()}},async()=>{throw corrupt()}).readVersion(db,owner,fixed.artifactId,fixed.version)
    if(artifact.artifactId!==fixed.artifactId||artifact.number!==fixed.version)throw corrupt()
    methodSource=readRunPlanMethodSource({artifactId:artifact.artifactId,version:artifact.number,basisHash:fixed.basisHash,source:artifact.source,content:artifact.content,notice:planMethodSourceNotice})
   }
   return {...(occurrence.event?{event:occurrence.event}:{}),...(occurrence.reportGroup?{reportGroup:occurrence.reportGroup}:{}),occurrenceId:occurrence.id,goal:occurrence.fields.goal,dataScope:occurrence.fields.dataScope,delivery:occurrence.fields.delivery,...(methodSource?{methodSource}:{}),...(goalEdit?{goalEdit}:{})}
 }
 async list(owner:string,input:unknown):Promise<PlanOccurrence[]>{
  if(!text(owner,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const row=exact(input,['planId']);if(row.planId!==undefined&&!uuid(row.planId))throw invalid()
  if(row.planId!==undefined&&!((await this.pool.query('select 1 from teloa_plans where id=$1 and owner_id=$2',[row.planId,owner])).rows[0]))throw new WorkError('teloa/forbidden','持续计划不存在或不属于当前本人。')
  const rows=await this.pool.query(occurrenceOverview+' where o.owner_id=$1 and ($2::uuid is null or o.plan_id=$2) order by o.scheduled_at,o.id',[owner,row.planId??null])
  return rows.rows.map(observedOccurrence).map(({occurrence})=>occurrence)
 }
 async overview(owner:string,input:unknown){
  if(!text(owner,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const value=exact(input,['planId']);if(!uuid(value.planId))throw invalid()
  const db=await this.pool.connect()
  try{
   await db.query('begin isolation level repeatable read read only')
   const stored=(await db.query('select * from teloa_plans where id=$1 and owner_id=$2',[value.planId,owner])).rows[0]
   if(!stored)throw new WorkError('teloa/forbidden','持续计划不存在或不属于当前本人。')
   const plan=readPlan(stored),cursorRow=(await db.query('select * from teloa_plan_schedule_state where plan_id=$1 and owner_id=$2',[plan.id,owner])).rows[0]
   const cursor=cursorRow?readState(cursorRow,plan):null
   const nextAt=!plan.triggerRetirement&&(!plan.workDefinition||plan.workDefinition.triggers.some(t=>t.kind==='schedule'))&&plan.state==='active'&&cursor?.planVersion===plan.version&&cursor.configVersion===plan.configVersion?cursor.nextAt:null
   const recent=(await db.query(occurrenceOverview+' where o.owner_id=$1 and o.plan_id=$2 order by o.scheduled_at desc,o.id desc limit 1',[owner,plan.id])).rows[0]
   const skipped=(await db.query(skipOverview+' where s.owner_id=$1 and s.plan_id=$2 order by s.scheduled_at desc,s.occurrence_id desc limit 1',[owner,plan.id])).rows[0]
   const result={planId:plan.id,planVersion:plan.version,state:plan.state,nextAt,latest:recent?observedOccurrence(recent):null,latestSkip:skipped?readSkip(skipped):null,missed:await readPlanMissedWorkInTransaction(db,owner,plan.id),...(plan.triggerRetirement?{triggerRetirement:plan.triggerRetirement}:{})}
   await db.query('commit');return result
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async skips(owner:string,input:unknown):Promise<PlanScheduleSkip[]>{
  if(!text(owner,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const row=exact(input,['planId']);if(row.planId!==undefined&&!uuid(row.planId))throw invalid()
  if(row.planId!==undefined&&!((await this.pool.query('select 1 from teloa_plans where id=$1 and owner_id=$2',[row.planId,owner])).rows[0]))throw new WorkError('teloa/forbidden','持续计划不存在或不属于当前本人。')
  const rows=await this.pool.query(skipOverview+' where s.owner_id=$1 and ($2::uuid is null or s.plan_id=$2) order by s.scheduled_at,s.occurrence_id',[owner,row.planId??null])
  return rows.rows.map(readSkip)
 }
 async skipHistory(owner:string,input:unknown):Promise<PlanSkipHistoryPage>{
  if(!text(owner,128))throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const value=exact(input,['planId','limit','cursor'])
  if(!uuid(value.planId)||!positive(value.limit)||value.limit>50)throw invalid()
  let cursor:PlanSkipHistoryCursor|undefined
  if(value.cursor!==undefined){
   const row=exact(value.cursor,['skippedAt','configVersion','occurrenceId'])
   if(!positive(row.configVersion)||row.configVersion>2147483647||!occurrenceIdentity(row.occurrenceId))throw invalid()
   cursor={skippedAt:moment(row.skippedAt),configVersion:row.configVersion,occurrenceId:row.occurrenceId}
  }
  const db=await this.pool.connect()
  try{
   await db.query('begin isolation level repeatable read read only')
   if(!(await db.query('select 1 from teloa_plans where id=$1 and owner_id=$2',[value.planId,owner])).rows[0])throw new WorkError('teloa/forbidden','持续计划不存在或不属于当前本人。')
   if(cursor){
    const prior=(await db.query('select skipped_at from teloa_plan_schedule_skips where plan_id=$1 and owner_id=$2 and config_version=$3 and occurrence_id=$4',[value.planId,owner,cursor.configVersion,cursor.occurrenceId])).rows[0]
    if(!prior)throw new WorkError('teloa/forbidden','跳过历史游标不存在或不属于当前计划。')
    if(stamp(prior.skipped_at)!==cursor.skippedAt)throw invalid()
   }
   const rows=(await db.query(skipOverview+` where s.owner_id=$1 and s.plan_id=$2
    and ($3::timestamptz is null or (s.skipped_at,s.config_version,s.occurrence_id collate "C")<($3::timestamptz,$4::integer,$5::text collate "C"))
    order by s.skipped_at desc,s.config_version desc,s.occurrence_id collate "C" desc limit $6`,[owner,value.planId,cursor?.skippedAt??null,cursor?.configVersion??null,cursor?.occurrenceId??null,value.limit+1])).rows
   const page=rows.slice(0,value.limit),items:PlanScheduleSkip[]=[],errors:Array<PlanSkipHistoryCursor&{code:'teloa/storage-corrupt'}>=[]
   let next:PlanSkipHistoryCursor|undefined
   for(const row of page){
    if(row.owner_id!==owner||row.plan_id!==value.planId||!positive(row.config_version)||!occurrenceIdentity(row.occurrence_id))throw corrupt()
    next={skippedAt:stamp(row.skipped_at),configVersion:row.config_version,occurrenceId:row.occurrence_id}
    try{items.push(readSkip(row))}
    catch(error){if(!(error instanceof WorkError)||error.code!=='teloa/storage-corrupt')throw error;errors.push({...next,code:'teloa/storage-corrupt'})}
   }
   await db.query('commit')
   return {items,...(errors.length?{errors}:{}),...(rows.length>value.limit&&next?{cursor:next}:{})}
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
}

export {readOccurrence as readStoredPlanOccurrence}
