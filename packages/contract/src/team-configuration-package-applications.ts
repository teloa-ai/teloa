import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {industryUpdateCanonical as canonical} from './industry-update-compare.ts'
import {applicationAdoptionKey,readApplicationAdoptionResource,readApplicationAdoptionEmployees,type ApplicationAdoptionItem,type ApplicationAdoptionResource,type ApplicationAdoptionEffect} from './application-adoptions.ts'
import type {TeamConfigurationComposition} from './team-configuration.ts'

type Version=ApplicationAdoptionItem&{resource:ApplicationAdoptionResource}
/** before 使用当前加载身份，after 使用历史目标身份；新身份由包布局映射决定。 */
export type TeamPackageApplicationVersions={before:Version[];after:(Version&{employees:ApplicationAdoptionEffect['employees']})[];stateHash:string}
const bad=()=>new WorkError('teloa/invalid-input','包恢复的应用版本与历史组合不一致。')
const exact=(v:unknown,keys:string[])=>{if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw bad();return v}
const adoptions=(s:TeamConfigurationComposition)=>new Map(('applicationAdoptions'in s?s.applicationAdoptions:[]).map(a=>[applicationAdoptionKey(a),a.target]))
export function teamPackageApplicationItems(current:TeamConfigurationComposition,target:TeamConfigurationComposition,removed:readonly string[],restored:readonly string[]){
 const before=adoptions(current),after=adoptions(target),changed=new Set([...before.keys(),...after.keys()].filter(k=>canonical(before.get(k)??null)!==canonical(after.get(k)??null)))
 const items=(s:TeamConfigurationComposition,ids:readonly string[])=>{const loads=new Set(ids);return s.packages.flatMap(p=>p.items.filter(i=>i.kind==='application'&&!i.skipped&&(loads.has(p.loadId)||changed.has(p.loadId+':'+i.instanceId))).map(i=>({loadId:p.loadId,itemInstanceId:i.instanceId}))).sort((a,b)=>applicationAdoptionKey(a).localeCompare(applicationAdoptionKey(b)))}
 return {before:items(current,removed),after:items(target,restored)}
}
export function readTeamPackageApplicationVersions(value:unknown,current:TeamConfigurationComposition,target:TeamConfigurationComposition,removed:readonly string[],restored:readonly string[]):TeamPackageApplicationVersions{
 const row=exact(value,['before','after','stateHash']),expected=teamPackageApplicationItems(current,target,removed,restored)
 if(!('applicationAdoptions'in current)||!('applicationAdoptions'in target)||typeof row.stateHash!=='string'||!/^[a-f0-9]{64}$/.test(row.stateHash)||!expected.before.length&&!expected.after.length)throw bad()
 const read=(values:unknown,items:ApplicationAdoptionItem[],snapshot:TeamConfigurationComposition,after:boolean)=>{
  if(!Array.isArray(values)||values.length!==items.length||values.length>50000)throw bad()
  const declared=adoptions(snapshot),roles=new Map('employees'in target?target.employees.map(e=>[e.roleId,e.definition]):[]),seen=new Set<string>(),keys=new Set(items.map(applicationAdoptionKey))
  return values.map(v=>{
   const r=exact(v,after?['loadId','itemInstanceId','resource','employees']:['loadId','itemInstanceId','resource'])
   if(typeof r.loadId!=='string'||typeof r.itemInstanceId!=='string')throw bad()
   const key=r.loadId+':'+r.itemInstanceId
   if(!keys.has(key)||seen.has(key))throw bad();seen.add(key)
   const resource=readApplicationAdoptionResource(r.resource),saved=declared.get(key)
   if(saved?canonical(saved)!==canonical(resource):resource.libraryEntryId!==null)throw bad()
   const employees=after?readApplicationAdoptionEmployees(r.employees):[]
   if(employees.some(e=>!roles.has(e.roleId)||roles.get(e.roleId)!.name!==e.name))throw bad()
   return {loadId:r.loadId,itemInstanceId:r.itemInstanceId,resource,...after?{employees}:{}}
  }).sort((a,b)=>applicationAdoptionKey(a).localeCompare(applicationAdoptionKey(b)))
 }
 return {before:read(row.before,expected.before,current,false),after:read(row.after,expected.after,target,true) as TeamPackageApplicationVersions['after'],stateHash:row.stateHash}
}
