import {WorkError} from './work-error.ts'
import type {TaskToolArgumentRule} from './task-tool-arguments.ts'
import {applicationFields,applicationId,applicationVersion,applicationCallToolName,applicationOperationGrants,applicationGrantRule} from './application-access.ts'

/** 选用连接是配置，不携带账号、密钥或操作权限。版本零表示尚未显式修改的既有使用关系。 */
export type ApplicationSelection={roleId:string;version:number;connectionIds:string[]}
export function readApplicationSelectionsRequest(value:unknown):{requestId:string;changes:{roleId:string;expectedVersion:number;connectionIds:string[]}[]}{
 const row=applicationFields(value,['requestId','changes'])
 if(!Array.isArray(row.changes)||!row.changes.length||row.changes.length>100)throw new WorkError('teloa/invalid-input','请一次选择一至一百名员工的应用配置。')
 const changes=row.changes.map(value=>{const c=applicationFields(value,['roleId','expectedVersion','connectionIds']),s=readApplicationSelection({roleId:c.roleId,version:c.expectedVersion,connectionIds:c.connectionIds});return {roleId:s.roleId,expectedVersion:s.version,connectionIds:s.connectionIds}}).sort((a,b)=>a.roleId.localeCompare(b.roleId))
 if(new Set(changes.map(c=>c.roleId)).size!==changes.length||changes.reduce((n,c)=>n+c.connectionIds.length,0)>4096)throw new WorkError('teloa/invalid-input','员工不能重复，本批次最多选择 4096 项连接使用关系。')
 return {requestId:applicationId(row.requestId),changes}
}
export function readApplicationSelection(value:unknown):ApplicationSelection{
 const row=applicationFields(value,['roleId','version','connectionIds'])
 if(!Array.isArray(row.connectionIds)||row.connectionIds.length>4096||Number(row.version)>2147483647)throw new WorkError('teloa/invalid-input','请选择有限的应用连接。')
 const connectionIds=row.connectionIds.map(applicationId).sort()
 if(new Set(connectionIds).size!==connectionIds.length)throw new WorkError('teloa/invalid-input','应用连接不能重复。')
 return {roleId:applicationId(row.roleId),version:applicationVersion(row.version,true),connectionIds}
}
export function selectedApplicationRules(rules:readonly TaskToolArgumentRule[],selection:ApplicationSelection|undefined):TaskToolArgumentRule[]{
 if(!selection)return [...rules]
 const ids=new Set(selection.connectionIds),grants=applicationOperationGrants(rules).filter(g=>ids.has(g.connectionId))
 return rules.flatMap(rule=>rule.name!==applicationCallToolName?[rule]:grants.length?[applicationGrantRule(grants)]:[])
}
