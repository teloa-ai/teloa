import {isDeepStrictEqual} from 'node:util'
import type {Context} from '@deepseek-ai/cordis'
import type {ToolExecution} from '@deepseek-ai/dsh-tools'
import {WorkError,applicationFields,applicationSkillName,applicationSkillHttpSourceKey,applicationSkillHttpEndpoints,readApplicationSubject,readApplicationCall,readApplicationHttpInput,readApplicationHttpScopeText,assertApplicationHttpRequest,readApplicationSkillHttpSource,isRecord,normalizedHeaderName,webHostBlocked,type ApplicationSkillHttpSource,type ApplicationHttpInput,type ApplicationOperationGrant,type WebAccessPolicy} from '@teloa/contract'
import type {ApplicationAccessService,ApplicationCaller} from '@teloa/backend'
import {readDeclaredSkillHttpInput,createSkillRateLimiter,skillHttpToolName,type SkillHttpCaller,type SkillHttpInput} from './skill-http-tool.ts'
import {registerApplicationTool,type PreparedApplicationCall} from './application-tool.ts'
import type {ApplicationHttpTransport} from './application-http.ts'

type SourcePort=(skill:string)=>Promise<ApplicationSkillHttpSource|undefined>
const pending=()=>new WorkError('teloa/dependency-unavailable','旧技能需要在应用详情关联调用主体、连接和操作范围；请勿将密钥发送到会话。',{reason:'skill-http-mapping-required'})
/** 浏览器只提供来源校验值；实际安装、声明和密钥始终由宿主读取。 */
export function createApplicationSkillHttpHandler(owner:string,service:()=>Promise<ApplicationAccessService>,ports:{source:SourcePort;readLegacy:(skill:string)=>Promise<{values:Record<string,string>;stale:boolean}>}){
 return async(endpoint:string,input:unknown,assertCurrent:()=>void):Promise<unknown>=>{
  if(!(applicationSkillHttpEndpoints as readonly string[]).includes(endpoint))throw new WorkError('teloa/not-found','未提供此旧技能关联接口。')
  if(endpoint==='applications/skill-http/revoke'){assertCurrent();const app=await service();assertCurrent();const result=await app.revokeSkillHttpMapping(owner,input,assertCurrent);assertCurrent();return result}
  const describe=endpoint==='applications/skill-http/describe',mapping=endpoint==='applications/skill-http/map'
  const row=applicationFields(input,describe?['skill','subject']:mapping?['requestId','skill','expectedSource','expectedVersion','subject','connectionId','origin','state']:['requestId','skill','expectedSource','connectionId','origin','name','upstreamSubject','accountConfirmed']),skill=applicationSkillName(row.skill)
  assertCurrent();const source=await ports.source(skill),app=await service();assertCurrent()
  if(describe){const mappings=await app.skillHttpMappings(owner,readApplicationSubject(row.subject),skill);assertCurrent();return {source:source??null,mappings}}
  if(!source)throw pending()
  const verify=async()=>{assertCurrent();const current=await ports.source(skill);assertCurrent();if(!current||applicationSkillHttpSourceKey(current)!==row.expectedSource||applicationSkillHttpSourceKey(source)!==row.expectedSource)throw new WorkError('teloa/version-conflict','旧技能安装或声明已变化，请重新读取后确认。')}
  await verify();const {skill:_skill,expectedSource:_expected,...payload}=row
  const result=mapping?await app.saveSkillHttpMapping(owner,payload,source,assertCurrent):await app.importSkillHttpCredential(owner,payload,source,async env=>{
   const stored=await ports.readLegacy(skill);await verify()
   if(stored.stale||!stored.values[env])throw new WorkError('teloa/dependency-unavailable','旧密钥缺失或用途需要重新确认，请先在旧技能密钥页核对。')
   return stored.values[env]!
  },assertCurrent)
  assertCurrent();return result
 }
}

const stringMap=(params:URLSearchParams)=>{const result:Record<string,string>=Object.create(null);for(const [key,value] of params){if(Object.hasOwn(result,key))throw new WorkError('teloa/invalid-input','兼容请求不支持重复查询或表单字段，请使用明确的应用操作。');result[key]=value}return result}
/** 保留原目标，不把旧完整 URL 当成可以覆盖应用连接的参数。 */
export function applicationInputFromSkill(input:SkillHttpInput,baseUrl:string,grant:ApplicationOperationGrant):ApplicationHttpInput{
 if(grant.httpScope===undefined)throw pending()
 const base=new URL(baseUrl),prefix=base.pathname.replace(/\/$/,'')
 if(base.origin!==input.url.origin||prefix&&input.url.pathname!==prefix&&!input.url.pathname.startsWith(prefix+'/'))throw new WorkError('teloa/forbidden','旧请求不能切换应用目标或逃出基础路径。')
 if(prefix&&input.url.pathname===prefix)throw new WorkError('teloa/invalid-input','此基础路径会改变旧请求的末尾斜线，请配置可原样表示该请求路径的应用连接。')
 const headers:Record<string,string>={},contentType=Object.entries(input.headers).find(([key])=>normalizedHeaderName(key)==='content-type')?.[1]
 for(const [key,value] of Object.entries(input.headers))if(normalizedHeaderName(key)!=='content-type')headers[key]=value
 const common={method:input.method,path:input.url.pathname.slice(prefix.length)||'/',headers,query:stringMap(input.url.searchParams)},scope=readApplicationHttpScopeText(grant.httpScope)
 for(const rule of scope.rules){
  let body:unknown
  if(input.body===undefined){if(rule.body.kind!=='none'||contentType!==undefined)continue}
  else if(rule.body.kind==='text'){if(contentType!==rule.body.contentType)continue;body=input.body}
  else if(rule.body.kind==='json'){
   if(contentType!=='application/json')continue
   try{body=JSON.parse(input.body)}catch{continue}
  }else if(rule.body.kind==='form'){
   if(contentType!=='application/x-www-form-urlencoded')continue;body=stringMap(new URLSearchParams(input.body))
  }else continue
  try{const value=readApplicationHttpInput({...common,...(body===undefined?{}:{body})});assertApplicationHttpRequest({rules:[rule]},value);return value}catch(error){if(!(error instanceof WorkError))throw error}
 }
 throw new WorkError('teloa/forbidden','旧请求的路径、方法、字段或内容类型不在单独授予的应用 HTTP 范围内。')
}

type RuntimePorts={owner:string;service:()=>Promise<ApplicationAccessService>;source:SourcePort;legacyCaller:(exec:ToolExecution,args:unknown)=>Promise<SkillHttpCaller>;caller:(exec:ToolExecution,args:unknown)=>Promise<ApplicationCaller>;ownerCaller:(exec:ToolExecution)=>Promise<ApplicationCaller>;visible:(exec:ToolExecution,skill:string)=>Promise<boolean>;webPolicy:()=>Promise<WebAccessPolicy>;approvalPolicy:(exec:ToolExecution)=>string|undefined;transport?:ApplicationHttpTransport}
export function createSkillHttpApplicationPreparer(ports:RuntimePorts):(exec:ToolExecution)=>Promise<PreparedApplicationCall>{
 const rate=createSkillRateLimiter(),charged=new Set<string>()
 return async exec=>{
  const raw=exec.arguments,skill=applicationSkillName(isRecord(raw)?raw.skill:undefined),legacy=await ports.legacyCaller(exec,raw)
  if(!await ports.visible(exec,skill))throw new WorkError('teloa/forbidden','旧技能未启用或不属于当前选定安装。')
  const source=await ports.source(skill);if(!source)throw pending()
  const input=readDeclaredSkillHttpInput(raw,source.secrets),policy=await ports.webPolicy()
  if(!policy.enabled||webHostBlocked(policy.blocked,input.url.hostname))throw new WorkError('teloa/forbidden','网页访问设置不允许此旧技能请求。')
  if(!charged.has(exec.callId)){if(!rate(skill))throw new WorkError('teloa/forbidden','旧技能请求过于频繁，请稍后重试。');if(charged.size>=256)charged.delete(charged.values().next().value!);charged.add(exec.callId)}
  const run=legacy.runId&&legacy.roleId?{id:legacy.runId,roleId:legacy.roleId,sessionId:legacy.sessionId}:await ports.ownerCaller(exec),app=await ports.service(),mapped=await app.resolveSkillHttpMapping(ports.owner,run,readApplicationSkillHttpSource(source),input.url.origin)
  const parameters=applicationInputFromSkill(input,mapped.connection.baseUrl,mapped.grant),args={application:mapped.mapping.application,operation:'@http',parameters:JSON.stringify(parameters)},checked=await ports.caller(exec,args)
  if(!isDeepStrictEqual(run,checked))throw new WorkError('teloa/forbidden','旧技能与应用调用身份不一致。')
  return {call:readApplicationCall(args),run,source:{skill,mappingId:mapped.mapping.id,mappingVersion:mapped.mapping.version,installationId:source.installationId}}
 }
}
export function registerSkillHttpApplicationTool(ctx:Context,ports:RuntimePorts):void{
 registerApplicationTool(ctx,{...ports,prepare:createSkillHttpApplicationPreparer(ports),tool:{name:skillHttpToolName,description:'Compatibility entry for an installed skill explicitly mapped to the current caller\'s application connection. Original skill target, method and header restrictions still apply, together with the separately granted application HTTP scope. An unmapped skill is pending configuration. Credentials come only from the application identity, never from an old shared skill key. Approval follows the explicit application operation policy. Do not retry an unknown outcome.',parameters:{skill:{type:'string',required:true},method:{type:'string',required:true},url:{type:'string',required:true},headers:{type:'string'},body:{type:'string'}}}})
}
