import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {readApplicationTls,type ApplicationTls} from './application-tls.ts'

/** 代理属于连接的固定目标配置；不从环境变量继承，也不在地址中保存密钥。 */
export type ApplicationProxy={url:string;network:'public'|'private';tls?:ApplicationTls}
export function readApplicationProxy(value:unknown):ApplicationProxy{
 const bad=()=>new WorkError('teloa/invalid-input','代理须为不含账号、路径或查询参数的 HTTP／HTTPS 地址，证书仅用于 HTTPS 代理。')
 if(!isRecord(value)||Object.keys(value).some(key=>!['url','network','tls'].includes(key))||!['public','private'].includes(String(value.network))||typeof value.url!=='string'||value.url.length>2048||!value.url||/[\\\s\x00-\x1f\x7f]/.test(value.url))throw bad()
 let url:URL;try{url=new URL(value.url)}catch{throw bad()}
 if(!['https:',...(value.network==='private'?['http:']:[])].includes(url.protocol)||!url.hostname||url.username||url.password||url.pathname!=='/'||url.search||url.hash||value.url.includes('%')||value.url.split('/').some(part=>part==='.'||part==='..'))throw bad()
 const tls=value.tls===undefined?undefined:readApplicationTls(value.tls)
 if(tls&&url.protocol!=='https:')throw bad()
 return {url:url.origin,network:value.network as ApplicationProxy['network'],...(tls?{tls}:{})}
}
