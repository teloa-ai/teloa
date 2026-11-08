import {WorkError} from './work-error.ts'
import {isRecord,isResourceSpec,type ResourceSpec} from './resources.ts'
import type {TeamConfigurationEmployee,TeamConfigurationPackage} from './team-configuration.ts'

/** 固定资料采用及正文来源身份；当前撤回状态、索引进度和项目资料不属于配置。 */
export type TeamConfigurationKnowledge={
 resources:{resourceId:string;spec:ResourceSpec}[]
 packages:{loadId:string;itemInstanceId:string;resourceId:string}[]
 employees:{roleId:string;originResourceId:string;baselineResourceId:string;resourceId:string;copy:{knowledgeId:string;version:number;bytes:number}|null;removed:boolean}[]
}
const bad=()=>new WorkError('teloa/invalid-input','团队知识采用记录不完整。')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const positive=(v:unknown,max=2147483647):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=max
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0
function exact(value:unknown,keys:readonly string[]){if(!isRecord(value)||Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))throw bad();return value}
function rows(value:unknown){if(!Array.isArray(value)||value.length>50000)throw bad();return value as unknown[]}
function unique<T>(values:T[],key:(value:T)=>string){if(new Set(values.map(key)).size!==values.length)throw bad();return values.sort((a,b)=>compare(key(a),key(b)))}
export function readTeamConfigurationKnowledge(value:unknown,packages:TeamConfigurationPackage[],employees:TeamConfigurationEmployee[]):TeamConfigurationKnowledge{
 const row=exact(value,['resources','packages','employees'])
 const resources=unique(rows(row.resources).map(value=>{
  const r=exact(value,['resourceId','spec']),spec=exact(r.spec,['title','sourceId','sourceVersion','scopeIds'])
  if(!uuid(r.resourceId)||!isResourceSpec(spec))throw bad()
  return {resourceId:r.resourceId,spec:{...spec,scopeIds:[...spec.scopeIds].sort()}}
 }),r=>r.resourceId)
 const resourceMap=new Map(resources.map(r=>[r.resourceId,r.spec])),used=new Set<string>()
 function reference(value:unknown):string{if(!uuid(value)||!resourceMap.has(value))throw bad();used.add(value);return value}
 const items=new Map(packages.flatMap(p=>p.items.map(item=>[p.loadId+':'+item.instanceId,item] as const)))
 const adoptedPackages=unique(rows(row.packages).map(value=>{
  const r=exact(value,['loadId','itemInstanceId','resourceId'])
  if(!uuid(r.loadId)||!uuid(r.itemInstanceId))throw bad()
  const item=items.get(r.loadId+':'+r.itemInstanceId);if(!item||item.kind!=='knowledge'||item.skipped)throw bad()
  return {loadId:r.loadId,itemInstanceId:r.itemInstanceId,resourceId:reference(r.resourceId)}
 }),r=>r.loadId+':'+r.itemInstanceId)
 // 早期文字声明仍保留在员工定义，不冒充已经采用、可按摘要读取的资料身份。
 const roles=new Map(employees.map(employee=>[employee.roleId,new Set(employee.definition.knowledge.map(id=>id.toLowerCase()).filter(uuid))]))
 const adoptedEmployees=unique(rows(row.employees).map(value=>{
  const r=exact(value,['roleId','originResourceId','baselineResourceId','resourceId','copy','removed'])
  if(!uuid(r.roleId)||!uuid(r.originResourceId)||!roles.get(r.roleId)?.has(r.originResourceId)||typeof r.removed!=='boolean')throw bad()
  const originResourceId=reference(r.originResourceId),baselineResourceId=reference(r.baselineResourceId),resourceId=reference(r.resourceId)
  let copy:TeamConfigurationKnowledge['employees'][number]['copy']=null
  if(r.copy!==null){
   const c=exact(r.copy,['knowledgeId','version','bytes'])
   if(!uuid(c.knowledgeId)||!positive(c.version)||!positive(c.bytes,2097152)||resourceMap.get(resourceId)!.sourceId!=='knowledge_'+c.knowledgeId)throw bad()
   copy={knowledgeId:c.knowledgeId,version:c.version,bytes:c.bytes}
  }else if(resourceId!==baselineResourceId)throw bad()
  return {roleId:r.roleId,originResourceId,baselineResourceId,resourceId,copy,removed:r.removed}
 }),r=>r.roleId+':'+r.originResourceId)
 if(used.size!==resources.length||adoptedEmployees.length!==[...roles.values()].reduce((count,ids)=>count+ids.size,0))throw bad()
 return {resources,packages:adoptedPackages,employees:adoptedEmployees}
}
