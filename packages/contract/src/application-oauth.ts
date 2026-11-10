import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {readApplicationTls,type ApplicationTls} from './application-tls.ts'

/** 令牌端点由本人配置并随连接固定；应用发行只声明所需 scope。 */
export type ApplicationOAuth={grant:'client_credentials';tokenEndpoint:string;network:'public'|'private';clientAuthentication:'client_secret_basic'|'client_secret_post';tls?:ApplicationTls}
export function readApplicationOAuth(value:unknown):ApplicationOAuth{
 const bad=()=>new WorkError('teloa/invalid-input','OAuth 客户端凭据连接须配置固定的 HTTPS 令牌地址、网络范围和客户端认证方式。')
 if(!isRecord(value)||Object.keys(value).some(key=>!['grant','tokenEndpoint','network','clientAuthentication','tls'].includes(key))||value.grant!=='client_credentials'||!['public','private'].includes(String(value.network))||!['client_secret_basic','client_secret_post'].includes(String(value.clientAuthentication))||typeof value.tokenEndpoint!=='string'||!value.tokenEndpoint||value.tokenEndpoint.length>2048||/[\\\s%]/.test(value.tokenEndpoint)||value.tokenEndpoint.split('/').some(part=>part==='.'||part==='..'))throw bad()
 let url:URL;try{url=new URL(value.tokenEndpoint)}catch{throw bad()}
 if(url.protocol!=='https:'||!url.hostname||url.username||url.password||url.search||url.hash)throw bad()
 return {grant:'client_credentials',tokenEndpoint:url.href,network:value.network as ApplicationOAuth['network'],clientAuthentication:value.clientAuthentication as ApplicationOAuth['clientAuthentication'],...(value.tls===undefined?{}:{tls:readApplicationTls(value.tls)})}
}
