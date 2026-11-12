import {storedApplicationProxyCredential} from './application-proxy-credentials.ts'
import {storedApplicationProgramPermission} from './application-program-permissions.ts'
import type {PoolClient} from 'pg'
import {WorkError,applicationKey,applicationSubjectKey,readApplicationConnection,readApplicationCredential,readApplicationBinding,readApplicationDefault,readApplicationMcpCatalog,applicationOperationGrants,type ApplicationDefinition} from '@teloa/contract'
import {applicationBindingUnavailable,assertApplicationGrantFacts} from './application-access.ts'
import {readRoleToolGrant} from './role-tool-grants.ts'
import {storedApplicationSelection} from './application-selections.ts'
import {applicationAdoptionHash} from './application-adoption-state.ts'
/** 批量版本预览只读授权元数据，不取密钥，也不向外部系统发出探测或业务请求。 */
export async function applicationReadinessFacts(db:PoolClient,owner:string,roleIds:readonly string[]){
 const raw=(await db.query(`with subjects as(select 'employee:'||id::text key from unnest($2::uuid[]) r(id)),
  bindings as(select b.* from teloa_application_bindings b join subjects s on b.subject_key=s.key where b.owner_id=$1),
  selected as(select * from teloa_application_selections where owner_id=$1 and role_id=any($2::uuid[])),
  connections as(select connection_id from bindings union select jsonb_array_elements_text(value->'connectionIds')::uuid from selected)
  select jsonb_build_object(
   'bindings',coalesce((select jsonb_agg(to_jsonb(b) order by b.id) from bindings b),'[]'::jsonb),
   'selections',coalesce((select jsonb_agg(to_jsonb(s) order by s.role_id) from selected s),'[]'::jsonb),
   'connections',coalesce((select jsonb_agg(to_jsonb(c) order by c.id) from teloa_application_connections c where c.owner_id=$1 and c.id in(select connection_id from connections)),'[]'::jsonb),
   'credentials',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'version',c.version,'credential',c.value->'credential') order by c.id) from teloa_application_credentials c where c.owner_id=$1 and c.id in(select (value->>'credentialId')::uuid from bindings)),'[]'::jsonb),
   'proxyCredentials',coalesce((select jsonb_agg(to_jsonb(c) order by c.connection_id) from teloa_application_proxy_credentials c where c.owner_id=$1 and c.connection_id in(select connection_id from connections)),'[]'::jsonb),
   'programPermissions',coalesce((select jsonb_agg(to_jsonb(p) order by p.connection_id) from teloa_application_program_permissions p where p.owner_id=$1 and p.connection_id in(select connection_id from connections)),'[]'::jsonb),
   'grants',coalesce((select jsonb_agg(to_jsonb(g) order by g.role_id) from(select distinct on(role_id) * from teloa_role_tool_grants where role_id=any($2::uuid[]) order by role_id,role_version desc) g),'[]'::jsonb),
   'defaults',coalesce((select jsonb_agg(d.value order by d.subject_key,d.application) from teloa_application_defaults d join subjects s on d.subject_key=s.key where d.owner_id=$1),'[]'::jsonb),
   'catalogs',coalesce((select jsonb_agg(c.value order by c.binding_id) from teloa_application_mcp_catalogs c where c.owner_id=$1 and c.binding_id in(select id from bindings)),'[]'::jsonb)
  ) facts`,[owner,[...new Set(roleIds)].sort()])).rows[0].facts
 const corrupt=()=>new WorkError('teloa/storage-corrupt','员工应用就绪记录不完整。')
 const connections=new Map(raw.connections.map((r:any)=>{const c=readApplicationConnection(r.value);if(c.id!==r.id||c.version!==r.version)throw corrupt();return [c.id,c] as const})),bindings=new Map(raw.bindings.map((r:any)=>{const b=readApplicationBinding(r.value);if(b.id!==r.id||b.version!==r.version||b.connectionId!==r.connection_id||applicationSubjectKey(b.subject)!==r.subject_key)throw corrupt();return [r.subject_key+':'+b.connectionId,b] as const})),credentials=new Map(raw.credentials.map((r:any)=>{const c=readApplicationCredential(r.credential);if(c.id!==r.id||c.version!==r.version)throw corrupt();return [c.id,c] as const})),selections=new Map(raw.selections.map((r:any)=>{const s=storedApplicationSelection(r);return [s.roleId,s] as const})),grants=new Map(raw.grants.map((r:any)=>{const g=readRoleToolGrant({...r,created_at:new Date(r.created_at)});return [g.roleId,g] as const})),defaults=raw.defaults.map(readApplicationDefault),catalogs=new Map(raw.catalogs.map((r:any)=>{const c=readApplicationMcpCatalog(r);return [c.bindingId,c] as const}))
 const proxyCredentials=new Map<string,ReturnType<typeof storedApplicationProxyCredential>['credential']>(raw.proxyCredentials.map((r:any)=>{const p=storedApplicationProxyCredential(r);return [p.credential.connectionId,p.credential]}))
 const programPermissions=new Map<string,ReturnType<typeof storedApplicationProgramPermission>>(raw.programPermissions.map((r:any)=>{const p=storedApplicationProgramPermission(r);return [p.connectionId,p]}))
 function ready(roleId:string,app:ApplicationDefinition,selection?:{connectionIds:readonly string[];defaultConnectionId:string|null}):boolean{
  const selected=selection??selections.get(roleId) as ReturnType<typeof storedApplicationSelection>|undefined
  const grant=grants.get(roleId) as ReturnType<typeof readRoleToolGrant>|undefined,key=applicationKey(app),definitionHash=applicationAdoptionHash(app)
  const permitted=applicationOperationGrants(grant?.state==='active'?grant.rules:[]).filter(g=>g.application===key&&(!selected||selected.connectionIds.includes(g.connectionId)))
  const preferred=selection?selection.defaultConnectionId:defaults.find((d:ReturnType<typeof readApplicationDefault>)=>d.subject.kind==='employee'&&d.subject.id===roleId&&d.application===key)?.connectionId
  const ids=preferred?[preferred]:[...new Set(permitted.map(g=>g.connectionId))]
  let found=false
  for(const id of ids){
   const c=connections.get(id) as ReturnType<typeof readApplicationConnection>|undefined
   const b=bindings.get('employee:'+roleId+':'+id) as ReturnType<typeof readApplicationBinding>|undefined
   const credential=b?.credentialId?credentials.get(b.credentialId) as ReturnType<typeof readApplicationCredential>|undefined:undefined
   const allowed=permitted.filter(g=>g.connectionId===id)
   if(!c||!b||!allowed.length||applicationAdoptionHash(c.definition)!==definitionHash||
    app.capabilities.kind==='mcp'&&app.capabilities.requiredTools.some(name=>!allowed.some(g=>g.operation===name)))continue
   try{
    assertApplicationGrantFacts(c,{kind:'employee',id:roleId},b,credential??null,allowed,
     catalogs.get(b.id) as ReturnType<typeof readApplicationMcpCatalog>|undefined??null,proxyCredentials.get(c.id),programPermissions.get(c.id))
   }catch(error){if(!applicationBindingUnavailable(error))throw error;continue}
   if(found)return false
   found=true
  }
  return found
 }
 return {digest:applicationAdoptionHash(raw),ready}
}
