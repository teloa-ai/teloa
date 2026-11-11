import {applicationProxyMaterial} from './application-proxy-credentials.ts'
import {resolveApplicationOAuthIdentity} from './application-oauth-user.ts'
import {AsyncLocalStorage} from 'node:async_hooks'
import {isDeepStrictEqual} from 'node:util'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {StreamableHTTPClientTransport} from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import {ToolListChangedNotificationSchema,CallToolResultSchema,type CallToolResult} from '@modelcontextprotocol/sdk/types.js'
import {AjvJsonSchemaValidator} from '@modelcontextprotocol/sdk/validation/ajv'
import {WorkError,applicationFields,applicationId,encodedForms,redactSecrets,readApplicationSubject,readApplicationMcpToolDefinition,type ApplicationMcpCatalog,type ApplicationMcpTool,type ApplicationMcpToolDefinition} from '@teloa/contract'
import {applicationMcpContext,applicationMcpHash,validateApplicationMaterial,type ApplicationAccessService,type ApplicationExecutionIdentity,type ApplicationMaterial} from '@teloa/backend'
import {applicationAuthentication,applicationHttpResponse,createApplicationHttpTransport,type ApplicationHttpTransport} from './application-http.ts'
import type {ApplicationCaller} from './application-tool.ts'
import type {ApplicationLocalMcpRuntime,ApplicationBoundaryCheck} from './application-mcp-local.ts'

type DiscoveryCheck=NonNullable<Parameters<ApplicationAccessService['beginMcpDiscovery']>[2]>
type Call={application:string;operation:string;parameters:Record<string,unknown>}
type Entry={discoveryCheck?:DiscoveryCheck|undefined;identity:ApplicationExecutionIdentity;client:Client;transport:StreamableHTTPClientTransport;stop:AbortController;material:ApplicationMaterial;proxySecrets:string[];oauthSecrets:Set<string>;catalog?:ApplicationMcpCatalog|undefined;pending?:Promise<ApplicationMcpCatalog>|undefined;dirty:number;validated:number;broken:boolean;closed:boolean;timer?:ReturnType<typeof setTimeout>|undefined}
type ActiveCall={entry:Entry;call:Call;signal:AbortSignal;beforeSend:()=>Promise<void>;recheck?:()=>Promise<void>}
const unavailable=()=>new WorkError('teloa/dependency-unavailable','MCP 目录未就绪或连接已失效，请核对应用连接并重新发现工具。',{reason:'application-mcp-unavailable'})
/** 按完整 Schema 有界复用，独立编译避免不同身份的同名 $id 命中旧规则。 */
const validators=new Map<string,ReturnType<AjvJsonSchemaValidator['getValidator']>>()
const validator=(schema:Record<string,unknown>)=>{
 const key=JSON.stringify(schema),cached=validators.get(key)
 if(cached){validators.delete(key);validators.set(key,cached);return cached}
 const compiled=new AjvJsonSchemaValidator().getValidator(schema)
 if(validators.size>=64)validators.delete(validators.keys().next().value!)
 validators.set(key,compiled);return compiled
}
export function validateApplicationMcpArguments(tool:ApplicationMcpTool,parameters:Record<string,unknown>):void{try{if(!validator(tool.inputSchema)(parameters).valid)throw Error()}catch{throw new WorkError('teloa/invalid-input','参数不符合已授权 MCP 工具的输入结构。')}}
export function applicationMcpResult(result:CallToolResult,tool:ApplicationMcpTool,material:ApplicationMaterial,additionalSecrets:string[]=[]):Promise<string>{
 if(tool.outputSchema&&!result.isError&&(!result.structuredContent||!validator(tool.outputSchema)(result.structuredContent).valid))throw unavailable()
 const known=[...Object.values(material),...additionalSecrets];if(material.username!==undefined&&material.password!==undefined)known.push(Buffer.from(material.username+':'+material.password).toString('base64'))
 const scrub=(value:unknown):unknown=>typeof value==='string'?redactSecrets(value,known):Array.isArray(value)?value.map(scrub):value&&typeof value==='object'?Object.fromEntries(Object.entries(value).map(([key,item])=>[redactSecrets(key,known),scrub(item)])):value
 return applicationHttpResponse(new Response(JSON.stringify(scrub(result)),{headers:{'content-type':'application/json'}}),material)
}
export function boundedApplicationMcpResponse(response:Response,stream:boolean):Response{
 if(!response.body)return response
 let size=0,frame=0,line=0,cr=false
 const body=response.body.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({transform(chunk,controller){
  if(stream){for(const byte of chunk){
   // SSE 支持 LF、CRLF 和 CR；按帧限制，不能让后面的空行掩盖已超限的帧。
   if(++frame>1024*1024)throw unavailable()
   if(byte===10&&cr){cr=false;continue}
   cr=byte===13
   if(byte===10||byte===13){if(line===0)frame=0;line=0}else line++
  }}else if((size+=chunk.length)>2*1024*1024)throw unavailable()
  controller.enqueue(chunk)
 }}))
 return new Response(body,{status:response.status,headers:response.headers})
}
/** 每个真实绑定和材料版本独立握手；不向全局原生工具表注册远端工具。 */
export function createApplicationMcpRuntime(owner:string,service:()=>Promise<ApplicationAccessService>,http:ApplicationHttpTransport=createApplicationHttpTransport(),local?:ApplicationLocalMcpRuntime){
 const entries=new Map<string,Entry>(),active=new AsyncLocalStorage<ActiveCall>();let disposed=false
 const close=(entry:Entry)=>{entry.closed=true;clearTimeout(entry.timer);entry.stop.abort();void entry.client.close().catch(()=>{})}
 const check=async(entry:Entry)=>{if(disposed||entry.closed||entry.broken)throw unavailable();await(await service()).assertIdentity(owner,entry.identity)}
 const refresh=(entry:Entry,signal:AbortSignal,guard?:DiscoveryCheck):Promise<ApplicationMcpCatalog>=>{
  if(entry.pending)return entry.pending
  const epoch=entry.dirty;entry.discoveryCheck=guard
  entry.pending=(async()=>{
   const api=await service();await check(entry);const started=await api.beginMcpDiscovery(owner,entry.identity,guard)
   try{
    // SDK 的可选 sessionId getter 返回 undefined，与其 Transport 在 exactOptionalPropertyTypes 下的声明不一致。
    if(!entry.transport.protocolVersion)await entry.client.connect(entry.transport as Parameters<Client['connect']>[0],{signal,timeout:30000})
    const tools:ApplicationMcpToolDefinition[]=[],cursors=new Set<string>();let cursor:string|undefined
    if(entry.client.getServerCapabilities()?.tools){
     do{signal.throwIfAborted();const page=await entry.client.listTools(cursor?{cursor}:undefined,{signal,timeout:30000});for(const raw of page.tools){const tool=readApplicationMcpToolDefinition(raw);validator(tool.inputSchema);if(tool.outputSchema)validator(tool.outputSchema);tools.push(tool)}
      if(tools.length>256||cursors.size>=32||page.nextCursor&&cursors.has(page.nextCursor))throw unavailable();cursor=page.nextCursor;if(cursor)cursors.add(cursor)
     }while(cursor)
    }
    // 不把上游意外回显的凭据保存成目录或模型提示。
    const secrets=[...Object.entries(entry.material).filter(([key])=>key!=='username').map(([,value])=>value),...entry.proxySecrets,...entry.oauthSecrets]
    if(entry.material.username!==undefined&&entry.material.password!==undefined)secrets.push(Buffer.from(entry.material.username+':'+entry.material.password).toString('base64'))
    const forms=secrets.flatMap(value=>[value,...encodedForms(value)])
    const exposed=(value:unknown):boolean=>typeof value==='string'?forms.some(form=>value.includes(form)):Array.isArray(value)?value.some(exposed):!!value&&typeof value==='object'&&Object.entries(value).some(([key,item])=>exposed(key)||exposed(item))
    if(exposed(tools))throw unavailable()
    await check(entry);if(epoch!==entry.dirty)throw unavailable()
    const catalog=await api.finishMcpDiscovery(owner,entry.identity,started.version,{tools,protocolVersion:entry.transport.protocolVersion!},guard);entry.catalog=catalog;entry.validated=epoch;return catalog
   }catch{await api.finishMcpDiscovery(owner,entry.identity,started.version,null).catch(()=>{});entry.catalog=undefined;throw unavailable()}
  })().finally(()=>{entry.pending=undefined;entry.discoveryCheck=undefined})
  return entry.pending
 }
 const ensureInternal=async(identity:ApplicationExecutionIdentity,signal:AbortSignal,force=false,guard?:DiscoveryCheck):Promise<Entry>=>{
  if(disposed)throw unavailable();signal.throwIfAborted();await guard?.()
  const key=JSON.stringify(applicationMcpContext(identity));let entry=entries.get(key)
  if(entry?.broken||entry?.closed){close(entry);entries.delete(key);entry=undefined}
  if(!entry){
   const api=await service(),userLogin=identity.connection.oauth?.grant==='authorization_code'
   const material=identity.materialId&&!userLogin?await api.materials.read(owner,identity.materialId):{},proxyMaterial=await applicationProxyMaterial(api.materials,owner,identity.connection,identity.proxy)
   if(disposed)throw unavailable();signal.throwIfAborted()
   const stop=new AbortController(),client=new Client({name:'teloa-application',version:'1.0.0'},{capabilities:{},jsonSchemaValidator:{getValidator:schema=>new AjvJsonSchemaValidator().getValidator(schema)}})
   const current={} as Entry
   const transport=new StreamableHTTPClientTransport(new URL(identity.connection.baseUrl),{reconnectionOptions:{maxReconnectionDelay:0,initialReconnectionDelay:0,reconnectionDelayGrowFactor:1,maxRetries:0},fetch:async(input,init)=>{
    const url=new URL(input instanceof Request?input.url:String(input));if(url.href!==new URL(identity.connection.baseUrl).href)throw unavailable()
    const method=init?.method??'GET',headers=Object.fromEntries(new Headers(init?.headers));if(!['GET','POST','DELETE'].includes(method)||init?.body!==undefined&&typeof init.body!=='string')throw unavailable()
    const call=active.getStore(),message=typeof init?.body==='string'?JSON.parse(init.body):undefined,invocation=message?.method==='tools/call'
    if(invocation&&(!call||call.entry!==current||message.params?.name!==call.call.operation||!isDeepStrictEqual(message.params.arguments??{},call.call.parameters)))throw unavailable()
    if(message?.method&&!['initialize','notifications/initialized','notifications/cancelled','tools/list','tools/call','ping'].includes(message.method))throw unavailable()
    const requestSignal=AbortSignal.any([stop.signal,...(init?.signal?[init.signal]:[]),...(invocation&&call?[call.signal]:method==='GET'?[]:[AbortSignal.timeout(30000)])])
    const recheck=async()=>{await check(current);if(!invocation)await current.discoveryCheck?.();else await call?.recheck?.()},proxyPermit=proxyMaterial?{authorization:proxyMaterial.authorization,materialId:proxyMaterial.materialId,recheck}:undefined
    let token:Awaited<ReturnType<typeof resolveApplicationOAuthIdentity>>|undefined
    const callMaterial=userLogin&&identity.materialId?await api.materials.read(owner,identity.materialId):material
    if(identity.connection.definition.authentication.kind==='oauth2'){
     validateApplicationMaterial(identity.connection,callMaterial);if(!identity.credential||!identity.materialId)throw unavailable()
     token=await resolveApplicationOAuthIdentity(http,identity.connection,{owner,credential:identity.credential,materialId:identity.materialId,material:callMaterial,store:api.materials,recheck},requestSignal,proxyPermit)
     for(const secret of token.secrets)current.oauthSecrets.add(secret)
     if(current.oauthSecrets.size>128){current.broken=true;throw unavailable()}
    }
    applicationAuthentication(identity.connection,callMaterial,url,headers,token?.accessToken);headers['accept-encoding']='identity'
    const response=await http.request(identity.connection,{url,method,headers,...(typeof init?.body==='string'?{body:init.body}:{})},requestSignal,key,async()=>{await recheck();if(invocation){if(current.dirty!==current.validated||current.pending)throw unavailable();await call!.beforeSend()}},proxyPermit)
    if(response.status===401)await token?.invalidate().catch(()=>{})
    if(response.status>=300&&response.status<400||response.headers.get('content-encoding')&&response.headers.get('content-encoding')!=='identity'){await response.body?.cancel();throw unavailable()}
    return boundedApplicationMcpResponse(response,response.ok&&(response.headers.get('content-type')??'').startsWith('text/event-stream'))
   }})
   // 材料读取后再原子替换，避免并发创建不同身份时绕过容量或留下同绑定的旧会话。
   for(const [oldKey,old] of entries)if(old.identity.binding.id===identity.binding.id){close(old);entries.delete(oldKey)}
   if(entries.size>=32){const first=entries.keys().next().value!;close(entries.get(first)!);entries.delete(first)}
   Object.assign(current,{identity,material,proxySecrets:proxyMaterial?.secrets??[],oauthSecrets:new Set<string>(),stop,client,transport,dirty:0,validated:-1,broken:false,closed:false});entry=current;entries.set(key,entry)
   const broken=()=>{if(current.closed)return;current.broken=true;current.catalog=undefined;void service().then(async api=>{const begun=await api.beginMcpDiscovery(owner,identity);await api.finishMcpDiscovery(owner,identity,begun.version,null)}).catch(()=>{})}
   client.onerror=broken;client.onclose=broken
   client.setNotificationHandler(ToolListChangedNotificationSchema,async()=>{
    current.dirty++;current.catalog=undefined
    // 立即令后续调用失效，批量通知只合并一次刷新；无需每次业务调用重读整个目录。
    if(current.timer)return
    current.timer=setTimeout(()=>{current.timer=undefined;void refresh(current,AbortSignal.any([stop.signal,AbortSignal.timeout(30000)])).catch(()=>{})},50);current.timer.unref()
   })
  }
  if(force)entry.dirty++
  if(!entry.catalog||entry.validated!==entry.dirty)await refresh(entry,signal,guard)
  await check(entry);if(!entry.catalog||entry.validated!==entry.dirty)throw unavailable();return entry
 }
 const ensureLocks=new Map<string,Promise<void>>()
 const ensure=(identity:ApplicationExecutionIdentity,signal:AbortSignal,force=false,guard?:DiscoveryCheck):Promise<Entry>=>{const key=JSON.stringify(applicationMcpContext(identity)),result=(ensureLocks.get(key)??Promise.resolve()).then(()=>ensureInternal(identity,signal,force,guard)),tail=result.then(()=>{},()=>{});ensureLocks.set(key,tail);void tail.then(()=>{if(ensureLocks.get(key)===tail)ensureLocks.delete(key)});return result}
 return {
  async discover(input:unknown,assertCurrent:(...args:Parameters<DiscoveryCheck>)=>void|Promise<void>=()=>{},signal=AbortSignal.timeout(30000)){const row=applicationFields(input,['requestId','subject','connectionId']);applicationId(row.requestId);await assertCurrent();const identity=await(await service()).resolveIdentity(owner,readApplicationSubject(row.subject),applicationId(row.connectionId));if(identity.connection.definition.capabilities.kind!=='mcp')throw unavailable();if(identity.connection.definition.capabilities.transport==='stdio'){if(!local)throw unavailable();return local.discover(identity,async db=>{await assertCurrent(db)},signal)}const entry=await ensure(identity,signal,true,async db=>{await assertCurrent(db)});await assertCurrent();return entry.catalog!},
  async prepare(run:ApplicationCaller,call:Call,signal:AbortSignal,boundary?:ApplicationBoundaryCheck){const identity=await(await service()).mcpIdentityForRun(owner,run,call);if(identity?.connection.definition.capabilities.kind==='mcp'&&identity.connection.definition.capabilities.transport==='stdio'){if(!local||!boundary)throw unavailable();await local.prepare(run,call,signal,boundary)}else if(identity)await ensure(identity,signal)},
  async call(run:ApplicationCaller,call:Call,tool:ApplicationMcpTool,signal:AbortSignal,beforeSend:()=>Promise<void>,recheck?:()=>Promise<void>):Promise<string>{
   const identity=await(await service()).mcpIdentityForRun(owner,run,call);if(!identity)throw unavailable();if(identity.connection.definition.capabilities.kind==='mcp'&&identity.connection.definition.capabilities.transport==='stdio'){if(!local||!recheck)throw unavailable();return local.call(run,call,tool,signal,beforeSend,recheck)}const entry=await ensure(identity,signal),current=entry.catalog?.tools.find(value=>value.name===tool.name&&value.available)
   if(!current||current.hash!==tool.hash||current.revision!==tool.revision||applicationMcpHash(current)!==tool.hash)throw unavailable();validateApplicationMcpArguments(current,call.parameters)
   const result=await active.run({entry,call,signal,beforeSend,...(recheck?{recheck}:{})},()=>entry.client.request({method:'tools/call',params:{name:tool.name,arguments:call.parameters}},CallToolResultSchema,{signal,timeout:30000}))
   return applicationMcpResult(result,current,entry.material,[...entry.proxySecrets,...entry.oauthSecrets])
  },
  dispose(){disposed=true;for(const entry of entries.values())close(entry);entries.clear();http.dispose();return local?.dispose()},
 }
}
export type ApplicationMcpRuntime=ReturnType<typeof createApplicationMcpRuntime>
