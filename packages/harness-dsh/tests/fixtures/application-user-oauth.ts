import {createHash,randomUUID} from 'node:crypto'
import {createServer} from 'node:https'
import {createServer as createHttpServer,type Server,type ServerResponse} from 'node:http'
import type {ApplicationOAuthWebServer} from '../../src/application-oauth-login.ts'

const host='127.0.0.1'
async function start(server:Server):Promise<number>{
 await new Promise<void>(resolve=>server.listen(0,host,resolve))
 return (server.address() as {port:number}).port
}
async function close(server:Server):Promise<void>{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))}
function json(res:ServerResponse,status:number,body:unknown){
 res.writeHead(status,{'content-type':'application/json','cache-control':'no-store'})
 res.end(JSON.stringify(body))
}
export async function applicationOAuthCallbackServer(){
 type Route=Parameters<ApplicationOAuthWebServer['register']>[0]
 const routes=new Set<Route>(),server=createHttpServer((req,res)=>{
  const path=new URL(req.url??'/','http://'+host).pathname
  const route=[...routes].find(row=>path===row.path||row.kind==='prefix'&&path.startsWith(row.path+'/'))
  if(route)void route.handler(req,res);else json(res,404,{error:'not_found'})
 })
 const web:ApplicationOAuthWebServer={host,port:await start(server),register:route=>{routes.add(route);return()=>{routes.delete(route)}}}
 return {web,close:()=>close(server)}
}

/** 独立 HTTPS 提供方。授权码和刷新令牌各使用一次，PKCE 在令牌端点验证。 */
export async function applicationUserOAuthServer(tls:{key:string;cert:string},clientSecret?:string){
 const clientId='oauth-user-client',scope='logs.read'
 const control:{subject:string;redirectUri:string;rejectBusiness:boolean;dropNextRefresh?:boolean;beforeTokenReply?:()=>Promise<void>;onToken?:(accessToken:string)=>void}={subject:'upstream-employee',redirectUri:'',rejectBusiness:false}
 const codes=new Map<string,{challenge:string;redirectUri:string;subject:string}>(),refreshTokens=new Map<string,string>(),accessTokens=new Map<string,string>()
 const grants:string[]=[],authorized:string[]=[],accountReads:string[]=[],business:string[]=[],metadataReads:string[]=[],issued:{accessToken:string;refreshToken:string}[]=[]
 let origin='',accountEndpoint=''
 const server=createServer(tls,async(req,res)=>{
  const url=new URL(req.url??'/',origin),authorization=req.headers.authorization??''
  if(req.method==='GET'&&url.pathname==='/.well-known/oauth-authorization-server'){
   metadataReads.push(url.pathname)
   if(authorization||req.headers['proxy-authorization']){json(res,400,{error:'unexpected_credentials'});return}
   json(res,200,{issuer:origin,authorization_endpoint:origin+'/authorize',token_endpoint:origin+'/token',userinfo_endpoint:accountEndpoint,grant_types_supported:['authorization_code'],response_types_supported:['code'],code_challenge_methods_supported:['S256'],token_endpoint_auth_methods_supported:[clientSecret?'client_secret_basic':'none']});return
  }
  if(req.method==='GET'&&url.pathname==='/authorize'){
   const s=url.searchParams,redirectUri=s.get('redirect_uri'),challenge=s.get('code_challenge'),state=s.get('state')
   if(!redirectUri||redirectUri!==control.redirectUri||s.get('client_id')!==clientId||s.get('scope')!==scope||s.get('response_type')!=='code'||s.get('code_challenge_method')!=='S256'||!challenge||!/^[-_0-9A-Za-z]{43}$/.test(challenge)||!state){json(res,400,{error:'invalid_request'});return}
   authorized.push(state);const code='one-time-'+randomUUID()
   codes.set(code,{challenge,redirectUri,subject:control.subject})
   const redirect=new URL(redirectUri);redirect.search=new URLSearchParams({code,state,iss:origin}).toString()
   res.writeHead(302,{location:redirect.href,'cache-control':'no-store'});res.end();return
  }
  if(req.method==='POST'&&url.pathname==='/token'){
   let body='';for await(const part of req)body+=part.toString()
   const form=new URLSearchParams(body),grant=form.get('grant_type')??'';grants.push(grant)
   const clientMatches=clientSecret?authorization==='Basic '+Buffer.from(clientId+':'+clientSecret).toString('base64'):!authorization&&form.get('client_id')===clientId
   if(!clientMatches){json(res,400,{error:'invalid_client'});return}
   let subject:string|undefined
   if(grant==='authorization_code'){
    const code=form.get('code')??'',saved=codes.get(code),verifier=form.get('code_verifier')??''
    if(saved&&form.get('redirect_uri')===saved.redirectUri&&createHash('sha256').update(verifier).digest('base64url')===saved.challenge){subject=saved.subject;codes.delete(code)}
   }else if(grant==='refresh_token'){
    const token=form.get('refresh_token')??'';subject=refreshTokens.get(token);refreshTokens.delete(token)
   }
   if(!subject){json(res,400,{error:'invalid_grant'});return}
   const accessToken='access-'+randomUUID(),refreshToken='refresh-'+randomUUID()
   issued.push({accessToken,refreshToken});accessTokens.set(accessToken,subject);refreshTokens.set(refreshToken,subject);control.onToken?.(accessToken)
   await control.beforeTokenReply?.()
   if(grant==='refresh_token'&&control.dropNextRefresh){control.dropNextRefresh=false;req.socket.destroy();return}
   json(res,200,{token_type:'Bearer',access_token:accessToken,refresh_token:refreshToken,expires_in:1800,scope});return
  }
  const token=authorization.startsWith('Bearer ')?authorization.slice(7):'',subject=accessTokens.get(token)
  if(req.method==='POST'&&url.pathname==='/search'){
   for await(const _part of req){/* 消费业务正文，便于验证同一连接复用。 */}
   business.push(token)
   if(!subject||control.rejectBusiness){json(res,401,{error:'invalid_token'});return}
   json(res,200,{result:'user-oauth-result',subject,token,refresh:issued.find(row=>row.accessToken===token)?.refreshToken});return
  }
  json(res,404,{error:'not_found'})
 })
 origin='https://'+host+':'+await start(server)
 // 账号查询有独立端口，令牌服务本身不处理 /account。
 const accounts=createServer(tls,(req,res)=>{
  if(req.method!=='GET'||req.url!=='/account'){json(res,404,{error:'not_found'});return}
  const subject=accessTokens.get((req.headers.authorization??'').replace(/^Bearer /,''))
  if(!subject){json(res,401,{error:'invalid_token'});return}
  accountReads.push(subject);json(res,200,{sub:subject})
 })
 accountEndpoint='https://'+host+':'+await start(accounts)+'/account'
 return {origin,accountEndpoint,clientId,control,grants,authorized,accountReads,business,metadataReads,issued,async close(){await Promise.all([close(server),close(accounts)])}}
}
