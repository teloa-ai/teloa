import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {applicationId,applicationKey,readApplicationConnection,type ApplicationConnection} from './application-access.ts'
import {readApplicationSkillHttpMapping,type ApplicationSkillHttpMapping} from './application-skill-http.ts'
import type {TeamConfigurationEmployee} from './team-configuration.ts'

/** 使用选择属于配置；凭据引用、当前授权、启停及探测结果由调用时另行核验。 */
export type TeamConfigurationApplications={
 connections:Omit<ApplicationConnection,'version'|'state'|'authorizationVersion'>[]
 employees:{roleId:string;connections:string[];defaults:{application:string;connectionId:string}[];skillHttpMappings:Omit<ApplicationSkillHttpMapping,'subject'|'version'|'state'>[]}[]
}
const bad=()=>new WorkError('teloa/invalid-input','团队应用连接配置不完整。')
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0
function exact(value:unknown,keys:readonly string[]){if(!isRecord(value)||Object.keys(value).length!==keys.length||keys.some(key=>!Object.hasOwn(value,key)))throw bad();return value}
function rows(value:unknown,max=50000){if(!Array.isArray(value)||value.length>max)throw bad();return value as unknown[]}
function unique<T>(values:T[],key:(value:T)=>string){if(new Set(values.map(key)).size!==values.length)throw bad();return values.sort((a,b)=>compare(key(a),key(b)))}
function id(value:unknown){const normalized=applicationId(value);if(value!==normalized)throw bad();return normalized}
export function readTeamConfigurationApplications(value:unknown,employees:TeamConfigurationEmployee[]):TeamConfigurationApplications{
 const row=exact(value,['connections','employees']),roles=new Set(employees.map(employee=>employee.roleId))
 const connections=unique(rows(row.connections).map(value=>{
  const r=exact(value,['id','libraryEntryId','name','environment','baseUrl','network','definition',...['tls','proxy','oauth'].filter(key=>isRecord(value)&&Object.hasOwn(value,key))])
  id(r.id);id(r.libraryEntryId)
  const {version:_,state:__,authorizationVersion:___,...configuration}=readApplicationConnection({...r,version:1,state:'active'})
  return configuration
 }),connection=>connection.id),byId=new Map(connections.map(connection=>[connection.id,connection])),used=new Set<string>()
 const selections=unique(rows(row.employees,10000).map(value=>{
  const r=exact(value,['roleId','connections','defaults','skillHttpMappings']),roleId=id(r.roleId)
  if(!roles.has(roleId))throw bad()
  const selected=unique(rows(r.connections).map(value=>{const key=id(value);if(!byId.has(key))throw bad();used.add(key);return key}),value=>value)
  if(!selected.length)throw bad()
  function target(value:unknown,application:unknown){const connectionId=id(value);if(!selected.includes(connectionId)||applicationKey(byId.get(connectionId)!.definition)!==application)throw bad();return connectionId}
  const defaults=unique(rows(r.defaults).map(value=>{const d=exact(value,['application','connectionId']);return {application:d.application as string,connectionId:target(d.connectionId,d.application)}}),d=>d.application)
  const skillHttpMappings=unique(rows(r.skillHttpMappings).map(value=>{
   const m=exact(value,['id','skill','installationId','bundleHash','declarationHash','origin','connectionId','application'])
   id(m.id);id(m.installationId);target(m.connectionId,m.application)
   const {subject:_,version:__,state:___,...configuration}=readApplicationSkillHttpMapping({...m,subject:{kind:'employee',id:roleId},version:1,state:'active'})
   return configuration
  }),mapping=>mapping.skill+':'+mapping.origin)
  unique([...skillHttpMappings],mapping=>mapping.id)
  return {roleId,connections:selected,defaults,skillHttpMappings}
 }),employee=>employee.roleId)
 unique(selections.flatMap(employee=>employee.skillHttpMappings),mapping=>mapping.id)
 if(used.size!==connections.length)throw bad()
 return {connections,employees:selections}
}
