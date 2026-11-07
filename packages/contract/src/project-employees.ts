import {WorkError} from './work-error.ts'
import {projectInput,projectUuid} from './projects.ts'

/** 项目员工资格独立于关联卡片、会话归属和业务包配置，不从旧交办推导。 */
export type ProjectEmployee={roleId:string;state:'active'|'removed';version:number;changedAt:string;name:string|null;roleState:'active'|'paused'|'retired'|null}
export type ProjectEmployeePage={projectId:string;revision:number;rows:ProjectEmployee[];nextCursor:string|null}
export type ProjectEmployeeMutation={requestId:string;projectId:string;expectedRevision:number;changes:{roleId:string;state:'active'|'removed'}[]}
export type ProjectEmployeeReceipt={requestId:string;projectId:string;revision:number;changed:ProjectEmployee[]}
export const projectEmployeeEndpoints=['project-employees/list','project-employees/change'] as const
const invalid=()=>new WorkError('teloa/invalid-input','项目成员请求格式不正确。')
const revision=(value:unknown):value is number=>Number.isSafeInteger(value)&&Number(value)>=0&&Number(value)<=2147483647
export function readProjectEmployeeMutation(value:unknown):ProjectEmployeeMutation{
 const row=projectInput(value,['requestId','projectId','expectedRevision','changes'])
 if(!projectUuid(row.requestId)||!projectUuid(row.projectId)||!revision(row.expectedRevision)||row.expectedRevision===2147483647||!Array.isArray(row.changes)||!row.changes.length||row.changes.length>100)throw invalid()
 const changes=row.changes.map(value=>{const item=projectInput(value,['roleId','state']);if(!projectUuid(item.roleId)||!['active','removed'].includes(String(item.state)))throw invalid();return {roleId:item.roleId.toLowerCase(),state:item.state as 'active'|'removed'}})
 if(new Set(changes.map(item=>item.roleId)).size!==changes.length)throw invalid()
 return {requestId:row.requestId.toLowerCase(),projectId:row.projectId.toLowerCase(),expectedRevision:row.expectedRevision,changes:changes.sort((a,b)=>a.roleId<b.roleId?-1:1)}
}
export function readProjectEmployee(value:unknown):ProjectEmployee{
 const row=projectInput(value,['roleId','state','version','changedAt','name','roleState'])
 if(!projectUuid(row.roleId)||!['active','removed'].includes(String(row.state))||!revision(row.version)||row.version<1||typeof row.changedAt!=='string'||!Number.isFinite(Date.parse(row.changedAt))||row.name!==null&&(typeof row.name!=='string'||!row.name.trim()||row.name.length>200)||![null,'active','paused','retired'].includes(row.roleState as string|null))throw invalid()
 return {roleId:row.roleId.toLowerCase(),state:row.state as ProjectEmployee['state'],version:row.version,changedAt:row.changedAt,name:row.name as string|null,roleState:row.roleState as ProjectEmployee['roleState']}
}
export function readProjectEmployeePage(value:unknown):ProjectEmployeePage{
 const row=projectInput(value,['projectId','revision','rows','nextCursor'])
 if(!projectUuid(row.projectId)||!revision(row.revision)||!Array.isArray(row.rows)||row.rows.length>100||row.nextCursor!==null&&!projectUuid(row.nextCursor))throw invalid()
 const rows=row.rows.map(readProjectEmployee);if(rows.some((item,index)=>index>0&&item.roleId<=rows[index-1]!.roleId)||row.nextCursor!==null&&row.nextCursor!==rows.at(-1)?.roleId)throw invalid()
 return {projectId:row.projectId.toLowerCase(),revision:row.revision,rows,nextCursor:row.nextCursor as string|null}
}
export function readProjectEmployeeReceipt(value:unknown):ProjectEmployeeReceipt{
 const row=projectInput(value,['requestId','projectId','revision','changed'])
 if(!projectUuid(row.requestId)||!projectUuid(row.projectId)||!revision(row.revision)||row.revision<1||!Array.isArray(row.changed)||!row.changed.length||row.changed.length>100)throw invalid()
 const changed=row.changed.map(readProjectEmployee);if(new Set(changed.map(item=>item.roleId)).size!==changed.length)throw invalid()
 return {requestId:row.requestId.toLowerCase(),projectId:row.projectId.toLowerCase(),revision:row.revision,changed}
}
