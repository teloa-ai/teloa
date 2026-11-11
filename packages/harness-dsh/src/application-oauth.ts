import {createHash} from 'node:crypto'
import {WorkError,applicationConnectionExecutionIdentity,applicationOAuthTokenValid,type ApplicationConnection} from '@teloa/contract'
import type {ApplicationHttpTransport} from './application-http.ts'
import type {ApplicationProxyPermit} from './application-proxy.ts'

export type ApplicationOAuthPermit={clientId:string;clientSecret:string;materialId:string;credentialId:string;recheck:()=>Promise<void>}
type Token={accessToken:string;secrets:string[];expiresAt:number}
type Entry={stop:AbortController;pending?:Promise<Token>;token?:Token;waiters:number}
export const applicationOAuthUnavailable=()=>new WorkError('teloa/dependency-unavailable','未取得可用的 OAuth 令牌，请核对连接和调用账号。',{reason:'application-oauth-unavailable'})
const formValue=(value:string)=>new URLSearchParams({v:value}).toString().slice(2)
export const applicationOAuthBasic=(clientId:string,secret:string)=>Buffer.from(formValue(clientId)+':'+formValue(secret)).toString('base64')
export {applicationOAuthTokenValid}
const unavailable=applicationOAuthUnavailable
export async function readApplicationOAuthJson(response:Response,invalid=unavailable):Promise<Record<string,unknown>>{
 if(response.status!==200||!/^application\/json(?:;|$)/i.test(response.headers.get('content-type')??'')||response.headers.get('content-encoding')&&response.headers.get('content-encoding')!=='identity'||!response.body){await response.body?.cancel();throw invalid()}
 const reader=response.body.getReader(),chunks:Uint8Array[]=[];let size=0
 try{while(true){const chunk=await reader.read();if(chunk.done)break;if((size+=chunk.value.length)>65536)throw invalid();chunks.push(chunk.value)}const value=JSON.parse(Buffer.concat(chunks).toString('utf8'));if(!value||typeof value!=='object'||Array.isArray(value))throw invalid();return value}
 finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}
export function applicationOAuthEndpoint(c:ApplicationConnection,url:string):ApplicationConnection{
 if(!c.oauth)throw unavailable()
 const {tls:_tls,...base}=c
 return {...base,baseUrl:url,network:c.oauth.network,...(c.oauth.tls?{tls:c.oauth.tls}:{})}
}
export async function exchangeApplicationOAuthToken(send:ApplicationHttpTransport['request'],c:ApplicationConnection,form:URLSearchParams,client:{id:string;secret?:string},key:string,signal:AbortSignal,beforeSend:()=>Promise<void>,proxyPermit?:ApplicationProxyPermit):Promise<Token&{refreshToken?:string}>{
 const config=c.oauth,auth=c.definition.authentication
 if(!config||auth.kind!=='oauth2'||!client.id||Boolean(client.secret)!==(config.clientAuthentication!=='none'))throw unavailable()
 const headers:Record<string,string>={accept:'application/json','accept-encoding':'identity','content-type':'application/x-www-form-urlencoded'}
 const secrets:string[]=[]
 const basic=client.secret?applicationOAuthBasic(client.id,client.secret):undefined
 if(basic)secrets.push(client.secret!,basic,'Basic '+basic)
 if(config.clientAuthentication==='client_secret_basic'){
  headers.authorization='Basic '+basic
 }else{
  form.set('client_id',client.id)
  if(client.secret)form.set('client_secret',client.secret)
 }
 const started=Date.now(),target=applicationOAuthEndpoint(c,config.tokenEndpoint)
 const response=await send(target,{url:new URL(config.tokenEndpoint),method:'POST',headers,body:form.toString()},signal,key,beforeSend,proxyPermit)
 const raw=await readApplicationOAuthJson(response)
 if(!applicationOAuthTokenValid(raw.access_token)||typeof raw.token_type!=='string'||raw.token_type.toLowerCase()!=='bearer'||raw.expires_in!==undefined&&(!Number.isSafeInteger(raw.expires_in)||(raw.expires_in as number)<=0))throw unavailable()
 if(raw.scope!==undefined){
  if(typeof raw.scope!=='string')throw unavailable()
  const granted=raw.scope?raw.scope.split(' '):[]
  if(granted.length!==auth.scopes.length||new Set(granted).size!==granted.length||granted.some(value=>!auth.scopes.includes(value)))throw unavailable()
 }
 const ttl=raw.expires_in===undefined?0:Math.min((raw.expires_in as number)*1000,config.grant==='client_credentials'?3600000:Number.MAX_SAFE_INTEGER-started)
 const expiresAt=ttl?started+ttl-Math.min(30000,ttl/10):0
 if(ttl&&expiresAt<=Date.now())throw unavailable()
 const refreshToken=config.grant==='authorization_code'?raw.refresh_token:undefined
 if(refreshToken!==undefined&&(typeof refreshToken!=='string'||!refreshToken.length||refreshToken.length>8192||/[^\x20-\x7e]/.test(refreshToken)))throw unavailable()
 secrets.push(raw.access_token);if(refreshToken)secrets.push(refreshToken)
 return {accessToken:raw.access_token,secrets,expiresAt:Math.floor(expiresAt),...(refreshToken?{refreshToken}:{})}
}
/** 只在宿主内缓存令牌；每位等待者仍单独核验当前授权，取消不借另一位调用者继续发送业务请求。 */
export function createApplicationOAuthRuntime(send:ApplicationHttpTransport['request']){
 const entries=new Map<string,Entry>();let disposed=false
 const remove=(key:string,entry:Entry)=>{if(entries.get(key)===entry)entries.delete(key);entry.stop.abort()}
 return {
  async resolve(c:ApplicationConnection,permit:ApplicationOAuthPermit,signal:AbortSignal,proxyPermit?:ApplicationProxyPermit):Promise<Token>{
   if(disposed||c.definition.authentication.kind!=='oauth2'||c.oauth?.grant!=='client_credentials'||!permit.clientId||!permit.clientSecret||!permit.materialId||!permit.credentialId)throw unavailable()
   signal.throwIfAborted();await permit.recheck();signal.throwIfAborted();if(disposed)throw unavailable()
   const scopes=c.definition.authentication.scopes,config=c.oauth,key=createHash('sha256').update(JSON.stringify([applicationConnectionExecutionIdentity(c),permit.clientId,permit.credentialId,permit.materialId,proxyPermit?.materialId])).digest('hex')
   let entry=entries.get(key)
   if(entry?.token&&entry.token.expiresAt>Date.now())return entry.token
   if(entry&&!entry.pending){remove(key,entry);entry=undefined}
   if(!entry){
    if(entries.size>=64){const old=[...entries].find(([,item])=>!item.pending);if(!old)throw unavailable();remove(...old)}
    entry={stop:new AbortController(),waiters:0};entries.set(key,entry);const current=entry
    const stop=AbortSignal.any([current.stop.signal,AbortSignal.timeout(15000)])
    current.pending=(async()=>{
     let guardError:unknown
     const guard=async()=>{try{await permit.recheck()}catch(error){guardError=error;throw error}}
     try{
      const form=new URLSearchParams({grant_type:'client_credentials'})
      if(scopes.length)form.set('scope',scopes.join(' '))
      const token=await exchangeApplicationOAuthToken(send,c,form,{id:permit.clientId,secret:permit.clientSecret},'oauth:'+key,stop,guard,proxyPermit)
      await guard();stop.throwIfAborted()
      current.token=token;return token
     }catch(error){remove(key,current);if(error===guardError)throw error;throw unavailable()}
     finally{delete current.pending}
    })()
   }
   const current=entry;current.waiters++;let abort=()=>{}
   try{
    const token=await Promise.race([current.pending!,new Promise<never>((_,reject)=>{abort=()=>reject(signal.reason);signal.addEventListener('abort',abort,{once:true});if(signal.aborted)abort()})])
    await permit.recheck();signal.throwIfAborted();if(disposed||current.stop.signal.aborted)throw unavailable();return token
   }finally{signal.removeEventListener('abort',abort);current.waiters--;if(!current.waiters&&(current.pending||current.token?.expiresAt===0))remove(key,current)}
  },
  invalidate(accessToken:string){for(const [key,entry] of entries)if(entry.token?.accessToken===accessToken)remove(key,entry)},
  dispose(){disposed=true;for(const [key,entry] of entries)remove(key,entry)},
 }
}
export type ApplicationOAuthRuntime=ReturnType<typeof createApplicationOAuthRuntime>
