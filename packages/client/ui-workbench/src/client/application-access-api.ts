import {applicationCallToolName,applicationGrantRule,applicationOperationGrants,readApplicationAccessView,readApplicationConnection,readApplicationCredential,readApplicationBinding,readApplicationMcpCatalog,readMarketLibraryPage,type ApplicationAccessView,type ApplicationOperationGrant,type ApplicationSubject,type MarketLibraryEntry} from '@teloa/contract'
import type {RoleToolGrantApi} from './role-tool-grant-api.js'
import type {createRoleApi} from './role-api.js'
import {applicationFields,readApplicationSkillHttpSource,readApplicationSkillHttpMapping} from '@teloa/contract'

export function createApplicationAccessApi(call:(endpoint:string,input:unknown)=>Promise<unknown>,roles:ReturnType<typeof createRoleApi>,grants:RoleToolGrantApi,newId=()=>crypto.randomUUID()){
 type Snapshot={value?:ApplicationAccessView;installed?:MarketLibraryEntry[];roles?:Awaited<ReturnType<typeof roles.list>>;loading:boolean;saving:boolean;error?:unknown;pending:boolean;lastChange?:{endpoint:string;value:unknown}}
 let state:Snapshot={loading:false,saving:false,pending:false},inflight:Promise<void>|undefined,pending:{endpoint:string;input:Record<string,unknown>}|undefined,permissionPending=false
 const listeners=new Set<()=>void>(),emit=()=>{for(const listener of listeners)listener()}
 const installed=async()=>{const rows:MarketLibraryEntry[]=[],seen=new Set<string>();let cursor:string|undefined,total:number|undefined
  do{const page=readMarketLibraryPage(await call('market-library/list',{kind:'application',limit:100,...(cursor?{cursor}:{})}));if(total!==undefined&&total!==page.total)throw Error('应用安装目录在读取期间变化，请刷新。');total=page.total;rows.push(...page.items);if(page.nextCursor&&seen.has(page.nextCursor))throw Error('应用安装分页重复。');cursor=page.nextCursor??undefined;if(cursor)seen.add(cursor)}while(cursor)
  if(rows.length!==total||new Set(rows.map(row=>row.id)).size!==rows.length)throw Error('应用安装目录不完整。');return rows
 }
 const refresh=(force=false):Promise<void>=>{if(inflight)return inflight;if(!force&&state.value&&!state.error)return Promise.resolve();state={...state,loading:true,error:undefined};emit();inflight=Promise.all([call('applications/list',{}).then(readApplicationAccessView),installed(),roles.list()]).then(([value,installed,roles])=>{state={...state,value,installed,roles,loading:false,error:undefined};emit()}).catch(error=>{state={...state,loading:false,error};emit();throw error}).finally(()=>{inflight=undefined});return inflight}
 const send=async()=>{if(!pending||state.saving)throw Error('没有待核对的应用配置，或正在保存。');state={...state,saving:true,error:undefined,pending:true};emit()
  try{const endpoint=pending.endpoint,raw=await call(endpoint,pending.input),result=endpoint==='applications/connection'?readApplicationConnection(raw):endpoint==='applications/credential'?readApplicationCredential(raw):endpoint==='applications/binding'?readApplicationBinding(raw):endpoint==='applications/discover'?readApplicationMcpCatalog(raw):raw;pending=undefined;state={...state,pending:false,lastChange:{endpoint,value:result}};emit();await refresh(true);state={...state,saving:false};emit();return result}
  catch(error){if(error&&typeof error==='object'&&'rejected'in error&&error.rejected===true&&'code'in error&&['teloa/invalid-input','teloa/forbidden','teloa/version-conflict','teloa/conflict','teloa/dependency-unavailable','teloa/unavailable'].includes(String(error.code)))pending=undefined;state={...state,saving:false,pending:!!pending,error};emit();throw error}
 }
 const retryPermissions=async()=>{if(state.saving||!permissionPending)throw Error('没有待核对的员工应用授权。');state={...state,saving:true};emit();try{const result=await grants.recover();permissionPending=false;state={...state,pending:false,lastChange:{endpoint:'role-tools/change',value:result}};await refresh(true);return result}catch(error){permissionPending=!!grants.pending();state={...state,pending:permissionPending,error};throw error}finally{state={...state,saving:false};emit()}}
 return {subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>listeners.delete(listener)},getSnapshot:()=>state,refresh,
  /** 凭据仅在内存中等候回执，不写 localStorage、草稿或错误日志。 */
  async change(endpoint:string,input:Record<string,unknown>){if(pending||permissionPending||state.saving)throw Error('请先核对上一条应用配置请求。');pending={endpoint,input:{...input,requestId:newId()}};return send()},retry:()=>permissionPending?retryPermissions():send(),
  discard(){if(state.saving)return;pending=undefined;if(permissionPending)grants.discard();permissionPending=false;state={...state,pending:false,error:undefined};emit()},
  rolePermissions:(id:string)=>grants.get(id),
  async describeSkillHttp(skill:string,subject:ApplicationSubject){const row=applicationFields(await call('applications/skill-http/describe',{skill,subject}),['source','mappings']);if(!Array.isArray(row.mappings))throw Error('旧技能关联信息不完整。');return {source:row.source===null?null:readApplicationSkillHttpSource(row.source),mappings:row.mappings.map(readApplicationSkillHttpMapping)}},
  async permissions(subject:ApplicationSubject,connectionId:string,selected:ApplicationOperationGrant[],baseline:{roleVersion:number;grant:Awaited<ReturnType<RoleToolGrantApi['get']>>['grant']}|undefined,ownerPermissionVersion?:number){
   if(!state.value||state.saving||pending||permissionPending)throw Error('请先读取并核对当前配置。')
   if(subject.kind==='owner'){pending={endpoint:'applications/permissions',input:{requestId:newId(),expectedVersion:ownerPermissionVersion??state.value.ownerPermissionVersion,grants:[...state.value.ownerPermissions.filter(row=>row.connectionId!==connectionId),...selected]}};return send()}
   if(subject.kind!=='employee'||!baseline)throw Error('员工授权尚未读取。')
   const current=baseline.grant?.state==='active'?baseline.grant.rules:[],operations=[...applicationOperationGrants(current).filter(row=>row.connectionId!==connectionId),...selected],rules=[...current.filter(row=>row.name!==applicationCallToolName),...(operations.length?[applicationGrantRule(operations)]:[])]
   state={...state,saving:true,error:undefined};emit()
   try{const result=await grants.change({roleId:subject.id,expectedRoleVersion:baseline.roleVersion,action:rules.length?'save':'revoke',rules});state={...state,lastChange:{endpoint:'role-tools/change',value:result}};await refresh(true);return result}catch(error){permissionPending=grants.pending()?.roleId===subject.id;state={...state,pending:permissionPending,error};throw error}finally{state={...state,saving:false};emit()}
  },
 }
}
export type ApplicationAccessApi=ReturnType<typeof createApplicationAccessApi>
