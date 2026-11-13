import {WorkError,isForbiddenModelHeader,normalizedHeaderName,skillSecretPathSafe,type ApplicationConnection} from '@teloa/contract'
import type {ApplicationMaterial} from '@teloa/backend'
import type {NetworkRequest} from '@teloa/executor'
import {applicationAuthentication,type ApplicationHttpTransport} from './application-http.ts'

/** The isolated program can reach its configured connection through the host. The caller supplies current authorization. */
export async function forwardApplicationProgramRequest(input:{
 connection:ApplicationConnection
 material:ApplicationMaterial
 proxy?:{authorization:string;materialId:string}|undefined
 transport:ApplicationHttpTransport
 identityKey:string
 request:NetworkRequest
 signal:AbortSignal
 recheck:()=>Promise<void>
}):Promise<Response>{
 const {connection,material,proxy,transport,identityKey,request,signal,recheck}=input
 await recheck()
 const base=connection.baseUrl.replace(/\/$/,''),url=new URL(base+request.path),rawPath=request.path.split('?')[0]!
 const unavailable=()=>new WorkError('teloa/dependency-unavailable','本地应用的网络请求超出连接范围或未取得有效响应。')
 if(!skillSecretPathSafe(rawPath)||url.origin!==new URL(base).origin)throw unavailable()
 const auth=connection.definition.authentication
 const headers=Object.fromEntries(Object.entries(request.headers).filter(([key])=>!isForbiddenModelHeader(key)&&!(auth.kind==='api-key'&&auth.in==='header'&&normalizedHeaderName(key)===normalizedHeaderName(auth.name))))
 headers['accept-encoding']='identity'
 if(auth.kind==='api-key'&&auth.in==='query')for(const key of [...url.searchParams.keys()])if(key.toLowerCase()===auth.name.toLowerCase())url.searchParams.delete(key)
 applicationAuthentication(connection,material,url,headers)
 const proxyPermit=proxy?{authorization:proxy.authorization,materialId:proxy.materialId,recheck}:undefined
 const response=await transport.request(connection,{url,method:request.method,headers,...(request.body.length?{body:request.body}:{})},signal,identityKey,recheck,proxyPermit)
 try{
  await recheck()
  const encoding=response.headers.get('content-encoding')
  if(response.status>=300&&response.status<400||encoding&&encoding!=='identity')throw unavailable()
  return response
 }catch(error){await response.body?.cancel().catch(()=>{});throw error}
}
