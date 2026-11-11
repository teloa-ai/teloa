import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {industryUpdateCanonical as canonical} from './industry-update-compare.ts'
import {readIndustryDataSourceDefinition,readIndustryMcpConnectionDefinition,readIndustryPluginDefinition,mcpToolFullName,type IndustryPluginDefinition} from './industry-definitions.ts'
import type {TeamConfigurationComposition,TeamConfigurationPackage} from './team-configuration.ts'

export const teamConfigurationPackageInstanceKinds=['data-source','execution-tool','mcp','plugin'] as const
export type TeamConfigurationPackageInstanceKind=typeof teamConfigurationPackageInstanceKinds[number]
type InstanceSource={loadId:string;itemInstanceId:string;itemLocalId:string;contentId:string;contentHash:string;itemVersion:string}
type InstanceFields={loadId:string;itemInstanceId:string;instanceId:string;source:InstanceSource}
/** 保存真实采用，授权、启停、探测时间和同步游标不属于可恢复配置。 */
export type TeamConfigurationPackageInstance=InstanceFields&(
 {kind:'data-source';binding:{sourceId:string;scopes:string[];definitionHash:string}|null}|
 {kind:'execution-tool';binding:{adapterId:'security-action-http';tools:['security.endpoint.isolate'];definitionHash:string}|null}|
 {kind:'mcp';binding:{serverName:string;tools:{raw:string;fullName:string}[];definitionHash:string}|null}|
 {kind:'plugin';definition:IndustryPluginDefinition;definitionHash:string;installationId:string|null}
)

export function sameTeamPackageInstanceAdoption(before:TeamConfigurationPackageInstance,after:TeamConfigurationPackageInstance):boolean{
 return canonical({...before,loadId:after.loadId,itemInstanceId:after.itemInstanceId})===canonical(after)
}

/** 同一加载的实例采用变更也需要新的采用身份，已解除的原实例仍可追溯。 */
export function teamPackageInstanceResetLoads(current:TeamConfigurationComposition,target:TeamConfigurationComposition):string[]{
 if(!('packageInstances'in current)||!('packageInstances'in target))return []
 const active=new Set(current.packages.map(pack=>pack.loadId)),retained=new Set(target.packages.filter(pack=>active.has(pack.loadId)).map(pack=>pack.loadId))
 const byItem=(items:readonly TeamConfigurationPackageInstance[])=>new Map(items.filter(item=>retained.has(item.loadId)).map(item=>[item.itemInstanceId,item]))
 const before=byItem(current.packageInstances),after=byItem(target.packageInstances),resets=new Set<string>()
 for(const item of new Set([...before.keys(),...after.keys()])){
  const previous=before.get(item),next=after.get(item)
  if(!previous||!next||!sameTeamPackageInstanceAdoption(previous,next))resets.add((next??previous)!.loadId)
 }
 return [...resets].sort()
}
const bad=()=>new WorkError('teloa/invalid-input','团队包内实例配置不完整。')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const compare=(a:string,b:string)=>a<b?-1:a>b?1:0
function exact(v:unknown,keys:readonly string[]){if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(key=>!Object.hasOwn(v,key)))throw bad();return v}
export function readTeamConfigurationPackageInstances(value:unknown,packages:TeamConfigurationPackage[]):TeamConfigurationPackageInstance[]{
 if(!Array.isArray(value)||value.length>50000)throw bad()
 const items=new Map(packages.flatMap(pack=>pack.items.map(item=>[pack.loadId+':'+item.instanceId,{pack,item}] as const))),seen=new Set<string>(),identities=new Map<string,string>()
 return value.map(value=>{
  if(!isRecord(value)||!teamConfigurationPackageInstanceKinds.includes(value.kind as TeamConfigurationPackageInstanceKind))throw bad()
  const row=exact(value,['loadId','itemInstanceId','instanceId','source','kind',...(value.kind==='plugin'?['definition','definitionHash','installationId']:['binding'])]),key=row.loadId+':'+row.itemInstanceId
  if(!uuid(row.loadId)||!uuid(row.itemInstanceId)||!uuid(row.instanceId)||seen.has(key))throw bad();seen.add(key)
  const found=items.get(key);if(!found||found.item.skipped||found.item.kind!==row.kind)throw bad()
  const s=exact(row.source,['loadId','itemInstanceId','itemLocalId','contentId','contentHash','itemVersion'])
  if(!uuid(s.loadId)||!uuid(s.itemInstanceId)||!uuid(s.contentId)||!hash(s.contentHash)||typeof s.itemLocalId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(s.itemLocalId)||typeof s.itemVersion!=='string'||s.itemVersion.length>80||!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(s.itemVersion))throw bad()
  if(s.itemInstanceId!==(found.item.carriedFrom??found.item.instanceId))throw bad()
  if(!found.item.carriedFrom&&(s.loadId!==row.loadId||s.itemLocalId!==found.item.localId||s.itemVersion!==found.item.version||s.contentId!==found.pack.contentId||s.contentHash!==found.pack.contentHash))throw bad()
  const fields:InstanceFields={loadId:row.loadId,itemInstanceId:row.itemInstanceId,instanceId:row.instanceId,source:{loadId:s.loadId,itemInstanceId:s.itemInstanceId,itemLocalId:s.itemLocalId,contentId:s.contentId,contentHash:s.contentHash,itemVersion:s.itemVersion}}
  let result:TeamConfigurationPackageInstance
  if(row.kind==='plugin'){
   if(!hash(row.definitionHash)||row.installationId!==null&&!uuid(row.installationId))throw bad()
   result={...fields,kind:'plugin',definition:readIndustryPluginDefinition(row.definition),definitionHash:row.definitionHash,installationId:row.installationId as string|null}
  }else if(row.binding===null)result={...fields,kind:row.kind as 'data-source'|'execution-tool'|'mcp',binding:null}
  else if(row.kind==='data-source'){
   const b=exact(row.binding,['sourceId','scopes','definitionHash']),definition=readIndustryDataSourceDefinition({format:'teloa.data-source/v1',sourceId:b.sourceId,scopes:b.scopes});if(!hash(b.definitionHash))throw bad()
   result={...fields,kind:'data-source',binding:{sourceId:definition.sourceId,scopes:definition.scopes,definitionHash:b.definitionHash}}
  }else if(row.kind==='mcp'){
   const b=exact(row.binding,['serverName','tools','definitionHash']);if(!hash(b.definitionHash)||!Array.isArray(b.tools))throw bad()
   const tools=b.tools.map(value=>{const tool=exact(value,['raw','fullName']);if(typeof tool.raw!=='string'||typeof b.serverName!=='string'||tool.fullName!==mcpToolFullName(b.serverName,tool.raw))throw bad();return {raw:tool.raw,fullName:tool.fullName as string}})
   const definition=readIndustryMcpConnectionDefinition({format:'teloa.mcp-connection/v1',serverName:b.serverName,tools:tools.map(tool=>tool.raw)})
   result={...fields,kind:'mcp',binding:{serverName:definition.serverName,tools,definitionHash:b.definitionHash}}
  }else{
   const b=exact(row.binding,['adapterId','tools','definitionHash']);if(b.adapterId!=='security-action-http'||!Array.isArray(b.tools)||b.tools.length!==1||b.tools[0]!=='security.endpoint.isolate'||!hash(b.definitionHash))throw bad()
   result={...fields,kind:'execution-tool',binding:{adapterId:b.adapterId,tools:['security.endpoint.isolate'],definitionHash:b.definitionHash}}
  }
  const {loadId:_,itemInstanceId:__,...identity}=result,identityKey=result.kind+':'+result.instanceId,encoded=JSON.stringify(identity)
  if(identities.has(identityKey)&&identities.get(identityKey)!==encoded)throw bad();identities.set(identityKey,encoded)
  return result
 }).sort((a,b)=>compare(a.loadId+':'+a.itemInstanceId,b.loadId+':'+b.itemInstanceId))
}
