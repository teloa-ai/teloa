import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'

/**
 * 应用定义目前只可安装、采用，尚无可验证的连接/身份/授权执行态。
 * 必需应用不能通过直接恢复员工绕过准备检查；可选定义不阻止其他工作。
 * 后续运行适配接入时，由这里统一核验真实绑定，不以安装记录判定可执行。
 */
export async function assertRoleApplicationsReady(db:Pick<PoolClient,'query'>,owner:string,roleId:string):Promise<void>{
 const present=await db.query("select to_regclass('teloa_industry_role_instances') is not null as installed")
 if(!present.rows[0]?.installed)return
 const rows=(await db.query(`select i.instance_id,i.kind,i.title,i.required from teloa_industry_role_instances r
  cross join lateral jsonb_array_elements(r.declarations) d
  left join teloa_industry_load_items i on i.instance_id::text=d->>'itemInstanceId'
  where r.owner_id=$1 and r.role_id=$2 and d->>'kind'='application'`,[owner,roleId])).rows
 for(const row of rows){
  if(!row.instance_id||row.kind!=='application'||typeof row.required!=='boolean')throw new WorkError('teloa/storage-corrupt','员工应用依赖记录不完整，不能确认就绪。')
  if(row.required)throw new WorkError('teloa/dependency-unavailable','请先完成员工必需应用的连接、身份绑定与工具授权：'+row.title,{reason:'application-access-unconfigured',roleId,itemInstanceId:row.instance_id})
 }
}
