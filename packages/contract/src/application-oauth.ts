import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {readApplicationTls,type ApplicationTls} from './application-tls.ts'

export const applicationOAuthLoginEndpoints=['applications/oauth/metadata','applications/oauth/redirect','applications/oauth/start','applications/oauth/status'] as const
export const applicationOAuthTokenValid=(value:unknown):value is string=>typeof value==='string'&&value.length>0&&value.length<=8192&&/^[A-Za-z0-9._~+/-]+=*$/.test(value)

type OAuthEndpoint={tokenEndpoint:string;network:'public'|'private';tls?:ApplicationTls}
export type ApplicationOAuthClientCredentials=OAuthEndpoint&{grant:'client_credentials';clientAuthentication:'client_secret_basic'|'client_secret_post'}
export type ApplicationOAuthAuthorizationCode=OAuthEndpoint&{
 grant:'authorization_code';clientAuthentication:'none'|'client_secret_basic'|'client_secret_post';clientId:string
 issuer:string;authorizationEndpoint:string;accountEndpoint:string;subjectField:string
}
/** 端点随连接固定，应用发行只声明所需 scope。 */
export type ApplicationOAuth=ApplicationOAuthClientCredentials|ApplicationOAuthAuthorizationCode
const bad=()=>new WorkError('teloa/invalid-input','请核对 OAuth 的 HTTPS 地址、客户端配置和账号标识字段。')
function httpsEndpoint(value:unknown):URL{
 if(typeof value!=='string'||!value||value.length>2048||/[\\\s%]/.test(value)||value.split('/').some(part=>part==='.'||part==='..'))throw bad()
 let url:URL
 try{url=new URL(value)}catch{throw bad()}
 if(url.protocol!=='https:'||!url.hostname||url.username||url.password||value.includes('?')||value.includes('#'))throw bad()
 return url
}
export function readApplicationOAuthIssuer(value:unknown):string{
 httpsEndpoint(value)
 return value as string
}
export function readApplicationOAuthEndpoint(value:unknown):string{return httpsEndpoint(value).href}
export function readApplicationOAuth(value:unknown):ApplicationOAuth{
 if(!isRecord(value)||value.network!=='public'&&value.network!=='private')throw bad()
 const common=['grant','tokenEndpoint','network','clientAuthentication','tls']
 const endpoint:OAuthEndpoint={tokenEndpoint:httpsEndpoint(value.tokenEndpoint).href,network:value.network,...(value.tls===undefined?{}:{tls:readApplicationTls(value.tls)})}
 const clientAuthentication=value.clientAuthentication
 const confidential=clientAuthentication==='client_secret_basic'||clientAuthentication==='client_secret_post'
 if(value.grant==='client_credentials'){
  if(!confidential||Object.keys(value).some(key=>!common.includes(key)))throw bad()
  return {...endpoint,grant:value.grant,clientAuthentication}
 }
 const fields=['clientId','issuer','authorizationEndpoint','accountEndpoint','subjectField']
 if(value.grant!=='authorization_code'||!confidential&&clientAuthentication!=='none'||Object.keys(value).some(key=>![...common,...fields].includes(key)))throw bad()
 const {clientId,issuer,subjectField}=value
 if(typeof clientId!=='string'||!clientId.trim()||clientId!==clientId.trim()||clientId.length>256||/[\x00-\x1f\x7f]/.test(clientId)||typeof issuer!=='string'||typeof subjectField!=='string'||!/^[-A-Za-z0-9_.]{1,80}$/.test(subjectField))throw bad()
 readApplicationOAuthIssuer(issuer) // RFC 9207 比较配置的 issuer 字符串原值。
 return {...endpoint,grant:value.grant,clientAuthentication,clientId,issuer,authorizationEndpoint:httpsEndpoint(value.authorizationEndpoint).href,accountEndpoint:httpsEndpoint(value.accountEndpoint).href,subjectField}
}
