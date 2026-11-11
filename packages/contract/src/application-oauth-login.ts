import {applicationFields,applicationId,applicationText,applicationVersion} from './application-access.ts'
import {WorkError} from './work-error.ts'

const invalid=()=>new WorkError('teloa/invalid-input','OAuth 用户登录请求不正确。')
export const applicationOAuthStartPath='/application-oauth/start'
export const applicationOAuthCallbackPath='/application-oauth/callback/'
export function applicationOAuthState(value:unknown):string{
 if(typeof value!=='string'||!/^[-_0-9A-Za-z]{43}$/.test(value))throw invalid()
 return value
}
export function readApplicationOAuthLoginRequest(value:unknown){
 const row=applicationFields(value,['connectionId','expectedConnectionVersion','credentialId','expectedCredentialVersion','name','clientSecret'])
 const credentialId=row.credentialId===undefined?undefined:applicationId(row.credentialId)
 const expectedCredentialVersion=applicationVersion(row.expectedCredentialVersion,true)
 if(Boolean(credentialId)!==(expectedCredentialVersion>0))throw invalid()
 const {clientSecret}=row
 if(clientSecret!==undefined&&(typeof clientSecret!=='string'||!clientSecret.length||clientSecret.length>8192||/[\x00-\x1f\x7f]/.test(clientSecret)))throw invalid()
 return {connectionId:applicationId(row.connectionId),expectedConnectionVersion:applicationVersion(row.expectedConnectionVersion),expectedCredentialVersion,name:applicationText(row.name),...(credentialId?{credentialId}:{}),...(clientSecret===undefined?{}:{clientSecret})}
}
function localOrHttps(value:unknown):URL{
 if(typeof value!=='string'||value.length>2048)throw invalid()
 let url:URL;try{url=new URL(value)}catch{throw invalid()}
 if(url.protocol!=='https:'&&!(url.protocol==='http:'&&url.hostname==='127.0.0.1'&&url.port)||url.username||url.password||url.hash)throw invalid()
 return url
}
export function readApplicationOAuthRedirect(value:unknown):string{
 const row=applicationFields(value,['redirectUri']),url=localOrHttps(row.redirectUri)
 const issuerPath=url.pathname.slice(-64)
 if(!/^[0-9a-f]{64}$/.test(issuerPath)||!url.pathname.endsWith(applicationOAuthCallbackPath+issuerPath)||url.search)throw invalid()
 return url.href
}
export function readApplicationOAuthStart(value:unknown){
 const row=applicationFields(value,['state','startUrl']),state=applicationOAuthState(row.state),url=localOrHttps(row.startUrl)
 if(!url.pathname.endsWith(applicationOAuthStartPath)||url.search!=='?state='+state)throw invalid()
 return {state,startUrl:url.href}
}
export type ApplicationOAuthLoginStatus={state:'waiting'}|{state:'saved';credentialId:string}|{state:'failed';reason:'expired'|'provider'|'account-changed'|'authorization-changed'|'storage'}
export function readApplicationOAuthLoginStatus(value:unknown):ApplicationOAuthLoginStatus{
 const row=applicationFields(value,['state','credentialId','reason'])
 if(row.state==='waiting'){applicationFields(value,['state']);return {state:row.state}}
 if(row.state==='saved'){applicationFields(value,['state','credentialId']);return {state:row.state,credentialId:applicationId(row.credentialId)}}
 if(row.state==='failed'&&(row.reason==='expired'||row.reason==='provider'||row.reason==='account-changed'||row.reason==='authorization-changed'||row.reason==='storage')){
  applicationFields(value,['state','reason']);return {state:row.state,reason:row.reason}
 }
 throw invalid()
}
