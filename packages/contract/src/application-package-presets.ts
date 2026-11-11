import {hash} from 'fast-sha256'
import {applicationFields,applicationId,applicationText,applicationVersion,readApplicationOperationGrant,readApplicationParameterLimits,type ApplicationBinding,type ApplicationConnection,type ApplicationCredential,type ApplicationOperationGrant,type ApplicationParameterLimits} from './application-access.ts'
import {applicationRestrictedHttpOperation,readApplicationHttpScope,type ApplicationHttpScope} from './application-restricted-http.ts'
import type {ApplicationProxyCredential} from './application-proxy.ts'
import {industryUpdateCanonical} from './industry-update-compare.ts'
import {WorkError} from './work-error.ts'

type PresetOperation={operation:string;parameterLimits?:ApplicationParameterLimits;confirmation?:'always'|'never';httpScope?:ApplicationHttpScope}
export type PackageApplicationPreset={role:string;application:string;credentialSlot?:string;operations:PresetOperation[]}
type ApplicationPresetChoice=Pick<PackageApplicationPreset,'credentialSlot'|'operations'>&{roleId:string}
const invalid=()=>new WorkError('teloa/invalid-input','包内应用授权预设需要明确的员工、应用和操作范围。')
const digest=(value:unknown)=>[...hash(new TextEncoder().encode(industryUpdateCanonical(value)))].map(byte=>byte.toString(16).padStart(2,'0')).join('')
function readDigest(value:unknown){if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))throw invalid();return value}
function localId(value:unknown){const id=applicationText(value,120);if(!/^[A-Za-z0-9][A-Za-z0-9-]*$/.test(id))throw invalid();return id}
function readChoice(row:Record<string,unknown>):Pick<PackageApplicationPreset,'credentialSlot'|'operations'>{
 if(!Array.isArray(row.operations)||!row.operations.length||row.operations.length>128)throw invalid()
 const operations=row.operations.map((value):PresetOperation=>{
  const op=applicationFields(value,['operation','parameterLimits','confirmation','httpScope']),operation=applicationText(op.operation,128),confirmation=op.confirmation
  const parameterLimits=op.parameterLimits===undefined?undefined:readApplicationParameterLimits(op.parameterLimits)
  const httpScope=op.httpScope===undefined?undefined:readApplicationHttpScope(op.httpScope)
  if(operation==='*'||(operation===applicationRestrictedHttpOperation)!==!!httpScope||httpScope&&(!httpScope.rules.length||JSON.stringify(httpScope).length>32000||parameterLimits&&Object.keys(parameterLimits).length)||JSON.stringify(parameterLimits??{}).length>32000||confirmation!==undefined&&confirmation!=='always'&&confirmation!=='never')throw invalid()
  return {operation,...(parameterLimits?{parameterLimits}:{}),...(confirmation?{confirmation}:{}),...(httpScope?{httpScope}:{})}
 })
 if(new Set(operations.map(op=>op.operation)).size!==operations.length)throw invalid()
 return {...(row.credentialSlot===undefined?{}:{credentialSlot:localId(row.credentialSlot)}),operations}
}
export function readPackageApplicationPresets(input:unknown,format:unknown,resources:readonly {id:string;kind:string}[],relations:readonly {kind:string;from:string;to:string}[]):PackageApplicationPreset[]{
 if(format!=='teloa.business-package/v5'||!Array.isArray(input)||input.length>500)throw invalid()
 const kinds=new Map(resources.map(resource=>[resource.id,resource.kind])),links=new Set(relations.filter(link=>link.kind==='role-connection').map(link=>link.from+':'+link.to)),seen=new Set<string>()
 return input.map(value=>{
  const row=applicationFields(value,['role','application','credentialSlot','operations']),role=localId(row.role),application=localId(row.application),key=role+':'+application
  if(kinds.get(role)!=='role'||kinds.get(application)!=='application'||!links.has(key)||seen.has(key))throw invalid()
  seen.add(key);return {role,application,...readChoice(row)}
 })
}
export function readApplicationPresetDirectory(input:unknown){
 const row=applicationFields(input,['contentHash','definitionHash','items'])
 if(!Array.isArray(row.items)||row.items.length>500)throw invalid()
 const items:ApplicationPresetChoice[]=row.items.map(value=>{const item=applicationFields(value,['roleId','credentialSlot','operations']);return {roleId:applicationId(item.roleId),...readChoice(item)}})
 if(new Set(items.map(item=>item.roleId)).size!==items.length)throw invalid()
 return {contentHash:readDigest(row.contentHash),definitionHash:readDigest(row.definitionHash),items}
}
export type ApplicationPresetDirectory=ReturnType<typeof readApplicationPresetDirectory>
export function readApplicationPresetAdoption(input:unknown){
 const row=applicationFields(input,['requestId','loadId','itemInstanceId','contentHash','roleId','expectedRoleVersion','connectionId','reviewHash'])
 return {requestId:applicationId(row.requestId),loadId:applicationId(row.loadId),itemInstanceId:applicationId(row.itemInstanceId),contentHash:readDigest(row.contentHash),roleId:applicationId(row.roleId),expectedRoleVersion:applicationVersion(row.expectedRoleVersion),connectionId:applicationId(row.connectionId),reviewHash:readDigest(row.reviewHash)}
}
export function readApplicationPresetReceipt(input:unknown){
 const row=applicationFields(input,['roleId','roleVersion','connectionId','operations','source'])
 const source=applicationFields(row.source,['loadId','itemInstanceId','contentId','contentHash','resourceId','credentialSlot'])
 if(!Array.isArray(row.operations)||!row.operations.length||row.operations.length>128)throw invalid()
 const operations=row.operations.map(op=>applicationText(op,128))
 if(new Set(operations).size!==operations.length)throw invalid()
 return {roleId:applicationId(row.roleId),roleVersion:applicationVersion(row.roleVersion),connectionId:applicationId(row.connectionId),operations,source:{loadId:applicationId(source.loadId),itemInstanceId:applicationId(source.itemInstanceId),contentId:applicationId(source.contentId),contentHash:readDigest(source.contentHash),resourceId:localId(source.resourceId),...(source.credentialSlot===undefined?{}:{credentialSlot:localId(source.credentialSlot)})}}
}
export function applicationPresetOperationGrant(operation:PresetOperation,candidate:ApplicationOperationGrant):ApplicationOperationGrant{
 if(operation.operation!==candidate.operation||!!operation.httpScope!==(candidate.httpScope!==undefined))throw invalid()
 return readApplicationOperationGrant({...candidate,confirmation:operation.confirmation??'always',parameterLimits:JSON.stringify(operation.parameterLimits??{}),...(operation.httpScope?{httpScope:JSON.stringify(operation.httpScope)}:{})})
}
/** 固定用户核对的账号、连接和当前工具版本，输入只包含公开配置元数据。 */
export function applicationPresetReviewHash(connection:ApplicationConnection,binding:ApplicationBinding,credential:ApplicationCredential|null,proxy:ApplicationProxyCredential|null,grants:readonly ApplicationOperationGrant[]){
 return digest({connection,binding,credential,proxy,grants})
}
