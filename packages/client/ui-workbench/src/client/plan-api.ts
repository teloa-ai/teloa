import {readTeamConfigurationPlans,type TeamConfigurationPlan,readPlanConfigurationRestoration,type PlanConfigurationRestoration,readPlanTriggerRetirement,type PlanTriggerRetirement,type TaskRunState} from '@teloa/contract'
import {readOwnerPlanFields,readWorkExecutor,readMethodReuseSource,readMethodReuseAcceptedSource,type MethodReuseSource,type MethodReuseAcceptedSource,type OwnerPlanFields,type WorkExecutor,readPlanWorkConfiguration,readPlanWorkDefinition,type PlanWorkDefinition,type PlanWorkConfiguration} from '@teloa/contract'
import {isScheduledOccurrenceId,isRecord,readScheduleTrigger,readTaskCompletionPolicy,taskDefinition,type ScheduleTrigger,type TaskCompletionPolicy} from '@teloa/contract'
import type {ContinuousPlan} from './continuous-preview.ts'
import type {CollaborationScope} from './collaboration-preview.ts'
import {readPlanScheduleSummary} from './plan-schedule-summary.ts'
import {readPlanExecutionDirectoryPage,readPlanExecutionHistoryPage,type PlanExecutionHistoryCursor} from './plan-execution-history.ts'
import {readPlanSkipHistoryPage,type PlanSkipHistoryCursor} from './plan-skip-history.ts'
import {recoveryStorageError} from './recovery-error.ts'
import {createPlanCatchupApi} from './plan-catchup-api.ts'

type Call=(endpoint:string,payload:unknown)=>Promise<unknown>
export type PlanRequestJournal={read:()=>string|null;write:(value:string)=>void;clear:()=>void}
export type PlanSource=({kind:'method-reuse'}&MethodReuseSource&{acceptedSource?:MethodReuseAcceptedSource})|{kind:'manual';sessionId?:string}|{kind:'market-content';contentId:string;contentHash:string;resourceId:string;resourceVersion:string}|{kind:'system-digest';roleId:string}
export type PlanNotificationPolicy='always'|'attention'|'failure'|'silent'
export type PlanFields={groupId?:string|null;title:string;goal:string;scope:string;dataScope:string;delivery:string;roleId:string;trigger:ScheduleTrigger;notificationPolicy?:PlanNotificationPolicy;completionPolicy?:TaskCompletionPolicy}
export type PlanCreateFields=Omit<PlanFields,'notificationPolicy'>&{notificationPolicy:PlanNotificationPolicy;expectedRoleVersion:number}
export type OwnerPlanExecutor=Extract<WorkExecutor,{kind:'owner'}>
type SavedPlanRecord={configurationRestoration?:PlanConfigurationRestoration;triggerRetirement?:PlanTriggerRetirement;id:string;ownerId:string;source:PlanSource;version:number;configVersion:number;state:'paused'|'active'|'archived';archivedReason:string|null;archivedAt:string|null;createdAt:string;updatedAt:string}
export type SavedPlan=SavedPlanRecord&((PlanFields&{roleVersion:number;executor?:never;workDefinition?:PlanWorkDefinition})|(Omit<OwnerPlanFields,'executor'>&{roleVersion:null;executor:OwnerPlanExecutor;source:Extract<PlanSource,{kind:'method-reuse'}>;workDefinition:PlanWorkDefinition}))
/** 停止新触发不推进执行配置版本；同版本晚到的旧响应不能抹掉已观察到的停发事实。 */
export function latestSavedPlan(current:SavedPlan|undefined,incoming:SavedPlan):SavedPlan{
 if(!current||current.version<incoming.version)return incoming
 if(current.version>incoming.version)return current
 if((current.configurationRestoration?.revision??0)>(incoming.configurationRestoration?.revision??0))return current
 return current.triggerRetirement&&!incoming.triggerRetirement?current:incoming
}
export type PlanAction='enable'|'pause'|'archive'
export type PlanUpdateFields=Pick<PlanFields,'title'|'goal'|'dataScope'|'delivery'|'trigger'|'notificationPolicy'|'completionPolicy'|'groupId'>
export type PlanWorkEditFields=Pick<PlanFields,'title'|'goal'|'dataScope'|'delivery'|'groupId'>
export type PlanExecutionRunState=TaskRunState|'not-started'
export type PlanExecutionDirectoryInput={limit:number;cursor?:PlanExecutionHistoryCursor;scope?:string;roleId?:string;query?:string;runState?:PlanExecutionRunState}
export type PlanTriggerResult={planId:string;claimId:string;taskId:string;runId:string}
export type PlanCommand={kind:'activate-restored';planId:string;requestId:string;expectedVersion:number;expectedConfigVersion:number;restorationRequestId:string;configuration:TeamConfigurationPlan;confirmed:true}|({kind:'create';requestId:string;fields:PlanCreateFields;source:PlanSource}|{kind:'change';planId:string;requestId:string;expectedVersion:number;action:PlanAction;note?:string}|{kind:'update';planId:string;requestId:string;expectedVersion:number;expectedConfigVersion:number;expectedState:SavedPlan['state'];fields:PlanUpdateFields})&{confirmed?:true}|{kind:'configure-work';planId:string;requestId:string;expectedVersion:number;expectedConfigVersion:number;configuration:PlanWorkConfiguration;fields?:PlanWorkEditFields;confirmed:true}|{kind:'trigger';planId:string;requestId:string;expectedVersion:number;expectedConfigVersion:number;now:string}

const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
const positive=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>0
const text=(value:unknown,max:number):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=max
const hash=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{64}$/.test(value)
const stableId=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value)
const semver=(value:unknown):value is string=>typeof value==='string'&&value.length<=80&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value)
const date=(value:unknown):value is string=>{if(typeof value!=='string')return false;const parsed=new Date(value);return Number.isFinite(parsed.getTime())&&parsed.toISOString()===value}
const notificationPolicy=(value:unknown):value is PlanNotificationPolicy=>typeof value==='string'&&['always','attention','failure','silent'].includes(value)
const exact=(value:unknown,keys:readonly string[]):Record<string,unknown>=>{if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key)))throw Error('持续计划格式不正确。');return value}

export function readPlanSource(value:unknown):PlanSource{
 const row=exact(value,['kind','contentId','contentHash','resourceId','resourceVersion','roleId','sessionId','artifactId','version','basisHash','taskId','acceptedSource'])
 if(row.kind==='method-reuse'){const {kind,acceptedSource,...raw}=row,source=readMethodReuseSource(raw);if(acceptedSource===undefined&&!source.taskId)throw Error('计划来源格式不正确。');return {kind,...source,...(acceptedSource===undefined?{}:{acceptedSource:readMethodReuseAcceptedSource(acceptedSource)})}}
 if(row.kind==='manual'){if(Object.keys(row).some(key=>!['kind','sessionId'].includes(key))||Object.hasOwn(row,'sessionId')&&(typeof row.sessionId!=='string'||! /^[a-zA-Z0-9_-]{1,128}$/.test(row.sessionId)))throw Error('计划来源格式不正确。');return {kind:'manual',...(typeof row.sessionId==='string'?{sessionId:row.sessionId}:{})}}
 if(row.kind==='system-digest'){if(Object.keys(row).length!==2||!uuid(row.roleId))throw Error('计划来源格式不正确。');return {kind:'system-digest',roleId:row.roleId}}
 if(row.kind!=='market-content'||Object.keys(row).length!==5||!uuid(row.contentId)||!hash(row.contentHash)||!stableId(row.resourceId)||!semver(row.resourceVersion))throw Error('计划来源格式不正确。')
 return {kind:'market-content',contentId:row.contentId,contentHash:row.contentHash,resourceId:row.resourceId,resourceVersion:row.resourceVersion}
}
const readSource=readPlanSource
function readWorkEdit(value:unknown):PlanWorkEditFields{const v=exact(value,['title','goal','dataScope','delivery','groupId']),base=taskDefinition({title:v.title,goal:v.goal,scope:'general'});if(Object.keys(v).length!==(Object.hasOwn(v,'groupId')?5:4)||!text(v.dataScope,8000)||!text(v.delivery,8000))throw Error('长期工作目标格式不正确。');return {...groupFields(v),title:base.title,goal:base.goal,dataScope:v.dataScope.trim(),delivery:v.delivery.trim()}}
const groupFields=(row:Record<string,unknown>)=>{if(!Object.hasOwn(row,'groupId'))return {};if(row.groupId!==null&&!uuid(row.groupId))throw Error('计划汇报群身份格式不正确。');return {groupId:row.groupId as string|null}}
function readFields(value:unknown,creating:boolean):PlanFields|PlanCreateFields{
 const row=exact(value,['title','goal','scope','dataScope','delivery','roleId','trigger','notificationPolicy','completionPolicy','groupId',...(creating?['expectedRoleVersion']:[])])
 const base=taskDefinition({title:row.title,goal:row.goal,scope:row.scope}),trigger=readScheduleTrigger(row.trigger)
 if(!text(row.dataScope,8000)||!text(row.delivery,8000)||!uuid(row.roleId)||creating&&!positive(row.expectedRoleVersion)||creating&&!notificationPolicy(row.notificationPolicy)||!creating&&row.notificationPolicy!==undefined&&!notificationPolicy(row.notificationPolicy))throw Error('持续计划字段格式不正确。')
 const fields:PlanFields={...groupFields(row),title:base.title,goal:base.goal,scope:base.scope,dataScope:row.dataScope.trim(),delivery:row.delivery.trim(),roleId:row.roleId,trigger,...(row.notificationPolicy===undefined?{}:{notificationPolicy:row.notificationPolicy as PlanNotificationPolicy}),...(row.completionPolicy===undefined?{}:{completionPolicy:readTaskCompletionPolicy(row.completionPolicy)})}
 return creating?{...fields,notificationPolicy:row.notificationPolicy as PlanNotificationPolicy,expectedRoleVersion:row.expectedRoleVersion as number}:fields
}
function readUpdateFields(value:unknown):PlanUpdateFields{
 const row=exact(value,['title','goal','dataScope','delivery','trigger','notificationPolicy','completionPolicy','groupId'])
 const base=taskDefinition({title:row.title,goal:row.goal,scope:'general'}),trigger=readScheduleTrigger(row.trigger)
 if(!text(row.dataScope,8000)||!text(row.delivery,8000)||!notificationPolicy(row.notificationPolicy))throw Error('计划更新字段格式不正确。')
 return {...groupFields(row),title:base.title,goal:base.goal,dataScope:row.dataScope.trim(),delivery:row.delivery.trim(),trigger,notificationPolicy:row.notificationPolicy,...(row.completionPolicy===undefined?{}:{completionPolicy:readTaskCompletionPolicy(row.completionPolicy)})}
}
function readChange(value:unknown):Extract<PlanCommand,{kind:'change'}>{
 const row=exact(value,['kind','planId','requestId','expectedVersion','action','note','confirmed'])
 if(row.confirmed!==undefined&&row.confirmed!==true||row.kind!=='change'||!uuid(row.planId)||!uuid(row.requestId)||!positive(row.expectedVersion)||!['enable','pause','archive'].includes(String(row.action)))throw Error('计划状态请求格式不正确。')
 if(row.action==='archive'){if(!text(row.note,4000))throw Error('归档原因格式不正确。')}
 else if(Object.hasOwn(row,'note'))throw Error('此计划状态操作不能包含归档原因。')
 return {kind:'change',planId:row.planId,requestId:row.requestId,expectedVersion:row.expectedVersion,action:row.action as PlanAction,...(row.confirmed===true?{confirmed:true as const}:{}),...(row.action==='archive'?{note:(row.note as string).trim()}:{})}
}
function readUpdate(value:unknown):Extract<PlanCommand,{kind:'update'}>{
 const row=exact(value,['kind','planId','requestId','expectedVersion','expectedConfigVersion','expectedState','fields','confirmed'])
 if(row.confirmed!==undefined&&row.confirmed!==true||row.kind!=='update'||!uuid(row.planId)||!uuid(row.requestId)||!positive(row.expectedVersion)||!positive(row.expectedConfigVersion)||!['paused','active'].includes(String(row.expectedState)))throw Error('计划更新请求格式不正确。')
 return {kind:'update',planId:row.planId,requestId:row.requestId,expectedVersion:row.expectedVersion,expectedConfigVersion:row.expectedConfigVersion,expectedState:row.expectedState as SavedPlan['state'],fields:readUpdateFields(row.fields),...(row.confirmed===true?{confirmed:true as const}:{})}
}
function readTrigger(value:unknown):Extract<PlanCommand,{kind:'trigger'}>{
 const row=exact(value,['kind','planId','requestId','expectedVersion','expectedConfigVersion','now'])
 if(row.kind!=='trigger'||!uuid(row.planId)||!uuid(row.requestId)||!positive(row.expectedVersion)||!positive(row.expectedConfigVersion)||!date(row.now))throw Error('立即运行请求格式不正确。')
 return {kind:'trigger',planId:row.planId,requestId:row.requestId,expectedVersion:row.expectedVersion,expectedConfigVersion:row.expectedConfigVersion,now:row.now}
}
function readCommand(value:unknown):PlanCommand{
 const row=exact(value,['kind','requestId','fields','source','planId','expectedVersion','expectedConfigVersion','expectedState','action','note','now','confirmed','configuration','restorationRequestId'])
 if(row.kind==='activate-restored'){
  const v=exact(row,['kind','planId','requestId','expectedVersion','expectedConfigVersion','restorationRequestId','configuration','confirmed']),configuration=readTeamConfigurationPlans([v.configuration])[0]!
  if(!uuid(v.planId)||!uuid(v.requestId)||!uuid(v.restorationRequestId)||!positive(v.expectedVersion)||!positive(v.expectedConfigVersion)||v.confirmed!==true||configuration.planId!==v.planId)throw Error('恢复计划启用请求不正确。')
  return {kind:'activate-restored',planId:v.planId,requestId:v.requestId,expectedVersion:v.expectedVersion,expectedConfigVersion:v.expectedConfigVersion,restorationRequestId:v.restorationRequestId,configuration,confirmed:true}
 }
 if(row.kind==='configure-work'){const v=exact(row,['kind','planId','requestId','expectedVersion','expectedConfigVersion','configuration','confirmed','fields']);if(!uuid(v.planId)||!uuid(v.requestId)||!positive(v.expectedVersion)||!positive(v.expectedConfigVersion)||v.confirmed!==true)throw Error('长期工作确认请求格式不正确。');return {kind:'configure-work',planId:v.planId,requestId:v.requestId,expectedVersion:v.expectedVersion,expectedConfigVersion:v.expectedConfigVersion,configuration:readPlanWorkConfiguration(v.configuration),...(v.fields===undefined?{}:{fields:readWorkEdit(v.fields)}),confirmed:true}}
 if(row.kind==='change')return readChange(row)
 if(row.kind==='update')return readUpdate(row)
 if(row.kind==='trigger')return readTrigger(row)
 if(row.confirmed!==undefined&&row.confirmed!==true||row.kind!=='create'||Object.keys(row).some(key=>!['kind','requestId','fields','source','confirmed'].includes(key))||!uuid(row.requestId))throw Error('计划创建请求格式不正确。')
 return {kind:'create',requestId:row.requestId,fields:readFields(row.fields,true) as PlanCreateFields,source:readSource(row.source),...(row.confirmed===true?{confirmed:true as const}:{})}
}
function readTriggerResult(value:unknown,command:Extract<PlanCommand,{kind:'trigger'}>):PlanTriggerResult{
 try{
  const row=exact(value,['planId','claimId','taskId','runId'])
  if(row.planId!==command.planId||!uuid(row.claimId)||!uuid(row.taskId)||!uuid(row.runId))throw Error()
  return {planId:row.planId,claimId:row.claimId,taskId:row.taskId,runId:row.runId}
 }catch{throw Error('持续计划立即运行回执格式不正确。')}
}
export function readSavedPlan(value:unknown):SavedPlan{
 try{
  const row=exact(value,['id','ownerId','title','goal','scope','dataScope','delivery','roleId','roleVersion','trigger','notificationPolicy','completionPolicy','groupId','source','version','configVersion','state','archivedReason','archivedAt','createdAt','updatedAt','workDefinition','executor','triggerRetirement','configurationRestoration'])
  const rawFields={title:row.title,goal:row.goal,scope:row.scope,dataScope:row.dataScope,delivery:row.delivery,roleId:row.roleId,trigger:row.trigger,...groupFields(row),...(Object.hasOwn(row,'notificationPolicy')?{notificationPolicy:row.notificationPolicy}:{}),...(Object.hasOwn(row,'completionPolicy')?{completionPolicy:row.completionPolicy}:{})}
  const executor=row.executor===undefined?undefined:readWorkExecutor(row.executor),fields=executor?.kind==='owner'?readOwnerPlanFields({...rawFields,executor:{kind:'owner'}}):readFields(rawFields,false) as PlanFields,source=readSource(row.source)
  if(executor&&(executor.kind!=='owner'||row.roleId!==null||row.roleVersion!==null||executor.grantId!==row.id||executor.grantVersion!==row.configVersion||source.kind!=='method-reuse'))throw Error()
  if(fields.title!==row.title||fields.goal!==row.goal||fields.scope!==row.scope||fields.dataScope!==row.dataScope||fields.delivery!==row.delivery||!uuid(row.id)||!text(row.ownerId,128)||row.ownerId.trim()!==row.ownerId||(!executor&&!positive(row.roleVersion))||!positive(row.version)||!positive(row.configVersion)||row.version<row.configVersion||!['paused','active','archived'].includes(String(row.state))||!date(row.createdAt)||!date(row.updatedAt)||row.updatedAt<row.createdAt)throw Error()
  const archived=row.state==='archived'
  if(archived?(!text(row.archivedReason,4000)||row.archivedReason.trim()!==row.archivedReason||!date(row.archivedAt)||row.archivedAt!==row.updatedAt):(row.archivedReason!==null||row.archivedAt!==null))throw Error()
  const workDefinition=row.workDefinition===undefined?undefined:readPlanWorkDefinition(row.workDefinition);if(workDefinition&&(workDefinition.definitionVersion!==row.configVersion||JSON.stringify(workDefinition.completion)!==JSON.stringify(fields.completionPolicy)))throw Error()
  if(executor?(!workDefinition||!same(workDefinition.authorization,executor)||workDefinition.budget.money!==null||workDefinition.triggers.length!==1||workDefinition.triggers[0]?.kind!=='schedule'||!same(workDefinition.triggers[0].schedule,fields.trigger)):workDefinition?.authorization.kind==='owner')throw Error()
  const triggerRetirement=row.triggerRetirement===undefined?undefined:readPlanTriggerRetirement(row.triggerRetirement)
  if(triggerRetirement&&(executor||triggerRetirement.reason==='package-upgrade'&&source.kind!=='market-content'||triggerRetirement.planVersion>row.version||triggerRetirement.configVersion!==row.configVersion))throw Error()
  const configurationRestoration=row.configurationRestoration===undefined?undefined:readPlanConfigurationRestoration(row.configurationRestoration)
  if(configurationRestoration?executor||!same(configurationRestoration.retirement,triggerRetirement)||configurationRestoration.configuration&&(configurationRestoration.configuration.planId!==row.id||configurationRestoration.configuration.fields.roleId!==row.roleId||configurationRestoration.configuration.fields.scope!==row.scope||!same(configurationRestoration.configuration.source,source)):triggerRetirement?.reason==='configuration-restore')throw Error()
  const record={...(configurationRestoration?{configurationRestoration}:{}),...(triggerRetirement?{triggerRetirement}:{}),id:row.id,ownerId:row.ownerId,source,version:row.version,configVersion:row.configVersion,state:row.state as SavedPlan['state'],archivedReason:archived?row.archivedReason as string:null,archivedAt:archived?row.archivedAt as string:null,createdAt:row.createdAt,updatedAt:row.updatedAt}
  return executor?{...record,...fields,executor,roleVersion:null,source,workDefinition} as SavedPlan:{...record,...fields,...(workDefinition?{workDefinition}:{}),roleVersion:row.roleVersion} as SavedPlan
 }catch{throw Error('持续计划服务返回的内容格式不正确。')}
}
const canonical=(value:unknown):unknown=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b)).map(([key,v])=>[key,canonical(v)])):value
const same=(a:unknown,b:unknown)=>JSON.stringify(canonical(a))===JSON.stringify(canonical(b))
const fixed=(plan:SavedPlan)=>JSON.stringify({title:plan.title,goal:plan.goal,scope:plan.scope,dataScope:plan.dataScope,delivery:plan.delivery,roleId:plan.roleId,roleVersion:plan.roleVersion,...(plan.executor?{executor:plan.executor}:{}),trigger:plan.trigger,...(plan.notificationPolicy===undefined?{}:{notificationPolicy:plan.notificationPolicy}),...(plan.completionPolicy===undefined?{}:{completionPolicy:plan.completionPolicy}),...groupFields(plan),source:plan.source,...(plan.workDefinition?{workDefinition:plan.workDefinition}:{}),configVersion:plan.configVersion,createdAt:plan.createdAt})
const fixedCreation=(fields:PlanCreateFields,source:PlanSource,createdAt:string)=>JSON.stringify({title:fields.title,goal:fields.goal,scope:fields.scope,dataScope:fields.dataScope,delivery:fields.delivery,roleId:fields.roleId,roleVersion:fields.expectedRoleVersion,trigger:fields.trigger,notificationPolicy:fields.notificationPolicy,...(fields.completionPolicy===undefined?{}:{completionPolicy:fields.completionPolicy}),...groupFields(fields),source,configVersion:1,createdAt})
const clearable=(error:unknown)=>!!error&&typeof error==='object'&&'rejected' in error&&error.rejected===true&&'code' in error&&['teloa/invalid-input','teloa/forbidden','teloa/conflict','teloa/version-conflict','teloa/source-unavailable','teloa/no-work-evidence'].includes(String(error.code))

export type PlanApi=ReturnType<typeof createPlanApi>
export function createPlanApi(call:Call,journal?:PlanRequestJournal,newId=()=>crypto.randomUUID(),catchupJournal?:PlanRequestJournal){
 let pending:PlanCommand|undefined,recoveryError:ReturnType<typeof recoveryStorageError>|undefined,busy=false,observedOwner:string|undefined
 try{const raw=journal?.read();if(raw){if(raw.length>30000)throw Error();const row=exact(JSON.parse(raw),['schema','request']);if(row.schema!=='teloa.plan-command/v1'&&row.schema!=='teloa.plan-command/v2')throw Error();pending=readCommand(row.request);if((pending.kind!=='trigger'&&pending.confirmed===true)!==(row.schema==='teloa.plan-command/v2'))throw Error()}}catch{recoveryError=recoveryStorageError()}
 const owned=(plans:readonly SavedPlan[])=>{const owners=new Set(plans.map(plan=>plan.ownerId));if(owners.size>1||observedOwner&&[...owners].some(owner=>owner!==observedOwner))throw Error('持续计划响应超出当前本人范围。');observedOwner??=plans[0]?.ownerId}
 const clear=()=>{journal?.clear();pending=undefined}
 const reject=async<T>(operation:()=>Promise<T>):Promise<T>=>{try{return await operation()}catch(error){if(clearable(error))clear();throw error}}
 const send=async<T extends SavedPlan|PlanTriggerResult=SavedPlan>():Promise<T>=>{
  if(recoveryError)throw recoveryError;if(busy)throw Error('持续计划请求正在核对。');if(!pending)throw Error('没有待核对的持续计划请求。')
  busy=true
  try{
   journal?.write(JSON.stringify({schema:pending.kind!=='trigger'&&pending.confirmed?'teloa.plan-command/v2':'teloa.plan-command/v1',request:pending}))
   if(pending.kind==='create'){
    const command=pending,result=readSavedPlan(await reject(()=>call(command.confirmed?'plans/create-confirmed':'plans/create',{requestId:command.requestId,fields:command.fields,source:command.source})))
    if(fixed(result)!==fixedCreation(command.fields,command.source,result.createdAt)||result.configVersion!==1)throw Error('计划创建响应与原请求不一致，已保留恢复请求。')
    owned([result])
    clear();return result as T
   }
   if(pending.kind==='activate-restored'){
    const command=pending,receipt=readSavedPlan(await reject(()=>call('plans/activate-restored-confirmed',{planId:command.planId,requestId:command.requestId,expectedVersion:command.expectedVersion,restorationRequestId:command.restorationRequestId}))),target=command.configuration
    const completion=receipt.completionPolicy?.kind==='verified'?{kind:receipt.completionPolicy.kind,verifier:receipt.completionPolicy.verifier,verifierVersion:receipt.completionPolicy.verifierVersion}:receipt.completionPolicy??{kind:'manual'}
    const work=receipt.workDefinition?{triggers:receipt.workDefinition.triggers,budget:receipt.workDefinition.budget,overlap:receipt.workDefinition.overlap,missed:receipt.workDefinition.missed,safeRecovery:receipt.workDefinition.safeRecovery}:null
    if(receipt.id!==command.planId||receipt.version!==command.expectedVersion+1||receipt.configVersion!==command.expectedConfigVersion+1||receipt.state!=='active'||receipt.triggerRetirement||receipt.configurationRestoration||!same(receipt.source,target.source)||receipt.roleId!==target.fields.roleId||['title','goal','scope','dataScope','delivery'].some(k=>receipt[k as 'title']!==target.fields[k as 'title'])||!same(receipt.trigger,target.fields.trigger)||(receipt.notificationPolicy??null)!==target.fields.notificationPolicy||(receipt.groupId??null)!==target.fields.groupId||!same(completion,target.fields.completion)||!same(work,target.work))throw Error('启用回执与恢复配置不一致，已保留原请求。')
    const current=readSavedPlan(await call('plans/get',{planId:command.planId}));if(current.id!==receipt.id||current.version<receipt.version)throw Error('计划刷新结果与原请求不一致。')
    owned([receipt,current]);clear();return current as T
   }
   if(pending.kind==='configure-work'){
    const command=pending,receipt=readSavedPlan(await reject(()=>call('plans/configure-work-confirmed',{planId:command.planId,requestId:command.requestId,expectedVersion:command.expectedVersion,expectedConfigVersion:command.expectedConfigVersion,configuration:command.configuration,...(command.fields?{fields:command.fields}:{})})))
    const work=receipt.workDefinition
    if(!work||receipt.id!==command.planId||receipt.version!==command.expectedVersion+1||receipt.configVersion!==command.expectedConfigVersion+1||receipt.state!=='paused'||command.fields&&Object.entries(command.fields).some(([key,value])=>receipt[key as 'title']!==value)||!same(readPlanWorkConfiguration({completion:work.completion,triggers:work.triggers,budget:work.budget,overlap:work.overlap,missed:work.missed,safeRecovery:work.safeRecovery}),command.configuration))throw Error('长期工作定义回执与本人确认不一致，已保留恢复请求。')
    const current=readSavedPlan(await call('plans/get',{planId:command.planId}));if(current.id!==receipt.id||current.version<receipt.version||fixed(current)!==fixed(receipt))throw Error('长期工作刷新与原回执不一致。');owned([receipt,current]);clear();return current as T
   }
   if(pending.kind==='update'){
    const command=pending,receipt=readSavedPlan(await reject(()=>call(command.confirmed?'plans/change-confirmed':'plans/change',{planId:command.planId,requestId:command.requestId,expectedVersion:command.expectedVersion,expectedConfigVersion:command.expectedConfigVersion,action:'update',fields:command.fields})))
    const matches=receipt.title===command.fields.title&&receipt.goal===command.fields.goal&&receipt.dataScope===command.fields.dataScope&&receipt.delivery===command.fields.delivery&&JSON.stringify(receipt.trigger)===JSON.stringify(command.fields.trigger)&&receipt.notificationPolicy===command.fields.notificationPolicy&&(command.fields.completionPolicy===undefined||JSON.stringify(receipt.completionPolicy)===JSON.stringify(command.fields.completionPolicy))
    if(receipt.id!==command.planId||receipt.version!==command.expectedVersion+1||receipt.configVersion!==command.expectedConfigVersion+1||receipt.state!==command.expectedState||!matches||receipt.archivedReason!==null)throw Error('计划更新回执与原请求不一致，已保留恢复请求。')
    const current=readSavedPlan(await call('plans/get',{planId:command.planId}))
    if(current.id!==command.planId||current.version<receipt.version||fixed(current)!==fixed(receipt)||current.version===receipt.version&&JSON.stringify(current)!==JSON.stringify(receipt))throw Error('计划刷新结果与更新回执不一致，已保留恢复请求。')
    owned([receipt,current]);clear();return current as T
   }
   if(pending.kind==='trigger'){
    const command=pending,result=readTriggerResult(await reject(()=>call('plans/trigger',{planId:command.planId,requestId:command.requestId,expectedVersion:command.expectedVersion,expectedConfigVersion:command.expectedConfigVersion,now:command.now})),command)
    clear();return result as T
   }
   const command=pending,target=command.action==='enable'?'active':command.action==='pause'?'paused':'archived'
   const receipt=readSavedPlan(await reject(()=>call(command.confirmed?'plans/change-confirmed':'plans/change',{planId:command.planId,requestId:command.requestId,expectedVersion:command.expectedVersion,action:command.action,...(command.note?{note:command.note}:{})})))
   if(receipt.id!==command.planId||receipt.version!==command.expectedVersion+1||receipt.state!==target||receipt.archivedReason!==(command.action==='archive'?command.note!:null))throw Error('计划状态回执与原请求不一致，已保留恢复请求。')
   const current=readSavedPlan(await call('plans/get',{planId:command.planId}))
   if(current.id!==command.planId||current.version<receipt.version||fixed(current)!==fixed(receipt)||current.version===receipt.version&&JSON.stringify(current)!==JSON.stringify(receipt))throw Error('计划刷新结果与状态回执不一致，已保留恢复请求。')
   owned([receipt,current])
   clear();return current as T
  }finally{busy=false}
 }
 const prepareCreate=async(fields:PlanCreateFields,source:PlanSource,confirmed:boolean)=>{
   if(recoveryError)throw recoveryError
   const proposed:PlanCommand={kind:'create',requestId:pending?.kind==='create'?pending.requestId:newId(),fields:readFields(fields,true) as PlanCreateFields,source:readSource(source),...(confirmed?{confirmed:true as const}:{})}
   if(pending&&JSON.stringify(pending)!==JSON.stringify(proposed))throw Error('请先核对原请求，再创建其他计划。')
   pending??=proposed;return send()
 }
 const prepareChange=async(planId:string,expectedVersion:number,action:PlanAction,note:string|undefined,confirmed:boolean)=>{
   if(recoveryError)throw recoveryError
   const proposed=readChange({kind:'change',planId,requestId:pending?.kind==='change'?pending.requestId:newId(),expectedVersion,action,...(note===undefined?{}:{note}),...(confirmed?{confirmed:true as const}:{})})
   if(pending&&JSON.stringify(pending)!==JSON.stringify(proposed))throw Error('请先核对原请求，再执行其他计划操作。')
   pending??=proposed;return send()
 }
 const prepareUpdate=async(plan:SavedPlan,fields:PlanUpdateFields,confirmed:boolean)=>{
   if(recoveryError)throw recoveryError
   const proposed=readUpdate({kind:'update',planId:plan.id,requestId:pending?.kind==='update'?pending.requestId:newId(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,expectedState:plan.state,fields,...(confirmed?{confirmed:true as const}:{})})
   if(pending&&JSON.stringify(pending)!==JSON.stringify(proposed))throw Error('请先核对原请求，再更新其他持续计划。')
   pending??=proposed;return send()
 }

 return {
  catchup:createPlanCatchupApi(call,catchupJournal,newId),
  pending:()=>pending?structuredClone(pending):undefined,
  recoveryMessage:()=>recoveryError,
  /** 丢弃只清本地恢复记录，不通知服务端（规格 §二 D4）。 */
  discard(){const had=pending!==undefined||recoveryError!==undefined;try{journal?.clear()}catch{/* 清不掉不该变成第二道墙 */}pending=undefined;recoveryError=undefined;return had},
  recover:()=>{if(pending?.kind==='trigger')throw Error('请在当前计划中核对立即运行请求。');return send()},
  recoverTrigger:async()=>{if(pending?.kind!=='trigger')throw Error('没有待核对的立即运行请求。');return await send<PlanTriggerResult>()},
  async list(){const value=await call('plans/list',{});if(!Array.isArray(value))throw Error('持续计划目录格式不正确。');const rows=value.map(readSavedPlan);if(new Set(rows.map(row=>row.id)).size!==rows.length)throw Error('持续计划目录格式不正确：包含重复身份。');owned(rows);return rows},
  async get(planId:string){if(!uuid(planId))throw Error('持续计划身份格式不正确。');const result=readSavedPlan(await call('plans/get',{planId}));if(result.id!==planId)throw Error('持续计划详情与目标身份不一致。');owned([result]);return result},
  async schedule(planId:string){if(!uuid(planId))throw Error('持续计划身份格式不正确。');return readPlanScheduleSummary(await call('plans/schedule',{planId}),planId)},
  async executions(planId:string,limit=20,cursor?:PlanExecutionHistoryCursor){
   if(!uuid(planId))throw Error('持续计划身份格式不正确。')
   if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw Error('持续计划执行历史分页参数不正确。')
   if(cursor&&(!date(cursor.claimedAt)||!uuid(cursor.claimId)))throw Error('持续计划执行历史分页参数不正确。')
   return readPlanExecutionHistoryPage(await call('plans/executions',{planId,limit,...(cursor?{cursor}:{})}),planId,{limit,...(cursor?{cursor}:{})})
  },
  async directory(input:PlanExecutionDirectoryInput){
   const query=input.query?.trim()
   if(!Number.isSafeInteger(input.limit)||input.limit<1||input.limit>50)throw Error('持续计划执行历史分页参数不正确。')
   if(input.cursor&&(!date(input.cursor.claimedAt)||!uuid(input.cursor.claimId)))throw Error('持续计划执行历史分页参数不正确。')
   if(input.scope!==undefined&&!/^[a-zA-Z0-9_-]{1,128}$/.test(input.scope)||input.roleId!==undefined&&!uuid(input.roleId)||query!==undefined&&query.length>240||input.runState!==undefined&&!['prepared','submitting','accepted','active','ended','withdrawn','configuration_failed','submission_unknown','not-started'].includes(input.runState))throw Error('持续计划执行目录筛选参数不正确。')
   const payload={limit:input.limit,...(input.cursor?{cursor:input.cursor}:{}),...(input.scope?{scope:input.scope}:{}),...(input.roleId?{roleId:input.roleId}:{}),...(query?{query}:{}),...(input.runState?{runState:input.runState}:{})}
   return readPlanExecutionDirectoryPage(await call('plans/executions',payload),{limit:input.limit,...(input.cursor?{cursor:input.cursor}:{}),...(input.runState?{runState:input.runState}:{})})
  },
  async skips(planId:string,limit=20,cursor?:PlanSkipHistoryCursor){
   if(!uuid(planId))throw Error('持续计划身份格式不正确。')
   if(!Number.isSafeInteger(limit)||limit<1||limit>50)throw Error('持续计划跳过记录分页参数不正确。')
   if(cursor&&(!date(cursor.skippedAt)||!positive(cursor.configVersion)||cursor.configVersion>2147483647||typeof cursor.occurrenceId!=='string'||cursor.occurrenceId.length>100||!isScheduledOccurrenceId(cursor.occurrenceId)))throw Error('持续计划跳过记录分页参数不正确。')
   return readPlanSkipHistoryPage(await call('plans/skips',{planId,limit,...(cursor?{cursor}:{})}),planId,{limit,...(cursor?{cursor}:{})})
  },
  async activateRestored(plan:SavedPlan):Promise<SavedPlan>{
   if(recoveryError)throw recoveryError
   const restoration=plan.configurationRestoration;if(!restoration?.configuration)throw Error('此计划没有可启用的恢复配置。')
   const proposed=readCommand({kind:'activate-restored',planId:plan.id,requestId:pending?.kind==='activate-restored'?pending.requestId:newId(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,restorationRequestId:restoration.retirement.requestId,configuration:restoration.configuration,confirmed:true})
   if(pending&&!same(pending,proposed))throw Error('请先核对原计划启用请求。');pending??=proposed;return send()
  },
  async configureWorkConfirmed(plan:SavedPlan,configuration:PlanWorkConfiguration,fields?:PlanWorkEditFields):Promise<SavedPlan>{
   if(recoveryError)throw recoveryError
   const proposed=readCommand({kind:'configure-work',planId:plan.id,requestId:pending?.kind==='configure-work'?pending.requestId:newId(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,configuration,...(fields?{fields}:{}),confirmed:true})
   if(pending&&JSON.stringify(pending)!==JSON.stringify(proposed))throw Error('请先核对原长期工作请求。');pending??=proposed;return send()
  },
  create:(fields:PlanCreateFields,source:PlanSource)=>prepareCreate(fields,source,false),
  createConfirmed:(fields:PlanCreateFields,source:PlanSource)=>prepareCreate(fields,source,true),
  change:(planId:string,expectedVersion:number,action:PlanAction,note?:string)=>prepareChange(planId,expectedVersion,action,note,false),
  changeConfirmed:(planId:string,expectedVersion:number,action:PlanAction,note?:string)=>prepareChange(planId,expectedVersion,action,note,true),
  update:(plan:SavedPlan,fields:PlanUpdateFields)=>prepareUpdate(plan,fields,false),
  updateConfirmed:(plan:SavedPlan,fields:PlanUpdateFields)=>prepareUpdate(plan,fields,true),
  async trigger(plan:SavedPlan,now:string):Promise<PlanTriggerResult>{
   if(recoveryError)throw recoveryError
   const proposed=readTrigger({kind:'trigger',planId:plan.id,requestId:pending?.kind==='trigger'?pending.requestId:newId(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,now})
   if(pending&&JSON.stringify(pending)!==JSON.stringify(proposed))throw Error('请先核对原请求，再立即运行其他持续计划。')
   pending??=proposed
   return await send<PlanTriggerResult>()
  },
 }
}

export function projectSavedPlan(plan:SavedPlan):ContinuousPlan{
 // 业务范围已是空间内的标签（内置取值或模板 `domain`），不再是 `space-<id>`：只核对 1–80 的标签文本。
 if(typeof plan.scope!=='string'||!plan.scope.trim()||plan.scope.length>80)throw Error('持续计划包含当前界面无法识别的业务身份。')
 const base={...(plan.triggerRetirement?{triggerRetirement:plan.triggerRetirement}:{}),id:plan.id,version:plan.configVersion,revision:plan.version,fields:{...groupFields(plan),title:plan.title,goal:plan.goal,scope:plan.scope as CollaborationScope,dataScope:plan.dataScope,delivery:plan.delivery,roleId:plan.roleId,trigger:{...plan.trigger},...(plan.notificationPolicy===undefined?{}:{notificationPolicy:plan.notificationPolicy}),...(plan.completionPolicy===undefined?{}:{completionPolicy:plan.completionPolicy})},enabled:plan.state==='active',archived:plan.state==='archived',history:[],...(plan.source.kind==='system-digest'?{systemDigest:true as const}:{})}
 return plan.executor?{...base,fields:{...base.fields,scope:'general',roleId:null},executor:plan.executor}:{...base,fields:{...base.fields,roleId:plan.roleId}}
}
