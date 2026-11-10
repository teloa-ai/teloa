import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {readApplicationTls,type ApplicationTls} from './application-tls.ts'

/** 代理属于连接的固定目标配置；不从环境变量继承，也不在地址中保存密钥。 */
export type ApplicationProxy={url:string;network:'public'|'private';tls?:ApplicationTls;authentication?:{kind:'basic';username:string}}
export type ApplicationProxyCredential={connectionId:string;version:number;username:string;state:'confirmed'|'pending'|'revoked';materialRevision:number}
const username=(value:unknown):value is string=>typeof value==='string'&&!!value&&value===value.trim()&&value.length<=250&&!/[:\x00-\x1f\x7f]/.test(value)
export function readApplicationProxyCredential(value:unknown):ApplicationProxyCredential{
 const bad=()=>new WorkError('teloa/invalid-input','代理账号配置不完整。')
 if(!isRecord(value)||Object.keys(value).length!==5||Object.keys(value).some(key=>!['connectionId','version','username','state','materialRevision'].includes(key)))throw bad()
 if(typeof value.connectionId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value.connectionId)||!username(value.username)||!['confirmed','pending','revoked'].includes(String(value.state))||![value.version,value.materialRevision].every(n=>Number.isSafeInteger(n)&&(n as number)>0)||Number(value.materialRevision)>Number(value.version))throw bad()
 return {connectionId:value.connectionId.toLowerCase(),version:value.version as number,username:value.username,state:value.state as ApplicationProxyCredential['state'],materialRevision:value.materialRevision as number}
}
export function readApplicationProxy(value:unknown):ApplicationProxy{
 const bad=()=>new WorkError('teloa/invalid-input','代理须为不含账号、路径或查询参数的 HTTP／HTTPS 地址，证书仅用于 HTTPS 代理。')
 if(!isRecord(value)||Object.keys(value).some(key=>!['url','network','tls','authentication'].includes(key))||!['public','private'].includes(String(value.network))||typeof value.url!=='string'||value.url.length>2048||!value.url||/[\\\s\x00-\x1f\x7f]/.test(value.url))throw bad()
 let url:URL;try{url=new URL(value.url)}catch{throw bad()}
 if(!['https:',...(value.network==='private'?['http:']:[])].includes(url.protocol)||!url.hostname||url.username||url.password||url.pathname!=='/'||url.search||url.hash||value.url.includes('%')||value.url.split('/').some(part=>part==='.'||part==='..'))throw bad()
 const tls=value.tls===undefined?undefined:readApplicationTls(value.tls)
 if(tls&&url.protocol!=='https:')throw bad()
 const auth=value.authentication
 if(auth!==undefined&&(!isRecord(auth)||Object.keys(auth).length!==2||auth.kind!=='basic'||!username(auth.username)))throw bad()
 return {url:url.origin,network:value.network as ApplicationProxy['network'],...(tls?{tls}:{}),...(auth?{authentication:{kind:'basic',username:(auth as {username:string}).username}}:{})}
}
