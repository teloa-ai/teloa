import {readTeamPackageKnowledgeVersions,teamPackageKnowledgeResetLoads,type TeamPackageKnowledgeVersions} from './team-configuration-package-knowledge.ts'
import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {industryUpdateCanonical as canonical} from './industry-update-compare.ts'
import {readTeamConfigurationComposition,type TeamConfigurationComposition,type TeamConfigurationPackage} from './team-configuration.ts'
import {readTeamPackageApplicationVersions,type TeamPackageApplicationVersions} from './team-configuration-package-applications.ts'
import {readTeamPackageSkillVersions,type TeamPackageSkillVersions} from './team-configuration-package-skills.ts'
import {sameTeamPackageInstanceAdoption,teamConfigurationPackageInstanceKinds,teamPackageInstanceResetLoads,type TeamConfigurationPackageInstance} from './team-configuration-package-instances.ts'
import {readBusinessTemplateUpgradeImpact,type BusinessTemplateUpgradeImpact} from './business-template-upgrade-impact.ts'

export type TeamPackageInstanceRestoration={
 detachInstanceIds:string[]
 needsPreparation:string[]
 stateHash:string
}

/** 新加载身份只表示一次新的采用；carriedFrom 保留原运行实例，历史加载不重新启用。 */
export type TeamPackageRestoration={
 removedLoadIds:string[]
 restored:{sourceLoadId:string;loadId:string;mappingHash:string;items:{sourceItemId:string;itemInstanceId:string;carriedFrom:string|null}[]}[]
 stateHash:string
 applicationVersions?:TeamPackageApplicationVersions
 skillVersions?:TeamPackageSkillVersions
 knowledgeVersions?:TeamPackageKnowledgeVersions
 instanceAdoptions?:TeamPackageInstanceRestoration
 cancelledKnowledgeImports?:number
 dataImpact?:{dataRevision:string;impact:BusinessTemplateUpgradeImpact}
}
export const restorableInstanceKinds=['role','knowledge','data-source','execution-tool','mcp','plugin'] as const
export type IndustryLoadRestoration={loadId:string;configurationVersion:number;configurationHash:string;requestId:string}
const bad=()=>new WorkError('teloa/invalid-input','包布局恢复映射与历史配置不一致。')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
function exact(v:unknown,keys:readonly string[]){if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw bad();return v}
export function readIndustryLoadRestoration(value:unknown):IndustryLoadRestoration{const r=exact(value,['loadId','configurationVersion','configurationHash','requestId']);if(!uuid(r.loadId)||!uuid(r.requestId)||!hash(r.configurationHash)||!Number.isSafeInteger(r.configurationVersion)||Number(r.configurationVersion)<1||Number(r.configurationVersion)>2147483647)throw bad();return r as IndustryLoadRestoration}
const order=(a:string,b:string)=>a<b?-1:a>b?1:0
const packageInstances=(snapshot:TeamConfigurationComposition)=>'packageInstances'in snapshot?snapshot.packageInstances:[]
const instanceKey=(instance:TeamConfigurationPackageInstance)=>'package-instances:'+instance.loadId+':'+instance.itemInstanceId

export function teamPackageRestorationLoads(current:TeamConfigurationComposition,target:TeamConfigurationComposition){
 const before=new Set(current.packages.map(pack=>pack.loadId)),after=new Set(target.packages.map(pack=>pack.loadId))
 const resets=new Set([...teamPackageKnowledgeResetLoads(current,target),...teamPackageInstanceResetLoads(current,target)])
 return {
  removed:current.packages.filter(pack=>!after.has(pack.loadId)||resets.has(pack.loadId)),
  restored:target.packages.filter(pack=>!before.has(pack.loadId)||resets.has(pack.loadId)),
 }
}

export function teamPackageRestorationInstances(current:TeamConfigurationComposition,target:TeamConfigurationComposition,removedLoadIds:readonly string[],restoredLoadIds:readonly string[],registerAgain:ReadonlySet<string>=new Set()){
 const removed=new Set(removedLoadIds),restored=new Set(restoredLoadIds)
 const before=packageInstances(current).filter(item=>removed.has(item.loadId)),after=packageInstances(target).filter(item=>restored.has(item.loadId))
 const retained=new Set(packageInstances(target).filter(item=>!restored.has(item.loadId)||!registerAgain.has(item.itemInstanceId)).map(item=>item.instanceId))
 const detach=[...new Map(before.filter(item=>!retained.has(item.instanceId)).map(item=>[item.instanceId,item])).values()]
 return {before,after,detach}
}

export function teamPackageRestorationChecksData(current:TeamConfigurationComposition,target:TeamConfigurationComposition,removedLoadIds:readonly string[],restoredLoadIds:readonly string[]):boolean{
 if(current.businessConfiguration||target.businessConfiguration)return false
 const changed=new Set([...removedLoadIds,...restoredLoadIds])
 return [...current.packages,...target.packages].some(pack=>changed.has(pack.loadId)&&pack.items.some(item=>item.kind==='object-type'&&!item.skipped))
}

function readInstanceAdoptions(value:unknown,current:TeamConfigurationComposition,target:TeamConfigurationComposition,removed:string[],restored:TeamPackageRestoration['restored']):TeamPackageInstanceRestoration{
 const row=exact(value,['detachInstanceIds','needsPreparation','stateHash'])
 const registerAgain=new Set(restored.flatMap(load=>load.items.filter(item=>item.carriedFrom===null).map(item=>item.sourceItemId)))
 const {before,after,detach}=teamPackageRestorationInstances(current,target,removed,restored.map(item=>item.sourceLoadId),registerAgain)
 if(!before.length&&!after.length||!hash(row.stateHash)||!Array.isArray(row.detachInstanceIds)||!Array.isArray(row.needsPreparation)||
  canonical(row.detachInstanceIds)!==canonical(detach.map(item=>item.instanceId).sort(order)))throw bad()
 const eligible=new Set(after.map(item=>item.instanceId))
 if(!row.needsPreparation.every(id=>typeof id==='string'&&eligible.has(id))||
  canonical(row.needsPreparation)!==canonical([...new Set(row.needsPreparation)].sort(order)))throw bad()
 return {detachInstanceIds:row.detachInstanceIds,needsPreparation:row.needsPreparation,stateHash:row.stateHash}
}

export function readTeamPackageRestoration(value:unknown,current:TeamConfigurationComposition,target:TeamConfigurationComposition):TeamPackageRestoration{
 const row=exact(value,['removedLoadIds','restored','stateHash',...['applicationVersions','skillVersions','knowledgeVersions','instanceAdoptions','cancelledKnowledgeImports','dataImpact'].filter(k=>isRecord(value)&&Object.hasOwn(value,k))]),before=new Map(current.packages.map(p=>[p.loadId,p])),after=new Map(target.packages.map(p=>[p.loadId,p]))
 if(!hash(row.stateHash)||!Array.isArray(row.removedLoadIds)||!row.removedLoadIds.every(uuid)||!Array.isArray(row.restored)||row.restored.length>1000)throw bad()
 const planned=teamPackageRestorationLoads(current,target),removed=planned.removed.map(pack=>pack.loadId).sort(order),added=new Set(planned.restored.map(pack=>pack.loadId))
 if(canonical(row.removedLoadIds)!==canonical(removed)||row.restored.length!==added.size||!removed.length&&!added.size)throw bad()
 const cancelledKnowledgeImports=row.cancelledKnowledgeImports
 if(Object.hasOwn(row,'cancelledKnowledgeImports')&&(typeof cancelledKnowledgeImports!=='number'||!Number.isSafeInteger(cancelledKnowledgeImports)||cancelledKnowledgeImports<1||!removed.length))throw bad()
 for(const [id,p] of before)if(after.has(id)&&canonical(p)!==canonical(after.get(id)))throw bad()
 const used=new Set([...current.packages,...target.packages].flatMap(p=>[p.loadId,...p.items.map(i=>i.instanceId)])),seen=new Set<string>()
 const selectedInstances=new Map(packageInstances(target).map(item=>[instanceKey(item),item])),currentInstances=new Map(packageInstances(current).map(item=>[item.instanceId,item]))
 const registerAgain=new Set<string>()
 const claim=(v:unknown)=>{if(!uuid(v)||used.has(v))throw bad();used.add(v);return v}
 const restored=row.restored.map(v=>{
  const r=exact(v,['sourceLoadId','loadId','mappingHash','items']),source=typeof r.sourceLoadId==='string'?after.get(r.sourceLoadId):undefined
  if(!source||!added.has(source.loadId)||seen.has(source.loadId)||!hash(r.mappingHash)||!Array.isArray(r.items)||r.items.length!==source.items.length)throw bad();seen.add(source.loadId)
  const loadId=claim(r.loadId),originals=new Map(source.items.map(i=>[i.instanceId,i])),itemKeys=new Set<string>()
  const items=r.items.map(v=>{
   const i=exact(v,['sourceItemId','itemInstanceId','carriedFrom']),original=typeof i.sourceItemId==='string'?originals.get(i.sourceItemId):undefined
   if(!original||itemKeys.has(original.instanceId))throw bad();itemKeys.add(original.instanceId)
   const expected=original.carriedFrom??original.instanceId,canCarry=!original.skipped&&(restorableInstanceKinds as readonly string[]).includes(original.kind)
   const native=(teamConfigurationPackageInstanceKinds as readonly string[]).includes(original.kind)
   if(i.carriedFrom!==null&&(!canCarry||i.carriedFrom!==expected)||original.kind!=='knowledge'&&!native&&original.carriedFrom!==null&&i.carriedFrom!==original.carriedFrom)throw bad()
   if(original.kind==='knowledge'&&'knowledge'in target){const prepared=target.knowledge.packages.some(p=>p.loadId===source.loadId&&p.itemInstanceId===original.instanceId);if(i.carriedFrom!==(prepared?expected:null))throw bad()}
   if(native&&'packageInstances'in target){
    const selected=selectedInstances.get('package-instances:'+source.loadId+':'+original.instanceId)
    const active=selected&&currentInstances.get(selected.instanceId)
    if(selected&&i.carriedFrom===null)registerAgain.add(selected.instanceId)
    else if(i.carriedFrom!==(selected?expected:null)||selected&&active&&!sameTeamPackageInstanceAdoption(active,selected))throw bad()
   }
   return {sourceItemId:original.instanceId,itemInstanceId:claim(i.itemInstanceId),carriedFrom:i.carriedFrom as string|null}
  }).sort((a,b)=>order(a.sourceItemId,b.sourceItemId))
  return {sourceLoadId:source.loadId,loadId,mappingHash:r.mappingHash,items}
 }).sort((a,b)=>order(a.sourceLoadId,b.sourceLoadId))
 const applicationVersions=Object.hasOwn(row,'applicationVersions')?readTeamPackageApplicationVersions(row.applicationVersions,current,target,removed,restored.map(r=>r.sourceLoadId)):undefined
 const skillVersions=Object.hasOwn(row,'skillVersions')?readTeamPackageSkillVersions(row.skillVersions,current,target,removed,restored.map(r=>r.sourceLoadId)):undefined
 const knowledgeVersions=Object.hasOwn(row,'knowledgeVersions')?readTeamPackageKnowledgeVersions(row.knowledgeVersions,current,target,removed,restored.map(r=>r.sourceLoadId)):undefined
 const instanceAdoptions=Object.hasOwn(row,'instanceAdoptions')?readInstanceAdoptions(row.instanceAdoptions,current,target,removed,restored):undefined
 const preparing=new Set(instanceAdoptions?.needsPreparation)
 for(const id of registerAgain)if(!preparing.has(id))throw bad()
 let dataImpact:TeamPackageRestoration['dataImpact']
 if(Object.hasOwn(row,'dataImpact')){
  const value=exact(row.dataImpact,['dataRevision','impact'])
  if(!teamPackageRestorationChecksData(current,target,removed,restored.map(r=>r.sourceLoadId))||typeof value.dataRevision!=='string'||!/^(0|[1-9]\d{0,18})$/.test(value.dataRevision))throw bad()
  dataImpact={dataRevision:value.dataRevision,impact:readBusinessTemplateUpgradeImpact(value.impact)}
 }
 return {removedLoadIds:removed,restored,stateHash:row.stateHash,...applicationVersions?{applicationVersions}:{},...skillVersions?{skillVersions}:{},...knowledgeVersions?{knowledgeVersions}:{},...instanceAdoptions?{instanceAdoptions}:{},
  ...(typeof cancelledKnowledgeImports==='number'?{cancelledKnowledgeImports}:{}),...dataImpact?{dataImpact}:{}}
}

/** 映射包采用身份。需重新登记的资源从新的加载项开始准备。 */
export function materializeTeamPackageRestoration(current:TeamConfigurationComposition,target:TeamConfigurationComposition,value:TeamPackageRestoration):TeamConfigurationComposition{
 const plan=readTeamPackageRestoration(value,current,target),loads=new Map(plan.restored.map(r=>[r.sourceLoadId,r])),items=new Map(plan.restored.flatMap(r=>r.items.map(i=>[r.sourceLoadId+':'+i.sourceItemId,{loadId:r.loadId,...i}] as const)))
 const reference=<T extends {loadId:string;itemInstanceId:string}>(r:T):T=>{const mapped=items.get(r.loadId+':'+r.itemInstanceId);return mapped?{...r,loadId:mapped.loadId,itemInstanceId:mapped.itemInstanceId}:r}
 const packages:TeamConfigurationPackage[]=target.packages.map(p=>{
  const mapped=loads.get(p.loadId);if(!mapped)return p
  const item=(id:string)=>items.get(p.loadId+':'+id)!
  return {...p,loadId:mapped.loadId,mappingHash:mapped.mappingHash,items:p.items.map(i=>({...i,instanceId:item(i.instanceId).itemInstanceId,carriedFrom:item(i.instanceId).carriedFrom})),relations:p.relations.map(r=>({...r,from:item(r.from).itemInstanceId,to:item(r.to).itemInstanceId})),entrypoints:p.entrypoints.map(i=>item(i).itemInstanceId)}
 })
 const adopted=packageInstances(target).filter(item=>items.get(item.loadId+':'+item.itemInstanceId)?.carriedFrom!==null)
 return readTeamConfigurationComposition({...target,packages,skills:target.skills.map(reference),...('knowledge'in target?{knowledge:{...target.knowledge,packages:target.knowledge.packages.map(reference)}}:{}),...('packageInstances'in target?{packageInstances:adopted.map(reference)}:{}),...('applicationAdoptions'in target?{applicationAdoptions:target.applicationAdoptions.map(reference)}:{}),...('plans'in target?{plans:target.plans.map(p=>({...p,packageSource:p.packageSource?reference(p.packageSource):null}))}:{})})
}

/** 这些采用层必须与新布局一起切换；只写布局不能完成整个恢复。 */
export function teamPackageRestorationNeedsResourceWrites(current:TeamConfigurationComposition,target:TeamConfigurationComposition,value:TeamPackageRestoration):boolean{
 const plan=readTeamPackageRestoration(value,current,target),ids=new Set([...plan.removedLoadIds,...plan.restored.map(r=>r.sourceLoadId)])
 if(teamPackageRestorationChecksData(current,target,plan.removedLoadIds,plan.restored.map(r=>r.sourceLoadId))&&plan.dataImpact?.impact.blocked!==false)return true
 return [current,target].some(s=>!plan.skillVersions&&s.skills.some(r=>ids.has(r.loadId))||!plan.knowledgeVersions&&'knowledge'in s&&s.knowledge.packages.some(r=>ids.has(r.loadId))||!plan.instanceAdoptions&&packageInstances(s).some(r=>ids.has(r.loadId))||!plan.applicationVersions&&'applicationAdoptions'in s&&s.applicationAdoptions.some(r=>ids.has(r.loadId))||s.businessConfiguration!==null&&s.packages.some(p=>ids.has(p.loadId)&&p.items.some(i=>i.kind==='business-configuration'&&!i.skipped&&p.configurationAdoption?.resourceId!==i.localId)))
}
export function teamPackageInstanceRestoreKeys(current:TeamConfigurationComposition,target:TeamConfigurationComposition,plan:TeamPackageRestoration|undefined):Set<string>{
 if(!plan?.instanceAdoptions)return new Set()
 const {before,after}=teamPackageRestorationInstances(current,target,plan.removedLoadIds,plan.restored.map(item=>item.sourceLoadId))
 return new Set([...before,...after].map(instanceKey))
}
export function teamPackageApplicationRestoreKeys(plan:TeamPackageRestoration|undefined):Set<string>{return new Set(plan?.applicationVersions?[...plan.applicationVersions.before,...plan.applicationVersions.after].map(i=>'application-adoptions:'+i.loadId+':'+i.itemInstanceId):[])}
export function teamPackageSkillRestoreKeys(plan:TeamPackageRestoration|undefined):Set<string>{return new Set(plan?.skillVersions?[...plan.skillVersions.before,...plan.skillVersions.after].map(i=>'skill-adoptions:'+i.loadId+':'+i.itemInstanceId):[])}

export function teamPackageKnowledgeRestoreKeys(plan:TeamPackageRestoration|undefined):Set<string>{return new Set(plan?.knowledgeVersions?[...plan.knowledgeVersions.before,...plan.knowledgeVersions.after].map(i=>'knowledge-adoptions:package:'+i.loadId+':'+i.itemInstanceId):[])}
