import {WorkError,applicationFields,applicationId,applicationKey,applicationText,applicationVersion,applicationOperationGrants,applicationGrantRule,readApplicationConnection,readApplicationOperationGrant,readApplicationMcpTool,type ApplicationConnection,type ApplicationOperationGrant,type ApplicationMcpTool} from '@teloa/contract'

export type ApplicationRunBinding={connection:ApplicationConnection;bindingId:string;bindingVersion:number;credentialId:string|null;credentialAuthorizationVersion:number|null;upstreamSubject:string|null;ownerPermissionVersion:number|null;grants:ApplicationOperationGrant[];mcpTools?:ApplicationMcpTool[]}
const corrupt=()=>new WorkError('teloa/storage-corrupt','应用身份或固定运行记录不完整。')
export function readRunBindings(value:unknown):ApplicationRunBinding[]{
 try{
  if(!Array.isArray(value)||!value.length||value.length>128)throw corrupt()
  const rows=value.map(raw=>{
   const row=applicationFields(raw,['connection','bindingId','bindingVersion','credentialId','credentialAuthorizationVersion','upstreamSubject','ownerPermissionVersion','grants','mcpTools']),c=readApplicationConnection(row.connection)
   if(!Array.isArray(row.grants)||!row.grants.length||row.grants.length>128)throw corrupt()
   const grants=applicationOperationGrants([applicationGrantRule(row.grants.map(readApplicationOperationGrant))])
   if(grants.some(grant=>grant.connectionId!==c.id||grant.application!==applicationKey(c.definition)))throw corrupt()
   const credentialId=row.credentialId===null?null:applicationId(row.credentialId),credentialAuthorizationVersion=row.credentialAuthorizationVersion===null?null:applicationVersion(row.credentialAuthorizationVersion),upstreamSubject=row.upstreamSubject===null?null:applicationText(row.upstreamSubject)
   if(c.definition.authentication.kind==='none'?credentialId!==null||credentialAuthorizationVersion!==null||upstreamSubject!==null:credentialId===null||credentialAuthorizationVersion===null||upstreamSubject===null)throw corrupt()
   const mcpTools=row.mcpTools===undefined?undefined:Array.isArray(row.mcpTools)?row.mcpTools.map(readApplicationMcpTool):undefined
   if(c.definition.capabilities.kind==='mcp'&&(!mcpTools||mcpTools.length!==grants.length||grants.some(grant=>!mcpTools.some(tool=>tool.name===grant.operation&&tool.hash===grant.toolHash&&tool.revision===grant.toolRevision))))throw corrupt()
   return {...(mcpTools?{mcpTools}:{}),connection:c,bindingId:applicationId(row.bindingId),bindingVersion:applicationVersion(row.bindingVersion),credentialId,credentialAuthorizationVersion,upstreamSubject,ownerPermissionVersion:row.ownerPermissionVersion===null?null:applicationVersion(row.ownerPermissionVersion),grants}
  })
  if(new Set(rows.map(row=>applicationKey(row.connection.definition))).size!==rows.length)throw corrupt()
  return rows
 }catch{throw corrupt()}
}
