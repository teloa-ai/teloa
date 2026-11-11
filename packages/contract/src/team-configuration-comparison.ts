import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {industryUpdateCanonical as canonical} from './industry-update-compare.ts'
import {readTeamConfigurationComposition,readTeamConfigurationRevision,teamConfigurationCoverage,type TeamConfigurationComposition,type TeamConfigurationRevision} from './team-configuration.ts'
import {teamPackageKnowledgeResetLoads} from './team-configuration-package-knowledge.ts'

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

/** 只把明确选中的历史采用关系带入候选组合。由组合读取器检查资源、员工、连接等交叉引用。 */
function projectSelection(current:TeamConfigurationComposition,historical:TeamConfigurationComposition,selection:readonly string[],differences:readonly TeamConfigurationDifference[]){
 const dependency=()=>new WorkError('teloa/conflict','所选资源依赖其他配置，请一并核对相关项。',{reason:'team-restore-selection-dependencies'})
 const selected=new Set(selection)
 const expected=differences.filter(difference=>selected.has(difference.key))
 if(expected.length!==selection.length)throw new WorkError('teloa/version-conflict','所选资源已变化，请重新比较当前配置。')
 if(!expected.length||expected.length===differences.length)throw new WorkError('teloa/invalid-input','请选择需要恢复的部分资源。')
 if(current.format!=='teloa.team-configuration/v7'||historical.format!=='teloa.team-configuration/v7')throw dependency()
 const pick=<T>(before:readonly T[],after:readonly T[],key:(row:T)=>string)=>[
  ...before.filter(row=>!selected.has(key(row))),...after.filter(row=>selected.has(key(row))),
 ]
 const itemKey=(prefix:string,item:{loadId:string;itemInstanceId:string})=>`${prefix}:${item.loadId}:${item.itemInstanceId}`
 const packageKnowledge=pick(current.knowledge.packages,historical.knowledge.packages,item=>itemKey('knowledge-adoptions:package',item))
 const employeeKnowledge=pick(current.knowledge.employees,historical.knowledge.employees,item=>`knowledge-adoptions:employee:${item.roleId}:${item.originResourceId}`)
 const usedKnowledge=new Set([...packageKnowledge.map(row=>row.resourceId),...employeeKnowledge.flatMap(row=>[row.originResourceId,row.baselineResourceId,row.resourceId])])
 const resources=new Map([...historical.knowledge.resources,...current.knowledge.resources].map(row=>[row.resourceId,row]))
 const selectedBusiness=selected.has('business-configuration:configuration'),business=historical.businessConfiguration
 // 业务定义仍从实际历史版本读取。候选组合用即将追加的版本校验现存包的固定采用引用。
 const businessConfiguration=selectedBusiness&&business&&current.businessConfiguration
  ?{...business,version:current.businessConfiguration.version+1}:selectedBusiness?business:current.businessConfiguration
 const planKey=(plan:{planId:string})=>`automation-definitions:${plan.planId}`
 const plans=pick(current.plans,historical.plans,planKey)
 const packages=pick(current.packages,historical.packages,row=>`package-layout:${row.loadId}`)
 const beforeLoads=new Set(current.packages.map(pack=>pack.loadId)),historyLoads=new Set(historical.packages.map(pack=>pack.loadId)),afterLoads=new Set(packages.map(pack=>pack.loadId))
 if(plans.some(plan=>plan.packageSource&&(selected.has(planKey(plan))?historyLoads:beforeLoads).has(plan.packageSource.loadId)&&!afterLoads.has(plan.packageSource.loadId)))throw dependency()
 let snapshot:TeamConfigurationComposition
 try{
  snapshot=readTeamConfigurationComposition({
   format:current.format,packages,businessConfiguration,plans,
   employees:pick(current.employees,historical.employees,row=>`employee-definitions:${row.roleId}`),
   skills:pick(current.skills,historical.skills,row=>itemKey('skill-adoptions',row)),
   knowledge:{packages:packageKnowledge,employees:employeeKnowledge,resources:[...usedKnowledge].map(id=>resources.get(id))},
   applications:{
    connections:pick(current.applications.connections,historical.applications.connections,row=>`application-connections:connection:${row.id}`),
    employees:pick(current.applications.employees,historical.applications.employees,row=>`application-connections:employee:${row.roleId}`),
   },
   packageInstances:pick(current.packageInstances,historical.packageInstances,row=>itemKey('package-instances',row)),
   applicationAdoptions:pick(current.applicationAdoptions,historical.applicationAdoptions,row=>itemKey('application-adoptions',row)),
  })
 }catch(error){if(!(error instanceof WorkError)||error.code!=='teloa/invalid-input')throw error;throw dependency()}
 if(snapshot.format!==current.format)throw dependency()
 // 新加载沿用原历史修订作为工件来源，所选包的采用关系须与该修订闭合。
 const restoredLoads=new Set([...packages.filter(pack=>!beforeLoads.has(pack.loadId)).map(pack=>pack.loadId),...teamPackageKnowledgeResetLoads(current,snapshot)])
 if([...restoredLoads].some(id=>!historyLoads.has(id)))throw dependency()
 if(restoredLoads.size){
  const adopted=(composition:typeof current)=>[composition.skills,composition.knowledge.packages,composition.packageInstances,composition.applicationAdoptions]
   .map(rows=>rows.filter(row=>restoredLoads.has(row.loadId)))
  if(canonical(adopted(snapshot))!==canonical(adopted(historical)))throw dependency()
 }
 if(canonical(compareTeamConfiguration(current,snapshot).differences)!==canonical(expected))throw dependency()
 return {snapshot,differences:expected}
}

export function selectTeamConfigurationSnapshot(current:TeamConfigurationComposition,historical:TeamConfigurationComposition,selection:readonly string[]):TeamConfigurationComposition{
 return projectSelection(current,historical,selection,compareTeamConfiguration(current,historical).differences).snapshot
}

/** 供恢复计划和展示使用。真实历史修订始终另行保存和核验。 */
export function selectedTeamConfigurationComparison(comparison:TeamConfigurationComparison,selection?:readonly string[]):TeamConfigurationComparison{
 if(!selection)return comparison
 const {snapshot,differences}=projectSelection(comparison.current,comparison.target.snapshot,selection,comparison.differences)
 return {...comparison,target:{...comparison.target,snapshot},differences}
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
