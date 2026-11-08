import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'

/** 实际使用关系的只读投影；不含凭据、参数、任务正文或同步结果。 */
export type ManagedMcpUsage={serverName:string;kind:'team'|'employee'|'run'|'sync'|'automation';id:string;scope:string;title:string;state:string;revision:string}
export type ManagedMcpImpact={digest:string;usages:ManagedMcpUsage[]}
export function readManagedMcpImpact(value:unknown):ManagedMcpImpact{
 const bad=()=>new WorkError('teloa/invalid-host-response','MCP 连接影响范围不完整，请重新读取。')
 const text=(value:unknown,max=512):value is string=>typeof value==='string'&&!!value.trim()&&value.length<=max&&!/[\x00-\x1f\x7f]/.test(value)
 if(!isRecord(value)||Object.keys(value).some(key=>!['digest','usages'].includes(key))||typeof value.digest!=='string'||!/^[a-f0-9]{64}$/.test(value.digest)||!Array.isArray(value.usages)||value.usages.length>10000)throw bad()
 const usages=value.usages.map(item=>{
  if(!isRecord(item)||Object.keys(item).some(key=>!['serverName','kind','id','scope','title','state','revision'].includes(key))||!text(item.serverName,32)||!/^[A-Za-z0-9_-]+$/.test(item.serverName)||!['team','employee','run','sync','automation'].includes(String(item.kind))||!text(item.id)||!text(item.scope,128)||!text(item.title)||!text(item.state,128)||!text(item.revision))throw bad()
  return {...item} as ManagedMcpUsage
 })
 if(new Set(usages.map(row=>JSON.stringify([row.serverName,row.kind,row.id,row.scope]))).size!==usages.length)throw bad()
 return {digest:value.digest,usages}
}
