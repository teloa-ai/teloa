import {applicationProxyMaterial} from './application-proxy-credentials.ts'
import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import type {Context} from '@deepseek-ai/cordis'
import {defineTool,type ToolExecution,type PreToolDecision} from '@deepseek-ai/dsh-tools'
import {WorkError,applicationCallToolName,readApplicationCall} from '@teloa/contract'
import type {ApplicationAccessService,ApplicationCaller} from '@teloa/backend'
import {sameApplicationExecutionIdentity,validateApplicationMaterial} from '@teloa/backend'
import {applicationBusinessHttpRequest,applicationAuthentication,applicationHttpResponse,createApplicationHttpTransport,type ApplicationHttpTransport} from './application-http.ts'
import {signApplicationHttpRequest} from './application-http-signatures.ts'
import {resolveApplicationOAuthIdentity} from './application-oauth-user.ts'
import {bodyPreview,redactThenCut} from './application-response.ts'
import {validateApplicationMcpArguments,type ApplicationMcpRuntime} from './application-mcp.ts'
import {runApplicationCli} from './application-cli.ts'
import type {ApplicationProgramProvider} from './application-program-provider.ts'

export type {ApplicationCaller} from '@teloa/backend'
export type PreparedApplicationCall={call:ReturnType<typeof readApplicationCall>;run:ApplicationCaller;source?:{skill:string;installationId:string;bundleHash:string};requireConfirmed?:true}
type Ports={owner:string;service:()=>Promise<ApplicationAccessService>;caller:(exec:ToolExecution,args:unknown)=>Promise<ApplicationCaller>;approvalPolicy:(exec:ToolExecution)=>string|undefined;transport?:ApplicationHttpTransport;mcp?:ApplicationMcpRuntime;program?:ApplicationProgramProvider;prepare?:(exec:ToolExecution)=>Promise<PreparedApplicationCall>;tool?:{name:string;description:string;parameters:Record<string,{type:'string';required?:true}>}}
const prepare=async(ports:Pick<Ports,'caller'|'prepare'>,exec:ToolExecution):Promise<PreparedApplicationCall>=>ports.prepare?ports.prepare(exec):{call:readApplicationCall(exec.arguments),run:await ports.caller(exec,exec.arguments)}
const callId=(runId:string,id:string)=>{const hash=createHash('sha256').update(runId+'\0'+id).digest('hex');return hash.slice(0,8)+'-'+hash.slice(8,12)+'-4'+hash.slice(13,16)+'-8'+hash.slice(17,20)+'-'+hash.slice(20,32)}
/** 同一原生 callId 的网络结果未知时不自动重发。身份只由宿主可信运行解析。 */
export async function executeApplicationCall(ports:Pick<Ports,'owner'|'service'|'caller'|'mcp'|'program'|'prepare'>,exec:ToolExecution,transport:ApplicationHttpTransport):Promise<string>{
 const prepared=await prepare(ports,exec),{call,run}=prepared,service=await ports.service()
 const boundary=async(signal:AbortSignal)=>{signal.throwIfAborted();if(!isDeepStrictEqual(prepared,await prepare(ports,{...exec,signal})))throw new WorkError('teloa/version-conflict','本地程序所属工作、来源或参数已变化。')}
 await ports.mcp?.prepare(run,call,exec.signal,boundary)
 const authorization=await service.authorize(ports.owner,run,call),c=authorization.fixed.connection,material=authorization.materialId?await service.materials.read(ports.owner,authorization.materialId):{},proxyMaterial=await applicationProxyMaterial(service.materials,ports.owner,c,authorization.proxy)
 const signal=AbortSignal.any([exec.signal,AbortSignal.timeout(30000)]),recheck=async()=>{
  if(!isDeepStrictEqual(prepared,await prepare(ports,exec)))throw new WorkError('teloa/version-conflict','应用调用的运行身份、来源或参数已变化。')
  const current=await service.authorize(ports.owner,run,call)
  if(current.materialId!==authorization.materialId||!isDeepStrictEqual(current.proxy,authorization.proxy)||!isDeepStrictEqual(current.grant,authorization.grant)||authorization.cliIdentity&&(!current.cliIdentity||!sameApplicationExecutionIdentity(current.cliIdentity,authorization.cliIdentity)))throw new WorkError('teloa/version-conflict','应用密钥或授权在发送前变化，请重新核对本次操作。')
 },proxyPermit=proxyMaterial?{authorization:proxyMaterial.authorization,materialId:proxyMaterial.materialId,recheck}:undefined
 let oauth:Awaited<ReturnType<typeof resolveApplicationOAuthIdentity>>|undefined
 if(c.definition.authentication.kind!=='none')validateApplicationMaterial(c,material)
 else if(Object.keys(material).length)throw new WorkError('teloa/forbidden','无认证应用不能注入凭据。')
 const request=c.definition.capabilities.kind==='http'?applicationBusinessHttpRequest(c,authorization.grant,call.parameters):undefined
 if(authorization.mcpTool){if(!ports.mcp)throw new WorkError('teloa/unavailable','MCP 执行器尚未接入。');validateApplicationMcpArguments(authorization.mcpTool,call.parameters)}
 if(c.definition.capabilities.kind==='cli'&&(!authorization.cliIdentity||!ports.program))throw new WorkError('teloa/unavailable','命令行应用执行器尚未接入。')
 const {expiresAt:_expiresAt,refreshPending:_refreshPending,...secretMaterial}=material
 const requestSecrets=[...Object.values(secretMaterial),...(proxyMaterial?.secrets??[])];if(material.username!==undefined&&material.password!==undefined)requestSecrets.push(Buffer.from(material.username+':'+material.password).toString('base64'))
 const requestMetadata=request?{method:request.method,path:redactThenCut(request.url.pathname,request.url.pathname.length,requestSecrets),...(prepared.source?{source:prepared.source}:{})}:prepared.source?{source:prepared.source}:undefined
 exec.signal.throwIfAborted();const id=callId(run.id,exec.callId),attempt=await service.beginCall(ports.owner,{id,runId:run.id,connectionId:c.id,credentialId:authorization.credential?.id??null,materialRevision:authorization.credential?.materialRevision??null,...(authorization.proxy?{proxyMaterialRevision:authorization.proxy.credential.materialRevision}:{}),operation:call.operation,request:call,...(requestMetadata?{requestMetadata}:{})})
 if(!attempt.send){if(prepared.requireConfirmed&&attempt.outcome!=='complete')throw new WorkError('teloa/dependency-unavailable','原应用操作未取得可确认结果；脚本不能继续或自动重放。',{reason:'application-outcome-unknown'});return attempt.result}
 let sent=false
 try{
  if(!authorization.mcpTool&&c.definition.authentication.kind==='oauth2'){
   if(!authorization.credential||!authorization.materialId)throw new WorkError('teloa/dependency-unavailable','OAuth 调用身份尚未就绪。')
   oauth=await resolveApplicationOAuthIdentity(transport,c,{owner:ports.owner,credential:authorization.credential,materialId:authorization.materialId,material,store:service.materials,recheck},signal,proxyPermit);requestSecrets.push(...oauth.secrets)
  }
  if(request&&c.definition.authentication.kind==='adapter'){
   if(!authorization.credential)throw new WorkError('teloa/dependency-unavailable','尚未绑定应用签名身份。')
   requestSecrets.push(...signApplicationHttpRequest(request,authorization.credential.upstreamSubject,material.key!))
  }else if(request)applicationAuthentication(c,material,request.url,request.headers,oauth?.accessToken)
  const identityKey=[authorization.fixed.bindingId,authorization.credential?.id??'none',authorization.credential?.materialRevision??0].join(':')
  const beforeSend=async()=>{await recheck();sent=true}
  let result:string
  if(authorization.mcpTool)result=await ports.mcp!.call(run,call,authorization.mcpTool,signal,beforeSend,recheck)
  else if(authorization.cliIdentity)result=await runApplicationCli(authorization.cliIdentity,authorization.grant,call,id,{program:ports.program!,transport,material,proxy:proxyMaterial,secrets:requestSecrets,identityKey,recheck,beforeStart:beforeSend},exec.signal)
  else{const response=await transport.request(c,request!,signal,identityKey,beforeSend,proxyPermit);if(response.status===401)await oauth?.invalidate().catch(()=>{});result=await applicationHttpResponse(response,secretMaterial,requestSecrets)}
  await service.finishCall(ports.owner,id,result);return result
 }catch(error){
  if(!sent){await service.finishCall(ports.owner,id,JSON.stringify({outcome:'not-sent',message:'发送前校验未通过，未发送应用业务请求。'}),true).catch(()=>{});if(error instanceof WorkError)throw error;throw new WorkError('teloa/dependency-unavailable','无法连接已配置的应用地址；本次未发送应用业务请求。')}
  await service.finishCall(ports.owner,id,null).catch(()=>{})
  // 可能已送达上游；原异常可能携带 URL、查询密钥或响应片段，不能写日志或返回模型。
  throw new WorkError('teloa/dependency-unavailable','应用调用未取得可确认结果；请核对外部服务状态，不要自动重放可能已生效的操作。',{reason:'application-outcome-unknown'})
 }
}
export function registerApplicationTool(ctx:Context,ports:Ports):void{
 const name=ports.tool?.name??applicationCallToolName,transport=ports.transport??createApplicationHttpTransport(),checked=new Map<ToolExecution,{prepared:PreparedApplicationCall;args:unknown;confirmation:'always'|'never'}>()
 const authorize=async(exec:ToolExecution)=>{const prepared=await prepare(ports,exec),{call,run}=prepared;await ports.mcp?.prepare(run,call,exec.signal,async signal=>{signal.throwIfAborted();if(!isDeepStrictEqual(prepared,await prepare(ports,{...exec,signal})))throw new WorkError('teloa/version-conflict','本地程序所属工作、来源或参数已变化。')});const authorization=await(await ports.service()).authorize(ports.owner,run,call);if(authorization.mcpTool){if(!ports.mcp)throw new WorkError('teloa/forbidden','此入口仅支持 HTTP 应用操作。');validateApplicationMcpArguments(authorization.mcpTool,call.parameters)}if(authorization.cliIdentity&&!ports.program)throw new WorkError('teloa/forbidden','此入口仅支持 HTTP 应用操作。');return {run,authorization,call,prepared}}
 ctx.tools.register(defineTool({name,description:ports.tool?.description??'Call an explicitly granted operation on the application connection fixed for this task or current owner instruction. Use the prepared task catalog, or teloa_application_describe in an ordinary owner chat. parameters is a JSON object encoded as a string. Named operations accept declared business parameters. The separate @http operation is available only with an explicit restricted HTTP grant; it takes method, path relative to the connection base address, optional query and headers string maps, and body in the granted format. Never provide credentials, employee IDs, connection IDs or URLs. An unknown result must be checked before any repeat.',parameters:ports.tool?.parameters??{application:{type:'string',required:true},operation:{type:'string',required:true},parameters:{type:'string',required:true}},output:{schema:{type:'string'},render:(_args:unknown,value:string)=>[{type:'text',text:value}]},execute:async(_args,exec)=>{
  const prior=checked.get(exec);checked.delete(exec)
  if(!prior||!isDeepStrictEqual(prior.args,exec.arguments))throw new WorkError('teloa/forbidden','应用调用缺少已核对的操作许可。')
  const current=await authorize(exec)
  if(!isDeepStrictEqual(prior.prepared,current.prepared)||prior.confirmation!==current.authorization.grant.confirmation)throw new WorkError('teloa/version-conflict','确认期间应用操作权限已变化，请重新核对。')
  return executeApplicationCall(ports,exec,transport)
 }}))
 const pre=ctx.on('tools/pre-execute',async(exec,next):Promise<PreToolDecision>=>{
  if(exec.name!==name)return next()
  checked.delete(exec)
  try{
   const {prepared,authorization,call}=await authorize(exec),decision=await next()
   if(decision.kind!=='allow'&&decision.kind!=='ask')return decision
   const confirmation=authorization.grant.confirmation
   if(confirmation==='always'&&ports.approvalPolicy(exec)==='never')return {kind:'deny',reason:'此应用操作需单次确认；当前会话不允许请求确认。'}
   if(checked.size>=256)checked.delete(checked.keys().next().value!);checked.set(exec,{prepared,args:structuredClone(exec.arguments),confirmation})
   if(confirmation==='never')return decision
   const c=authorization.fixed.connection
   return {kind:'ask',reason:(decision.kind==='ask'?decision.reason+' ':'')+'确认在 '+bodyPreview(c.name)+'（'+bodyPreview(c.environment)+'）执行 '+bodyPreview(call.application+'/'+call.operation)+'？本次使用已绑定账号；业务参数：'+bodyPreview(JSON.stringify(call.parameters))}
  }catch(error){return {kind:'deny',reason:error instanceof WorkError?error.message:'无法核对应用调用身份。'}}
 },{prepend:true})
 const settled=ctx.on('tools/result',exec=>{if(exec.name===name)checked.delete(exec)})
 ctx.effect(()=>()=>{pre();settled();transport.dispose();checked.clear()})
}
