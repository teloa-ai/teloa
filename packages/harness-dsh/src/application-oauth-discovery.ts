import {randomUUID} from 'node:crypto'
import {WorkError,readApplicationOAuthMetadata,readApplicationOAuthMetadataRequest,type ApplicationOAuth} from '@teloa/contract'
import {createApplicationHttpTransport} from './application-http.ts'
import type {ApplicationNetworkTarget} from './application-network.ts'
import {readApplicationOAuthJson} from './application-oauth.ts'

const unavailable=()=>new WorkError('teloa/dependency-unavailable','无法读取 OAuth 授权服务器，请核对发行者、网络、代理及证书。')
function advertised(value:unknown,fallback:readonly string[]=[]):readonly string[]{
 if(value===undefined)return fallback
 if(!Array.isArray(value)||value.length>256||value.some(item=>typeof item!=='string'||!item||item.length>256))throw unavailable()
 return value
}

/** 读取固定发行者的元数据。只有端点明确不存在时，才尝试同一发行者的另一种标准路径。 */
export async function discoverApplicationOAuthMetadata(input:unknown,assertCurrent:()=>void){
 const request=readApplicationOAuthMetadataRequest(input)
 const issuer=new URL(request.issuer)
 const path=issuer.pathname.replace(/\/$/,'')
 const paths=['/.well-known/oauth-authorization-server'+path,path+'/.well-known/openid-configuration']
 const id=randomUUID()
 const target:ApplicationNetworkTarget={
  id,version:1,baseUrl:issuer.origin,network:request.network,
  ...(request.tls?{tls:request.tls}:{}),
  ...(request.proxy?{proxy:request.proxy}:{}),
 }
 const transport=createApplicationHttpTransport()
 const signal=AbortSignal.timeout(10000)
 const beforeSend=async()=>{assertCurrent();signal.throwIfAborted()}
 const proxyAccount=request.proxy?.authentication
 const permit=proxyAccount&&request.proxyPassword?{
  materialId:id,
  recheck:beforeSend,
  authorization:'Basic '+Buffer.from(proxyAccount.username+':'+request.proxyPassword).toString('base64'),
 }:undefined
 try{
  for(const [index,pathname] of paths.entries()){
   const url=new URL(issuer.origin)
   url.pathname=pathname
   const response=await transport.request(target,{url,method:'GET',headers:{accept:'application/json','accept-encoding':'identity'}},signal,id,beforeSend,permit)
   if(index===0&&(response.status===404||response.status===410)){
    await response.body?.cancel()
    continue
   }
   const metadata=await readApplicationOAuthJson(response,unavailable)
   assertCurrent()
   signal.throwIfAborted()
   if(metadata.issuer!==request.issuer)throw new WorkError('teloa/dependency-unavailable','OAuth 元数据中的发行者与当前配置不一致。')
   const grants=advertised(metadata.grant_types_supported,['authorization_code','implicit'])
   if(!grants.includes(request.grant))throw new WorkError('teloa/dependency-unavailable','OAuth 授权服务器未声明所选授权方式。')
   const login=request.grant==='authorization_code'
   if(login&&(!advertised(metadata.response_types_supported,['code']).includes('code')||
    !advertised(metadata.code_challenge_methods_supported).includes('S256')))throw new WorkError('teloa/dependency-unavailable','OAuth 用户登录需要授权码和 PKCE S256 支持。')
   const auth=advertised(metadata.token_endpoint_auth_methods_supported,['client_secret_basic'])
   const known:ApplicationOAuth['clientAuthentication'][]=login?['client_secret_basic','client_secret_post','none']:['client_secret_basic','client_secret_post']
   const clientAuthentications=known.filter(method=>auth.includes(method))
   if(!clientAuthentications.length)throw new WorkError('teloa/dependency-unavailable','OAuth 授权服务器未提供当前支持的客户端认证方式。')
   return readApplicationOAuthMetadata({
    issuer:request.issuer,grant:request.grant,tokenEndpoint:metadata.token_endpoint,clientAuthentications,
    ...(login?{authorizationEndpoint:metadata.authorization_endpoint,accountEndpoint:metadata.userinfo_endpoint}:{}),
   },request)
  }
  throw unavailable()
 }catch(error){
  if(error instanceof WorkError)throw error
  throw unavailable()
 }finally{
  transport.dispose()
 }
}
