import type {PoolClient} from 'pg'
import {applicationAdoptionHash} from './application-adoption-state.ts'

/** 未就绪也是需要确认的状态。按应用批量固定元数据，不读取密钥材料或探测外部服务。 */
export async function readApplicationPreparationFacts(db:PoolClient,owner:string,wanted:ReadonlyMap<string,readonly string[]>):Promise<Map<string,{fingerprint:string;facts:unknown}>>{
 if(!wanted.size)return new Map()
 const input=[...wanted].sort(([a],[b])=>a.localeCompare(b)).map(([application,subjects])=>({application,subjects:[...new Set(subjects)].sort()}))
 const rows=(await db.query(`with input as(select * from jsonb_to_recordset($2::jsonb) w(application text,subjects jsonb)),
 wanted as(select i.*,array(select substring(s from 10)::uuid from jsonb_array_elements_text(i.subjects) s where left(s,9)='employee:') role_ids from input i),
 connections as(select w.application,c.* from wanted w join teloa_application_connections c on c.owner_id=$1
  and (c.value->'definition'->'identity'->>'namespace')||'/'||(c.value->'definition'->'identity'->>'name')=w.application),
 bindings as(select c.application,b.* from connections c join wanted w on w.application=c.application
  join teloa_application_bindings b on b.owner_id=c.owner_id and b.connection_id=c.id and w.subjects ? b.subject_key)
 select w.application,jsonb_build_object(
  'subjects',w.subjects,
  'connections',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'version',c.version,'value',c.value) order by c.id) from connections c where c.application=w.application),'[]'::jsonb),
  'bindings',coalesce((select jsonb_agg(jsonb_build_object('id',b.id,'version',b.version,'connection_id',b.connection_id,'subject_key',b.subject_key,'value',b.value) order by b.id) from bindings b where b.application=w.application),'[]'::jsonb),
  'credentials',coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'version',k.version,'credential',k.value->'credential') order by k.id) from teloa_application_credentials k join connections c on c.owner_id=k.owner_id and c.id=k.connection_id where c.application=w.application),'[]'::jsonb),
  'programPermissions',coalesce((select jsonb_agg(jsonb_build_object('connection_id',p.connection_id,'version',p.version,'value',p.value) order by p.connection_id) from teloa_application_program_permissions p join connections c on c.owner_id=p.owner_id and c.id=p.connection_id where c.application=w.application),'[]'::jsonb),
  'proxyCredentials',coalesce((select jsonb_agg(p.value->'credential' order by p.connection_id) from teloa_application_proxy_credentials p join connections c on c.owner_id=p.owner_id and c.id=p.connection_id where c.application=w.application),'[]'::jsonb),
  'catalogs',coalesce((select jsonb_agg(m.value order by m.binding_id) from teloa_application_mcp_catalogs m join bindings b on b.owner_id=m.owner_id and b.id=m.binding_id where b.application=w.application),'[]'::jsonb),
  'selections',coalesce((select jsonb_agg(s.value order by s.role_id) from teloa_application_selections s where s.owner_id=$1 and s.role_id=any(w.role_ids)),'[]'::jsonb),
  'defaults',coalesce((select jsonb_agg(jsonb_build_object('subject',d.subject_key,'version',d.version,'value',v.value) order by d.subject_key) from teloa_application_default_versions d left join teloa_application_defaults v on v.owner_id=d.owner_id and v.subject_key=d.subject_key and v.application=d.application where d.owner_id=$1 and d.application=w.application and w.subjects ? d.subject_key),'[]'::jsonb),
  'ownerPermissions',(select jsonb_build_object('version',p.version,'grants',p.value) from teloa_application_owner_permissions p where p.owner_id=$1 and w.subjects ? 'owner'),
  'employeePermissions',coalesce((select jsonb_agg(to_jsonb(g) order by g.role_id) from(select distinct on(role_id) role_id,base_version,role_version,state,rules,request_spec,created_at from teloa_role_tool_grants where role_id=any(w.role_ids) order by role_id,role_version desc) g),'[]'::jsonb)
 ) facts from wanted w order by w.application`,[owner,JSON.stringify(input)])).rows
 return new Map(rows.map(row=>[row.application,{fingerprint:applicationAdoptionHash(row.facts),facts:row.facts}]))
}
export async function applicationPreparationFingerprints(db:PoolClient,owner:string,wanted:ReadonlyMap<string,readonly string[]>):Promise<Map<string,string>>{
 return new Map([...(await readApplicationPreparationFacts(db,owner,wanted))].map(([key,value])=>[key,value.fingerprint]))
}
