import type {PoolClient} from 'pg'
import {WorkError,isBusinessScopeKey,isRecord,readPageCreatePlanDraft,type PageCreateEntity} from '@teloa/contract'

/** 仅由宿主从真实平台会话签发，不属于模型参数或浏览器请求。 */
export type PageCreateManagement={scope:string;assertCurrent:()=>Promise<void>}
export function validatePageCreateManagement(value:PageCreateManagement|undefined,scopeIds:readonly string[]):void{
 if(value!==undefined&&(!isBusinessScopeKey(value.scope)||value.scope==='general'||!scopeIds.includes(value.scope)||typeof value.assertCurrent!=='function'))throw new WorkError('teloa/forbidden','草案管理需要当前业务的真实平台会话。')
}
const forbidden=()=>new WorkError('teloa/forbidden','此草案不属于当前业务，不能在本会话读取、修改或应用。')

/** 无显式归属的旧员工／连接草案仅按已存正文的明确范围兼容，不能按名称认领。 */
export function pageCreateDeclaredScope(entity:PageCreateEntity,scope:string|undefined,body:unknown):string|undefined{
 if(entity==='business-definition'||entity==='connector')return scope
 if(entity==='role'&&isRecord(body)&&body.kind==='employee'&&Array.isArray(body.scopes)&&body.scopes.length===1&&typeof body.scopes[0]==='string')return body.scopes[0]
 if(entity==='plan'){
  const plan=readPageCreatePlanDraft(body)
  if(!('kind'in plan))return plan.definition.scope
 }
 return undefined
}

export async function assertPageCreateManagedBody(db:PoolClient,ownerId:string,entity:PageCreateEntity,scope:string|undefined,body:unknown,management:PageCreateManagement|undefined):Promise<void>{
 if(!management)return
 const declared=pageCreateDeclaredScope(entity,scope,body)
 if(entity==='business-domain'||['role','business-definition','connector'].includes(entity)&&declared!==management.scope)throw forbidden()
 if(entity==='plan'){
  const plan=readPageCreatePlanDraft(body)
  const target='kind'in plan?(await db.query('select scope from teloa_plans where owner_id=$1 and id=$2',[ownerId,plan.planId])).rows[0]?.scope:declared
  if(target!==management.scope)throw forbidden()
 }
}

export function assertPageCreateManagementScope(stored:unknown,entity:PageCreateEntity,scope:string|undefined,body:unknown,management:PageCreateManagement|undefined):void{
 if(stored!==undefined&&stored!==null&&(!isBusinessScopeKey(stored)||stored==='general'))throw new WorkError('teloa/storage-corrupt','草案业务归属记录损坏。')
 if(!management)return
 if((stored??pageCreateDeclaredScope(entity,scope,body))!==management.scope)throw forbidden()
}

/** 在分页前筛选，避免别域草案挤占当前业务的目录名额。参数必须是宿主固定的范围。 */
export function pageCreateManagementFilter(alias:string,parameter:string):string{
 return `(${parameter}::text is null or ${alias}.management_scope=${parameter} or (${alias}.management_scope is null and
  ((${alias}.entity in ('business-definition','connector') and ${alias}.scope_id=${parameter})
  or (${alias}.entity='role' and ${alias}.body::jsonb->>'kind'='employee' and ${alias}.body::jsonb->'scopes'=jsonb_build_array(${parameter}::text))
  or (${alias}.entity='plan' and ${alias}.body::jsonb->'definition'->>'scope'=${parameter}))))`
}
