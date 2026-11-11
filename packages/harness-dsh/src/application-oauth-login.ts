import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto'
import type {IncomingMessage,ServerResponse} from 'node:http'
import {isDeepStrictEqual} from 'node:util'
import {WorkError,applicationConnectionExecutionIdentity,applicationFields,applicationOAuthCallbackPath,applicationOAuthLoginEndpoints,applicationOAuthStartPath,applicationOAuthState,readApplicationOAuthIssuer,readApplicationOAuthLoginRequest,type ApplicationOAuthLoginStatus} from '@teloa/contract'
import type {ApplicationAccessService} from '@teloa/backend'
import {createApplicationHttpTransport,type ApplicationHttpTransport} from './application-http.ts'
import {applicationOAuthUnavailable,exchangeApplicationOAuthToken} from './application-oauth.ts'
import {applicationOAuthAccount,applicationOAuthLoginMaterial} from './application-oauth-user.ts'
import {applicationProxyMaterial} from './application-proxy-credentials.ts'
import {redirectUrl} from './managed-mcp-oauth.ts'
import {readCookie,sendCallbackPage} from './oauth-browser.ts'
import {discoverApplicationOAuthMetadata} from './application-oauth-discovery.ts'

export type ApplicationOAuthWebServer={host:string;port:number;register:(route:{kind:'exact'|'prefix';path:string;handler:(req:IncomingMessage,res:ServerResponse)=>void|Promise<void>})=>()=>void}
export function applicationOAuthWebServer(ctx:object):ApplicationOAuthWebServer|undefined{
 try{return Reflect.get(ctx,'webServer') as ApplicationOAuthWebServer|undefined}catch{return undefined}
}
type Request=ReturnType<typeof readApplicationOAuthLoginRequest>
type LoginContext=Awaited<ReturnType<ApplicationAccessService['oauthLoginContext']>>
type Pending={request:Request;requestId:string;context:LoginContext;redirectUri:string;callbackPath:string;authorizationUrl:string;verifier:string;nonce?:string}
type Attempt={pending:Pending|undefined;result:ApplicationOAuthLoginStatus;expiresAt:number;assertBrowser:()=>void}
const duration=5*60_000
const expired={state:'failed',reason:'expired'} as const
const changed=()=>new WorkError('teloa/version-conflict','应用连接或账号在登录期间已变化，请重新发起授权。')
const invalid='授权链接无效或已过期，请返回 Teloa 工作台。'
const failed='OAuth 授权未保存，请返回 Teloa 工作台。'
const cookieName=(state:string)=>'teloa_application_oauth_'+state.slice(0,20)
function bindingCookie(state:string,value:string,uri:string,age:number):string{
 const url=new URL(uri)
 return `${cookieName(state)}=${value}; Path=${url.pathname}; Max-Age=${age}; HttpOnly; SameSite=Lax${url.protocol==='https:'?'; Secure':''}`
}
const pathForIssuer=(issuer:string)=>applicationOAuthCallbackPath+createHash('sha256').update(issuer).digest('hex')
function query(req:IncomingMessage){return new URL(req.url??'/','http://127.0.0.1')}
function valueOf(url:URL,key:string):string|undefined{
 const values=url.searchParams.getAll(key)
 if(values.length>1)throw applicationOAuthUnavailable()
 return values[0]
}

/** 本人 RPC 发起，浏览器绑定后才能提交一次性回调。每个授权服务器有独立的已注册回调地址。 */
export function createApplicationOAuthLogin(owner:string,service:()=>Promise<ApplicationAccessService>,web?:ApplicationOAuthWebServer,publicMcpCallback?:string,transport?:ApplicationHttpTransport){
 const attempts=new Map<string,Attempt>(),stop=new AbortController()
 let http=transport
 const publicUrl=(path:string):URL=>{
  if(!web)throw new WorkError('teloa/unavailable','当前宿主未提供 OAuth 浏览器回调。')
  const managed=new URL(redirectUrl({webServer:web},publicMcpCallback)),suffix='/oauth/callback'
  const prefix=managed.pathname.endsWith(suffix)?managed.pathname.slice(0,-suffix.length):''
  if(prefix.includes(';'))throw new WorkError('teloa/invalid-input','OAuth 回调路径不能包含分号。')
  const url=new URL(managed.origin)
  url.pathname=prefix+path
  return url
 }
 const prune=()=>{const now=Date.now();for(const [key,value] of attempts)if(value.expiresAt<=now)attempts.delete(key)}
 const lookup=(state:string)=>{prune();return attempts.get(state)}
 const assertLive=(attempt:Attempt)=>{
  stop.signal.throwIfAborted();attempt.assertBrowser()
  if(attempt.expiresAt<=Date.now())throw changed()
 }
 const start=async(input:unknown,assertCurrent:()=>void,assertBrowser:()=>void)=>{
  const request=readApplicationOAuthLoginRequest(input),app=await service()
  const context=await app.oauthLoginContext(owner,request.connectionId,request.credentialId)
  const c=context.connection,oauth=c.oauth
  if(oauth?.grant!=='authorization_code'||c.definition.authentication.kind!=='oauth2')throw applicationOAuthUnavailable()
  if(c.version!==request.expectedConnectionVersion||(context.credential?.version??0)!==request.expectedCredentialVersion)throw changed()
  if(Boolean(request.clientSecret)!==(oauth.clientAuthentication!=='none'))throw new WorkError('teloa/invalid-input','请按所选客户端认证方式填写客户端密钥。')
  const callbackPath=pathForIssuer(oauth.issuer),redirectUri=publicUrl(callbackPath).href,startUrl=publicUrl(applicationOAuthStartPath)
  const requestId=randomUUID()
  if(!app.materials.assertWritable)throw new WorkError('teloa/storage-unavailable','OAuth 登录需要可写的密钥存储。')
  await app.materials.assertWritable(owner,requestId)
  assertCurrent();assertBrowser();stop.signal.throwIfAborted();prune()
  if(attempts.size>=64)throw new WorkError('teloa/conflict','进行中的 OAuth 登录较多，请稍后再试。')
  const state=randomBytes(32).toString('base64url'),verifier=randomBytes(32).toString('base64url')
  const authorization=new URL(oauth.authorizationEndpoint)
  authorization.search=new URLSearchParams({response_type:'code',client_id:oauth.clientId,redirect_uri:redirectUri,state,code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256',...(c.definition.authentication.scopes.length?{scope:c.definition.authentication.scopes.join(' ')}:{})}).toString()
  attempts.set(state,{pending:{request,requestId,context,redirectUri,callbackPath,authorizationUrl:authorization.href,verifier},result:{state:'waiting'},expiresAt:Date.now()+duration,assertBrowser})
  startUrl.searchParams.set('state',state)
  return {state,startUrl:startUrl.href}
 }

 const open=(req:IncomingMessage,res:ServerResponse)=>{
  try{
   if(req.method!=='GET'){sendCallbackPage(res,405,invalid,{Allow:'GET'});return}
   const state=applicationOAuthState(valueOf(query(req),'state')),attempt=lookup(state),pending=attempt?.pending
   if(!attempt||!pending){sendCallbackPage(res,400,invalid);return}
   assertLive(attempt)
   const nonce=pending.nonce?undefined:randomBytes(32).toString('base64url')
   if(nonce)pending.nonce=nonce
   res.writeHead(302,{Location:pending.authorizationUrl,'Cache-Control':'no-store','Referrer-Policy':'no-referrer',...(nonce?{'Set-Cookie':bindingCookie(state,nonce,pending.redirectUri,Math.ceil((attempt.expiresAt-Date.now())/1000))}:{})});res.end()
  }catch{if(!res.headersSent)sendCallbackPage(res,400,invalid);else res.end()}
 }

 const save=async(attempt:Attempt,pending:Pending,code:string)=>{
  const {context,request,requestId,verifier,redirectUri}=pending,c=context.connection,oauth=c.oauth
  if(oauth?.grant!=='authorization_code')throw applicationOAuthUnavailable()
  const timeout=AbortSignal.any([stop.signal,AbortSignal.timeout(Math.max(1,Math.min(15000,attempt.expiresAt-Date.now())))])
  const app=await service(),assertCurrent=()=>{assertLive(attempt);timeout.throwIfAborted()}
  const recheck=async()=>{
   assertCurrent()
   const live=await app.oauthLoginContext(owner,request.connectionId,request.credentialId)
   if(!isDeepStrictEqual(applicationConnectionExecutionIdentity(live.connection),applicationConnectionExecutionIdentity(c))||!isDeepStrictEqual(live.proxy,context.proxy)||(live.credential?.version??0)!==request.expectedCredentialVersion)throw changed()
   assertCurrent()
  }
  await recheck();await app.materials.assertWritable?.(owner,requestId)
  const material=await applicationProxyMaterial(app.materials,owner,c,context.proxy)
  const proxy=material?{authorization:material.authorization,materialId:material.materialId,recheck}:undefined
  http??=createApplicationHttpTransport()
  const key='oauth-login:'+requestId,form=new URLSearchParams({grant_type:'authorization_code',code,redirect_uri:redirectUri,code_verifier:verifier})
  const token=await exchangeApplicationOAuthToken(http.request,c,form,{id:oauth.clientId,...(request.clientSecret?{secret:request.clientSecret}:{})},key,timeout,recheck,proxy)
  const upstreamSubject=await applicationOAuthAccount(http.request,c,token.accessToken,key,timeout,recheck,proxy)
  await recheck()
  return app.saveOAuthLogin(owner,{requestId,...(request.credentialId?{id:request.credentialId}:{}),expectedVersion:request.expectedCredentialVersion,name:request.name,upstreamSubject,material:applicationOAuthLoginMaterial(token,request.clientSecret)},c,assertCurrent)
 }

 const callback=async(req:IncomingMessage,res:ServerResponse)=>{
  try{
   if(req.method!=='GET'){sendCallbackPage(res,405,invalid,{Allow:'GET'});return}
   const url=query(req),state=applicationOAuthState(valueOf(url,'state')),attempt=lookup(state),pending=attempt?.pending
   const browser=readCookie(req,cookieName(state))
   if(!attempt||!pending||url.pathname!==pending.callbackPath||!pending.nonce||!browser||!/^[-_0-9A-Za-z]{43}$/.test(browser)||!timingSafeEqual(Buffer.from(browser),Buffer.from(pending.nonce))){sendCallbackPage(res,400,invalid);return}
   assertLive(attempt)
   attempt.pending=undefined // 先消费，再交换。回调重发不得再次使用授权码。
   const headers={'Set-Cookie':bindingCookie(state,'',pending.redirectUri,0)}
   try{
    const code=valueOf(url,'code'),issuer=valueOf(url,'iss'),error=valueOf(url,'error'),oauth=pending.context.connection.oauth
    if(error!==undefined||!code||!/^[-\x21-\x7e]{1,4096}$/.test(code)||oauth?.grant!=='authorization_code'||issuer!==undefined&&issuer!==oauth.issuer)throw applicationOAuthUnavailable()
    const credential=await save(attempt,pending,code)
    attempt.result={state:'saved',credentialId:credential.id}
    sendCallbackPage(res,200,'授权已保存，可返回 Teloa 工作台。',headers)
   }catch(error){
    const reason=error instanceof WorkError&&error.details?.reason==='oauth-subject-changed'?'account-changed':error instanceof WorkError&&error.code==='teloa/storage-unavailable'?'storage':error instanceof WorkError&&['teloa/version-conflict','teloa/forbidden'].includes(error.code)?'authorization-changed':'provider'
    attempt.result={state:'failed',reason}
    sendCallbackPage(res,400,failed,headers)
   }finally{attempt.expiresAt=Date.now()+duration}
  }catch{if(!res.headersSent)sendCallbackPage(res,400,invalid);else res.end()}
 }
 const unregister=[web?.register({kind:'exact',path:applicationOAuthStartPath,handler:open}),web?.register({kind:'prefix',path:applicationOAuthCallbackPath.slice(0,-1),handler:callback})]
 const timer=setInterval(prune,60_000);timer.unref()
 return {
  async handle(endpoint:typeof applicationOAuthLoginEndpoints[number],input:unknown,assertCurrent:()=>void,assertBrowser:()=>void){
   assertCurrent()
   if(endpoint==='applications/oauth/metadata')return discoverApplicationOAuthMetadata(input,assertCurrent)
   if(endpoint==='applications/oauth/redirect')return {redirectUri:publicUrl(pathForIssuer(readApplicationOAuthIssuer(applicationFields(input,['issuer']).issuer))).href}
   if(endpoint==='applications/oauth/start')return start(input,assertCurrent,assertBrowser)
   const state=applicationOAuthState(applicationFields(input,['state']).state),attempt=lookup(state)
   attempt?.assertBrowser();return attempt?.result??expired
  },
  dispose(){stop.abort();clearInterval(timer);for(const remove of unregister)remove?.();attempts.clear();if(!transport)http?.dispose()},
 }
}
