import {applicationFields} from './application-access.ts'
import {readApplicationOAuthEndpoint,readApplicationOAuthIssuer,type ApplicationOAuth} from './application-oauth.ts'
import {readApplicationProxy,type ApplicationProxy} from './application-proxy.ts'
import {readApplicationTls,type ApplicationTls} from './application-tls.ts'
import {WorkError} from './work-error.ts'

export type ApplicationOAuthMetadataRequest={
 issuer:string
 grant:ApplicationOAuth['grant']
 network:ApplicationOAuth['network']
 tls?:ApplicationTls
 proxy?:ApplicationProxy
 proxyPassword?:string
}
export type ApplicationOAuthMetadata={
 issuer:string
 grant:ApplicationOAuth['grant']
 tokenEndpoint:string
 authorizationEndpoint?:string
 accountEndpoint?:string
 clientAuthentications:ApplicationOAuth['clientAuthentication'][]
}
const invalid=()=>new WorkError('teloa/invalid-input','OAuth 授权服务器发现配置不正确。')
export function readApplicationOAuthMetadataRequest(value:unknown):ApplicationOAuthMetadataRequest{
 const row=applicationFields(value,['issuer','grant','network','tls','proxy','proxyPassword'])
 const {grant,network,proxyPassword}=row
 if((grant!=='authorization_code'&&grant!=='client_credentials')||(network!=='public'&&network!=='private'))throw invalid()
 const issuer=readApplicationOAuthIssuer(row.issuer)
 const tls=row.tls===undefined?undefined:readApplicationTls(row.tls)
 const proxy=row.proxy===undefined?undefined:readApplicationProxy(row.proxy)
 if(proxy?.authentication&&!proxyPassword)throw new WorkError('teloa/invalid-input','请填写当前代理账号的密码以读取 OAuth 授权服务器。')
 if(proxyPassword!==undefined&&(!proxy?.authentication||typeof proxyPassword!=='string'||proxyPassword.length>8192||/[\x00-\x1f\x7f]/.test(proxyPassword)))throw invalid()
 return {issuer,grant,network,...(tls?{tls}:{}),...(proxy?{proxy}:{}),...(proxyPassword?{proxyPassword}:{})}
}
export function readApplicationOAuthMetadata(value:unknown,expected:Pick<ApplicationOAuthMetadataRequest,'issuer'|'grant'>):ApplicationOAuthMetadata{
 const row=applicationFields(value,['issuer','grant','tokenEndpoint','authorizationEndpoint','accountEndpoint','clientAuthentications'])
 const issuer=readApplicationOAuthIssuer(row.issuer)
 const {grant}=expected
 const {clientAuthentications,authorizationEndpoint,accountEndpoint}=row
 if(issuer!==expected.issuer||row.grant!==grant)throw invalid()
 if(!Array.isArray(clientAuthentications)||!clientAuthentications.length||clientAuthentications.length>3||
  new Set(clientAuthentications).size!==clientAuthentications.length||
  clientAuthentications.some(method=>method!=='client_secret_basic'&&method!=='client_secret_post'&&(grant!=='authorization_code'||method!=='none')))throw invalid()
 if((grant==='authorization_code'&&authorizationEndpoint===undefined)||
  (grant==='client_credentials'&&(authorizationEndpoint!==undefined||accountEndpoint!==undefined)))throw invalid()
 return {
  issuer,grant,tokenEndpoint:readApplicationOAuthEndpoint(row.tokenEndpoint),clientAuthentications,
  ...(authorizationEndpoint===undefined?{}:{authorizationEndpoint:readApplicationOAuthEndpoint(authorizationEndpoint)}),
  ...(accountEndpoint===undefined?{}:{accountEndpoint:readApplicationOAuthEndpoint(accountEndpoint)}),
 }
}
