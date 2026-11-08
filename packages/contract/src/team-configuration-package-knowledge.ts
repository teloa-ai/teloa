import {WorkError} from './work-error.ts'
import {isRecord,resourceId} from './resources.ts'
import {knowledgeAdoptionKey as key,type KnowledgeAdoptionItem} from './knowledge-adoptions.ts'
import type {TeamConfigurationComposition} from './team-configuration.ts'

type Version=KnowledgeAdoptionItem&{resourceId:string;title:string;publishedVersion:string;status:'active'|'withdrawn'}
export type TeamPackageKnowledgeVersions={before:Version[];after:(Version&{available:boolean;employees:{roleId:string;name:string}[]})[];stateHash:string}
const bad=()=>new WorkError('teloa/invalid-input','包恢复的知识版本与历史组合不一致。')
const exact=(v:unknown,keys:string[])=>{if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw bad();return v}
/** 原资料实例不可删除；恢复未准备状态须创建新的采用，保留原实例及正文供历史使用。 */
export function teamPackageKnowledgeResetLoads(current:TeamConfigurationComposition,target:TeamConfigurationComposition):string[]{
 if(!('knowledge'in current)||!('knowledge'in target))return []
 const selected=new Set(target.knowledge.packages.map(key)),retained=new Set(target.packages.map(p=>p.loadId))
 return [...new Set(current.knowledge.packages.filter(p=>retained.has(p.loadId)&&!selected.has(key(p))).map(p=>p.loadId))].sort()
}
export function teamPackageKnowledgeItems(current:TeamConfigurationComposition,target:TeamConfigurationComposition,removed:readonly string[],restored:readonly string[]){
 const before='knowledge'in current?current.knowledge.packages:[],after='knowledge'in target?target.knowledge.packages:[],b=new Map(before.map(i=>[key(i),i.resourceId])),a=new Map(after.map(i=>[key(i),i.resourceId])),changed=new Set([...b.keys(),...a.keys()].filter(k=>b.get(k)!==a.get(k)))
 const select=(items:typeof before,ids:readonly string[])=>{const loads=new Set(ids);return items.filter(i=>loads.has(i.loadId)||changed.has(key(i))).sort((a,b)=>key(a).localeCompare(key(b)))}
 return {before:select(before,removed),after:select(after,restored)}
}
export function readTeamPackageKnowledgeVersions(value:unknown,current:TeamConfigurationComposition,target:TeamConfigurationComposition,removed:readonly string[],restored:readonly string[]):TeamPackageKnowledgeVersions{
 const row=exact(value,['before','after','stateHash']),expected=teamPackageKnowledgeItems(current,target,removed,restored)
 if(typeof row.stateHash!=='string'||!/^[a-f0-9]{64}$/.test(row.stateHash)||!expected.before.length&&!expected.after.length||!('knowledge'in current)||!('knowledge'in target))throw bad()
 const read=(values:unknown,items:typeof expected.before,snapshot:typeof current,after:boolean)=>{
  if(!Array.isArray(values)||values.length!==items.length||values.length>50000||!('knowledge'in snapshot))throw bad()
  const byKey=new Map(items.map(i=>[key(i),i])),specs=new Map(snapshot.knowledge.resources.map(r=>[r.resourceId,r.spec])),seen=new Set<string>(),roles=new Map('employees'in target?target.employees.map(e=>[e.roleId,e.definition]):[])
  return values.map(v=>{
   const r=exact(v,['loadId','itemInstanceId','resourceId','title','publishedVersion','status',...after?['available','employees']:[]])
   if(typeof r.loadId!=='string'||typeof r.itemInstanceId!=='string'||typeof r.resourceId!=='string')throw bad()
   const k=key(r as KnowledgeAdoptionItem),saved=byKey.get(k);if(!saved||seen.has(k)||saved.resourceId!==r.resourceId||specs.get(saved.resourceId)?.title!==r.title||typeof r.publishedVersion!=='string'||r.publishedVersion.length>100||!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(r.publishedVersion)||r.status!=='active'&&r.status!=='withdrawn')throw bad();seen.add(k)
   const base={loadId:r.loadId,itemInstanceId:r.itemInstanceId,resourceId:r.resourceId,title:r.title as string,publishedVersion:r.publishedVersion,status:r.status}
   if(!after)return base
   if(typeof r.available!=='boolean'||r.available&&r.status!=='active'||!Array.isArray(r.employees)||r.employees.length>10000)throw bad()
   const employees=r.employees.map(v=>{const e=exact(v,['roleId','name']);if(!resourceId(e.roleId)||!roles.has(e.roleId)||roles.get(e.roleId)!.name!==e.name)throw bad();return {roleId:e.roleId,name:e.name as string}}).sort((a,b)=>a.roleId.localeCompare(b.roleId))
   if(new Set(employees.map(e=>e.roleId)).size!==employees.length)throw bad()
   return {...base,available:r.available,employees}
  }).sort((a,b)=>key(a).localeCompare(key(b)))
 }
 return {before:read(row.before,expected.before,current,false) as Version[],after:read(row.after,expected.after,target,true) as TeamPackageKnowledgeVersions['after'],stateHash:row.stateHash}
}
