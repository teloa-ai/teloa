import {storedApplicationSelection} from './application-selections.ts'
import type {PoolClient} from 'pg'
import {WorkError,applicationSubjectKey,readApplicationConnection,readApplicationDefault,readApplicationSkillHttpMapping,type TeamConfigurationApplications} from '@teloa/contract'

const corrupt=()=>new WorkError('teloa/storage-corrupt','团队应用配置与实际连接选择不一致。')
/** 追加到知识组合的 CTE，同一 MVCC 读取所有配置。凭据表与授权表不参与查询。 */
export const teamConfigurationApplicationsSql=`,team_application_roles as (
 select id from teloa_roles where owner_id=$1 and definition->>'kind'='employee' and definition->'scopes' ? $2
),team_application_selections as (
 select s.* from team_application_roles r join teloa_application_selections s on s.owner_id=$1 and s.role_id=r.id
),team_application_bindings as (
 select r.id role_id,b.connection_id,
  (b.value->>'id'=b.id::text and b.value->>'version'=b.version::text and b.value->>'connectionId'=b.connection_id::text and b.value->'subject'=jsonb_build_object('kind','employee','id',r.id)) valid
 from team_application_roles r join teloa_application_bindings b on b.owner_id=$1 and b.subject_key='employee:'||r.id::text
),team_application_defaults as (
 select r.id role_id,d.application,d.value from team_application_roles r join teloa_application_defaults d on d.owner_id=$1 and d.subject_key='employee:'||r.id::text
),team_application_mappings as (
 select r.id role_id,m.id,m.skill,m.origin,m.connection_id,m.value from team_application_roles r join teloa_application_skill_http_mappings m on m.owner_id=$1 and m.subject_key='employee:'||r.id::text
),team_application_links as (
 select connection_id::text connection_id from team_application_bindings b where not exists(select 1 from team_application_selections s where s.role_id=b.role_id) union select jsonb_array_elements_text(value->'connectionIds') from team_application_selections union select value->>'connectionId' from team_application_defaults union select connection_id::text from team_application_mappings
)
`
export const teamConfigurationApplicationsProjection=`jsonb_build_object(
 'connections',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'version',c.version,'value',c.value)) from teloa_application_connections c join team_application_links l on l.connection_id=c.id::text where c.owner_id=$1),'[]'::jsonb),
 'selections',coalesce((select jsonb_agg(to_jsonb(s)) from team_application_selections s),'[]'::jsonb),
 'bindings',coalesce((select jsonb_agg(to_jsonb(b)) from team_application_bindings b),'[]'::jsonb),
 'defaults',coalesce((select jsonb_agg(to_jsonb(d)) from team_application_defaults d),'[]'::jsonb),
 'mappings',coalesce((select jsonb_agg(to_jsonb(m)) from team_application_mappings m),'[]'::jsonb))`

export function readTeamConfigurationApplicationsProjection(value:Record<string,any>):TeamConfigurationApplications{
 try{
  const connections=value.connections.map((row:Record<string,any>)=>{
   const parsed=readApplicationConnection(row.value)
   if(parsed.id!==row.id||parsed.version!==row.version)throw corrupt()
   const {version:_,state:__,authorizationVersion:___,...configuration}=parsed;return configuration
  }),employees=new Map<string,TeamConfigurationApplications['employees'][number]>()
  function employee(id:string){let row=employees.get(id);if(!row){row={roleId:id,connections:[],defaults:[],skillHttpMappings:[]};employees.set(id,row)}return row}
  const selections=new Map((value.selections??[]).map((row:Record<string,any>)=>{const s=storedApplicationSelection(row);return [s.roleId,s]}))
  for(const row of value.bindings){if(row.valid!==true)throw corrupt();if(!selections.has(row.role_id))employee(row.role_id).connections.push(row.connection_id)}
  for(const raw of value.selections??[]){const s=storedApplicationSelection(raw);if(s.connectionIds.length)employee(s.roleId).connections.push(...s.connectionIds)}
  for(const row of value.defaults){
   const parsed=readApplicationDefault(row.value)
   if(applicationSubjectKey(parsed.subject)!=='employee:'+row.role_id||parsed.application!==row.application)throw corrupt()
   const selected=employee(row.role_id);selected.connections.push(parsed.connectionId);selected.defaults.push({application:parsed.application,connectionId:parsed.connectionId})
  }
  for(const row of value.mappings){
   const parsed=readApplicationSkillHttpMapping(row.value)
   if(applicationSubjectKey(parsed.subject)!=='employee:'+row.role_id||parsed.id!==row.id||parsed.skill!==row.skill||parsed.origin!==row.origin||parsed.connectionId!==row.connection_id)throw corrupt()
   const {subject:_,version:__,state:___,...configuration}=parsed,selected=employee(row.role_id)
   selected.connections.push(parsed.connectionId);selected.skillHttpMappings.push(configuration)
  }
  for(const row of employees.values()){row.connections=[...new Set(row.connections)];const selected=selections.get(row.roleId) as ReturnType<typeof storedApplicationSelection>|undefined;if(selected&&row.connections.some(id=>!selected.connectionIds.includes(id)))throw corrupt()}
  return {connections,employees:[...employees.values()]}
 }catch{throw corrupt()}
}

/** 共享连接改动只影响真实员工使用方；本人和服务身份不按名称推测业务归属。 */
export async function applicationConfigurationRoleIds(db:PoolClient,owner:string,connectionId:string):Promise<string[]>{
 if(!(await db.query("select to_regclass('teloa_roles') present")).rows[0]?.present)return []
 const rows=(await db.query(`select distinct r.id from teloa_roles r where r.owner_id=$1 and r.definition->>'kind'='employee' and (
  exists(select 1 from teloa_application_selections s where s.owner_id=r.owner_id and s.role_id=r.id and s.value->'connectionIds' ? $2::text)
  or exists(select 1 from teloa_application_bindings b where b.owner_id=r.owner_id and b.subject_key='employee:'||r.id::text and b.connection_id=$2::uuid)
  or exists(select 1 from teloa_application_defaults d where d.owner_id=r.owner_id and d.subject_key='employee:'||r.id::text and d.value->>'connectionId'=$2::text)
  or exists(select 1 from teloa_application_skill_http_mappings m where m.owner_id=r.owner_id and m.subject_key='employee:'||r.id::text and m.connection_id=$2::uuid)) order by r.id`,[owner,connectionId])).rows
 return rows.map(row=>row.id)
}
