import {WorkError} from './work-error.ts'
import {applicationFields,applicationId,applicationKey,applicationSubjectKey,applicationText,applicationVersion,readApplicationSubject,type ApplicationConnection,type ApplicationSubject} from './application-access.ts'
import {normalizedHeaderName,readSkillSecrets,type MarketCatalogSkillSecret} from './market-catalog.ts'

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
