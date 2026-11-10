import {recoveryStorageError,type RecoveryJournal} from './recovery-error.ts'
import {readApplicationProgramPermission,applicationProgramDigest,readApplicationExecutorStatus,WorkError,type ApplicationExecutorStatus} from '@teloa/contract'
import {readApplicationSelectionsRequest,readApplicationSelection,applicationCallToolName,applicationGrantRule,applicationOperationGrants,readApplicationAccessView,readApplicationConnection,readApplicationCredential,readApplicationProxyCredential,readApplicationBinding,readApplicationMcpCatalog,readMarketLibraryPage,type ApplicationAccessView,type ApplicationOperationGrant,type ApplicationSubject,type MarketLibraryEntry} from '@teloa/contract'
import type {RoleToolGrantApi} from './role-tool-grant-api.js'
import type {createRoleApi} from './role-api.js'
import {applicationFields,readApplicationSkillHttpSource,readApplicationSkillHttpMapping} from '@teloa/contract'

export function createApplicationAccessApi(call:(endpoint:string,input:unknown)=>Promise<unknown>,roles:ReturnType<typeof createRoleApi>,grants:RoleToolGrantApi,newId=()=>crypto.randomUUID(),recovery?:{owner:string;journal:RecoveryJournal}){
 type Snapshot={value?:ApplicationAccessView;installed?:MarketLibraryEntry[];roles?:Awaited<ReturnType<typeof roles.list>>;loading:boolean;saving:boolean;error?:unknown;pending:boolean;lastChange?:{endpoint:string;value:unknown};executor?:ApplicationExecutorStatus|undefined;executorLoading:boolean;executorError?:unknown}
 let state:Snapshot={loading:false,saving:false,pending:false,executorLoading:false},inflight:Promise<void>|undefined,pending:{endpoint:string;input:Record<string,unknown>}|undefined,permissionPending=false,recoveryError:Error|undefined,readRevision=0,executorChecked=0,executorInflight:Promise<ApplicationExecutorStatus>|undefined
 const decode=(raw:string)=>{if(raw.length>1000000)throw recoveryStorageError();const stored=applicationFields(JSON.parse(raw),['schema','ownerId','request']);if(stored.schema!=='teloa.application-selections/v1'||stored.ownerId!==recovery?.owner)throw recoveryStorageError();return {endpoint:'applications/selections',input:readApplicationSelectionsRequest(stored.request)}}
 try{const raw=recovery?.journal.read();if(raw){pending=decode(raw);state={...state,pending:true}}}catch{recoveryError=recoveryStorageError();state={...state,pending:true,error:recoveryError}}
 const listeners=new Set<()=>void>(),emit=()=>{for(const listener of listeners)listener()}
 const readPending=()=>{if(recoveryError)throw recoveryError;if(!pending&&recovery)try{const raw=recovery.journal.read();if(raw){pending=decode(raw);state={...state,pending:true};emit()}}catch{recoveryError=recoveryStorageError();state={...state,pending:true,error:recoveryError};emit();throw recoveryError}}
 const installed=async()=>{const rows:MarketLibraryEntry[]=[],seen=new Set<string>();let cursor:string|undefined,total:number|undefined
  do{const page=readMarketLibraryPage(await call('market-library/list',{kind:'application',limit:100,...(cursor?{cursor}:{})}));if(total!==undefined&&total!==page.total)throw Error('应用安装目录在读取期间变化，请刷新。');total=page.total;rows.push(...page.items);if(page.nextCursor&&seen.has(page.nextCursor))throw Error('应用安装分页重复。');cursor=page.nextCursor??undefined;if(cursor)seen.add(cursor)}while(cursor)
  if(rows.length!==total||new Set(rows.map(row=>row.id)).size!==rows.length)throw Error('应用安装目录不完整。');return rows
 }
 const refresh=(force=false,accessOnly=false):Promise<void>=>{if(inflight)return inflight;if(!force&&state.value&&!state.error)return Promise.resolve();const revision=readRevision;state={...state,loading:true,error:recoveryError};emit();const fetching=Promise.all([call('applications/list',{}).then(readApplicationAccessView),accessOnly&&state.installed?Promise.resolve(state.installed):installed(),accessOnly&&state.roles?Promise.resolve(state.roles):roles.list()]).then(([value,installed,roles])=>{if(revision!==readRevision)return;state={...state,value,installed,roles,loading:false,error:recoveryError};emit()}).catch(error=>{if(revision!==readRevision)return;state={...state,loading:false,error};emit();throw error}).finally(()=>{if(inflight===fetching)inflight=undefined});inflight=fetching;return fetching}
 const executorStatus=(force=false):Promise<ApplicationExecutorStatus>=>{
  if(executorInflight)return executorInflight
  if(!force&&state.executor&&Date.now()-executorChecked<30000)return Promise.resolve(state.executor)
  state={...state,executorLoading:true,executorError:undefined};emit()
  const fetching=call('applications/executor',{}).then(readApplicationExecutorStatus).then(executor=>{executorChecked=Date.now();state={...state,executor,executorLoading:false};emit();return executor}).catch(error=>{state={...state,executor:undefined,executorLoading:false,executorError:error};emit();throw error}).finally(()=>{executorInflight=undefined})
  executorInflight=fetching;return fetching
 }
 const send=async()=>{if(recoveryError)throw recoveryError;if(!pending||state.saving)throw Error('没有待核对的应用配置，或正在保存。');state={...state,saving:true,error:undefined,pending:true};emit()
  const selection=pending.endpoint==='applications/selections',request=pending
  const saved=selection&&recovery?JSON.stringify({schema:'teloa.application-selections/v1',ownerId:recovery.owner,request:readApplicationSelectionsRequest(request.input)}):undefined
  try{
   if(saved&&recovery){const old=recovery.journal.read();if(old&&old!==saved)throw recoveryStorageError();recovery.journal.write(saved);if(recovery.journal.read()!==saved)throw recoveryStorageError()}
   const endpoint=request.endpoint,raw=await call(endpoint,request.input),result=selection?(Array.isArray(raw)?raw.map(readApplicationSelection):(()=>{throw Error('应用选择结果不完整。')})()):endpoint==='applications/connection'?readApplicationConnection(raw):endpoint==='applications/credential'?readApplicationCredential(raw):endpoint==='applications/proxy-credential'?readApplicationProxyCredential(raw):endpoint==='applications/program-permission'?readApplicationProgramPermission(raw):endpoint==='applications/binding'?readApplicationBinding(raw):endpoint==='applications/discover'?readApplicationMcpCatalog(raw):raw
   if(endpoint==='applications/program-permission'){const permission=readApplicationProgramPermission(result),version=request.input.expectedVersion;if(permission.connectionId!==request.input.connectionId||permission.digest!==request.input.digest||permission.state!==(request.input.action==='grant'?'granted':'revoked')||typeof version!=='number'||![version,version+1].includes(permission.version))throw Error('程序运行许可回执与原请求不一致。')}
   if(selection){const expected=readApplicationSelectionsRequest(request.input).changes,actual=result as ReturnType<typeof readApplicationSelection>[];if(actual.length!==expected.length||actual.some((s,i)=>s.roleId!==expected[i]!.roleId||s.version!==expected[i]!.expectedVersion+1||JSON.stringify(s.connectionIds)!==JSON.stringify(expected[i]!.connectionIds)))throw Error('应用选择结果与原请求不一致。');if(saved&&recovery){if(recovery.journal.read()!==saved)throw recoveryStorageError();recovery.journal.clear()}}
   readRevision++;inflight=undefined;pending=undefined;state={...state,pending:false,lastChange:{endpoint,value:result}};emit();await refresh(true,selection||endpoint==='applications/proxy-credential'||endpoint==='applications/program-permission'||endpoint==='applications/discover');state={...state,saving:false};emit();return result
  }
  catch(error){if(!selection&&error&&typeof error==='object'&&'rejected'in error&&error.rejected===true&&'code'in error&&['teloa/invalid-input','teloa/forbidden','teloa/version-conflict','teloa/conflict','teloa/dependency-unavailable','teloa/unavailable'].includes(String(error.code)))pending=undefined;state={...state,saving:false,pending:!!pending,error};emit();throw error}
 }
 const retryPermissions=async()=>{if(state.saving||!permissionPending)throw Error('没有待核对的员工应用授权。');state={...state,saving:true};emit();try{const result=await grants.recover();readRevision++;inflight=undefined;permissionPending=false;state={...state,pending:false,lastChange:{endpoint:'role-tools/change',value:result}};await refresh(true);return result}catch(error){permissionPending=!!grants.pending();state={...state,pending:permissionPending,error};throw error}finally{state={...state,saving:false};emit()}}
 /** 凭据仅在内存中等候回执，不写 localStorage、草稿或错误日志。 */
 const change=async(endpoint:string,input:Record<string,unknown>)=>{readPending();if(pending||permissionPending||state.saving)throw Error('请先核对上一条应用配置请求。');const row={...input,requestId:newId()};pending={endpoint,input:endpoint==='applications/selections'?readApplicationSelectionsRequest(row):row};return send()}
 return {subscribe:(listener:()=>void)=>{listeners.add(listener);return()=>listeners.delete(listener)},getSnapshot:()=>state,refresh,executorStatus,change,retry:()=>permissionPending?retryPermissions():send(),
  async discover(subject:ApplicationSubject,connectionId:string,allowProgram=false){
   readPending();if(pending||permissionPending||state.saving)throw Error('请先核对上一条应用配置请求。')
   const connection=state.value?.connections.find(row=>row.id===connectionId);if(!connection)throw Error('请先读取连接配置。')
   const digest=applicationProgramDigest(connection)
   if(digest){
    const permission=state.value?.programPermissions?.find(row=>row.connectionId===connectionId),permitted=permission?.state==='granted'&&permission.digest===digest
    if(!permitted&&!allowProgram)throw new WorkError('teloa/dependency-unavailable','请先明确允许此连接的程序运行。')
    if((await executorStatus(true)).state!=='ready')throw new WorkError('teloa/dependency-unavailable','运行节点尚未就绪，请先完成节点准备并重新检查。')
    if(!permitted)await change('applications/program-permission',{connectionId,expectedVersion:permission?.version??0,digest,action:'grant'})
   }
   // 运行许可回执确认后才发现；失败或丢回包不自动继续，也不重建原请求。
   try{return await change('applications/discover',{subject,connectionId})}catch(error){await refresh(true,true).catch(()=>{});throw error}
  },
  discard(){if(state.saving)return;if(pending?.endpoint==='applications/selections'||recoveryError)recovery?.journal.clear();recoveryError=undefined;pending=undefined;if(permissionPending)grants.discard();permissionPending=false;state={...state,pending:false,error:undefined};emit()},
  rolePermissions:(id:string)=>grants.get(id),
  async describeSkillHttp(skill:string,subject:ApplicationSubject){const row=applicationFields(await call('applications/skill-http/describe',{skill,subject}),['source','mappings']);if(!Array.isArray(row.mappings))throw Error('旧技能关联信息不完整。');return {source:row.source===null?null:readApplicationSkillHttpSource(row.source),mappings:row.mappings.map(readApplicationSkillHttpMapping)}},
  async permissions(subject:ApplicationSubject,connectionId:string,selected:ApplicationOperationGrant[],baseline:{roleVersion:number;grant:Awaited<ReturnType<RoleToolGrantApi['get']>>['grant']}|undefined,ownerPermissionVersion?:number){
   readPending();if(!state.value||state.saving||pending||permissionPending)throw Error('请先读取并核对当前配置。')
   if(subject.kind==='owner'){pending={endpoint:'applications/permissions',input:{requestId:newId(),expectedVersion:ownerPermissionVersion??state.value.ownerPermissionVersion,grants:[...state.value.ownerPermissions.filter(row=>row.connectionId!==connectionId),...selected]}};return send()}
   if(subject.kind!=='employee'||!baseline)throw Error('员工授权尚未读取。')
   const current=baseline.grant?.state==='active'?baseline.grant.rules:[],operations=[...applicationOperationGrants(current).filter(row=>row.connectionId!==connectionId),...selected],rules=[...current.filter(row=>row.name!==applicationCallToolName),...(operations.length?[applicationGrantRule(operations)]:[])]
   state={...state,saving:true,error:undefined};emit()
   try{const result=await grants.change({roleId:subject.id,expectedRoleVersion:baseline.roleVersion,action:rules.length?'save':'revoke',rules});readRevision++;inflight=undefined;state={...state,lastChange:{endpoint:'role-tools/change',value:result}};await refresh(true);return result}catch(error){permissionPending=grants.pending()?.roleId===subject.id;state={...state,pending:permissionPending,error};throw error}finally{state={...state,saving:false};emit()}
  },
 }
}
export type ApplicationAccessApi=ReturnType<typeof createApplicationAccessApi>
