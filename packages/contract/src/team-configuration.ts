import {readTeamConfigurationApplicationAdoptions,type TeamConfigurationApplicationAdoption} from './application-adoptions.ts'
import {readTeamConfigurationPlans,type TeamConfigurationPlan} from './team-configuration-plans.ts'
export type {TeamConfigurationPlan,TeamConfigurationPlanSource} from './team-configuration-plans.ts'
import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {isIndustryPackageVersionSelectionKind,isIndustryPinnedDefinitionKind,readIndustryDefinitionSource,type IndustryDefinitionSource} from './industry-definition-source.ts'
import {isBusinessScopeKey} from './business-scopes.ts'
import {roleDefinition,type RoleDefinition} from './roles.ts'
import {readTeamConfigurationKnowledge,type TeamConfigurationKnowledge} from './team-configuration-knowledge.ts'
export type {TeamConfigurationKnowledge} from './team-configuration-knowledge.ts'
import {readTeamConfigurationApplications,type TeamConfigurationApplications} from './team-configuration-applications.ts'
export type {TeamConfigurationApplications} from './team-configuration-applications.ts'
import {readTeamConfigurationPackageInstances,type TeamConfigurationPackageInstance} from './team-configuration-package-instances.ts'
export {sameTeamPackageInstanceAdoption,teamConfigurationPackageInstanceKinds} from './team-configuration-package-instances.ts'
export type {TeamConfigurationPackageInstance,TeamConfigurationPackageInstanceKind} from './team-configuration-package-instances.ts'

/** 覆盖范围属于每次历史快照，不能用新版能力追认旧记录。应用层只记录员工实际关联的连接配置。 */
export const teamConfigurationCoverageV1=['package-layout','skill-adoptions','business-configuration'] as const
export const teamConfigurationCoverageV2=[...teamConfigurationCoverageV1,'employee-definitions'] as const
export const teamConfigurationCoverageV3=[...teamConfigurationCoverageV2,'knowledge-adoptions'] as const
export const teamConfigurationCoverageV4=[...teamConfigurationCoverageV3,'application-connections'] as const
export const teamConfigurationCoverageV5=[...teamConfigurationCoverageV4,'package-instances'] as const
export const teamConfigurationCoverageV6=[...teamConfigurationCoverageV5,'automation-definitions'] as const
export const teamConfigurationCoverage=[...teamConfigurationCoverageV6,'application-adoptions'] as const
export const teamConfigurationResourceKinds=['role','knowledge','skill','application','mcp','plugin','data-source','execution-tool','work-template','plan','object-type','business-view','business-action','business-configuration'] as const
export type TeamConfigurationResourceKind=typeof teamConfigurationResourceKinds[number]
export type TeamPackageConfigurationSource={contentId:string;contentHash:string;resourceId:string}
export type TeamPackageConfigurationAdoption={resourceId:string;version:number;hash:string;source?:TeamPackageConfigurationSource}
export type TeamConfigurationPackage={loadId:string;contentId:string;contentHash:string;templateId:string;templateVersion:string;mappingHash:string;items:{localId:string;instanceId:string;kind:TeamConfigurationResourceKind;version:string;required:boolean;skipped:boolean;carriedFrom:string|null;definitionSource?:IndustryDefinitionSource}[];relations:{kind:string;from:string;to:string}[];entrypoints:string[];configurationAdoption?:TeamPackageConfigurationAdoption}
export type TeamConfigurationEmployee={roleId:string;definition:RoleDefinition}
type CompositionFields={packages:TeamConfigurationPackage[];skills:{loadId:string;itemInstanceId:string;installationId:string;revision:string;bundleHash:string}[];businessConfiguration:{version:number;hash:string}|null}
export type TeamConfigurationComposition=CompositionFields&({format:'teloa.team-configuration/v1'}|{format:'teloa.team-configuration/v2';employees:TeamConfigurationEmployee[]}|{format:'teloa.team-configuration/v3';employees:TeamConfigurationEmployee[];knowledge:TeamConfigurationKnowledge}|{format:'teloa.team-configuration/v4';employees:TeamConfigurationEmployee[];knowledge:TeamConfigurationKnowledge;applications:TeamConfigurationApplications}|{format:'teloa.team-configuration/v5';employees:TeamConfigurationEmployee[];knowledge:TeamConfigurationKnowledge;applications:TeamConfigurationApplications;packageInstances:TeamConfigurationPackageInstance[]}|{format:'teloa.team-configuration/v6';employees:TeamConfigurationEmployee[];knowledge:TeamConfigurationKnowledge;applications:TeamConfigurationApplications;packageInstances:TeamConfigurationPackageInstance[];plans:TeamConfigurationPlan[]}|{format:'teloa.team-configuration/v7';employees:TeamConfigurationEmployee[];knowledge:TeamConfigurationKnowledge;applications:TeamConfigurationApplications;packageInstances:TeamConfigurationPackageInstance[];plans:TeamConfigurationPlan[];applicationAdoptions:TeamConfigurationApplicationAdoption[]})
export const teamConfigurationChangeKinds=['observed','package-load','package-upgrade','package-unload','skill-install','skill-adoption','skill-selection','business-configuration','employee-create','employee-edit','employee-profile','business-setup','knowledge-adoption','knowledge-edit','knowledge-restore','application-configuration','application-adoption','package-instance-create','package-instance-adoption','plan-create','plan-edit','plan-configuration','configuration-restore','configuration-restore-selection'] as const
export type TeamConfigurationConversation={sessionId:string;instructionId:string;instructionSeq:number}
export type TeamConfigurationChange={kind:typeof teamConfigurationChangeKinds[number];requestId:string|null;conversation?:TeamConfigurationConversation}
export type TeamConfigurationRevision={ownerId:string;scope:string;version:number;parentHash:string|null;snapshot:TeamConfigurationComposition;snapshotHash:string;change:TeamConfigurationChange;hash:string;createdAt:string}
export type TeamConfigurationSummary=Omit<TeamConfigurationRevision,'snapshot'>&{packages:number;skills:number;businessConfigurationVersion:number|null}&({coverage:typeof teamConfigurationCoverageV1;employees?:never;knowledgeAdoptions?:never;applicationConnections?:never;packageInstances?:never;plans?:never}|{coverage:typeof teamConfigurationCoverageV2;employees:number;knowledgeAdoptions?:never;applicationConnections?:never;packageInstances?:never;plans?:never}|{coverage:typeof teamConfigurationCoverageV3;employees:number;knowledgeAdoptions:number;applicationConnections?:never;packageInstances?:never;plans?:never}|{coverage:typeof teamConfigurationCoverageV4;employees:number;knowledgeAdoptions:number;applicationConnections:number;packageInstances?:never;plans?:never}|{coverage:typeof teamConfigurationCoverageV5;employees:number;knowledgeAdoptions:number;applicationConnections:number;packageInstances:number;plans?:never}|{coverage:typeof teamConfigurationCoverageV6;employees:number;knowledgeAdoptions:number;applicationConnections:number;packageInstances:number;plans:number;applicationAdoptions?:never}|{coverage:typeof teamConfigurationCoverage;employees:number;knowledgeAdoptions:number;applicationConnections:number;packageInstances:number;plans:number;applicationAdoptions:number})
export type TeamConfigurationHistory={items:TeamConfigurationSummary[];nextBefore:number|null}

const bad=()=>new WorkError('teloa/invalid-input','团队资源组合记录不完整。')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const text=(v:unknown,max=128):v is string=>typeof v==='string'&&!!v.trim()&&v===v.trim()&&v.length<=max&&!/[\x00-\x1f\x7f]/.test(v)
const positive=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=2147483647
function exact(v:unknown,keys:readonly string[]){if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw bad();return v}
function array(v:unknown,max:number):unknown[]{if(!Array.isArray(v)||v.length>max)throw bad();return v}
function unique<T>(items:T[],key:(item:T)=>string):T[]{if(new Set(items.map(key)).size!==items.length)throw bad();return items}
const skillKey=(item:{loadId:string;itemInstanceId:string})=>item.loadId+':'+item.itemInstanceId
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0

export function readTeamPackageConfigurationAdoption(value:unknown):TeamPackageConfigurationAdoption{
 const localId=(id:unknown):id is string=>text(id,120)&&/^[a-zA-Z0-9][a-zA-Z0-9-]*$/.test(id)
 const row=exact(value,['resourceId','version','hash',...(isRecord(value)&&Object.hasOwn(value,'source')?['source']:[])])
 if(!localId(row.resourceId)||!positive(row.version)||!hash(row.hash))throw bad()
 if(Object.hasOwn(row,'source')){
  const source=exact(row.source,['contentId','contentHash','resourceId'])
  if(!uuid(source.contentId)||!hash(source.contentHash)||!localId(source.resourceId))throw bad()
  return {resourceId:row.resourceId,version:row.version,hash:row.hash,source:{contentId:source.contentId,contentHash:source.contentHash,resourceId:source.resourceId}}
 }
 return {resourceId:row.resourceId,version:row.version,hash:row.hash}
}

export function readTeamConfigurationComposition(value:unknown):TeamConfigurationComposition{
 const v7=isRecord(value)&&value.format==='teloa.team-configuration/v7',v6=v7||isRecord(value)&&value.format==='teloa.team-configuration/v6',v5=v6||isRecord(value)&&value.format==='teloa.team-configuration/v5',v4=v5||isRecord(value)&&value.format==='teloa.team-configuration/v4',v3=v4||isRecord(value)&&value.format==='teloa.team-configuration/v3',v2=v3||isRecord(value)&&value.format==='teloa.team-configuration/v2'
 const row=exact(value,['format','packages','skills','businessConfiguration',...(v2?['employees']:[]),...(v3?['knowledge']:[]),...(v4?['applications']:[]),...(v5?['packageInstances']:[]),...(v6?['plans']:[]),...(v7?['applicationAdoptions']:[])]);if(!v2&&row.format!=='teloa.team-configuration/v1')throw bad()
 const packages=unique(array(row.packages,1000).map(value=>{
  const p=exact(value,['loadId','contentId','contentHash','templateId','templateVersion','mappingHash','items','relations','entrypoints',...(isRecord(value)&&Object.hasOwn(value,'configurationAdoption')?['configurationAdoption']:[])])
  if(!uuid(p.loadId)||!uuid(p.contentId)||!hash(p.contentHash)||!text(p.templateId)||!text(p.templateVersion,80)||!hash(p.mappingHash))throw bad()
  const items=unique(array(p.items,500).map(value=>{
   const i=exact(value,['localId','instanceId','kind','version','required','skipped','carriedFrom',...(isRecord(value)&&Object.hasOwn(value,'definitionSource')?['definitionSource']:[])])
   if(!text(i.localId)||!uuid(i.instanceId)||!teamConfigurationResourceKinds.includes(i.kind as TeamConfigurationResourceKind)||!text(i.version,80)||typeof i.required!=='boolean'||typeof i.skipped!=='boolean'||i.required&&i.skipped||i.carriedFrom!==null&&!uuid(i.carriedFrom))throw bad()
   if(i.definitionSource!==undefined){
    const source=readIndustryDefinitionSource(i.definitionSource)
    if(!isIndustryPinnedDefinitionKind(i.kind)||i.skipped||source.contentId===p.contentId||
     (i.carriedFrom!==null||source.resourceId!==undefined)&&!isIndustryPackageVersionSelectionKind(i.kind))throw bad()
   }
   return i as TeamConfigurationPackage['items'][number]
  }),item=>item.localId).sort((a,b)=>compare(a.localId,b.localId))
  unique(items,item=>item.instanceId)
  const ids=new Set(items.map(item=>item.instanceId)),relations=unique(array(p.relations,2000).map(value=>{
   const r=exact(value,['kind','from','to']);if(!text(r.kind)||!uuid(r.from)||!uuid(r.to)||!ids.has(r.from)||!ids.has(r.to))throw bad();return r as TeamConfigurationPackage['relations'][number]
  }),r=>[r.kind,r.from,r.to].join(':')).sort((a,b)=>compare([a.kind,a.from,a.to].join(':'),[b.kind,b.from,b.to].join(':')))
  const entrypoints=unique(array(p.entrypoints,500).map(value=>{if(!uuid(value)||!ids.has(value))throw bad();return value}),id=>id)
  const configurationAdoption=Object.hasOwn(p,'configurationAdoption')?readTeamPackageConfigurationAdoption(p.configurationAdoption):undefined
  if(configurationAdoption&&!items.some(item=>item.kind==='business-configuration'&&!item.skipped&&item.localId===configurationAdoption.resourceId))throw bad()
  // 入口顺序属于配置，不能为了摘要稳定而排序。
  return {...p,items,relations,entrypoints,...configurationAdoption?{configurationAdoption}:{}} as TeamConfigurationPackage
 }),p=>p.loadId).sort((a,b)=>compare(a.loadId,b.loadId))
 const packageItems=new Map(packages.flatMap(p=>p.items.map(item=>[skillKey({loadId:p.loadId,itemInstanceId:item.instanceId}),item] as const)))
 const skills=unique(array(row.skills,10000).map(value=>{
  const s=exact(value,['loadId','itemInstanceId','installationId','revision','bundleHash'])
  if(!uuid(s.loadId)||!uuid(s.itemInstanceId)||!uuid(s.installationId)||!uuid(s.revision)||!hash(s.bundleHash))throw bad()
  const item=packageItems.get(skillKey(s as TeamConfigurationComposition['skills'][number]))
  if(!item||item.kind!=='skill'||item.skipped)throw bad()
  return s as TeamConfigurationComposition['skills'][number]
 }),skillKey).sort((a,b)=>compare(skillKey(a),skillKey(b)))
 let businessConfiguration:TeamConfigurationComposition['businessConfiguration']=null
 if(row.businessConfiguration!==null){const b=exact(row.businessConfiguration,['version','hash']);if(!positive(b.version)||!hash(b.hash))throw bad();businessConfiguration=b as NonNullable<TeamConfigurationComposition['businessConfiguration']>}
 for(const {configurationAdoption:adoption} of packages)if(adoption&&
  (!businessConfiguration||adoption.version>businessConfiguration.version||adoption.version===businessConfiguration.version&&adoption.hash!==businessConfiguration.hash))throw bad()
 if(!v2)return {format:'teloa.team-configuration/v1',packages,skills,businessConfiguration}
 const employees=unique(array(row.employees,10000).map(value=>{
  const employee=exact(value,['roleId','definition']),definition=roleDefinition(employee.definition)
  if(!uuid(employee.roleId)||definition.kind!=='employee'||definition.scopes.some(scope=>!isBusinessScopeKey(scope)))throw bad()
  return {roleId:employee.roleId,definition}
 }),employee=>employee.roleId).sort((a,b)=>compare(a.roleId,b.roleId))
 if(!v3)return {format:'teloa.team-configuration/v2',packages,skills,businessConfiguration,employees}
 const fields={packages,skills,businessConfiguration,employees,knowledge:readTeamConfigurationKnowledge(row.knowledge,packages,employees)}
 if(!v4)return {format:'teloa.team-configuration/v3',...fields}
 const applications=readTeamConfigurationApplications(row.applications,employees)
 if(!v5)return {format:'teloa.team-configuration/v4',...fields,applications}
 const packageInstances=readTeamConfigurationPackageInstances(row.packageInstances,packages)
 if(v7)return {format:'teloa.team-configuration/v7',...fields,applications,packageInstances,plans:readTeamConfigurationPlans(row.plans),applicationAdoptions:readTeamConfigurationApplicationAdoptions(row.applicationAdoptions,packages)}
 return v6?{format:'teloa.team-configuration/v6',...fields,applications,packageInstances,plans:readTeamConfigurationPlans(row.plans)}:{format:'teloa.team-configuration/v5',...fields,applications,packageInstances}
}

export function readTeamConfigurationChange(value:unknown):TeamConfigurationChange{
 const hasConversation=isRecord(value)&&Object.hasOwn(value,'conversation')
 const row=exact(value,['kind','requestId',...hasConversation?['conversation']:[]])
 if(!teamConfigurationChangeKinds.includes(row.kind as TeamConfigurationChange['kind'])||(row.kind==='observed'?row.requestId!==null:!uuid(row.requestId)))throw bad()
 if(hasConversation){
  const conversation=exact(row.conversation,['sessionId','instructionId','instructionSeq'])
  if(row.kind==='observed'||!text(conversation.sessionId,200)||!text(conversation.instructionId,200)||!positive(conversation.instructionSeq))throw bad()
 }
 return row as TeamConfigurationChange
}
export function readTeamConfigurationRevision(value:unknown):TeamConfigurationRevision{
 const row=exact(value,['ownerId','scope','version','parentHash','snapshot','snapshotHash','change','hash','createdAt'])
 const base=header(row),snapshot=readTeamConfigurationComposition(row.snapshot)
 if(snapshot.format!=='teloa.team-configuration/v1'&&snapshot.employees.some(employee=>!employee.definition.scopes.includes(base.scope)))throw bad()
 if('plans'in snapshot&&snapshot.plans.some(plan=>plan.fields.scope!==base.scope))throw bad()
 return {...base,snapshot}
}
function header(row:Record<string,unknown>):Omit<TeamConfigurationRevision,'snapshot'>{
 if(!text(row.ownerId)||!isBusinessScopeKey(row.scope)||!positive(row.version)||!hash(row.snapshotHash)||!hash(row.hash)||(row.version===1?row.parentHash!==null:!hash(row.parentHash))||typeof row.createdAt!=='string'||!Number.isFinite(Date.parse(row.createdAt))||new Date(row.createdAt).toISOString()!==row.createdAt)throw bad()
 return {ownerId:row.ownerId,scope:row.scope,version:row.version,parentHash:row.parentHash as string|null,snapshotHash:row.snapshotHash,change:readTeamConfigurationChange(row.change),hash:row.hash,createdAt:row.createdAt}
}
export function teamConfigurationSummary(revision:TeamConfigurationRevision):TeamConfigurationSummary{
 const {snapshot,...rest}=revision
 const extra=snapshot.format==='teloa.team-configuration/v7'?{coverage:teamConfigurationCoverage,employees:snapshot.employees.length,knowledgeAdoptions:snapshot.knowledge.packages.length+snapshot.knowledge.employees.length,applicationConnections:snapshot.applications.connections.length,packageInstances:snapshot.packageInstances.length,plans:snapshot.plans.length,applicationAdoptions:snapshot.applicationAdoptions.length}:snapshot.format==='teloa.team-configuration/v6'?{coverage:teamConfigurationCoverageV6,employees:snapshot.employees.length,knowledgeAdoptions:snapshot.knowledge.packages.length+snapshot.knowledge.employees.length,applicationConnections:snapshot.applications.connections.length,packageInstances:snapshot.packageInstances.length,plans:snapshot.plans.length}:snapshot.format==='teloa.team-configuration/v5'?{coverage:teamConfigurationCoverageV5,employees:snapshot.employees.length,knowledgeAdoptions:snapshot.knowledge.packages.length+snapshot.knowledge.employees.length,applicationConnections:snapshot.applications.connections.length,packageInstances:snapshot.packageInstances.length}:snapshot.format==='teloa.team-configuration/v4'?{coverage:teamConfigurationCoverageV4,employees:snapshot.employees.length,knowledgeAdoptions:snapshot.knowledge.packages.length+snapshot.knowledge.employees.length,applicationConnections:snapshot.applications.connections.length}:snapshot.format==='teloa.team-configuration/v3'?{coverage:teamConfigurationCoverageV3,employees:snapshot.employees.length,knowledgeAdoptions:snapshot.knowledge.packages.length+snapshot.knowledge.employees.length}:snapshot.format==='teloa.team-configuration/v2'?{coverage:teamConfigurationCoverageV2,employees:snapshot.employees.length}:{coverage:teamConfigurationCoverageV1}
 return {...rest,packages:snapshot.packages.length,skills:snapshot.skills.length,businessConfigurationVersion:snapshot.businessConfiguration?.version??null,...extra}
}
export function readTeamConfigurationHistory(value:unknown):TeamConfigurationHistory{
 const row=exact(value,['items','nextBefore']),items=array(row.items,100).map(value=>{
  const v7=isRecord(value)&&JSON.stringify(value.coverage)===JSON.stringify(teamConfigurationCoverage),v6=v7||isRecord(value)&&JSON.stringify(value.coverage)===JSON.stringify(teamConfigurationCoverageV6),v5=v6||isRecord(value)&&JSON.stringify(value.coverage)===JSON.stringify(teamConfigurationCoverageV5),v4=v5||isRecord(value)&&JSON.stringify(value.coverage)===JSON.stringify(teamConfigurationCoverageV4),v3=v4||isRecord(value)&&JSON.stringify(value.coverage)===JSON.stringify(teamConfigurationCoverageV3),v2=v3||isRecord(value)&&JSON.stringify(value.coverage)===JSON.stringify(teamConfigurationCoverageV2)
  const item=exact(value,['ownerId','scope','version','parentHash','snapshotHash','change','hash','createdAt','packages','skills','businessConfigurationVersion','coverage',...(v2?['employees']:[]),...(v3?['knowledgeAdoptions']:[]),...(v4?['applicationConnections']:[]),...(v5?['packageInstances']:[]),...(v6?['plans']:[]),...(v7?['applicationAdoptions']:[])]),base=header(item)
  if(!Number.isSafeInteger(item.packages)||Number(item.packages)<0||Number(item.packages)>1000||!Number.isSafeInteger(item.skills)||Number(item.skills)<0||Number(item.skills)>10000||item.businessConfigurationVersion!==null&&!positive(item.businessConfigurationVersion)||!v2&&JSON.stringify(item.coverage)!==JSON.stringify(teamConfigurationCoverageV1)||v2&&(!Number.isSafeInteger(item.employees)||Number(item.employees)<0||Number(item.employees)>10000)||v3&&(!Number.isSafeInteger(item.knowledgeAdoptions)||Number(item.knowledgeAdoptions)<0||Number(item.knowledgeAdoptions)>100000))throw bad()
  if(v4&&(!Number.isSafeInteger(item.applicationConnections)||Number(item.applicationConnections)<0||Number(item.applicationConnections)>50000))throw bad()
  if(v5&&(!Number.isSafeInteger(item.packageInstances)||Number(item.packageInstances)<0||Number(item.packageInstances)>50000))throw bad()
  if(v6&&(!Number.isSafeInteger(item.plans)||Number(item.plans)<0||Number(item.plans)>10000))throw bad()
  if(v7&&(!Number.isSafeInteger(item.applicationAdoptions)||Number(item.applicationAdoptions)<0||Number(item.applicationAdoptions)>50000))throw bad()
  const extra=v7?{coverage:teamConfigurationCoverage,employees:Number(item.employees),knowledgeAdoptions:Number(item.knowledgeAdoptions),applicationConnections:Number(item.applicationConnections),packageInstances:Number(item.packageInstances),plans:Number(item.plans),applicationAdoptions:Number(item.applicationAdoptions)}:v6?{coverage:teamConfigurationCoverageV6,employees:Number(item.employees),knowledgeAdoptions:Number(item.knowledgeAdoptions),applicationConnections:Number(item.applicationConnections),packageInstances:Number(item.packageInstances),plans:Number(item.plans)}:v5?{coverage:teamConfigurationCoverageV5,employees:Number(item.employees),knowledgeAdoptions:Number(item.knowledgeAdoptions),applicationConnections:Number(item.applicationConnections),packageInstances:Number(item.packageInstances)}:v4?{coverage:teamConfigurationCoverageV4,employees:Number(item.employees),knowledgeAdoptions:Number(item.knowledgeAdoptions),applicationConnections:Number(item.applicationConnections)}:v3?{coverage:teamConfigurationCoverageV3,employees:Number(item.employees),knowledgeAdoptions:Number(item.knowledgeAdoptions)}:v2?{coverage:teamConfigurationCoverageV2,employees:Number(item.employees)}:{coverage:teamConfigurationCoverageV1}
  return {...base,packages:Number(item.packages),skills:Number(item.skills),businessConfigurationVersion:item.businessConfigurationVersion as number|null,...extra}
 })
 for(let index=1;index<items.length;index++){const previous=items[index-1]!,current=items[index]!;if(previous.ownerId!==current.ownerId||previous.scope!==current.scope||previous.version!==current.version+1||previous.parentHash!==current.hash)throw bad()}
 if(row.nextBefore!==null&&(!positive(row.nextBefore)||items.at(-1)?.version!==row.nextBefore||row.nextBefore===1))throw bad()
 if(row.nextBefore===null&&items.length&&items.at(-1)!.version!==1)throw bad()
 return {items,nextBefore:row.nextBefore as number|null}
}
