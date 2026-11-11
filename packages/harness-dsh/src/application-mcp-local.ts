import {createHash,randomUUID} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {CallToolResultSchema,ToolListChangedNotificationSchema,type JSONRPCMessage} from '@modelcontextprotocol/sdk/types.js'
import {AjvJsonSchemaValidator} from '@modelcontextprotocol/sdk/validation/ajv'
import {WorkError,encodedForms,readApplicationMcpToolDefinition,isForbiddenModelHeader,normalizedHeaderName,skillSecretPathSafe,type ApplicationMcpCatalog,type ApplicationMcpTool,type ApplicationMcpToolDefinition} from '@teloa/contract'
import {applicationMcpContext,applicationMcpHash,sameApplicationExecutionIdentity,validateApplicationMaterial,type ApplicationAccessService,type ApplicationCaller,type ApplicationExecutionIdentity,type ApplicationMaterial} from '@teloa/backend'
import type {NetworkRequest} from '@teloa/executor'
import {ContainerMcpTransport} from './application-mcp-stdio.ts'
import type {ApplicationProgramProvider} from './application-program-provider.ts'
import {applicationProxyMaterial} from './application-proxy-credentials.ts'
import {applicationAuthentication,createApplicationHttpTransport,type ApplicationHttpTransport} from './application-http.ts'
import {applicationMcpResult,validateApplicationMcpArguments} from './application-mcp.ts'

type Call={application:string;operation:string;parameters:Record<string,unknown>}
type DiscoveryCheck=NonNullable<Parameters<ApplicationAccessService['beginMcpDiscovery']>[2]>
export type ApplicationBoundaryCheck=(signal:AbortSignal)=>Promise<void>
type Phase={kind:'discovery';check:()=>Promise<void>;stop:AbortController}|{kind:'call';call:Call;check:()=>Promise<void>;beforeSend:()=>Promise<void>;stop:AbortController}
type Entry={key:string;group:string;identity:ApplicationExecutionIdentity;check:ApplicationBoundaryCheck;stop:AbortController;client:Client;transport:ContainerMcpTransport;material:ApplicationMaterial;proxy:Awaited<ReturnType<typeof applicationProxyMaterial>>;catalog?:ApplicationMcpCatalog;dirty:number;validated:number;phase?:Phase;tail:Promise<void>;closing?:Promise<void>;invalidation?:Promise<void>;refreshTimer?:ReturnType<typeof setTimeout>}
const unavailable=()=>new WorkError('teloa/dependency-unavailable','本地 MCP 的身份、任务许可或隔离实例已失效，请核对后重新准备。',{reason:'application-local-mcp-unavailable'})
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
/** 每个固定任务和有效权限范围独立实例；业务调用串行，后台网络不能借用其他调用的许可。 */
export function createApplicationLocalMcpRuntime(owner:string,service:()=>Promise<ApplicationAccessService>,program:ApplicationProgramProvider,http:ApplicationHttpTransport=createApplicationHttpTransport()){
 const entries=new Map<string,Entry>(),openings=new Map<string,Promise<Entry>>(),closing=new Set<Promise<void>>()
 let disposed=false,cleanupFailed=false
 const close=(entry:Entry):Promise<void>=>{
  if(entry.closing)return entry.closing
  clearTimeout(entry.refreshTimer)
  const pending=Promise.resolve().then(()=>entry.transport.close());entry.closing=pending;closing.add(pending)
  entry.stop.abort();entry.phase?.stop.abort();if(entries.get(entry.key)===entry)entries.delete(entry.key)
  void pending.then(()=>closing.delete(pending),()=>{cleanupFailed=true})
  return pending
 }
 const check=async(entry:Entry)=>{if(disposed||cleanupFailed||entry.stop.signal.aborted)throw unavailable();const signal=AbortSignal.any([entry.stop.signal,AbortSignal.timeout(15000)]);await entry.check(signal);await(await service()).assertIdentity(owner,entry.identity);signal.throwIfAborted()}
 const serial=<T>(entry:Entry,signal:AbortSignal,work:()=>Promise<T>):Promise<T>=>{const result=entry.tail.then(async()=>{signal.throwIfAborted();await check(entry);return work()});entry.tail=result.then(()=>{},()=>{});return result}
 const phase=<T>(entry:Entry,current:Phase,signal:AbortSignal,work:(signal:AbortSignal)=>Promise<T>):Promise<T>=>serial(entry,signal,async()=>{
  entry.phase=current;const cancel=()=>{void close(entry).catch(()=>{})};signal.addEventListener('abort',cancel,{once:true})
  try{signal.throwIfAborted();return await work(AbortSignal.any([signal,entry.stop.signal,current.stop.signal]))}
  finally{signal.removeEventListener('abort',cancel);current.stop.abort();if(entry.phase===current)delete entry.phase}
 })
 const invalidate=(entry:Entry):Promise<void>=>entry.invalidation??=(async()=>{try{const api=await service(),started=await api.beginMcpDiscovery(owner,entry.identity);await api.finishMcpDiscovery(owner,entry.identity,started.version,null)}catch{}})().finally(()=>{delete entry.invalidation})
 const network=async(entry:Entry,request:NetworkRequest,signal:AbortSignal):Promise<Response>=>{
  const current=entry.phase;if(!current)throw unavailable()
  const recheck=async()=>{if(entry.phase!==current||current.stop.signal.aborted)throw unavailable();await check(entry);await current.check();if(entry.phase!==current||current.stop.signal.aborted)throw unavailable()}
  await recheck();const rawPath=request.path.split('?')[0]!,base=entry.identity.connection.baseUrl.replace(/\/$/,''),url=new URL(base+request.path)
  if(!skillSecretPathSafe(rawPath)||url.origin!==new URL(base).origin)throw unavailable()
  const auth=entry.identity.connection.definition.authentication,headers=Object.fromEntries(Object.entries(request.headers).filter(([key])=>!isForbiddenModelHeader(key)&&!(auth.kind==='api-key'&&auth.in==='header'&&normalizedHeaderName(key)===normalizedHeaderName(auth.name))));headers['accept-encoding']='identity'
  if(auth.kind==='api-key'&&auth.in==='query')for(const key of [...url.searchParams.keys()])if(key.toLowerCase()===auth.name.toLowerCase())url.searchParams.delete(key)
  applicationAuthentication(entry.identity.connection,entry.material,url,headers)
  const bounded=AbortSignal.any([signal,entry.stop.signal,current.stop.signal,AbortSignal.timeout(15000)]),proxyPermit=entry.proxy?{authorization:entry.proxy.authorization,materialId:entry.proxy.materialId,recheck}:undefined
  const response=await http.request(entry.identity.connection,{url,method:request.method,headers,...(request.body.length?{body:request.body}:{})},bounded,entry.key,recheck,proxyPermit)
  try{
   await recheck()
   const encoding=response.headers.get('content-encoding')
   if(response.status>=300&&response.status<400||encoding&&encoding!=='identity')throw unavailable()
   return response
  }catch(error){await response.body?.cancel().catch(()=>{});throw error}
 }
 const send=async(entry:Entry,message:JSONRPCMessage)=>{
  await check(entry);if(!('method'in message))return
  const current=entry.phase
  if(message.method==='tools/call'){
   if(current?.kind!=='call'||message.params?.name!==current.call.operation||!isDeepStrictEqual(message.params.arguments??{},current.call.parameters)||entry.dirty!==entry.validated)throw unavailable()
   await current.check();await current.beforeSend();return
  }
  if(!['initialize','notifications/initialized','tools/list','ping'].includes(message.method)||message.method!=='ping'&&current?.kind!=='discovery')throw unavailable()
  await current?.check()
 }
 const catalogSecrets=(entry:Entry,tools:ApplicationMcpToolDefinition[])=>{
  const secrets=[...Object.entries(entry.material).filter(([key])=>key!=='username').map(([,value])=>value),...(entry.proxy?.secrets??[])];if(entry.material.username!==undefined&&entry.material.password!==undefined)secrets.push(Buffer.from(entry.material.username+':'+entry.material.password).toString('base64'))
  const forms=secrets.flatMap(value=>[value,...encodedForms(value)]),exposed=(value:unknown):boolean=>typeof value==='string'?forms.some(form=>value.includes(form)):Array.isArray(value)?value.some(exposed):!!value&&typeof value==='object'&&Object.entries(value).some(([key,item])=>exposed(key)||exposed(item))
  if(exposed(tools))throw unavailable()
 }
 const refresh=async(entry:Entry,signal:AbortSignal,guard?:DiscoveryCheck)=>{
  await entry.invalidation
  return phase(entry,{kind:'discovery',check:async()=>{await check(entry);await guard?.()},stop:new AbortController()},signal,async signal=>{
   if(!guard&&entry.catalog&&entry.dirty===entry.validated)return entry.catalog
   const epoch=entry.dirty
   let published=false
   const assertRefreshCurrent:DiscoveryCheck=async db=>{
    await guard?.(db);signal.throwIfAborted();if(entry.dirty!==epoch)throw unavailable()
   }
   try{
    if(!entry.transport.protocolVersion)await entry.client.connect(entry.transport,{signal,timeout:30000})
    const tools:ApplicationMcpToolDefinition[]=[],seen=new Set<string>();let cursor:string|undefined
    if(entry.client.getServerCapabilities()?.tools)do{
     const page=await entry.client.listTools(cursor?{cursor}:undefined,{signal,timeout:30000})
     for(const raw of page.tools){const tool=readApplicationMcpToolDefinition(raw),validator=new AjvJsonSchemaValidator();validator.getValidator(tool.inputSchema);if(tool.outputSchema)validator.getValidator(tool.outputSchema);tools.push(tool)}
     if(tools.length>256||seen.size>=32||page.nextCursor&&seen.has(page.nextCursor))throw unavailable();cursor=page.nextCursor;if(cursor)seen.add(cursor)
    }while(cursor)
    catalogSecrets(entry,tools);await check(entry);if(entry.dirty!==epoch)throw unavailable()
    const catalog=await(await service()).publishLocalMcpCatalog(owner,entry.identity,{tools,protocolVersion:entry.transport.protocolVersion!},assertRefreshCurrent)
    published=true
    await check(entry);signal.throwIfAborted();if(entry.dirty!==epoch)throw unavailable();entry.catalog=catalog;entry.validated=epoch;return catalog
   }catch(error){
    // 目录已成功读取时保留工具下架事实。任务因所需工具失效被拒，不应把已核实目录改成发现失败。
    if(!published||entry.dirty!==epoch)await invalidate(entry)
    await close(entry);if(error instanceof WorkError)throw error;throw unavailable()
   }
  })
 }
 const create=async(key:string,group:string,identity:ApplicationExecutionIdentity,boundary:ApplicationBoundaryCheck,signal:AbortSignal,keepAlive:boolean):Promise<Entry>=>{
  if(disposed||cleanupFailed)throw unavailable();signal.throwIfAborted();await boundary(signal);const api=await service();await api.assertIdentity(owner,identity)
  const source=await program(identity,signal),material=identity.materialId?await api.materials.read(owner,identity.materialId):{},proxy=await applicationProxyMaterial(api.materials,owner,identity.connection,identity.proxy),caps=identity.connection.definition.capabilities
  if(caps.kind!=='mcp'||caps.transport!=='stdio')throw unavailable();if(identity.connection.definition.authentication.kind!=='none')validateApplicationMaterial(identity.connection,material);else if(Object.keys(material).length)throw unavailable()
  await boundary(signal);await api.assertIdentity(owner,identity);signal.throwIfAborted();if(disposed||cleanupFailed)throw unavailable()
  const stop=new AbortController(),client=new Client({name:'teloa-application',version:'1.0.0'},{capabilities:{},jsonSchemaValidator:{getValidator:schema=>new AjvJsonSchemaValidator().getValidator(schema)}}),entry={} as Entry,environment=Object.fromEntries(caps.program.credentials.map(mapping=>[mapping.variable,material[mapping.field]!]))
  const transport=new ContainerMcpTransport(source.executor,{files:source.prepared.files,entry:source.prepared.entry,args:source.prepared.args,environment,isolationKey:key,...(caps.program.baseUrlVariable?{baseUrlVariable:caps.program.baseUrlVariable}:{})},{assertCurrent:()=>check(entry),request:(r,s)=>network(entry,r,s),beforeSend:message=>send(entry,message)},stop.signal)
  Object.assign(entry,{key,group,identity,check:boundary,stop,client,transport,material,proxy,dirty:0,validated:-1,tail:Promise.resolve()})
  for(const prior of entries.values())if(prior.group===group)await close(prior)
  if(entries.size>=12)await close(entries.values().next().value!)
  entries.set(key,entry);client.onerror=()=>{void close(entry).catch(()=>{})};client.onclose=()=>{void close(entry).catch(()=>{})}
  client.setNotificationHandler(ToolListChangedNotificationSchema,async()=>{
   entry.dirty++;delete entry.catalog;entry.phase?.stop.abort()
   if(entry.stop.signal.aborted||entry.refreshTimer)return
   const pending=invalidate(entry)
   if(keepAlive){
    // 同一个仍有效的任务实例合并短时通知。结束的发现实例无需再次启动。
    entry.refreshTimer=setTimeout(()=>{
     delete entry.refreshTimer
     void refresh(entry,AbortSignal.any([entry.stop.signal,AbortSignal.timeout(30000)])).catch(()=>{})
    },50)
    entry.refreshTimer.unref()
   }
   await pending
  })
  return entry
 }
 const ensure=async(key:string,group:string,identity:ApplicationExecutionIdentity,boundary:ApplicationBoundaryCheck,signal:AbortSignal):Promise<Entry>=>{
  let entry=entries.get(key);if(entry?.stop.signal.aborted){await close(entry);entry=undefined}
  if(!entry){let pending=openings.get(key);if(!pending){pending=create(key,group,identity,boundary,signal,true);openings.set(key,pending);void pending.finally(()=>{if(openings.get(key)===pending)openings.delete(key)}).catch(()=>{})}entry=await pending}
  await check(entry);if(!entry.catalog||entry.dirty!==entry.validated)await refresh(entry,signal);await check(entry);return entry
 }
 const scope=async(run:ApplicationCaller,call:Call)=>{const value=await(await service()).mcpProgramScope(owner,run,call);return {...value,key:hash({scope:value.key,identity:applicationMcpContext(value.identity)}),group:run.id+':'+value.identity.binding.id}}
 return {
  async discover(identity:ApplicationExecutionIdentity,guard:DiscoveryCheck,signal:AbortSignal){
   const key=hash({owner,discovery:randomUUID(),identity:applicationMcpContext(identity)}),entry=await create(key,key,identity,async()=>{await guard()},signal,false)
   try{return await refresh(entry,signal,guard)}finally{await close(entry)}
  },
  async prepare(run:ApplicationCaller,call:Call,signal:AbortSignal,boundary:ApplicationBoundaryCheck){
   await boundary(signal);const fixed=await scope(run,call),check=async(signal:AbortSignal)=>{await boundary(signal);const current=await scope(run,call);if(current.key!==fixed.key||!sameApplicationExecutionIdentity(current.identity,fixed.identity))throw unavailable()}
   await ensure(fixed.key,fixed.group,fixed.identity,check,signal)
  },
  async call(run:ApplicationCaller,call:Call,tool:ApplicationMcpTool,signal:AbortSignal,beforeSend:()=>Promise<void>,recheck:()=>Promise<void>){
   const fixed=await scope(run,call),entry=entries.get(fixed.key);if(!entry||!sameApplicationExecutionIdentity(fixed.identity,entry.identity))throw unavailable()
   return phase(entry,{kind:'call',call,check:recheck,beforeSend,stop:new AbortController()},signal,async signal=>{
    const current=entry.catalog?.tools.find(value=>value.name===tool.name&&value.available)
    if(!current||entry.validated!==entry.dirty||current.hash!==tool.hash||current.revision!==tool.revision||applicationMcpHash(current)!==tool.hash)throw unavailable();validateApplicationMcpArguments(current,call.parameters)
    const result=await entry.client.request({method:'tools/call',params:{name:tool.name,arguments:call.parameters}},CallToolResultSchema,{signal,timeout:30000})
    await check(entry);await recheck();signal.throwIfAborted();return applicationMcpResult(result,current,entry.material,entry.proxy?.secrets)
   })
  },
  async dispose(){disposed=true;await Promise.allSettled([...openings.values()]);for(const entry of entries.values())void close(entry).catch(()=>{});try{await Promise.all(closing)}finally{http.dispose()}},
 }
}
export type ApplicationLocalMcpRuntime=ReturnType<typeof createApplicationLocalMcpRuntime>
