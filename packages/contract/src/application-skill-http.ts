import {WorkError} from './work-error.ts'
import {applicationFields,applicationId,applicationKey,applicationSubjectKey,applicationText,applicationVersion,readApplicationSubject,type ApplicationConnection,type ApplicationSubject} from './application-access.ts'
import {normalizedHeaderName,readSkillSecrets,skillSecretPathAllowed,type MarketCatalogSkillSecret} from './market-catalog.ts'
import {applicationHttpPath,readApplicationHttpScopeText,type ApplicationHttpRule} from './application-restricted-http.ts'

export const applicationSkillHttpEndpoints=['applications/skill-http/describe','applications/skill-http/map','applications/skill-http/revoke','applications/skill-http/import-key'] as const
export type ApplicationSkillHttpSource={skill:string;installationId:string;bundleHash:string;declarationHash:string;secrets:MarketCatalogSkillSecret[];group?:string}
export type ApplicationSkillHttpMapping={id:string;version:number;subject:ApplicationSubject;skill:string;installationId:string;bundleHash:string;declarationHash:string;origin:string;connectionId:string;application:string;state:'active'|'revoked'}
export const applicationSkillHttpSourceKey=(source:ApplicationSkillHttpSource)=>[source.installationId,source.bundleHash,source.declarationHash].join(':')
const invalid=()=>new WorkError('teloa/invalid-input','旧技能与应用的关联信息不正确。')
export const applicationSkillName=(value:unknown):string=>{if(typeof value!=='string'||!/^[a-z][a-z0-9-]{0,63}$/.test(value))throw invalid();return value}
const digest=(value:unknown)=>{if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))throw invalid();return value}
export function applicationSkillHttpOrigin(value:unknown):string{
 if(typeof value!=='string')throw invalid();let url:URL;try{url=new URL(value)}catch{throw invalid()}
 if(url.protocol!=='https:'||url.port||url.origin!==value)throw invalid();return value
}
export function readApplicationSkillHttpSource(value:unknown):ApplicationSkillHttpSource{
 const row=applicationFields(value,['skill','installationId','bundleHash','declarationHash','secrets','group']),skill=applicationSkillName(row.skill)
 return {skill,installationId:applicationId(row.installationId),bundleHash:digest(row.bundleHash),declarationHash:digest(row.declarationHash),secrets:readSkillSecrets(row.secrets,skill),...(row.group===undefined?{}:{group:applicationText(row.group)})}
}
export function readApplicationSkillHttpMapping(value:unknown):ApplicationSkillHttpMapping{
 const row=applicationFields(value,['id','version','subject','skill','installationId','bundleHash','declarationHash','origin','connectionId','application','state'])
 if(row.state!=='active'&&row.state!=='revoked')throw invalid()
 return {id:applicationId(row.id),version:applicationVersion(row.version),subject:readApplicationSubject(row.subject),skill:applicationSkillName(row.skill),installationId:applicationId(row.installationId),bundleHash:digest(row.bundleHash),declarationHash:digest(row.declarationHash),origin:applicationSkillHttpOrigin(row.origin),connectionId:applicationId(row.connectionId),application:applicationText(row.application,260),state:row.state}
}
/** 关联不授予操作，也不创建身份。当前静态认证只能完整承接一个声明的认证位置。 */
export function applicationSkillHttpSecret(connection:ApplicationConnection,source:ApplicationSkillHttpSource,origin:string):MarketCatalogSkillSecret{
 const c=connection,auth=c.definition.authentication,matching=source.secrets.filter(secret=>secret.endpoints.some(endpoint=>endpoint.origin===origin))
 if(c.network!=='public'||c.definition.capabilities.kind!=='http'||!c.definition.capabilities.restrictedHttp||new URL(c.baseUrl).origin!==origin||matching.length!==1)throw new WorkError('teloa/dependency-unavailable','请选择原技能公网目标地址对应的受限 HTTP 应用；多密钥认证需要适配器，不能丢弃部分声明。')
 const secret=matching[0]!,compatible=auth.kind==='bearer'&&secret.target==='bearer'||auth.kind==='api-key'&&auth.scheme===undefined&&auth.in===secret.target&&(auth.in==='header'?normalizedHeaderName(auth.name)===normalizedHeaderName(secret.name!):auth.name===secret.name)
 if(!compatible)throw new WorkError('teloa/dependency-unavailable','应用认证方式与旧技能的密钥注入位置不一致，请先配置对应应用。')
 return secret
}
export function applicationSkillHttpMappingMatches(mapping:ApplicationSkillHttpMapping,source:ApplicationSkillHttpSource,subject:ApplicationSubject,connection:ApplicationConnection):boolean{
 return mapping.state==='active'&&mapping.skill===source.skill&&mapping.installationId===source.installationId&&mapping.bundleHash===source.bundleHash&&mapping.declarationHash===source.declarationHash&&applicationSubjectKey(mapping.subject)===applicationSubjectKey(subject)&&mapping.connectionId===connection.id&&mapping.application===applicationKey(connection.definition)
}
/** 就绪至少需要一个能由旧入口准确表示的请求；范围存在但与原声明完全不相交也不可用。 */
export function applicationSkillHttpScopeUsable(connection:ApplicationConnection,source:ApplicationSkillHttpSource,origin:string,scope:string):boolean{
 const secret=applicationSkillHttpSecret(connection,source,origin),base=new URL(connection.baseUrl),prefix=base.pathname.replace(/\/$/,''),oldPaths=secret.endpoints.filter(endpoint=>endpoint.origin===origin).flatMap(endpoint=>endpoint.pathPrefixes)
 const allowedHeaders=new Set(['accept','accept-language','content-type','user-agent','idempotency-key',...(secret.allowHeaders??[])].map(normalizedHeaderName))
 const required=(fields:ApplicationHttpRule['headers'])=>Object.fromEntries(Object.entries(fields.required).map(([key,values])=>[key,values.reduce((shortest,value)=>String(value).length<String(shortest).length?value:shortest)]))
 return readApplicationHttpScopeText(scope).rules.some(rule=>{
  if(!rule.methods.some(method=>secret.methods.includes(method)&&(method!=='GET'||rule.body.kind==='none')))return false
  const headers=required(rule.headers),query=new URLSearchParams(required(rule.query) as Record<string,string>).toString()
  const contentType=rule.body.kind==='none'?'':rule.body.kind==='text'?rule.body.contentType:rule.body.kind==='json'?'application/json':'application/x-www-form-urlencoded'
  if(Object.keys(headers).some(name=>!allowedHeaders.has(normalizedHeaderName(name)))||Object.values(headers).some(value=>String(value).length>1024)||[...Object.entries(headers).map(([key,value])=>key+': '+value),...(contentType?['Content-Type: '+contentType]:[])].join('\n').length>8192)return false
  const body=rule.body.kind==='json'||rule.body.kind==='form'?required(rule.body.fields):undefined
  if(body&&(rule.body.kind==='form'?new URLSearchParams(body as Record<string,string>).toString():JSON.stringify(body)).length>1_000_000)return false
  return rule.paths.some(path=>{
   const full=prefix+path.path,candidates=[full,...(path.match==='prefix'?oldPaths.filter(value=>value.startsWith(full.endsWith('/')?full:full+'/')):[])]
   return candidates.some(value=>{try{applicationHttpPath(value.slice(prefix.length))}catch{return false}return skillSecretPathAllowed(value,oldPaths)&&value.length+base.origin.length+(query?'?'+query:'').length<=2048})
  })
 })
}
