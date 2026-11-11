import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {applicationConnectionAuthorizationVersion,applicationConnectionExecutionIdentity,type ApplicationProgramPermission} from '@teloa/contract'
import type {ApplicationProxyIdentity} from './application-proxy-credentials.ts'
import type {PoolClient} from 'pg'
import {WorkError,industryUpdateCanonical,readApplicationMcpCatalog,readApplicationMcpToolDefinition,readApplicationParameterLimits,type ApplicationBinding,type ApplicationConnection,type ApplicationCredential,type ApplicationMcpCatalog,type ApplicationMcpTool,type ApplicationMcpToolDefinition,type ApplicationOperationGrant} from '@teloa/contract'

export type ApplicationExecutionIdentity={connection:ApplicationConnection;binding:ApplicationBinding;credential:ApplicationCredential|null;materialId:string|null;proxy?:ApplicationProxyIdentity;program?:ApplicationProgramPermission}
type Db=Pick<PoolClient,'query'>
export const applicationMcpHash=(definition:ApplicationMcpToolDefinition)=>createHash('sha256').update(industryUpdateCanonical(readApplicationMcpToolDefinition(definition))).digest('hex')
/** 目录沿用 connectionVersion 字段承载连接授权代次；普通改名不触发重新发现。 */
export function applicationMcpContext(identity:ApplicationExecutionIdentity){return {connectionId:identity.connection.id,connectionVersion:applicationConnectionAuthorizationVersion(identity.connection),bindingId:identity.binding.id,bindingVersion:identity.binding.version,credentialId:identity.credential?.id??null,materialRevision:identity.credential?.materialRevision??null,authorizationVersion:identity.credential?.authorizationVersion??null,...(identity.proxy?{proxyMaterialRevision:identity.proxy.credential.materialRevision}:{})}}
export function sameApplicationExecutionIdentity(left:ApplicationExecutionIdentity,right:ApplicationExecutionIdentity):boolean{
 const fixed=(identity:ApplicationExecutionIdentity)=>({...identity,connection:applicationConnectionExecutionIdentity(identity.connection)})
 return isDeepStrictEqual(fixed(left),fixed(right))
}
export function applicationMcpContextMatches(catalog:ApplicationMcpCatalog,identity:ApplicationExecutionIdentity,allowEarlierMaterial=false):boolean{
 return Object.entries(applicationMcpContext(identity)).every(([key,value])=>{
  const previous=catalog[key as keyof ApplicationMcpCatalog]
  if(previous===value)return true
  return allowEarlierMaterial&&(key==='materialRevision'||key==='proxyMaterialRevision')&&typeof previous==='number'&&typeof value==='number'&&previous<value
 })
}
export async function applicationMcpCatalog(db:Db,owner:string,identity:ApplicationExecutionIdentity,ready=true):Promise<ApplicationMcpCatalog|null>{
 const row=(await db.query('select value from teloa_application_mcp_catalogs where owner_id=$1 and binding_id=$2',[owner,identity.binding.id])).rows[0]
 if(!row)return null
 let catalog:ApplicationMcpCatalog;try{catalog=readApplicationMcpCatalog(row.value);if(catalog.tools.some(tool=>tool.hash!==applicationMcpHash(tool)))throw Error()}catch{throw new WorkError('teloa/storage-corrupt','MCP 目录记录不完整。')}
 if(ready&&(!applicationMcpContextMatches(catalog,identity)||catalog.state!=='ready'))return null
 return catalog
}
export function applicationMcpGrantedTool(catalog:ApplicationMcpCatalog|null,grant:ApplicationOperationGrant):ApplicationMcpTool{
 const tool=catalog?.tools.find(tool=>tool.available&&tool.name===grant.operation)
 if(!tool||tool.hash!==grant.toolHash||tool.revision!==grant.toolRevision)throw new WorkError('teloa/dependency-unavailable','MCP 工具尚未发现、已撤下或定义已变化，请重新核对并授权。',{reason:'application-mcp-tool-changed'})
 const limits=readApplicationParameterLimits(JSON.parse(grant.parameterLimits)),properties=tool.inputSchema.properties
 for(const key of Object.keys(limits))if(!properties||typeof properties!=='object'||!Object.hasOwn(properties,key))throw new WorkError('teloa/invalid-input','MCP 参数限制必须对应工具已声明的顶层参数。')
 if(tool.execution?.taskSupport==='required')throw new WorkError('teloa/unavailable','此 MCP 工具需要尚未接入的异步任务协议。')
 return tool
}
/** 保留撤下工具的版本代次；同名工具重新出现也不能复活旧授权。 */
export function nextApplicationMcpTools(previous:ApplicationMcpTool[],definitions:ApplicationMcpToolDefinition[]):ApplicationMcpTool[]{
 if(definitions.length>256||new Set(definitions.map(tool=>tool.name)).size!==definitions.length)throw new WorkError('teloa/invalid-host-response','MCP 工具目录过大或包含重复名称。')
 const next=definitions.map(raw=>{const definition=readApplicationMcpToolDefinition(raw),hash=applicationMcpHash(definition),old=previous.find(tool=>tool.name===definition.name);return {...definition,hash,revision:old?old.hash===hash&&old.available?old.revision:old.revision+1:1,available:true}})
 for(const old of previous)if(!next.some(tool=>tool.name===old.name))next.push({...old,available:false,revision:old.revision+(old.available?1:0)})
 if(next.length>512)throw new WorkError('teloa/conflict','此目录的历史工具数量超过上限，请新建连接并明确迁移授权。')
 return next.sort((a,b)=>a.name.localeCompare(b.name))
}
