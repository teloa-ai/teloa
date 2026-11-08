import {WorkError} from './work-error.ts'
import {isRecord,resourceId} from './resources.ts'
import {skillAdoptionKey,skillAdoptionCanonical as canonical,readSkillAdoptionVersion,type SkillAdoptionItem,type SkillAdoptionVersion} from './skill-adoptions.ts'
import type {TeamConfigurationComposition} from './team-configuration.ts'

type Version=SkillAdoptionItem&{version:SkillAdoptionVersion}
export type TeamPackageSkillVersions={before:Version[];after:(Version&{ready:boolean;employees:{id:string;name:string;version:number}[]})[];stateHash:string}
const bad=()=>new WorkError('teloa/invalid-input','包恢复的技能版本与历史组合不一致。')
const exact=(v:unknown,keys:string[])=>{if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw bad();return v}
export function teamPackageSkillItems(current:TeamConfigurationComposition,target:TeamConfigurationComposition,removed:readonly string[],restored:readonly string[]){
 const before=new Map(current.skills.map(s=>[skillAdoptionKey(s),s])),after=new Map(target.skills.map(s=>[skillAdoptionKey(s),s])),content=(s:typeof current.skills[number]|undefined)=>s?{installationId:s.installationId,bundleHash:s.bundleHash}:null,changed=new Set([...before.keys(),...after.keys()].filter(k=>canonical(content(before.get(k)))!==canonical(content(after.get(k)))))
 const select=(s:TeamConfigurationComposition,ids:readonly string[])=>{const loads=new Set(ids);return s.skills.filter(i=>loads.has(i.loadId)||changed.has(skillAdoptionKey(i))).sort((a,b)=>skillAdoptionKey(a).localeCompare(skillAdoptionKey(b)))}
 return {before:select(current,removed),after:select(target,restored)}
}
export function readTeamPackageSkillVersions(value:unknown,current:TeamConfigurationComposition,target:TeamConfigurationComposition,removed:readonly string[],restored:readonly string[]):TeamPackageSkillVersions{
 const row=exact(value,['before','after','stateHash']),expected=teamPackageSkillItems(current,target,removed,restored)
 if(typeof row.stateHash!=='string'||!/^[a-f0-9]{64}$/.test(row.stateHash)||!expected.before.length&&!expected.after.length)throw bad()
 const read=(values:unknown,items:typeof current.skills,after:boolean)=>{
  if(!Array.isArray(values)||values.length!==items.length||values.length>50000)throw bad()
  const keys=new Map(items.map(i=>[skillAdoptionKey(i),i])),seen=new Set<string>(),roles=new Map('employees'in target?target.employees.map(e=>[e.roleId,e.definition]):[])
  return values.map(v=>{
   const r=exact(v,after?['loadId','itemInstanceId','version','ready','employees']:['loadId','itemInstanceId','version'])
   if(typeof r.loadId!=='string'||typeof r.itemInstanceId!=='string')throw bad()
   const key=skillAdoptionKey(r as SkillAdoptionItem),saved=keys.get(key);if(!saved||seen.has(key))throw bad();seen.add(key)
   const version=readSkillAdoptionVersion(r.version);if(saved.installationId!==version.installationId||saved.bundleHash!==version.bundleHash)throw bad()
   if(!after)return {loadId:r.loadId,itemInstanceId:r.itemInstanceId,version}
   if(typeof r.ready!=='boolean'||r.ready&&version.availability!=='enabled'||!Array.isArray(r.employees)||r.employees.length>10000)throw bad()
   const employees=r.employees.map(v=>{const e=exact(v,['id','name','version']);if(!resourceId(e.id)||!roles.has(e.id)||roles.get(e.id)!.name!==e.name||!Number.isSafeInteger(e.version)||Number(e.version)<1||Number(e.version)>2147483647)throw bad();return {id:e.id,name:e.name as string,version:e.version as number}}).sort((a,b)=>a.id.localeCompare(b.id))
   if(new Set(employees.map(e=>e.id)).size!==employees.length)throw bad()
   return {loadId:r.loadId,itemInstanceId:r.itemInstanceId,version,ready:r.ready,employees}
  }).sort((a,b)=>skillAdoptionKey(a).localeCompare(skillAdoptionKey(b)))
 }
 return {before:read(row.before,expected.before,false),after:read(row.after,expected.after,true) as TeamPackageSkillVersions['after'],stateHash:row.stateHash}
}
