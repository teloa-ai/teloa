import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {industryUpdateCanonical as canonical} from './industry-update-compare.ts'
import {readTeamConfigurationComposition,readTeamConfigurationRevision,teamConfigurationCoverage,type TeamConfigurationComposition,type TeamConfigurationRevision} from './team-configuration.ts'

export type TeamConfigurationLayer=typeof teamConfigurationCoverage[number]
export type TeamConfigurationDifference={key:string;layer:TeamConfigurationLayer;label:string;action:'add'|'remove'|'replace';before:unknown;after:unknown}
export type TeamConfigurationComparison={ownerId:string;scope:string;target:TeamConfigurationRevision;current:TeamConfigurationComposition;currentRevisionHash:string|null;matchesCurrentRevision:boolean;differences:TeamConfigurationDifference[];unrecordedLayers:TeamConfigurationLayer[];comparisonHash:string}
const invalid=()=>new WorkError('teloa/invalid-input','团队配置比较结果不完整。')
const hash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
export function teamConfigurationLayers(snapshot:TeamConfigurationComposition):TeamConfigurationLayer[]{
 const version=Number(snapshot.format.slice(-1));return teamConfigurationCoverage.slice(0,version+2)
}
type Entry={key:string;layer:TeamConfigurationLayer;label:string;value:unknown}
function entries(snapshot:TeamConfigurationComposition):Entry[]{
 const result:Entry[]=[],put=(layer:TeamConfigurationLayer,id:string,label:string,value:unknown)=>{result.push({key:layer+':'+id,layer,label,value})}
 const itemNames=new Map(snapshot.packages.flatMap(pack=>pack.items.map(item=>[pack.loadId+':'+item.instanceId,item.localId] as const)))
 for(const item of snapshot.packages)put('package-layout',item.loadId,item.templateId,item)
 for(const item of snapshot.skills){
  const {revision:_revision,...adoption}=item
  const localId=itemNames.get(item.loadId+':'+item.itemInstanceId)??item.itemInstanceId
  put('skill-adoptions',item.loadId+':'+item.itemInstanceId,localId,adoption)
 }
 // 恢复会追加新修订；采用回执号和配置历史号本身不构成内容变化。
 if(snapshot.businessConfiguration)put('business-configuration','configuration','', {hash:snapshot.businessConfiguration.hash})
 if('employees'in snapshot)for(const item of snapshot.employees)put('employee-definitions',item.roleId,item.definition.name,item)
 const employeeNames=new Map('employees'in snapshot?snapshot.employees.map(item=>[item.roleId,item.definition.name] as const):[])
 if('knowledge'in snapshot){
  const resources=new Map(snapshot.knowledge.resources.map(item=>[item.resourceId,item.spec]))
  for(const item of snapshot.knowledge.packages)put('knowledge-adoptions','package:'+item.loadId+':'+item.itemInstanceId,resources.get(item.resourceId)?.title??item.itemInstanceId,{...item,spec:resources.get(item.resourceId)})
  for(const item of snapshot.knowledge.employees){
   const {copy,...adoption}=item
   put('knowledge-adoptions','employee:'+item.roleId+':'+item.originResourceId,employeeNames.get(item.roleId)??item.roleId,{...adoption,copy:copy?{knowledgeId:copy.knowledgeId,bytes:copy.bytes}:null,resources:[...new Set([item.originResourceId,item.baselineResourceId,item.resourceId])].sort().flatMap(resourceId=>resources.has(resourceId)?[{resourceId,spec:resources.get(resourceId)}]:[])})
  }
 }
 if('applications'in snapshot){
  for(const item of snapshot.applications.connections)put('application-connections','connection:'+item.id,item.name,item)
  for(const item of snapshot.applications.employees)put('application-connections','employee:'+item.roleId,employeeNames.get(item.roleId)??item.roleId,item)
 }
 if('packageInstances'in snapshot)for(const item of snapshot.packageInstances)put('package-instances',item.loadId+':'+item.itemInstanceId,itemNames.get(item.loadId+':'+item.itemInstanceId)??item.instanceId,item)
 if('plans'in snapshot)for(const item of snapshot.plans)put('automation-definitions',item.planId,item.fields.title,item)
 if('applicationAdoptions'in snapshot)for(const item of snapshot.applicationAdoptions)put('application-adoptions',item.loadId+':'+item.itemInstanceId,item.target.definition.title,item)
 return result
}

/** 对比实际采用内容；旧快照未记录的层不解释为“全部删除”。 */
export function compareTeamConfiguration(current:TeamConfigurationComposition,target:TeamConfigurationComposition):{differences:TeamConfigurationDifference[];unrecordedLayers:TeamConfigurationLayer[]}{
 const currentLayers=teamConfigurationLayers(current),targetLayers=teamConfigurationLayers(target),shared=new Set(targetLayers.filter(layer=>currentLayers.includes(layer)))
 const before=new Map(entries(current).filter(item=>shared.has(item.layer)).map(item=>[item.key,item])),after=new Map(entries(target).filter(item=>shared.has(item.layer)).map(item=>[item.key,item]))
 const differences:TeamConfigurationDifference[]=[]
 for(const key of [...new Set([...before.keys(),...after.keys()])].sort()){
  const a=before.get(key),b=after.get(key)
  if(canonical(a?.value??null)===canonical(b?.value??null))continue
  const entry=b??a!;differences.push({key,layer:entry.layer,label:entry.label,action:!a?'add':!b?'remove':'replace',before:a?.value??null,after:b?.value??null})
 }
 return {differences,unrecordedLayers:teamConfigurationCoverage.filter(layer=>!targetLayers.includes(layer)||!currentLayers.includes(layer))}
}

export function readTeamConfigurationComparison(value:unknown):TeamConfigurationComparison{
 const keys=['ownerId','scope','target','current','currentRevisionHash','matchesCurrentRevision','differences','unrecordedLayers','comparisonHash']
 if(!isRecord(value)||Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))throw invalid()
 const target=readTeamConfigurationRevision(value.target),current=readTeamConfigurationComposition(value.current)
 if(value.ownerId!==target.ownerId||value.scope!==target.scope||value.currentRevisionHash!==null&&!hash(value.currentRevisionHash)||typeof value.matchesCurrentRevision!=='boolean'||value.currentRevisionHash===null&&value.matchesCurrentRevision||!hash(value.comparisonHash))throw invalid()
 if('employees'in current&&current.employees.some(e=>!e.definition.scopes.includes(target.scope))||'plans'in current&&current.plans.some(plan=>plan.fields.scope!==target.scope))throw invalid()
 const comparison=compareTeamConfiguration(current,target.snapshot)
 if(canonical(value.differences)!==canonical(comparison.differences)||canonical(value.unrecordedLayers)!==canonical(comparison.unrecordedLayers))throw invalid()
 return {ownerId:target.ownerId,scope:target.scope,target,current,currentRevisionHash:value.currentRevisionHash as string|null,matchesCurrentRevision:value.matchesCurrentRevision,...comparison,comparisonHash:value.comparisonHash}
}
