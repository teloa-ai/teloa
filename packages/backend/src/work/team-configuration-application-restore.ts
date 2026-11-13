import {applicationProxyCredentialFacts} from './application-proxy-credentials.ts'
import {applicationProgramPermissionFacts} from './application-program-permissions.ts'
import {applicationSelections,applyApplicationSelections} from './application-selections.ts'
import type {PoolClient} from 'pg'
import {WorkError,applicationRestoreSelections,applicationRestoreDefaults,applicationRestoreRoles,applicationRestoreState,supportsApplicationRestoration,readTeamConfigurationRestoreApplications,readApplicationConnection,readApplicationDefault,readApplicationCredential,readApplicationBinding,readApplicationMcpCatalog,readMarketLibraryEntry,applicationOperationGrants,applicationSubjectKey,type TeamConfigurationComparison,type TeamConfigurationRestoreApplications,type TeamConfigurationRestoreBlocker,type ApplicationConnection} from '@teloa/contract'
import {readMarketApplicationResource,type MarketContentStore} from '../market/content-store.ts'
import {readStoredRole} from './roles.ts'
import {applicationConnectionAuthorizationVersion} from '@teloa/contract'
import {readRoleToolGrant} from './role-tool-grants.ts'
import {assertApplicationGrantFacts} from './application-access.ts'
import {advanceApplicationDefaultVersions} from './application-defaults.ts'
import {teamConfigurationHash as hash} from './team-configuration-composition.ts'
import {assertTeamConfigurationChangeScopes,type TeamConfigurationActor,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'

const prefix='application-connections:',same=(a:unknown,b:unknown)=>hash(a)===hash(b)
const corrupt=()=>new WorkError('teloa/storage-corrupt','应用恢复记录与固定连接不一致。')
export type PreparedTeamApplicationRestoration={preview:TeamConfigurationRestoreApplications;blockers:TeamConfigurationRestoreBlocker[]}
/** 只恢复配置；绑定、密钥、许可、MCP 目录及当前启停状态均沿用当前记录。 */
export class TeamApplicationConfigurationRestore{
 readonly market:Pick<MarketContentStore,'getInTransaction'>
 private readonly prepared=new WeakMap<object,{db:PoolClient;tx:string;owner:string;hash:string;writable:boolean;connections:ApplicationConnection[];selections:Awaited<ReturnType<typeof applicationSelections>>;defaults:{roleId:string;application:string;connectionId:string|null;version:number}[]}>()
 constructor(market:Pick<MarketContentStore,'getInTransaction'>){this.market=market}
 async prepareInTransaction(db:PoolClient,actor:TeamConfigurationActor,comparison:TeamConfigurationComparison,lock=false,outer?:TeamConfigurationChangeSet):Promise<PreparedTeamApplicationRestoration|undefined>{
  const differences=comparison.differences.filter(d=>supportsApplicationRestoration(comparison,d));if(!differences.length)return
  if(actor.ownerId!==comparison.ownerId||!actor.scopeIds.includes(comparison.scope))throw new WorkError('teloa/forbidden','只能恢复当前业务的应用配置。')
  if(lock){if(!outer)throw new WorkError('teloa/forbidden','应用恢复必须属于配置事务。');await assertTeamConfigurationChangeScopes(db,actor.ownerId,[comparison.scope],outer);await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['applications:'+actor.ownerId])}
  const keys=differences.map(d=>d.key).sort(),{current,target}=applicationRestoreState(comparison),roleEffects=applicationRestoreRoles(comparison,keys),ids=roleEffects.map(r=>r.roleId),defaults=applicationRestoreDefaults(comparison,keys)
  const renamed=keys.filter(k=>k.startsWith(prefix+'connection:')&&comparison.differences.find(d=>d.key===k)?.action==='replace').map(k=>k.slice((prefix+'connection:').length)).sort(),selectionChanges=applicationRestoreSelections(comparison,keys),needed=[...new Set([...keys.filter(k=>k.startsWith(prefix+'connection:')).map(k=>k.slice((prefix+'connection:').length)),...selectionChanges.flatMap(s=>[...s.before,...s.after]),...defaults.flatMap(d=>[d.before,d.after].filter((id):id is string=>!!id))])].sort()
  const roleRows=(await db.query('select * from teloa_roles where owner_id=$1 and id=any($2::uuid[]) order by id'+(lock?' for update':''),[actor.ownerId,ids])).rows
  const roles=roleRows.map(readStoredRole),byRole=new Map(roles.map(r=>[r.id,r]))
  const detached=new Set(roleRows.filter(row=>row.configuration_detached===true).map(row=>row.id))
  const attaching=new Set(comparison.differences.filter(d=>d.layer==='employee-definitions'&&d.action==='add').map(d=>d.key.slice('employee-definitions:'.length)))
  const rows=(await db.query('select * from teloa_application_connections where owner_id=$1 and id=any($2::uuid[]) order by id'+(lock?' for update':''),[actor.ownerId,needed])).rows,connections=new Map(rows.map(row=>{const c=readApplicationConnection(row.value);if(c.id!==row.id||c.version!==row.version)throw corrupt();return [c.id,c] as const}))
  const defaultRows=(await db.query('select * from teloa_application_defaults where owner_id=$1 and subject_key=any($2::text[]) order by subject_key,application',[actor.ownerId,ids.map(id=>'employee:'+id)])).rows,byDefault=new Map(defaultRows.map(row=>{const d=readApplicationDefault(row.value);if(d.subject.kind!=='employee'||row.subject_key!=='employee:'+d.subject.id||row.application!==d.application)throw corrupt();return [d.subject.id+':'+d.application,d] as const}))
  const grants=(await db.query('select distinct on(role_id) * from teloa_role_tool_grants where role_id=any($1::uuid[]) order by role_id,role_version desc',[ids])).rows,byGrant=new Map(grants.map(row=>[row.role_id,readRoleToolGrant(row)]))
  const bindings=(await db.query('select * from teloa_application_bindings where owner_id=$1 and (subject_key=any($2::text[]) or connection_id=any($3::uuid[])) order by id',[actor.ownerId,ids.map(id=>'employee:'+id),renamed])).rows
  const byBinding=new Map(bindings.map(row=>{const b=readApplicationBinding(row.value);if(b.id!==row.id||b.version!==row.version||b.connectionId!==row.connection_id||applicationSubjectKey(b.subject)!==row.subject_key)throw corrupt();return [row.subject_key+':'+b.connectionId,b] as const}))
  const credentials=(await db.query(`select k.id,k.version,k.value->'credential' credential from teloa_application_credentials k where k.owner_id=$1 and k.id in(select (b.value->>'credentialId')::uuid from teloa_application_bindings b where b.owner_id=$1 and b.subject_key=any($2::text[])) order by k.id`,[actor.ownerId,ids.map(id=>'employee:'+id)])).rows.map(row=>{const c=readApplicationCredential(row.credential);if(c.id!==row.id||c.version!==row.version)throw corrupt();return c})
  const counters=(await db.query('select * from teloa_application_default_versions where owner_id=$1 and subject_key=any($2::text[]) order by subject_key,application',[actor.ownerId,ids.map(id=>'employee:'+id)])).rows
  const catalogs=(await db.query('select binding_id,value from teloa_application_mcp_catalogs where owner_id=$1 and binding_id=any($2::uuid[]) order by binding_id',[actor.ownerId,bindings.map(b=>b.id)])).rows.map(row=>{const c=readApplicationMcpCatalog(row.value);if(c.bindingId!==row.binding_id)throw corrupt();return c}),byCredential=new Map(credentials.map(c=>[c.id,c])),byCatalog=new Map(catalogs.map(c=>[c.bindingId,c]))
  const outside=(await db.query(`select subject_key,connection_id from teloa_application_bindings where owner_id=$1 and connection_id=any($2::uuid[])
   union select subject_key,(value->>'connectionId')::uuid from teloa_application_defaults where owner_id=$1 and value->>'connectionId'=any($2::text[])
   union select 'employee:'||s.role_id::text,p.connection_id::uuid from teloa_application_selections s cross join lateral jsonb_array_elements_text(s.value->'connectionIds') p(connection_id) where s.owner_id=$1 and s.value->'connectionIds' ?| $2::text[] and p.connection_id=any($2::text[])
   order by subject_key,connection_id`,[actor.ownerId,renamed])).rows.filter(r=>!ids.includes(String(r.subject_key).replace(/^employee:/,''))||!String(r.subject_key).startsWith('employee:'))
  const selectionRows=await applicationSelections(db,actor.ownerId,ids),selectionsByRole=new Map(selectionRows.map(s=>[s.roleId,s]))
  const selectionPlans=selectionChanges.map(change=>{
   const live=selectionsByRole.get(change.roleId)!
   if(!attaching.has(change.roleId)&&!same(live.connectionIds,change.before))throw new WorkError('teloa/version-conflict','员工应用选择已变化，请重新核对。')
   return {...live,connectionIds:change.after}
  })
  const blockers:TeamConfigurationRestoreBlocker[]=[],block=(key:string,code:TeamConfigurationRestoreBlocker['code'])=>{if(!blockers.some(b=>b.key===key&&b.code===code))blockers.push({layer:'application-connections',key,code})}
  for(const row of outside)block(prefix+'connection:'+row.connection_id,'application-shared-connection')
  const contentCache=new Map<string,Awaited<ReturnType<MarketContentStore['getInTransaction']>>>(),entries=new Map((await db.query('select id,entry from teloa_market_library_entries where owner_id=$1 and id=any($2::uuid[])',[actor.ownerId,[...connections.values()].map(c=>c.libraryEntryId)])).rows.map(row=>[row.id,readMarketLibraryEntry(row.entry)]))
  for(const id of needed){
   const c=connections.get(id),expected=current.connections.find(c=>c.id===id),wanted=target.connections.find(c=>c.id===id)
   if(!c||!expected&&!wanted)throw corrupt();const {version:_,state:__,authorizationVersion:___,...configuration}=c
   if(!same(configuration,expected??wanted))throw new WorkError('teloa/version-conflict','应用连接已变化，请重新核对。')
   const entry=entries.get(c.libraryEntryId);if(!entry||entry.id!==c.libraryEntryId||entry.kind!=='application')throw corrupt()
   let content=contentCache.get(entry.source.contentId);if(!content){content=await this.market.getInTransaction(db,{ownerId:actor.ownerId,kind:'human'},{contentId:entry.source.contentId},true);contentCache.set(content.id,content)}
   if(content.hash!==entry.source.contentHash||!same(readMarketApplicationResource(content,entry.source.resourceId),c.definition))throw corrupt()
   if(c.version>=2147483647&&renamed.includes(id))block(prefix+'connection:'+id,'application-unavailable')
  }
  for(const effect of roleEffects){
   const role=byRole.get(effect.roleId),affected=keys.filter(key=>key===prefix+'employee:'+effect.roleId||key.startsWith(prefix+'connection:')&&current.employees.find(e=>e.roleId===effect.roleId)?.connections.includes(key.slice((prefix+'connection:').length)))
   if(!role)throw corrupt()
   if(role.state==='retired'&&!(attaching.has(role.id)&&detached.has(role.id))||role.kind!=='employee'||role.scopes.length!==1||role.scopes[0]!==comparison.scope){for(const key of affected)block(key,'application-unavailable');continue}
  }
  const proxyCredentials=await applicationProxyCredentialFacts(db,actor.ownerId,connections.values(),lock)
  const programPermissions=await applicationProgramPermissionFacts(db,actor.ownerId,connections.values(),lock)
  const ready=(roleId:string,connectionId:string)=>{
   const c=connections.get(connectionId)!,binding=byBinding.get('employee:'+roleId+':'+connectionId),credential=binding?.credentialId?byCredential.get(binding.credentialId)??null:null,grant=byGrant.get(roleId),allowed=applicationOperationGrants(grant?.state==='active'?grant.rules:[]).filter(g=>g.connectionId===connectionId)
   try{assertApplicationGrantFacts({...c,version:c.version+(renamed.includes(c.id)?1:0),authorizationVersion:applicationConnectionAuthorizationVersion(c)},{kind:'employee',id:roleId},binding,credential,allowed,binding?byCatalog.get(binding.id)??null:null,proxyCredentials.get(c.id),programPermissions.get(c.id));return true}catch(error){if(!(error instanceof WorkError)||!['teloa/dependency-unavailable','teloa/forbidden','teloa/unavailable','teloa/invalid-input'].includes(error.code))throw error;return false}
  }
  const selectionPreviews=selectionChanges.map(change=>{
   const {version}=selectionsByRole.get(change.roleId)!
   if(version>=2147483647)block(prefix+'employee:'+change.roleId,'application-unavailable')
   return {...change,version,ready:change.after.every(id=>ready(change.roleId,id))}
  })
  const defaultPlans:NonNullable<ReturnType<typeof this.prepared.get>>['defaults']=[],readiness:TeamConfigurationRestoreApplications['defaults']=[]
  for(const d of defaults){
   const before=byDefault.get(d.roleId+':'+d.application)
   if(!attaching.has(d.roleId)&&(before?.connectionId??null)!==d.before)throw new WorkError('teloa/version-conflict','默认连接已变化，请重新核对。')
   readiness.push({...d,ready:d.after===null||ready(d.roleId,d.after)})
   if((before?.version??0)>=2147483647||counters.some(c=>c.subject_key==='employee:'+d.roleId&&c.application===d.application&&c.version>=2147483647))block(prefix+'employee:'+d.roleId,'application-unavailable')
   defaultPlans.push({roleId:d.roleId,application:d.application,connectionId:d.after,version:before?.version??0})
  }
  const preview=readTeamConfigurationRestoreApplications({keys,stateHash:hash({rows,roles,defaultRows,counters,bindings,credentials,grants,catalogs,outside,selectionRows,...(proxyCredentials.size?{proxyCredentials:[...proxyCredentials]}:{}),...(programPermissions.size?{programPermissions:[...programPermissions]}:{})}),connections:renamed.map(id=>({id,version:connections.get(id)!.version})),defaults:readiness,...selectionPreviews.length?{selections:selectionPreviews}:{},employees:roleEffects.map(e=>{const r=byRole.get(e.roleId)!;return {roleId:r.id,version:r.version,state:r.state,pause:false}})},comparison)
  const value={preview,blockers},tx=String((await db.query('select txid_current()::text id')).rows[0].id)
  this.prepared.set(value,{db,tx,owner:actor.ownerId,hash:hash(value),writable:lock&&!!outer,connections:renamed.map(id=>({...connections.get(id)!,name:target.connections.find(c=>c.id===id)!.name})),defaults:defaultPlans,selections:selectionPlans});return value
 }
 async applyInTransaction(db:PoolClient,owner:string,value:PreparedTeamApplicationRestoration):Promise<void>{
  const saved=this.prepared.get(value),tx=String((await db.query('select txid_current()::text id')).rows[0].id)
  if(!saved||!saved.writable||saved.db!==db||saved.owner!==owner||saved.tx!==tx||saved.hash!==hash(value)||value.blockers.length)throw new WorkError('teloa/forbidden','应用恢复准备结果已失效。');this.prepared.delete(value)
  if(saved.connections.length){const inputs=saved.connections.map(c=>({id:c.id,version:c.version,value:{...c,version:c.version+1,authorizationVersion:applicationConnectionAuthorizationVersion(c)}})),result=await db.query(`update teloa_application_connections c set version=c.version+1,value=i.value from jsonb_to_recordset($2::jsonb) i(id uuid,version integer,value jsonb) where c.owner_id=$1 and c.id=i.id and c.version=i.version returning c.id`,[owner,JSON.stringify(inputs)]);if(result.rowCount!==inputs.length)throw new WorkError('teloa/version-conflict','应用连接已变化。')}
  await applyApplicationSelections(db,owner,saved.selections)
  if(saved.defaults.length){
   const versions=await advanceApplicationDefaultVersions(db,owner,saved.defaults.map(d=>({subject:'employee:'+d.roleId,application:d.application,current:d.version}))),byKey=new Map(versions.map(v=>[v.subject+':'+v.application,v.version]))
   const rows=saved.defaults.map(d=>({subject:'employee:'+d.roleId,application:d.application,connectionId:d.connectionId,value:{subject:{kind:'employee',id:d.roleId},application:d.application,connectionId:d.connectionId,version:byKey.get('employee:'+d.roleId+':'+d.application)}}))
   await db.query(`delete from teloa_application_defaults d using jsonb_to_recordset($2::jsonb) i(subject text,application text,"connectionId" uuid) where d.owner_id=$1 and d.subject_key=i.subject and d.application=i.application and i."connectionId" is null`,[owner,JSON.stringify(rows)])
   await db.query(`insert into teloa_application_defaults(owner_id,subject_key,application,value) select $1,subject,application,value from jsonb_to_recordset($2::jsonb) i(subject text,application text,"connectionId" uuid,value jsonb) where "connectionId" is not null on conflict(owner_id,subject_key,application) do update set value=excluded.value`,[owner,JSON.stringify(rows)])
  }
 }
}
