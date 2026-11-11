import {recoveryStorageError,type RecoveryJournal} from './recovery-error.ts'
import {readApplicationProgramPermission,applicationProgramDigest,WorkError} from '@teloa/contract'
import {createExecutionNodeApi} from './execution-node-api.ts'
import {readApplicationSelectionsRequest,readApplicationSelection,applicationCallToolName,applicationGrantRule,applicationOperationGrants,readApplicationAccessView,readApplicationConnection,readApplicationCredential,readApplicationProxyCredential,readApplicationBinding,readApplicationMcpCatalog,readMarketLibraryPage,type ApplicationAccessView,type ApplicationOperationGrant,type ApplicationSubject,type MarketLibraryEntry} from '@teloa/contract'
import type {RoleToolGrantApi} from './role-tool-grant-api.js'
import type {createRoleApi} from './role-api.js'
import {applicationFields} from '@teloa/contract'
import {readApplicationPresetAdoption,readApplicationPresetDirectory,readApplicationPresetReceipt} from '@teloa/contract'
import {applicationOAuthState,readApplicationOAuthIssuer,readApplicationOAuthLoginRequest,readApplicationOAuthLoginStatus,readApplicationOAuthRedirect,readApplicationOAuthStart} from '@teloa/contract'
import {readApplicationOAuthMetadata,readApplicationOAuthMetadataRequest,type ApplicationOAuthMetadataRequest} from '@teloa/contract'

export function createApplicationAccessApi(call:(endpoint:string,input:unknown)=>Promise<unknown>,roles:ReturnType<typeof createRoleApi>,grants:RoleToolGrantApi,newId=()=>crypto.randomUUID(),recovery?:{owner:string;journal:RecoveryJournal},executionNode=createExecutionNodeApi(call)){
 type Snapshot={value?:ApplicationAccessView;installed?:MarketLibraryEntry[];roles?:Awaited<ReturnType<typeof roles.list>>;loading:boolean;saving:boolean;error?:unknown;pending:boolean;lastChange?:{endpoint:string;value:unknown}}
 let state:Snapshot={loading:false,saving:false,pending:false},inflight:Promise<void>|undefined,pending:{endpoint:string;input:Record<string,unknown>}|undefined,permissionPending=false,recoveryError:Error|undefined,readRevision=0
 let published:Snapshot&ReturnType<typeof executionNode.getSnapshot>,publishedBase:Snapshot|undefined,publishedNode:ReturnType<typeof executionNode.getSnapshot>|undefined
 const getSnapshot=()=>{const node=executionNode.getSnapshot();if(publishedBase!==state||publishedNode!==node){publishedBase=state;publishedNode=node;published={...state,...node}}return published}
 const decode=(raw:string)=>{
  if(raw.length>1000000)throw recoveryStorageError()
  const stored=applicationFields(JSON.parse(raw),['schema','ownerId','request'])
  if(stored.ownerId!==recovery?.owner)throw recoveryStorageError()
  if(stored.schema==='teloa.application-selections/v1')return {endpoint:'applications/selections',input:readApplicationSelectionsRequest(stored.request)}
  if(stored.schema==='teloa.application-preset/v1')return {endpoint:'applications/presets/adopt',input:readApplicationPresetAdoption(stored.request)}
  throw recoveryStorageError()
 }
 try{const raw=recovery?.journal.read();if(raw){pending=decode(raw);state={...state,pending:true}}}catch{recoveryError=recoveryStorageError();state={...state,pending:true,error:recoveryError}}
 const listeners=new Set<()=>void>(),emit=()=>{for(const listener of listeners)listener()}
 const readPending=()=>{if(recoveryError)throw recoveryError;if(!pending&&recovery)try{const raw=recovery.journal.read();if(raw){pending=decode(raw);state={...state,pending:true};emit()}}catch{recoveryError=recoveryStorageError();state={...state,pending:true,error:recoveryError};emit();throw recoveryError}}
 const installed=async()=>{const rows:MarketLibraryEntry[]=[],seen=new Set<string>();let cursor:string|undefined,total:number|undefined
  do{const page=readMarketLibraryPage(await call('market-library/list',{kind:'application',limit:100,...(cursor?{cursor}:{})}));if(total!==undefined&&total!==page.total)throw Error('应用安装目录在读取期间变化，请刷新。');total=page.total;rows.push(...page.items);if(page.nextCursor&&seen.has(page.nextCursor))throw Error('应用安装分页重复。');cursor=page.nextCursor??undefined;if(cursor)seen.add(cursor)}while(cursor)
  if(rows.length!==total||new Set(rows.map(row=>row.id)).size!==rows.length)throw Error('应用安装目录不完整。');return rows
 }
 const refresh=(force=false,accessOnly=false):Promise<void>=>{if(inflight)return inflight;if(!force&&state.value&&!state.error)return Promise.resolve();const revision=readRevision;state={...state,loading:true,error:recoveryError};emit();const fetching=Promise.all([call('applications/list',{}).then(readApplicationAccessView),accessOnly&&state.installed?Promise.resolve(state.installed):installed(),accessOnly&&state.roles?Promise.resolve(state.roles):roles.list()]).then(([value,installed,roles])=>{if(revision!==readRevision)return;state={...state,value,installed,roles,loading:false,error:recoveryError};emit()}).catch(error=>{if(revision!==readRevision)return;state={...state,loading:false,error};emit();throw error}).finally(()=>{if(inflight===fetching)inflight=undefined});inflight=fetching;return fetching}
 const executorStatus=executionNode.refresh
 const send=async()=>{if(recoveryError)throw recoveryError;if(!pending||state.saving)throw Error('没有待核对的应用配置，或正在保存。');state={...state,saving:true,error:undefined,pending:true};emit()
  const request=pending,selection=request.endpoint==='applications/selections',preset=request.endpoint==='applications/presets/adopt'?readApplicationPresetAdoption(request.input):undefined
  const saved=recovery&&(selection||preset)?JSON.stringify({schema:selection?'teloa.application-selections/v1':'teloa.application-preset/v1',ownerId:recovery.owner,request:preset??readApplicationSelectionsRequest(request.input)}):undefined
  try{
   if(saved&&recovery){const old=recovery.journal.read();if(old&&old!==saved)throw recoveryStorageError();recovery.journal.write(saved);if(recovery.journal.read()!==saved)throw recoveryStorageError()}
   const endpoint=request.endpoint,raw=await call(endpoint,request.input),result=selection?(Array.isArray(raw)?raw.map(readApplicationSelection):(()=>{throw Error('应用选择结果不完整。')})()):preset?readApplicationPresetReceipt(raw):endpoint==='applications/connection'?readApplicationConnection(raw):endpoint==='applications/credential'?readApplicationCredential(raw):endpoint==='applications/proxy-credential'?readApplicationProxyCredential(raw):endpoint==='applications/program-permission'?readApplicationProgramPermission(raw):endpoint==='applications/binding'?readApplicationBinding(raw):endpoint==='applications/discover'?readApplicationMcpCatalog(raw):raw
   if(endpoint==='applications/program-permission'){const permission=readApplicationProgramPermission(result),version=request.input.expectedVersion;if(permission.connectionId!==request.input.connectionId||permission.digest!==request.input.digest||permission.state!==(request.input.action==='grant'?'granted':'revoked')||typeof version!=='number'||![version,version+1].includes(permission.version))throw Error('程序运行许可回执与原请求不一致。')}
   if(selection){const expected=readApplicationSelectionsRequest(request.input).changes,actual=result as ReturnType<typeof readApplicationSelection>[];if(actual.length!==expected.length||actual.some((s,i)=>s.roleId!==expected[i]!.roleId||s.version!==expected[i]!.expectedVersion+1||JSON.stringify(s.connectionIds)!==JSON.stringify(expected[i]!.connectionIds)))throw Error('应用选择结果与原请求不一致。')}
   if(preset){const actual=readApplicationPresetReceipt(result);if(actual.roleId!==preset.roleId||actual.roleVersion!==preset.expectedRoleVersion+1||actual.connectionId!==preset.connectionId||actual.source.loadId!==preset.loadId||actual.source.itemInstanceId!==preset.itemInstanceId||actual.source.contentHash!==preset.contentHash)throw Error('预设采用结果与原请求不一致。')}
   if(saved&&recovery){if(recovery.journal.read()!==saved)throw recoveryStorageError();recovery.journal.clear()}
   readRevision++;inflight=undefined;pending=undefined;state={...state,pending:false,lastChange:{endpoint,value:result}};emit();await refresh(true,true);state={...state,saving:false};emit();return result
  }
  catch(error){
   let failure=error
   if(!selection&&error&&typeof error==='object'&&'rejected'in error&&error.rejected===true&&'code'in error&&['teloa/invalid-input','teloa/forbidden','teloa/version-conflict','teloa/conflict','teloa/dependency-unavailable','teloa/unavailable','teloa/not-found'].includes(String(error.code))){
    try{if(preset&&saved&&recovery?.journal.read()===saved)recovery.journal.clear();pending=undefined}catch{failure=recoveryError=recoveryStorageError()}
   }
   state={...state,saving:false,pending:!!pending,error:failure};emit();throw failure
  }
 }
 const retryPermissions=async()=>{if(state.saving||!permissionPending)throw Error('没有待核对的员工应用授权。');state={...state,saving:true};emit();try{const result=await grants.recover();readRevision++;inflight=undefined;permissionPending=false;state={...state,pending:false,lastChange:{endpoint:'role-tools/change',value:result}};await refresh(true);return result}catch(error){permissionPending=!!grants.pending();state={...state,pending:permissionPending,error};throw error}finally{state={...state,saving:false};emit()}}
 /** 凭据仅在内存中等候回执，不写 localStorage、草稿或错误日志。 */
 const change=async(endpoint:string,input:Record<string,unknown>)=>{readPending();if(pending||permissionPending||state.saving)throw Error('请先核对上一条应用配置请求。');const row={...input,requestId:newId()};pending={endpoint,input:endpoint==='applications/selections'?readApplicationSelectionsRequest(row):endpoint==='applications/presets/adopt'?readApplicationPresetAdoption(row):row};return send()}
 return {subscribe:(listener:()=>void)=>{listeners.add(listener);const stop=executionNode.subscribe(listener);return()=>{listeners.delete(listener);stop()}},getSnapshot,refresh,executionNode,executorStatus,change,retry:()=>permissionPending?retryPermissions():send(),
  async oauthMetadata(input:ApplicationOAuthMetadataRequest){
   const request=readApplicationOAuthMetadataRequest(input)
   return readApplicationOAuthMetadata(await call('applications/oauth/metadata',request),request)
  },
  oauthRedirect:async(issuer:string)=>readApplicationOAuthRedirect(await call('applications/oauth/redirect',{issuer:readApplicationOAuthIssuer(issuer)})),
  beginOAuthLogin:async(input:ReturnType<typeof readApplicationOAuthLoginRequest>)=>readApplicationOAuthStart(await call('applications/oauth/start',readApplicationOAuthLoginRequest(input))),
  async oauthLoginStatus(state:string){
   const result=readApplicationOAuthLoginStatus(await call('applications/oauth/status',{state:applicationOAuthState(state)}))
   if(result.state==='saved'){readRevision++;inflight=undefined;await refresh(true,true)}
   return result
  },
  async packagePresets(loadId:string,itemInstanceId:string){return readApplicationPresetDirectory(await call('applications/presets/list',{loadId,itemInstanceId}))},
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
  discard(){if(state.saving)return;if(pending?.endpoint==='applications/selections'||pending?.endpoint==='applications/presets/adopt'||recoveryError)recovery?.journal.clear();recoveryError=undefined;pending=undefined;if(permissionPending)grants.discard();permissionPending=false;state={...state,pending:false,error:undefined};emit()},
  rolePermissions:(id:string)=>grants.get(id),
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
