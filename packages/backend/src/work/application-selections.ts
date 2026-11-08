import type {PoolClient} from 'pg'
import {WorkError,readApplicationSelection,selectedApplicationRules,applicationOperationGrants,type ApplicationSelection,type TaskToolArgumentRule} from '@teloa/contract'
type Db=Pick<PoolClient,'query'>
const corrupt=()=>new WorkError('teloa/storage-corrupt','员工应用选择记录不完整。')
export function storedApplicationSelection(row:Record<string,any>):ApplicationSelection{
 try{const value=readApplicationSelection(row.value);if(value.roleId!==row.role_id||value.version!==row.version||value.version<1||value.version>2147483647)throw corrupt();return value}catch{throw corrupt()}
}
/** 按员工集合读取；旧关系只作为首次明确选择的基线，不在读取时写入。 */
export async function applicationSelections(db:Db,owner:string,roleIds:readonly string[]):Promise<ApplicationSelection[]>{
 if(!roleIds.length)return []
 const rows=(await db.query(`select r.role_id,s.version,s.value,coalesce((select jsonb_agg(distinct connection_id order by connection_id) from (
  select connection_id::text from teloa_application_bindings where owner_id=$1 and subject_key='employee:'||r.role_id::text
  union select value->>'connectionId' from teloa_application_defaults where owner_id=$1 and subject_key='employee:'||r.role_id::text
  union select connection_id::text from teloa_application_skill_http_mappings where owner_id=$1 and subject_key='employee:'||r.role_id::text
 ) legacy where s.role_id is null),'[]'::jsonb) legacy from unnest($2::uuid[]) r(role_id) left join teloa_application_selections s on s.owner_id=$1 and s.role_id=r.role_id order by r.role_id`,[owner,[...new Set(roleIds)]])).rows
 return rows.map(row=>row.value?storedApplicationSelection(row):readApplicationSelection({roleId:row.role_id,version:0,connectionIds:row.legacy}))
}
/** 新工作按配置收窄权限；旧运行使用自己的固定工具集合，撤权另行实时检查。 */
export async function selectApplicationRules(db:Db,owner:string,roleId:string,rules:readonly TaskToolArgumentRule[]):Promise<TaskToolArgumentRule[]>{
 if(!applicationOperationGrants(rules).length)return [...rules]
 if(!(await db.query("select to_regclass('teloa_application_selections') present")).rows[0]?.present)return [...rules]
 const row=(await db.query('select * from teloa_application_selections where owner_id=$1 and role_id=$2',[owner,roleId])).rows[0]
 return selectedApplicationRules(rules,row?storedApplicationSelection(row):undefined)
}
/** 调用者持有团队、应用和员工锁，准备阶段负责验证连接来源、默认选择及旧映射依赖。 */
export async function applyApplicationSelections(db:Db,owner:string,changes:ApplicationSelection[]):Promise<ApplicationSelection[]>{
 if(!changes.length)return []
 if(changes.some(c=>c.version>=2147483647))throw new WorkError('teloa/conflict','员工应用选择版本已达上限。')
 const inputs=changes.map(c=>({role_id:c.roleId,version:c.version+1,value:{...c,version:c.version+1}}))
 const rows=(await db.query(`insert into teloa_application_selections(owner_id,role_id,version,value)
  select $1,role_id,version,value from jsonb_to_recordset($2::jsonb) i(role_id uuid,version integer,value jsonb)
  on conflict(owner_id,role_id) do update set version=excluded.version,value=excluded.value
  where teloa_application_selections.version=excluded.version-1 returning *`,[owner,JSON.stringify(inputs)])).rows
 if(rows.length!==inputs.length)throw new WorkError('teloa/version-conflict','员工应用选择已变化，请重新读取。')
 return rows.map(storedApplicationSelection).sort((a,b)=>a.roleId.localeCompare(b.roleId))
}
