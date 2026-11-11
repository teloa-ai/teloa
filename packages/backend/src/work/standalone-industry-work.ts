import type {PoolClient} from 'pg'
import {WorkError,type DigitalRole} from '@teloa/contract'
import {readStoredRole} from './roles.ts'

/** 只有本人从资源库采用的主项可以使用目标业务中的现有员工。 */
export async function isStandaloneIndustryWork(db:PoolClient,owner:string,scope:string,loadId:string,itemInstanceId:string,existingWork=false):Promise<boolean>{
 const row=(await db.query(`select l.scope,l.status,l.standalone_resource_id,i.local_id,i.kind,i.status item_status
  from teloa_industry_loads l left join teloa_industry_load_items i on i.load_id=l.id and i.instance_id=$3
  where l.owner_id=$1 and l.id=$2 and l.standalone_resource_id is not null`,[owner,loadId,itemInstanceId])).rows[0]
 if(!row)return false
 if(row.scope!==scope||row.status!=='active'&&!(existingWork&&row.status==='superseded')||row.standalone_resource_id!==row.local_id||
  !['work-template','plan'].includes(row.kind)||row.item_status!=='pending-adapter')
  throw new WorkError('teloa/conflict','所选模板不是此业务中当前可用的独立采用项。')
 return true
}

export async function readStandaloneWorkEmployee(db:PoolClient,owner:string,scope:string,roleId:string):Promise<DigitalRole>{
 const row=(await db.query('select * from teloa_roles where owner_id=$1 and id=$2',[owner,roleId])).rows[0]
 const role=row?readStoredRole(row):undefined
 if(!role||role.kind!=='employee'||!role.scopes.includes(scope))throw new WorkError('teloa/forbidden','请选择所选业务中的员工负责此项工作。')
 return role
}
