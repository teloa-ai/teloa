import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {isBusinessScopeKey} from './business-scopes.ts'
import {readRolePlanDraftFields,readPlanWorkConfiguration,type PlanDraftCommon,type PlanWorkConfiguration} from './plan-work.ts'
import {readTaskCompletionPolicy,type TaskCompletionPolicy} from './task-completion.ts'
import {readMethodReuseSource,readMethodReuseAcceptedSource} from './method-reuse.ts'

type Completion=Extract<TaskCompletionPolicy,{kind:'manual'}>|Omit<Extract<TaskCompletionPolicy,{kind:'verified'}>,'authorizationVersion'>
export type TeamConfigurationPlanSource={kind:'manual';sessionId?:string}|{kind:'system-digest';roleId:string}|{kind:'market-content';contentId:string;contentHash:string;resourceId:string;resourceVersion:string}|({kind:'method-reuse';acceptedSource?:ReturnType<typeof readMethodReuseAcceptedSource>}&ReturnType<typeof readMethodReuseSource>)
/** 自动化采用意图；没有启停、授权证明、控制身份、累计用量、发生记录或调度进度。 */
export type TeamConfigurationPlan={
 planId:string
 fields:Omit<PlanDraftCommon,'completionPolicy'|'notificationPolicy'|'groupId'>&{roleId:string;notificationPolicy:PlanDraftCommon['notificationPolicy']|null;groupId:string|null;completion:Completion}
 source:TeamConfigurationPlanSource
 work:Omit<PlanWorkConfiguration,'completion'>|null
 /** 当前采用的包位置；snapshotDigest 始终指向不可变的原始创建来源。 */
 packageSource:{loadId:string;itemInstanceId:string;snapshotDigest:string}|null
}
const bad=()=>new WorkError('teloa/invalid-input','团队自动化定义不完整。')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
function exact(value:unknown,keys:readonly string[]){if(!isRecord(value)||Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))throw bad();return value}
function source(value:unknown):TeamConfigurationPlanSource{
 if(!isRecord(value))throw bad()
 if(value.kind==='manual'){
  const row=exact(value,['kind',...(Object.hasOwn(value,'sessionId')?['sessionId']:[])])
  if(Object.hasOwn(row,'sessionId')&&(typeof row.sessionId!=='string'||!/^[a-zA-Z0-9_-]{1,128}$/.test(row.sessionId)))throw bad()
  return row as TeamConfigurationPlanSource
 }
 if(value.kind==='system-digest'){const row=exact(value,['kind','roleId']);if(!uuid(row.roleId))throw bad();return {kind:'system-digest',roleId:row.roleId}}
 if(value.kind==='market-content'){
  const row=exact(value,['kind','contentId','contentHash','resourceId','resourceVersion'])
  if(!uuid(row.contentId)||!hash(row.contentHash)||typeof row.resourceId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(row.resourceId)||typeof row.resourceVersion!=='string'||row.resourceVersion.length>80||!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(row.resourceVersion))throw bad()
  return row as TeamConfigurationPlanSource
 }
 if(value.kind!=='method-reuse')throw bad()
 const {kind,acceptedSource,...rest}=value,original=readMethodReuseSource(rest)
 if(!Object.hasOwn(value,'acceptedSource')&&!original.taskId)throw bad()
 return {kind,...original,...(Object.hasOwn(value,'acceptedSource')?{acceptedSource:readMethodReuseAcceptedSource(acceptedSource)}:{})}
}
export function readTeamConfigurationPlans(value:unknown):TeamConfigurationPlan[]{
 if(!Array.isArray(value)||value.length>10000)throw bad()
 const plans=value.map(value=>{
  const row=exact(value,['planId','fields','source','work','packageSource']),f=exact(row.fields,['title','goal','scope','dataScope','delivery','roleId','trigger','notificationPolicy','groupId','completion'])
  if(!uuid(row.planId)||!uuid(f.roleId)||!isBusinessScopeKey(f.scope)||f.groupId!==null&&!uuid(f.groupId))throw bad()
  const c=exact(f.completion,isRecord(f.completion)&&f.completion.kind==='manual'?['kind']:['kind','verifier','verifierVersion'])
  // 只借用现有策略解析器校验验证器；占位证明不进入快照，也不能作为执行授权。
  const completionPolicy=readTaskCompletionPolicy(c.kind==='manual'?c:{...c,authorizationVersion:1})
  const {completion:_,...fields}=f
  const parsed=readRolePlanDraftFields({...fields,notificationPolicy:f.notificationPolicy??'attention',completionPolicy,expectedRoleVersion:1})
  const {expectedRoleVersion:__,completionPolicy:___,...definition}=parsed
  const fixedSource=source(row.source)
  if(fixedSource.kind==='system-digest'&&fixedSource.roleId!==f.roleId)throw bad()
  let work:TeamConfigurationPlan['work']=null
  if(row.work!==null){
   const w=exact(row.work,['triggers','budget','overlap','missed','safeRecovery']),{completion:____,...configuration}=readPlanWorkConfiguration({...w,completion:completionPolicy})
   if(configuration.triggers.some(t=>t.kind==='schedule'?JSON.stringify(t.schedule)!==JSON.stringify(parsed.trigger):'sourceRef'in t&&t.sourceRef.scope!==parsed.scope))throw bad()
   work=configuration
  }
  let packageSource:TeamConfigurationPlan['packageSource']=null
  if(row.packageSource!==null){const p=exact(row.packageSource,['loadId','itemInstanceId','snapshotDigest']);if(fixedSource.kind!=='market-content'||!uuid(p.loadId)||!uuid(p.itemInstanceId)||!hash(p.snapshotDigest))throw bad();packageSource=p as NonNullable<TeamConfigurationPlan['packageSource']>}
  return {planId:row.planId,fields:{...definition,notificationPolicy:f.notificationPolicy as TeamConfigurationPlan['fields']['notificationPolicy'],groupId:f.groupId as string|null,completion:c as Completion},source:fixedSource,work,packageSource}
 })
 if(new Set(plans.map(plan=>plan.planId)).size!==plans.length)throw bad()
 return plans.sort((a,b)=>a.planId<b.planId?-1:a.planId>b.planId?1:0)
}
