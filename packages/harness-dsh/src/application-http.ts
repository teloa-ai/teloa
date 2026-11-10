import {lookup} from 'node:dns/promises'
import {Agent as HttpsAgent,request as httpsRequest} from 'node:https'
import {Agent as HttpAgent,request as httpRequest} from 'node:http'
import {isIP,type LookupFunction} from 'node:net'
import {Readable} from 'node:stream'
import {getCACertificates} from 'node:tls'
import {WorkError,assertApplicationParameters,readApplicationParameterLimits,type ApplicationConnection,type ApplicationOperationGrant} from '@teloa/contract'
import {validateApplicationMaterial,validateApplicationTls,type ApplicationMaterial} from '@teloa/backend'
import {resolvePublicAddresses,type PublicAddress} from './public-address.ts'
import {readCapped,decodeBody,redactThenCut} from './skill-http-tool.ts'
import {readApplicationHttpScopeText,readApplicationHttpInput,assertApplicationHttpScopeConnection,assertApplicationHttpInputConnection,assertApplicationHttpRequest} from '@teloa/contract'

export type ApplicationHttpRequest={url:URL;method:string;headers:Record<string,string>;body?:string}
export type ApplicationHttpTransport={request:(connection:ApplicationConnection,request:ApplicationHttpRequest,signal:AbortSignal,identityKey:string,beforeSend?:()=>Promise<void>)=>Promise<Response>;dispose:()=>void}
/** 按固定命名操作或单独授权的 HTTP 范围构造请求；身份与连接均由宿主提供。 */
export function applicationHttpRequest(c:ApplicationConnection,grant:ApplicationOperationGrant,parameters:Record<string,unknown>,material:ApplicationMaterial):ApplicationHttpRequest{
 if(c.definition.capabilities.kind!=='http')throw new WorkError('teloa/unavailable','此应用尚未接入 HTTP 执行器。')
 if(grant.httpScope!==undefined){
  const scope=readApplicationHttpScopeText(grant.httpScope),input=readApplicationHttpInput(parameters)
  assertApplicationHttpScopeConnection(c,scope);assertApplicationHttpInputConnection(c,input)
  const rule=assertApplicationHttpRequest(scope,input),url=new URL(c.baseUrl.replace(/\/$/,'')+input.path),headers:Record<string,string>={'accept':'application/json, text/plain','accept-encoding':'identity',...input.headers}
  if(url.origin!==new URL(c.baseUrl).origin)throw new WorkError('teloa/forbidden','请求不能扩大应用连接目标。')
  for(const [key,value] of Object.entries(input.query))url.searchParams.set(key,value)
  let body:string|undefined
  if(rule.body.kind==='json'){body=JSON.stringify(input.body);headers['content-type']='application/json'}
  else if(rule.body.kind==='form'){body=new URLSearchParams(input.body as Record<string,string>).toString();headers['content-type']='application/x-www-form-urlencoded'}
  else if(rule.body.kind==='text'){body=input.body as string;headers['content-type']=rule.body.contentType}
  applicationAuthentication(c,material,url,headers)
  return {url,method:input.method,headers,...(body===undefined?{}:{body})}
 }
 const operation=c.definition.capabilities.operations.find(row=>row.id===grant.operation)
 if(!operation)throw new WorkError('teloa/forbidden','此操作不在固定应用版本中。')
 assertApplicationParameters(operation,parameters,readApplicationParameterLimits(JSON.parse(grant.parameterLimits)))
 const headers:Record<string,string>={accept:'application/json, text/plain', 'accept-encoding':'identity'},query=new URLSearchParams(),form=new URLSearchParams(),json:Record<string,string|number|boolean>=Object.create(null)
 let path=operation.path,body:string|undefined
 for(const parameter of operation.parameters){const value=parameters[parameter.name];if(value===undefined)continue;const text=String(value)
  if(parameter.in==='path'){
   // 每个路径参数只能占一个普通片段，禁止点段和二次解码改变操作路由。
   if(!text||text==='.'||text==='..'||/[\/%\\?#\x00-\x20\x7f]/.test(text))throw new WorkError('teloa/invalid-input','路径参数只能是单个普通路径片段。')
   path=path.replace('{'+parameter.target+'}',encodeURIComponent(text))
  }else if(parameter.in==='query')query.set(parameter.target,text)
  else if(parameter.in==='header'){if(/[^\t\x20-\x7e]/.test(text))throw new WorkError('teloa/invalid-input','请求头参数含无效字符。');headers[parameter.target.toLowerCase()]=text}
  else if(parameter.in==='form')form.set(parameter.target,text)
  else json[parameter.target]=value
 }
 const base=new URL(c.baseUrl),url=new URL(c.baseUrl.replace(/\/$/,'')+path)
 if(url.origin!==base.origin)throw new WorkError('teloa/forbidden','操作不能扩大固定连接目标。')
 for(const [key,value] of query)url.searchParams.set(key,value)
 if(operation.parameters.some(row=>row.in==='form')){body=form.toString();headers['content-type']='application/x-www-form-urlencoded'}
 else if(operation.parameters.some(row=>row.in==='json')){body=JSON.stringify(json);headers['content-type']='application/json'}
 applicationAuthentication(c,material,url,headers)
 return {url,method:operation.method,headers,...(body===undefined?{}:{body})}
}
export function applicationAuthentication(c:ApplicationConnection,material:ApplicationMaterial,url:URL,headers:Record<string,string>):void{
 const auth=c.definition.authentication
 if(auth.kind==='none'){if(Object.keys(material).length)throw new WorkError('teloa/forbidden','无认证应用不能注入凭据。')}
 else{
  validateApplicationMaterial(c,material)
  if(auth.kind==='bearer')headers.authorization='Bearer '+material.token
  else if(auth.kind==='basic')headers.authorization='Basic '+Buffer.from(material.username+':'+material.password).toString('base64')
  else if(auth.kind==='api-key'){const value=(auth.scheme?auth.scheme+' ':'')+material.key;if(auth.in==='header')headers[auth.name.toLowerCase()]=value;else url.searchParams.set(auth.name,value)}
 }
}
/** 连接、绑定和材料版本分别隔离套接字；DNS 在每次请求前核验并钉住，不重定向或重试。 */
export function createApplicationHttpTransport():ApplicationHttpTransport{
 const agents=new Map<string,HttpAgent|HttpsAgent>()
 return {
  request:async(c,request,signal,identityKey,beforeSend)=>{
   if(!identityKey)throw new WorkError('teloa/forbidden','应用连接池缺少固定调用身份。')
   signal.throwIfAborted();if(request.url.origin!==new URL(c.baseUrl).origin)throw new WorkError('teloa/forbidden','应用请求不能扩大固定连接目标。');const host=request.url.hostname.replace(/^\[|\]$/g,'');let addresses:PublicAddress[]
   if(c.tls&&request.url.protocol!=='https:')throw new WorkError('teloa/invalid-input','自定义信任证书只能用于 HTTPS 连接。')
   if(c.network==='public')addresses=await resolvePublicAddresses(host,signal)
   else{
    const family=isIP(host);let abort=()=>{}
    try{const cancelled=new Promise<never>((_,reject)=>{abort=()=>reject(signal.reason);signal.addEventListener('abort',abort,{once:true})});addresses=family?[{address:host,family:family as 4|6}]:(await Promise.race([lookup(host,{all:true}),cancelled])).map(row=>({address:row.address,family:row.family as 4|6}))}finally{signal.removeEventListener('abort',abort)}
   }
   signal.throwIfAborted();if(!addresses.length||addresses.some(row=>!isIP(row.address)||![4,6].includes(row.family)))throw new WorkError('teloa/dependency-unavailable','无法解析固定应用连接。')
   const secure=request.url.protocol==='https:',key=c.id+':'+c.version+':'+identityKey;let agent=agents.get(key)
   if(!agent){
    validateApplicationTls(c.tls)
    if(agents.size>=64){const first=agents.keys().next().value!;agents.get(first)!.destroy();agents.delete(first)}
    const options={keepAlive:true,maxSockets:4,maxFreeSockets:1,timeout:30000}
    agent=secure?new HttpsAgent({...options,rejectUnauthorized:true,...(c.tls?{ca:[...getCACertificates('default'),c.tls.caBundle]}:{})}):new HttpAgent(options);agents.set(key,agent)
   }
   const pinned=((_hostname:string,options:{all?:boolean},callback:(error:Error|null,...rest:unknown[])=>void)=>options.all?callback(null,addresses):callback(null,addresses[0]!.address,addresses[0]!.family)) as LookupFunction
   signal.throwIfAborted()
   return new Promise<Response>((resolve,reject)=>{
    const req=(secure?httpsRequest:httpRequest)(request.url,{method:request.method,headers:request.headers,signal,agent,lookup:pinned},res=>{
     const status=res.statusCode??0;if(status<200||status>599){res.destroy();reject(new WorkError('teloa/invalid-host-response','应用返回了无效状态码。'));return}
     const headers=new Headers();for(const [key,value] of Object.entries(res.headers)){if(typeof value==='string')headers.set(key,value);else if(Array.isArray(value))for(const part of value)headers.append(key,part)}
     if(status===204||status===304){res.resume();resolve(new Response(null,{status,headers}));return}
     resolve(new Response(Readable.toWeb(res) as ReadableStream<Uint8Array>,{status,headers}))
    });req.on('error',reject)
    // 等待连接池排队后再核验。请求头和正文在此之前都不交给套接字。
    req.once('socket',()=>{void(async()=>{await beforeSend?.();signal.throwIfAborted();if(request.body!==undefined)req.write(request.body);req.end()})().catch(error=>{req.destroy();reject(error)})})
   })
  },
  dispose:()=>{for(const agent of agents.values())agent.destroy();agents.clear()},
 }
}
export async function applicationHttpResponse(response:Response,material:ApplicationMaterial):Promise<string>{
 if(response.status>=300&&response.status<400){await response.body?.cancel();throw new WorkError('teloa/forbidden','应用返回重定向，已停止；请在连接配置中核对最终地址。')}
 const type=response.headers.get('content-type')??'',encoding=response.headers.get('content-encoding'),textual=/^(?:application\/(?:json|[a-z0-9.+-]+\+json|xml|x-ndjson)|text\/(?:plain|csv|html|markdown|xml))(?:;|$)/i.test(type)
 if(!textual||encoding&&encoding.toLowerCase()!=='identity'){await response.body?.cancel();return JSON.stringify({status:response.status,body:null,message:'应用返回了不支持的内容类型或压缩响应。'})}
 const raw=await readCapped(response),decoded=decodeBody(raw.data,raw.over,type)
 const known=Object.values(material);if(material.username!==undefined&&material.password!==undefined)known.push(Buffer.from(material.username+':'+material.password).toString('base64'))
 return JSON.stringify({status:response.status,truncated:raw.over,body:decoded?redactThenCut(decoded.text,decoded.cut,known):null})
}
