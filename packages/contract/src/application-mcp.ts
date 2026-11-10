import {isRecord} from './resources.ts'
import {WorkError} from './work-error.ts'

export type ApplicationMcpToolDefinition={name:string;title?:string;description?:string;inputSchema:Record<string,unknown>;outputSchema?:Record<string,unknown>;annotations?:Record<string,unknown>;execution?:Record<string,unknown>}
export type ApplicationMcpTool=ApplicationMcpToolDefinition&{hash:string;revision:number;available:boolean}
export type ApplicationMcpCatalog={proxyMaterialRevision?:number;connectionId:string;connectionVersion:number;bindingId:string;bindingVersion:number;credentialId:string|null;materialRevision:number|null;authorizationVersion:number|null;version:number;state:'ready'|'refreshing'|'error';protocolVersion:string|null;checkedAt:string;tools:ApplicationMcpTool[]}
const bad=()=>new WorkError('teloa/invalid-input','MCP 工具目录或参数格式不正确。')
const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value)
const positive=(value:unknown):value is number=>Number.isSafeInteger(value)&&(value as number)>0
export function applicationMcpToolName(value:unknown):string{if(typeof value!=='string'||value.length>128||!/^[A-Za-z0-9_-](?:[A-Za-z0-9_.-]*[A-Za-z0-9_-])?$/.test(value)||value.includes('..'))throw bad();return value}
/** 目录和调用参数都是数据。限制深度与节点数，不解析或下载外部引用。 */
export function applicationJson(value:unknown,maxBytes=65536):void{
 let nodes=0
 const walk=(row:unknown,depth:number)=>{if(++nodes>10000||depth>24)throw bad();if(row===null||typeof row==='boolean')return;if(typeof row==='string'){if(row.length>maxBytes)throw bad();return}if(typeof row==='number'){if(!Number.isFinite(row))throw bad();return}if(Array.isArray(row)){for(const item of row)walk(item,depth+1);return}if(isRecord(row)){for(const [key,item] of Object.entries(row)){if(['__proto__','prototype','constructor'].includes(key))throw bad();walk(item,depth+1)}return}throw bad()}
 walk(value,0);if(new TextEncoder().encode(JSON.stringify(value)).byteLength>maxBytes)throw bad()
}
export function readApplicationMcpToolDefinition(value:unknown):ApplicationMcpToolDefinition{
 if(!isRecord(value))throw bad();const name=applicationMcpToolName(value.name)
 if(!isRecord(value.inputSchema)||value.inputSchema.type!=='object')throw bad()
 const result:ApplicationMcpToolDefinition={name,inputSchema:structuredClone(value.inputSchema)}
 for(const key of ['title','description'] as const)if(value[key]!==undefined){if(typeof value[key]!=='string'||value[key].length>(key==='title'?256:8192))throw bad();result[key]=value[key]}
 for(const key of ['outputSchema','annotations','execution'] as const)if(value[key]!==undefined){if(!isRecord(value[key])||key==='outputSchema'&&value[key].type!=='object')throw bad();result[key]=structuredClone(value[key])}
 applicationJson(result,65536);return result
}
export function readApplicationMcpTool(value:unknown):ApplicationMcpTool{
 if(!isRecord(value)||Object.keys(value).some(key=>!['name','title','description','inputSchema','outputSchema','annotations','execution','hash','revision','available'].includes(key))||typeof value.hash!=='string'||!/^[a-f0-9]{64}$/.test(value.hash)||!positive(value.revision)||typeof value.available!=='boolean')throw bad()
 return {...readApplicationMcpToolDefinition(value),hash:value.hash,revision:value.revision,available:value.available}
}
export function readApplicationMcpCatalog(value:unknown):ApplicationMcpCatalog{
 if(!isRecord(value)||Object.keys(value).some(key=>!['connectionId','connectionVersion','bindingId','bindingVersion','credentialId','materialRevision','authorizationVersion','version','state','protocolVersion','checkedAt','tools','proxyMaterialRevision'].includes(key)))throw bad()
 if(value.proxyMaterialRevision!==undefined&&!positive(value.proxyMaterialRevision))throw bad()
 if(!uuid(value.connectionId)||!uuid(value.bindingId)||!positive(value.connectionVersion)||!positive(value.bindingVersion)||!positive(value.version)||!['ready','refreshing','error'].includes(String(value.state))||value.protocolVersion!==null&&(typeof value.protocolVersion!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(value.protocolVersion))||typeof value.checkedAt!=='string'||!Number.isFinite(Date.parse(value.checkedAt))||!Array.isArray(value.tools)||value.tools.length>512)throw bad()
 if(value.credentialId===null?value.materialRevision!==null||value.authorizationVersion!==null:!uuid(value.credentialId)||!positive(value.materialRevision)||!positive(value.authorizationVersion))throw bad()
 const tools=value.tools.map(readApplicationMcpTool);if(new Set(tools.map(tool=>tool.name)).size!==tools.length)throw bad()
 return {...value,tools} as ApplicationMcpCatalog
}
