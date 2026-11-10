import {WorkError} from './work-error.ts'
import {applicationFields,applicationId,applicationVersion} from './application-access.ts'
import {readApplicationSkillHttpSource,type ApplicationSkillHttpSource} from './application-skill-http.ts'
import {readSkillProgramManifest,skillProgramDigest,type SkillProgramManifest} from './skill-program.ts'

export const skillProgramEndpoints=['skill-programs/get','skill-programs/change'] as const
export type SkillProgramDefinition={source:ApplicationSkillHttpSource;digest:string;manifest:SkillProgramManifest}
export type SkillProgramPermission={installationId:string;digest:string;version:number;state:'granted'|'revoked'}
export type SkillProgramView={installationId:string;availability:'enabled'|'disabled';availabilityVersion:number;definition:SkillProgramDefinition|null;permission:SkillProgramPermission|null}
export type SkillProgramPermissionRequest={requestId:string;installationId:string;expectedVersion:number;digest:string;action:'grant'|'revoke'}
export type SkillProgramPermissionChange={receipt:{requestId:string;permission:SkillProgramPermission;createdAt:string};current:SkillProgramPermission|null}
export type SkillProgramExecutionPermit={source:ApplicationSkillHttpSource;digest:string;permissionVersion:number;availabilityVersion:number}
export type SkillProgramSummary={source:ApplicationSkillHttpSource;digest:string;availability:'enabled'|'disabled';availabilityVersion:number;permission:SkillProgramPermission|null;scripts:number}
const invalid=()=>new WorkError('teloa/invalid-input','技能程序许可格式不正确。')
const digest=(value:unknown):string=>{if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))throw invalid();return value}
/** 准备清单只投影状态和入口数量；完整声明在用户打开对应安装时读取。 */
export function readSkillProgramSummary(input:unknown):SkillProgramSummary{
 const row=applicationFields(input,['source','digest','availability','availabilityVersion','permission','scripts']),source=readApplicationSkillHttpSource(row.source),permission=row.permission===null?null:readSkillProgramPermission(row.permission)
 if(digest(row.digest)!==skillProgramDigest(source)||row.availability!=='enabled'&&row.availability!=='disabled'||!Number.isSafeInteger(row.scripts)||Number(row.scripts)<1||Number(row.scripts)>32||permission&&(permission.installationId!==source.installationId||permission.digest!==row.digest))throw invalid()
 return {source,digest:row.digest as string,availability:row.availability,availabilityVersion:applicationVersion(row.availabilityVersion),permission,scripts:Number(row.scripts)}
}
export function skillProgramSummary(view:SkillProgramView):SkillProgramSummary|undefined{
 if(!view.definition)return undefined
 return readSkillProgramSummary({source:view.definition.source,digest:view.definition.digest,availability:view.availability,availabilityVersion:view.availabilityVersion,permission:view.permission,scripts:view.definition.manifest.scripts.length})
}
export function readSkillProgramExecutionPermit(input:unknown):SkillProgramExecutionPermit{
 const row=applicationFields(input,['source','digest','permissionVersion','availabilityVersion']),source=readApplicationSkillHttpSource(row.source)
 if(digest(row.digest)!==skillProgramDigest(source))throw invalid()
 return {source,digest:row.digest as string,permissionVersion:applicationVersion(row.permissionVersion),availabilityVersion:applicationVersion(row.availabilityVersion)}
}
export function readSkillProgramDefinition(input:unknown):SkillProgramDefinition{
 const row=applicationFields(input,['source','digest','manifest']),source=readApplicationSkillHttpSource(row.source),manifest=readSkillProgramManifest(row.manifest)
 if(digest(row.digest)!==skillProgramDigest(source))throw invalid()
 return {source,digest:row.digest as string,manifest}
}
export function readSkillProgramPermission(input:unknown):SkillProgramPermission{
 const row=applicationFields(input,['installationId','digest','version','state']);if(row.state!=='granted'&&row.state!=='revoked')throw invalid()
 return {installationId:applicationId(row.installationId),digest:digest(row.digest),version:applicationVersion(row.version),state:row.state}
}
export function readSkillProgramPermissionRequest(input:unknown):SkillProgramPermissionRequest{
 const row=applicationFields(input,['requestId','installationId','expectedVersion','digest','action']);if(row.action!=='grant'&&row.action!=='revoke')throw invalid()
 return {requestId:applicationId(row.requestId),installationId:applicationId(row.installationId),expectedVersion:applicationVersion(row.expectedVersion,true),digest:digest(row.digest),action:row.action}
}
export function readSkillProgramView(input:unknown):SkillProgramView{
 const row=applicationFields(input,['installationId','availability','availabilityVersion','definition','permission']),installationId=applicationId(row.installationId)
 if(row.availability!=='enabled'&&row.availability!=='disabled')throw invalid()
 const definition=row.definition===null?null:readSkillProgramDefinition(row.definition),permission=row.permission===null?null:readSkillProgramPermission(row.permission)
 if(definition&&definition.source.installationId!==installationId||permission&&(!definition||permission.installationId!==installationId||permission.digest!==definition.digest))throw invalid()
 return {installationId,availability:row.availability,availabilityVersion:applicationVersion(row.availabilityVersion),definition,permission}
}
export function readSkillProgramPermissionChange(input:unknown):SkillProgramPermissionChange{
 const row=applicationFields(input,['receipt','current']),receipt=applicationFields(row.receipt,['requestId','permission','createdAt']),permission=readSkillProgramPermission(receipt.permission),current=row.current===null?null:readSkillProgramPermission(row.current)
 if(typeof receipt.createdAt!=='string'||!Number.isFinite(Date.parse(receipt.createdAt))||new Date(receipt.createdAt).toISOString()!==receipt.createdAt||current&&(current.installationId!==permission.installationId||current.digest!==permission.digest||current.version<permission.version||current.version===permission.version&&current.state!==permission.state))throw invalid()
 return {receipt:{requestId:applicationId(receipt.requestId),permission,createdAt:receipt.createdAt},current}
}
export function readSkillProgramPermissionResponse(input:unknown,request:SkillProgramPermissionRequest):SkillProgramPermissionChange{
 const result=readSkillProgramPermissionChange(input),receipt=result.receipt,value=receipt.permission
 if(receipt.requestId!==request.requestId||value.installationId!==request.installationId||value.digest!==request.digest||value.state!==(request.action==='grant'?'granted':'revoked')||![request.expectedVersion,request.expectedVersion+1].includes(value.version))throw invalid()
 return result
}
