import {automationRestorationDifferences,readTeamConfigurationRestoreAutomations,type TeamConfigurationRestoreAutomations} from './team-configuration-automation-restore.ts'
import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {isBusinessScopeKey} from './business-scopes.ts'
import {industryUpdateCanonical as canonical} from './industry-update-compare.ts'
import {readTeamConfigurationComparison,compareTeamConfiguration,selectTeamConfigurationSnapshot,selectedTeamConfigurationComparison,type TeamConfigurationComparison,type TeamConfigurationLayer} from './team-configuration-comparison.ts'
import {readTeamConfigurationRevision,teamConfigurationCoverage,type TeamConfigurationRevision} from './team-configuration.ts'
import {readBusinessConfigurationChanges,type BusinessConfigurationPreviewResponse} from './business-configuration-page.ts'
import {readBusinessTemplateUpgradeImpact,type BusinessTemplateUpgradeImpact} from './business-template-upgrade-impact.ts'
import {readSkillAdoptionPreview,skillAdoptionKey,type SkillAdoptionPreview} from './skill-adoptions.ts'
import {readBusinessSyncBaselinePlan,type BusinessSyncBaselinePlan} from './business-sync-baseline.ts'
import {readKnowledgeAdoptionPreview,knowledgeAdoptionKey,type KnowledgeAdoptionPreview} from './knowledge-adoptions.ts'
import {readTeamConfigurationRestoreApplications,type TeamConfigurationRestoreApplications} from './team-configuration-application-restore.ts'
import {readApplicationAdoptionEffect,applicationAdoptionKey,type ApplicationAdoptionEffect} from './application-adoptions.ts'
import {readTeamPackageRestoration,materializeTeamPackageRestoration,teamPackageRestorationNeedsResourceWrites,teamPackageApplicationRestoreKeys,teamPackageSkillRestoreKeys,teamPackageKnowledgeRestoreKeys,teamPackageInstanceRestoreKeys,type TeamPackageRestoration} from './team-configuration-package-restore.ts'
import {readTeamPackageSkillVersions,type TeamPackageSkillVersions} from './team-configuration-package-skills.ts'

export const teamConfigurationRestoreSelectionLimit=10000
export type TeamConfigurationRestoreRequest={scope:string;version:number;selection?:string[]}
export type TeamConfigurationRestoreConfirm=TeamConfigurationRestoreRequest&{requestId:string;previewHash:string}
export const teamConfigurationRestoreBlockerCodes=['unrecorded-layer','unsupported-change','shared-employee','employee-unavailable','employee-work-outstanding','employee-dependency-unavailable','business-unavailable','business-data-incompatible','business-dependency-unavailable','business-source-change','skill-unavailable','skill-dependency-unavailable','knowledge-unavailable','application-unavailable','application-shared-connection','application-work-outstanding','package-unavailable','package-application-conflict','package-skill-conflict','package-instance-conflict','package-instance-work-outstanding','package-data-incompatible','automation-unavailable'] as const
export type TeamConfigurationRestoreBlocker={layer:TeamConfigurationLayer;key:string;code:typeof teamConfigurationRestoreBlockerCodes[number]}
export type TeamConfigurationRestoreEmployee={roleId:string;version:number;state:'active'|'paused'|'retired';pause:boolean;membership?:'attach'|'detach'}
export type TeamConfigurationRestoreBusiness={currentVersion:number;targetVersion:number;dataRevision:string;changes:BusinessConfigurationPreviewResponse['changes'];impact:BusinessTemplateUpgradeImpact;synchronization?:BusinessSyncBaselinePlan}
export type TeamConfigurationRestoreKnowledge={roleId:string;originResourceId:string;resourceId:string;revision:number;available:boolean;stateHash:string}
export type TeamConfigurationRestorePreview={selection?:string[];automationConfiguration?:TeamConfigurationRestoreAutomations;comparison:TeamConfigurationComparison;employees:TeamConfigurationRestoreEmployee[];businessConfiguration?:TeamConfigurationRestoreBusiness;skillAdoptions?:SkillAdoptionPreview[];skillVersions?:TeamPackageSkillVersions;knowledgeSelections?:TeamConfigurationRestoreKnowledge[];packageKnowledgeAdoptions?:KnowledgeAdoptionPreview[];applicationConfiguration?:TeamConfigurationRestoreApplications;applicationAdoptions?:ApplicationAdoptionEffect[];packageLayout?:TeamPackageRestoration;blockers:TeamConfigurationRestoreBlocker[];previewHash:string}
export type TeamConfigurationRestoreReceipt={ownerId:string;request:TeamConfigurationRestoreConfirm;target:TeamConfigurationRevision;result:TeamConfigurationRevision;base:{revisionHash:string|null;snapshotHash:string};selectionBase?:TeamConfigurationRevision;packageLayout?:{base:TeamConfigurationRevision;plan:TeamPackageRestoration};pausedRoleIds:string[];employeeMembership?:{attached:string[];detached:string[]};receiptHash:string}
const bad=()=>new WorkError('teloa/invalid-input','团队配置恢复记录不完整。')
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const positive=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=2147483647
function exact(v:unknown,keys:readonly string[],optional:readonly string[]=[]){if(!isRecord(v)||Object.keys(v).some(k=>!keys.includes(k)&&!optional.includes(k))||keys.some(k=>!Object.hasOwn(v,k)))throw bad();return v}
function readSelection(value:unknown):string[]{
 if(!Array.isArray(value)||!value.length||value.length>teamConfigurationRestoreSelectionLimit||
  [...value].some((key,index)=>typeof key!=='string'||key.length>128||!/^[a-z0-9-]+(?::[a-z0-9-]+)+$/.test(key)||index>0&&key<=value[index-1]))throw bad()
 return [...value]
}
export function readTeamConfigurationRestoreRequest(value:unknown):TeamConfigurationRestoreRequest{
 const row=exact(value,['scope','version'],['selection'])
 if(!isBusinessScopeKey(row.scope)||!positive(row.version))throw bad()
 return {scope:row.scope,version:row.version,...Object.hasOwn(row,'selection')?{selection:readSelection(row.selection)}:{}}
}
export function readTeamConfigurationRestoreConfirm(value:unknown):TeamConfigurationRestoreConfirm{
 const row=exact(value,['scope','version','requestId','previewHash'],['selection']),{requestId,previewHash,...target}=row,request=readTeamConfigurationRestoreRequest(target)
 if(!uuid(requestId)||!hash(previewHash))throw bad()
 return {...request,requestId,previewHash}
}
export function readTeamConfigurationRestorePreview(value:unknown):TeamConfigurationRestorePreview{
 const row=exact(value,['comparison','employees','blockers','previewHash'],['businessConfiguration','skillAdoptions','skillVersions','knowledgeSelections','packageKnowledgeAdoptions','applicationConfiguration','applicationAdoptions','packageLayout','automationConfiguration','selection']),historical=readTeamConfigurationComparison(row.comparison)
 const selection=Object.hasOwn(row,'selection')?readSelection(row.selection):undefined,comparison=selectedTeamConfigurationComparison(historical,selection)
 const packageLayout=Object.hasOwn(row,'packageLayout')?readTeamPackageRestoration(row.packageLayout,comparison.current,comparison.target.snapshot):undefined
 const automationDifferences=automationRestorationDifferences(comparison,packageLayout),automationConfiguration=row.automationConfiguration===undefined?undefined:readTeamConfigurationRestoreAutomations(row.automationConfiguration,comparison,packageLayout)
 if(!hash(row.previewHash)||!Array.isArray(row.employees)||row.employees.length>10000||!Array.isArray(row.blockers)||row.blockers.length>100000)throw bad()
 const changedEmployees=new Map(comparison.differences.filter(d=>d.layer==='employee-definitions').map(d=>[d.key.slice('employee-definitions:'.length),d.action]))
 const employees=row.employees.map(value=>{
  const item=exact(value,['roleId','version','state','pause'],['membership']),action=changedEmployees.get(String(item.roleId))
  if(!uuid(item.roleId)||!positive(item.version)||!['active','paused','retired'].includes(String(item.state))||typeof item.pause!=='boolean'||
   item.pause&&item.state!=='active'||!action||item.membership!==(action==='add'?'attach':action==='remove'?'detach':undefined)||
   action==='add'&&item.state!=='retired'||action==='remove'&&(item.state==='retired'||item.pause))throw bad()
  return item as TeamConfigurationRestoreEmployee
 })
 if(new Set(employees.map(e=>e.roleId)).size!==employees.length)throw bad()
 const differences=new Map([...comparison.differences,...automationDifferences].map(d=>[d.key,d]))
 const blockers=row.blockers.map(value=>{const item=exact(value,['layer','key','code']);if(!teamConfigurationCoverage.includes(item.layer as TeamConfigurationLayer)||typeof item.key!=='string'||!teamConfigurationRestoreBlockerCodes.includes(item.code as TeamConfigurationRestoreBlocker['code']))throw bad();if(item.code==='unrecorded-layer'?item.key!==item.layer||!comparison.unrecordedLayers.includes(item.layer as TeamConfigurationLayer):differences.get(item.key)?.layer!==item.layer)throw bad();return item as TeamConfigurationRestoreBlocker})
 if(new Set(blockers.map(b=>b.key+':'+b.code)).size!==blockers.length||comparison.unrecordedLayers.some(layer=>!blockers.some(b=>b.layer===layer&&b.code==='unrecorded-layer')))throw bad()
 let businessConfiguration:TeamConfigurationRestoreBusiness|undefined
 if(Object.hasOwn(row,'businessConfiguration')){
  const item=exact(row.businessConfiguration,['currentVersion','targetVersion','dataRevision','changes','impact'],['synchronization']),difference=comparison.differences.find(d=>d.layer==='business-configuration')
  if(!difference||difference.action!=='replace'||!positive(item.currentVersion)||!positive(item.targetVersion)||item.currentVersion!==comparison.current.businessConfiguration?.version||item.targetVersion!==historical.target.snapshot.businessConfiguration?.version||typeof item.dataRevision!=='string'||!/^(0|[1-9][0-9]{0,18})$/.test(item.dataRevision)||BigInt(item.dataRevision)>9223372036854775807n)throw bad()
  try{businessConfiguration={currentVersion:item.currentVersion,targetVersion:item.targetVersion,dataRevision:item.dataRevision,changes:readBusinessConfigurationChanges(item.changes),impact:readBusinessTemplateUpgradeImpact(item.impact),...item.synchronization!==undefined?{synchronization:readBusinessSyncBaselinePlan(item.synchronization)}:{}}}catch{throw bad()}
  if(businessConfiguration.impact.blocked&&!blockers.some(b=>b.key===difference.key&&b.code==='business-data-incompatible')||((businessConfiguration.impact.newSourceRequirements.length&&!businessConfiguration.synchronization)||businessConfiguration.impact.fields.some(field=>field.reason==='changed-source'))&&!blockers.some(b=>b.key===difference.key&&b.code==='business-source-change'))throw bad()
 }
 const preparedSkills=teamPackageSkillRestoreKeys(packageLayout);let skillAdoptions:SkillAdoptionPreview[]|undefined
 let skillVersions:TeamPackageSkillVersions|undefined
 if(Object.hasOwn(row,'skillVersions')){
  if(packageLayout||Object.hasOwn(row,'skillAdoptions')||comparison.differences.some(d=>d.layer==='package-layout')||
   !comparison.differences.some(d=>d.layer==='skill-adoptions'&&d.action!=='replace'))throw bad()
  skillVersions=readTeamPackageSkillVersions(row.skillVersions,comparison.current,comparison.target.snapshot,[],[])
  for(const version of [...skillVersions.before,...skillVersions.after])preparedSkills.add('skill-adoptions:'+skillAdoptionKey(version))
 }
 if(Object.hasOwn(row,'skillAdoptions')){
  if(!Array.isArray(row.skillAdoptions)||!row.skillAdoptions.length||row.skillAdoptions.length>100)throw bad()
  skillAdoptions=row.skillAdoptions.map(readSkillAdoptionPreview)
  const currentSkills=new Map(comparison.current.skills.map(skill=>[skillAdoptionKey(skill),skill])),targetSkills=new Map(comparison.target.snapshot.skills.map(skill=>[skillAdoptionKey(skill),skill]))
  for(const preview of skillAdoptions){
   if(preview.ownerId!==comparison.ownerId||preview.source.kind!=='select')throw bad()
   for(const change of preview.changes){
    const key=skillAdoptionKey(change),differenceKey='skill-adoptions:'+change.loadId+':'+change.itemInstanceId,current=currentSkills.get(key),target=targetSkills.get(key)
    if(preparedSkills.has(differenceKey)||change.scope!==comparison.scope||!current||!target||differences.get(differenceKey)?.layer!=='skill-adoptions'||differences.get(differenceKey)?.action!=='replace'||change.revision!==current.revision||change.current.installationId!==current.installationId||change.current.bundleHash!==current.bundleHash||change.target.installationId!==target.installationId||change.target.bundleHash!==target.bundleHash)throw bad()
    preparedSkills.add(differenceKey)
   }
  }
 }
 const preparedKnowledge=teamPackageKnowledgeRestoreKeys(packageLayout);let knowledgeSelections:TeamConfigurationRestoreKnowledge[]|undefined
 let packageKnowledgeAdoptions:KnowledgeAdoptionPreview[]|undefined
 if(Object.hasOwn(row,'packageKnowledgeAdoptions')){
  if(!Array.isArray(row.packageKnowledgeAdoptions)||!row.packageKnowledgeAdoptions.length||row.packageKnowledgeAdoptions.length>500||!('knowledge'in comparison.current)||!('knowledge'in comparison.target.snapshot))throw bad()
  const current=new Map(comparison.current.knowledge.packages.map(p=>[knowledgeAdoptionKey(p),p])),target=new Map(comparison.target.snapshot.knowledge.packages.map(p=>[knowledgeAdoptionKey(p),p]))
  const currentSpecs=new Map(comparison.current.knowledge.resources.map(r=>[r.resourceId,r.spec])),targetSpecs=new Map(comparison.target.snapshot.knowledge.resources.map(r=>[r.resourceId,r.spec]))
  packageKnowledgeAdoptions=row.packageKnowledgeAdoptions.map(readKnowledgeAdoptionPreview)
  for(const preview of packageKnowledgeAdoptions){
   if(preview.ownerId!==comparison.ownerId||preview.source.kind!=='select')throw bad()
   for(const change of preview.changes){
    const key=knowledgeAdoptionKey(change),differenceKey='knowledge-adoptions:package:'+key,before=current.get(key),after=target.get(key),spec=(r:typeof change.current)=>({title:r.title,sourceId:r.sourceId,sourceVersion:r.sourceVersion,scopeIds:r.scopeIds})
    if(preparedKnowledge.has(differenceKey)||change.scope!==comparison.scope||change.employees.length||!before||!after||change.current.id!==before.resourceId||change.target.id!==after.resourceId||canonical(spec(change.current))!==canonical(currentSpecs.get(before.resourceId))||canonical(spec(change.target))!==canonical(targetSpecs.get(after.resourceId))||differences.get(differenceKey)?.action!=='replace')throw bad()
    preparedKnowledge.add(differenceKey)
   }
  }
 }
 if(Object.hasOwn(row,'knowledgeSelections')){
  if(!Array.isArray(row.knowledgeSelections)||!row.knowledgeSelections.length||row.knowledgeSelections.length>50000||!('knowledge'in comparison.current)||!('knowledge'in comparison.target.snapshot))throw bad()
  const selections=(knowledge:typeof comparison.current.knowledge)=>new Map(knowledge.employees.map(e=>['knowledge-adoptions:employee:'+e.roleId+':'+e.originResourceId,e]))
  const currentSelections=selections(comparison.current.knowledge),targetSelections=selections(comparison.target.snapshot.knowledge)
  knowledgeSelections=row.knowledgeSelections.map(value=>{
   const item=exact(value,['roleId','originResourceId','resourceId','revision','available','stateHash']),key='knowledge-adoptions:employee:'+item.roleId+':'+item.originResourceId,difference=differences.get(key)
   const removing=difference?.action==='remove',selection=(removing?currentSelections:targetSelections).get(key)
   if(!difference||!selection||selection.resourceId!==item.resourceId||!uuid(item.roleId)||!uuid(item.originResourceId)||!uuid(item.resourceId)||!Number.isSafeInteger(item.revision)||Number(item.revision)<0||Number(item.revision)>2147483647||typeof item.available!=='boolean'||(removing||selection.removed)&&item.available||!hash(item.stateHash)||preparedKnowledge.has(key))throw bad()
   preparedKnowledge.add(key);return item as TeamConfigurationRestoreKnowledge
  })
 }
 const applicationConfiguration=row.applicationConfiguration===undefined?undefined:readTeamConfigurationRestoreApplications(row.applicationConfiguration,comparison)
 const preparedApplications=teamPackageApplicationRestoreKeys(packageLayout);let applicationAdoptions:ApplicationAdoptionEffect[]|undefined
 if(Object.hasOwn(row,'applicationAdoptions')){
  if(!Array.isArray(row.applicationAdoptions)||!row.applicationAdoptions.length||row.applicationAdoptions.length>50000||!('applicationAdoptions'in comparison.current)||!('applicationAdoptions'in comparison.target.snapshot))throw bad()
  const current=new Map(comparison.current.applicationAdoptions.map(a=>[applicationAdoptionKey(a),a.target])),target=new Map(comparison.target.snapshot.applicationAdoptions.map(a=>[applicationAdoptionKey(a),a.target])),roles=new Set(comparison.current.employees.map(e=>e.roleId))
  const items=(packages:typeof comparison.current.packages)=>new Set(packages.flatMap(p=>p.items.filter(i=>i.kind==='application'&&!i.skipped).map(i=>p.loadId+':'+i.instanceId))),currentItems=items(comparison.current.packages),targetItems=items(comparison.target.snapshot.packages)
  applicationAdoptions=row.applicationAdoptions.map(readApplicationAdoptionEffect)
  for(const effect of applicationAdoptions){const key=applicationAdoptionKey(effect),differenceKey='application-adoptions:'+key
   if(preparedApplications.has(differenceKey)||effect.scope!==comparison.scope||!currentItems.has(key)||!targetItems.has(key)||differences.get(differenceKey)?.layer!=='application-adoptions'||canonical(effect.current)!==canonical(current.get(key)??effect.original)||canonical(effect.target)!==canonical(target.get(key)??effect.original)||effect.employees.some(e=>!roles.has(e.roleId)))throw bad()
   preparedApplications.add(differenceKey)
  }
 }
 if(blockers.some(b=>b.code.startsWith('business-')&&b.layer!=='business-configuration'||b.code.startsWith('employee-')&&b.layer!=='employee-definitions'||b.code.startsWith('skill-')&&b.layer!=='skill-adoptions'||b.code.startsWith('knowledge-')&&b.layer!=='knowledge-adoptions'||b.code.startsWith('application-')&&!['application-connections','application-adoptions'].includes(b.layer)||b.code.startsWith('package-')&&!['package-layout','package-instances'].includes(b.layer)&&!b.key.startsWith('knowledge-adoptions:package:')||b.code.startsWith('automation-')&&b.layer!=='automation-definitions'))throw bad()
 for(const roleId of changedEmployees.keys())if(!employees.some(e=>e.roleId===roleId)&&!blockers.some(b=>b.key==='employee-definitions:'+roleId))throw bad()
 // 已接通的写口必须提供完整准备结果；其它变化仍然阻止整个恢复。
 const packageWrites=packageLayout&&!teamPackageRestorationNeedsResourceWrites(comparison.current,comparison.target.snapshot,packageLayout)
 if(!!packageLayout?.dataImpact?.impact.blocked!==blockers.some(b=>b.code==='package-data-incompatible'))throw bad()
 const preparedInstances=teamPackageInstanceRestoreKeys(comparison.current,comparison.target.snapshot,packageLayout)
 for(const difference of [...comparison.differences,...automationDifferences])if(!(difference.layer==='automation-definitions'&&automationConfiguration?.plans.some(p=>'automation-definitions:'+p.planId===difference.key)||difference.layer==='package-layout'&&packageWrites||difference.layer==='package-instances'&&preparedInstances.has(difference.key)||difference.layer==='knowledge-adoptions'&&preparedKnowledge.has(difference.key)||difference.layer==='application-adoptions'&&preparedApplications.has(difference.key)||difference.layer==='skill-adoptions'&&preparedSkills.has(difference.key)||difference.layer==='application-connections'&&applicationConfiguration?.keys.includes(difference.key)||difference.layer==='employee-definitions'||difference.action==='replace'&&difference.layer==='business-configuration'&&businessConfiguration)&&!blockers.some(b=>b.key===difference.key))throw bad()
 return {comparison:historical,...selection?{selection}:{},employees,...automationConfiguration?{automationConfiguration}:{},...businessConfiguration?{businessConfiguration}:{},...skillAdoptions?{skillAdoptions}:{},...skillVersions?{skillVersions}:{},...knowledgeSelections?{knowledgeSelections}:{},...packageKnowledgeAdoptions?{packageKnowledgeAdoptions}:{},...applicationConfiguration?{applicationConfiguration}:{},...applicationAdoptions?{applicationAdoptions}:{},...packageLayout?{packageLayout}:{},blockers,previewHash:row.previewHash}
}
export function readTeamConfigurationRestoreReceipt(value:unknown):TeamConfigurationRestoreReceipt{
 const row=exact(value,['ownerId','request','target','result','base','pausedRoleIds','receiptHash'],['packageLayout','selectionBase','employeeMembership']),request=readTeamConfigurationRestoreConfirm(row.request),target=readTeamConfigurationRevision(row.target),result=readTeamConfigurationRevision(row.result),base=exact(row.base,['revisionHash','snapshotHash'])
 if(row.ownerId!==target.ownerId||result.ownerId!==target.ownerId||request.scope!==target.scope||result.scope!==target.scope||request.version!==target.version||result.version<=target.version||result.change.kind!==(request.selection?'configuration-restore-selection':'configuration-restore')||result.change.requestId!==request.requestId||base.revisionHash!==null&&!hash(base.revisionHash)||!hash(base.snapshotHash)||!hash(row.receiptHash))throw bad()
 const layout=Object.hasOwn(row,'packageLayout')?exact(row.packageLayout,['base','plan']):undefined
 const hasSelectionBase=Object.hasOwn(row,'selectionBase')
 if(hasSelectionBase!==Boolean(request.selection&&!layout))throw bad()
 const baseline=layout||hasSelectionBase?readTeamConfigurationRevision(layout?layout.base:row.selectionBase):undefined
 if(baseline&&(baseline.ownerId!==target.ownerId||baseline.scope!==target.scope||baseline.hash!==base.revisionHash||baseline.snapshotHash!==base.snapshotHash||baseline.version+1!==result.version||result.parentHash!==baseline.hash))throw bad()
 let packageLayout:TeamConfigurationRestoreReceipt['packageLayout'],expected=target.snapshot
 if(request.selection&&baseline)expected=selectTeamConfigurationSnapshot(baseline.snapshot,target.snapshot,request.selection)
 if(layout&&baseline){
  const plan=readTeamPackageRestoration(layout.plan,baseline.snapshot,expected)
  if(teamPackageRestorationNeedsResourceWrites(baseline.snapshot,expected,plan))throw bad()
  packageLayout={base:baseline,plan};expected=materializeTeamPackageRestoration(baseline.snapshot,expected,plan)
 }
 const comparison=compareTeamConfiguration(result.snapshot,expected);if(comparison.differences.length||comparison.unrecordedLayers.length)throw bad()
 if(!Array.isArray(row.pausedRoleIds)||!row.pausedRoleIds.every(uuid)||new Set(row.pausedRoleIds).size!==row.pausedRoleIds.length||!('employees'in result.snapshot))throw bad()
 const employees=new Set(result.snapshot.employees.map(e=>e.roleId));if(row.pausedRoleIds.some(id=>!employees.has(id)))throw bad()
 if(canonical([...row.pausedRoleIds].sort())!==canonical(row.pausedRoleIds))throw bad()
 let employeeMembership:TeamConfigurationRestoreReceipt['employeeMembership']
 if(Object.hasOwn(row,'employeeMembership')){
  const {attached,detached}=exact(row.employeeMembership,['attached','detached'])
  if(!Array.isArray(attached)||!Array.isArray(detached)||!attached.length&&!detached.length||
   [attached,detached].some(ids=>[...ids].some((id,index)=>!uuid(id)||index>0&&id<=ids[index-1])))throw bad()
  const paused=new Set(row.pausedRoleIds)
  if(attached.some(id=>!employees.has(id)||!paused.has(id))||detached.some(id=>employees.has(id)))throw bad()
  if(baseline){
   const changes=compareTeamConfiguration(baseline.snapshot,result.snapshot).differences.filter(d=>d.layer==='employee-definitions')
   const ids=(action:'add'|'remove')=>changes.filter(d=>d.action===action).map(d=>d.key.slice('employee-definitions:'.length))
   if(canonical(attached)!==canonical(ids('add'))||canonical(detached)!==canonical(ids('remove')))throw bad()
  }
  employeeMembership={attached,detached}
 }
 return {ownerId:target.ownerId,request,target,result,base:{revisionHash:base.revisionHash as string|null,snapshotHash:base.snapshotHash},...packageLayout?{packageLayout}:{},...hasSelectionBase&&baseline?{selectionBase:baseline}:{},pausedRoleIds:row.pausedRoleIds,...employeeMembership?{employeeMembership}:{},receiptHash:row.receiptHash}
}
