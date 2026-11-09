import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {industryUpdateCanonical as canonical} from './industry-update-compare.ts'
import type {TeamConfigurationComparison,TeamConfigurationDifference} from './team-configuration-comparison.ts'
import type {TeamConfigurationApplications} from './team-configuration-applications.ts'

export type TeamConfigurationRestoreApplications={
 keys:string[];stateHash:string
 selections?:{roleId:string;version:number;before:string[];after:string[];ready:boolean}[]
 connections:{id:string;version:number}[]
 defaults:{roleId:string;application:string;before:string|null;after:string|null;ready:boolean}[]
 employees:{roleId:string;version:number;state:'active'|'paused'|'retired';pause:boolean}[]
}
const bad=()=>new WorkError('teloa/invalid-input','团队应用恢复计划不完整。')
const prefix='application-connections:'
const positive=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=2147483647
function exact(v:unknown,keys:string[],optional:string[]=[]){if(!isRecord(v)||Object.keys(v).some(key=>!keys.includes(key)&&!optional.includes(key))||keys.some(key=>!Object.hasOwn(v,key)))throw bad();return v}
export function applicationRestoreState(comparison:TeamConfigurationComparison):{current:TeamConfigurationApplications;target:TeamConfigurationApplications}{
 if(!('applications'in comparison.current)||!('applications'in comparison.target.snapshot))throw bad()
 return {current:comparison.current.applications,target:comparison.target.snapshot.applications}
}
/** 恢复连接选择不增删真实账号或权限；旧 HTTP 映射变化另由相应采用层处理。 */
export function supportsApplicationRestoration(comparison:TeamConfigurationComparison,difference:TeamConfigurationDifference):boolean{
 if(difference.layer!=='application-connections')return false
 const {current,target}=applicationRestoreState(comparison)
 if(difference.key.startsWith(prefix+'connection:')){
  const id=difference.key.slice((prefix+'connection:').length),a=current.connections.find(c=>c.id===id),b=target.connections.find(c=>c.id===id)
  return difference.action!=='replace'||!!a&&!!b&&canonical({...a,name:''})===canonical({...b,name:''})
 }
 const id=difference.key.slice((prefix+'employee:').length),a=current.employees.find(e=>e.roleId===id),b=target.employees.find(e=>e.roleId===id)
 return 'employees'in comparison.current&&comparison.current.employees.some(e=>e.roleId===id)&&'employees'in comparison.target.snapshot&&comparison.target.snapshot.employees.some(e=>e.roleId===id)&&canonical(a?.skillHttpMappings??[])===canonical(b?.skillHttpMappings??[])
}
export function applicationRestoreDefaults(comparison:TeamConfigurationComparison,keys:readonly string[]):Omit<TeamConfigurationRestoreApplications['defaults'][number],'ready'>[]{
 const {current,target}=applicationRestoreState(comparison),rows:ReturnType<typeof applicationRestoreDefaults>=[]
 for(const key of keys.filter(k=>k.startsWith(prefix+'employee:'))){
  const roleId=key.slice((prefix+'employee:').length),before=new Map((current.employees.find(e=>e.roleId===roleId)?.defaults??[]).map(d=>[d.application,d.connectionId])),after=new Map((target.employees.find(e=>e.roleId===roleId)?.defaults??[]).map(d=>[d.application,d.connectionId]))
  for(const application of [...new Set([...before.keys(),...after.keys()])].sort())if(before.get(application)!==after.get(application))rows.push({roleId,application,before:before.get(application)??null,after:after.get(application)??null})
 }
 return rows.sort((a,b)=>(a.roleId+':'+a.application).localeCompare(b.roleId+':'+b.application))
}
export function applicationRestoreRoles(comparison:TeamConfigurationComparison,keys:readonly string[]):{roleId:string;connectionChanged:boolean}[]{
 const {current}=applicationRestoreState(comparison),connections=new Set(keys.filter(k=>k.startsWith(prefix+'connection:')&&comparison.differences.find(d=>d.key===k)?.action==='replace').map(k=>k.slice((prefix+'connection:').length))),roles=new Map(keys.filter(k=>k.startsWith(prefix+'employee:')).map(k=>[k.slice((prefix+'employee:').length),false]))
 for(const role of current.employees)if(role.connections.some(id=>connections.has(id)))roles.set(role.roleId,true)
 return [...roles].map(([roleId,connectionChanged])=>({roleId,connectionChanged})).sort((a,b)=>a.roleId.localeCompare(b.roleId))
}
export function readTeamConfigurationRestoreApplications(value:unknown,comparison:TeamConfigurationComparison):TeamConfigurationRestoreApplications{
 const r=exact(value,['keys','stateHash','connections','defaults','employees'],['selections'])
 if(typeof r.stateHash!=='string'||!/^[a-f0-9]{64}$/.test(r.stateHash)||!Array.isArray(r.keys)||!r.keys.length||r.keys.length>100000||r.keys.some(k=>typeof k!=='string')||new Set(r.keys).size!==r.keys.length)throw bad()
 const keys=r.keys as string[],differences=new Map(comparison.differences.map(d=>[d.key,d]));for(const key of keys){const d=differences.get(key);if(!d||!supportsApplicationRestoration(comparison,d))throw bad()}
 const ids=keys.filter(k=>k.startsWith(prefix+'connection:')&&differences.get(k)?.action==='replace').map(k=>k.slice((prefix+'connection:').length)).sort()
 if(!Array.isArray(r.connections)||r.connections.length!==ids.length)throw bad()
 const connections=r.connections.map((v,i)=>{const row=exact(v,['id','version']);if(row.id!==ids[i]||!positive(row.version))throw bad();return {id:row.id as string,version:row.version}})
 const expected=applicationRestoreDefaults(comparison,keys)
 if(!Array.isArray(r.defaults)||r.defaults.length!==expected.length)throw bad()
 const defaults=r.defaults.map((v,i)=>{const row=exact(v,['roleId','application','before','after','ready']),{ready,...change}=row;if(typeof ready!=='boolean'||canonical(change)!==canonical(expected[i])||row.after===null&&!ready)throw bad();return {...expected[i]!,ready}})
 const roles=applicationRestoreRoles(comparison,keys)
 if(!Array.isArray(r.employees)||r.employees.length!==roles.length)throw bad()
 // 新的显示配置恢复无需暂停；历史已执行回执仍可保留当时的暂停事实。
 const employees=r.employees.map((v,i)=>{const row=exact(v,['roleId','version','state','pause']);if(row.roleId!==roles[i]!.roleId||!positive(row.version)||!['active','paused','retired'].includes(String(row.state))||typeof row.pause!=='boolean'||row.pause&&!(roles[i]!.connectionChanged&&row.state==='active'))throw bad();return row as TeamConfigurationRestoreApplications['employees'][number]})
 const wanted=applicationRestoreSelections(comparison,keys);let selections:TeamConfigurationRestoreApplications['selections']
 if(wanted.length){if(!Array.isArray(r.selections)||r.selections.length!==wanted.length)throw bad();selections=r.selections.map((v,i)=>{const row=exact(v,['roleId','version','before','after','ready']),{version,ready,...change}=row;if(typeof ready!=='boolean'||!Number.isSafeInteger(version)||Number(version)<0||Number(version)>2147483647||canonical(change)!==canonical(wanted[i])||!wanted[i]!.after.length&&!ready)throw bad();return {...wanted[i]!,version:Number(version),ready}})}else if(r.selections!==undefined)throw bad()
 return {keys,stateHash:r.stateHash,connections,defaults,employees,...selections?{selections}:{}}
}

export function applicationRestoreSelections(comparison:TeamConfigurationComparison,keys:readonly string[]):{roleId:string;before:string[];after:string[]}[]{
 const {current,target}=applicationRestoreState(comparison),before=new Map(current.employees.map(e=>[e.roleId,e.connections])),after=new Map(target.employees.map(e=>[e.roleId,e.connections]))
 return keys.filter(k=>k.startsWith(prefix+'employee:')).map(k=>k.slice((prefix+'employee:').length)).sort().flatMap(roleId=>{const a=before.get(roleId)??[],b=after.get(roleId)??[];return canonical(a)===canonical(b)?[]:[{roleId,before:a,after:b}]})
}
