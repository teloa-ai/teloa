import {randomUUID} from 'node:crypto'
import {WorkError,applicationText,type ApplicationConnection,type ApplicationCredential} from '@teloa/contract'
import {validateApplicationMaterial,type ApplicationMaterial,type ApplicationMaterialStore} from '@teloa/backend'
import type {ApplicationHttpTransport} from './application-http.ts'
import type {ApplicationProxyPermit} from './application-proxy.ts'
import {applicationOAuthBasic,applicationOAuthEndpoint,applicationOAuthUnavailable,exchangeApplicationOAuthToken,readApplicationOAuthJson} from './application-oauth.ts'

type Token=Awaited<ReturnType<typeof exchangeApplicationOAuthToken>>
const loginRequired=()=>new WorkError('teloa/dependency-unavailable','OAuth 调用身份需要重新登录。',{reason:'application-oauth-login-required'})
export function applicationOAuthLoginMaterial(token:Token,clientSecret?:string,previousRefreshToken?:string):ApplicationMaterial{
 const refreshToken=token.refreshToken??previousRefreshToken
 return {accessToken:token.accessToken,expiresAt:String(token.expiresAt||Number.MAX_SAFE_INTEGER),...(refreshToken?{refreshToken}:{}),...(clientSecret?{clientSecret}:{})}
}

/** 带令牌查询连接声明的账号接口。上游验证的是应用账号，平台本人身份由浏览器权限单独验证。 */
export async function applicationOAuthAccount(send:ApplicationHttpTransport['request'],c:ApplicationConnection,accessToken:string,key:string,signal:AbortSignal,recheck:()=>Promise<void>,proxy?:ApplicationProxyPermit):Promise<string>{
 if(c.oauth?.grant!=='authorization_code')throw applicationOAuthUnavailable()
 const {accountEndpoint,subjectField}=c.oauth,target=applicationOAuthEndpoint(c,accountEndpoint)
 const headers={accept:'application/json','accept-encoding':'identity',authorization:'Bearer '+accessToken}
 const result=await readApplicationOAuthJson(await send(target,{url:new URL(accountEndpoint),method:'GET',headers},signal,key,recheck,proxy))
 if(!Object.hasOwn(result,subjectField))throw applicationOAuthUnavailable()
 const value=result[subjectField]
 return applicationText(Number.isSafeInteger(value)?String(value):value)
}

type Context={owner:string;credential:ApplicationCredential;materialId:string;material:ApplicationMaterial;store:ApplicationMaterialStore;recheck:()=>Promise<void>}
type ResolvedToken={accessToken:string;secrets:string[];invalidate:()=>Promise<void>}
const pendingRefreshes=new WeakMap<ApplicationMaterialStore,Map<string,Promise<ApplicationMaterial>>>()
const current=(material:ApplicationMaterial)=>!material.refreshPending&&Number(material.expiresAt)>Date.now()
async function refresh(http:ApplicationHttpTransport,c:ApplicationConnection,ctx:Context,signal:AbortSignal,proxy?:ApplicationProxyPermit):Promise<ApplicationMaterial>{
 const {store,owner,materialId,credential,recheck}=ctx,config=c.oauth,update=store.updateOAuth
 if(!update||config?.grant!=='authorization_code')throw loginRequired()
 const marker=randomUUID()
 // 先在安全存储中占用旧令牌。进程在发送后退出时，这个标记阻止重新使用可能已轮换的令牌。
 const claimed=await update(owner,materialId,value=>current(value)||value.refreshPending||!value.refreshToken?undefined:{...value,refreshPending:marker})
 validateApplicationMaterial(c,claimed)
 if(current(claimed))return claimed
 if(claimed.refreshPending!==marker||!claimed.refreshToken)throw loginRequired()
 let sent=false
 try{
  const timeout=AbortSignal.any([signal,AbortSignal.timeout(15000)])
  const beforeSend=async()=>{await recheck();timeout.throwIfAborted();sent=true}
  const key='oauth-refresh:'+materialId,form=new URLSearchParams({grant_type:'refresh_token',refresh_token:claimed.refreshToken})
  const token=await exchangeApplicationOAuthToken(http.request,c,form,{id:config.clientId,...(claimed.clientSecret?{secret:claimed.clientSecret}:{})},key,timeout,beforeSend,proxy)
  const subject=await applicationOAuthAccount(http.request,c,token.accessToken,key,timeout,recheck,proxy)
  if(subject!==credential.upstreamSubject)throw loginRequired()
  const next=applicationOAuthLoginMaterial(token,claimed.clientSecret,claimed.refreshToken)
  const saved=await update(owner,materialId,value=>value.refreshPending===marker?next:undefined)
  if(!current(saved)||saved.accessToken!==next.accessToken)throw loginRequired()
  return saved
 }catch(error){
  if(!sent)await update(owner,materialId,value=>{
   if(value.refreshPending!==marker)return
   const {refreshPending:_,...previous}=value;return previous
  }).catch(()=>{})
  if(error instanceof WorkError)throw error
  throw loginRequired()
 }
}

async function waitForRefresh(refreshing:Promise<ApplicationMaterial>,signal:AbortSignal):Promise<ApplicationMaterial>{
 let abort=()=>{}
 try{
  return await Promise.race([refreshing,new Promise<never>((_,reject)=>{
   abort=()=>reject(signal.reason);signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()
  })])
 }finally{signal.removeEventListener('abort',abort)}
}

/** 两种 OAuth 模式都从实际绑定取得材料，业务层只拿本次令牌及脱敏字段。 */
export async function resolveApplicationOAuthIdentity(http:ApplicationHttpTransport,c:ApplicationConnection,ctx:Context,signal:AbortSignal,proxy?:ApplicationProxyPermit):Promise<ResolvedToken>{
 const {owner,credential,materialId,store,recheck}=ctx
 if(c.oauth?.grant==='client_credentials'){
  if(!http.oauth)throw applicationOAuthUnavailable()
  const token=await http.oauth.resolve(c,{clientId:credential.upstreamSubject,clientSecret:ctx.material.clientSecret!,credentialId:owner+':'+credential.id,materialId,recheck},signal,proxy)
  return {...token,invalidate:async()=>http.oauth?.invalidate(token.accessToken)}
 }
 if(c.oauth?.grant!=='authorization_code')throw applicationOAuthUnavailable()
 signal.throwIfAborted()
 let material=ctx.material
 if(!current(material)){
  await recheck()
  let active=pendingRefreshes.get(store)
  if(!active){active=new Map();pendingRefreshes.set(store,active)}
  const key=owner+':'+materialId
  let pending=active.get(key)
  if(!pending){pending=refresh(http,c,ctx,signal,proxy).finally(()=>active.delete(key));active.set(key,pending)}
  material=await waitForRefresh(pending,signal)
 }
 validateApplicationMaterial(c,material);await recheck();signal.throwIfAborted()
 const accessToken=material.accessToken!,secrets=[...new Set([accessToken,material.refreshToken,ctx.material.accessToken,ctx.material.refreshToken].filter((value):value is string=>!!value))]
 if(material.clientSecret){const basic=applicationOAuthBasic(c.oauth.clientId,material.clientSecret);secrets.push(material.clientSecret,basic,'Basic '+basic)}
 return {accessToken,secrets,invalidate:async()=>{
  await store.updateOAuth?.(owner,materialId,value=>value.accessToken===accessToken&&!value.refreshPending&&value.expiresAt!=='0'?{...value,expiresAt:'0'}:undefined)
 }}
}
