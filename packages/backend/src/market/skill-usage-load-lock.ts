import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'

/** 在安装/采用锁之前锁住所属加载，避免与整包升级交叉，或在其读取清单后新增引用。 */
export async function lockActiveSkillUsageLoads(db:PoolClient,ownerId:string,loadIds:readonly string[],scope?:string):Promise<void>{
 if(!loadIds.length)return
 // 安装模块也支持不提供行业加载存储的独立来源端口；有加载存储时必须核对实际归属和状态。
 if(!(await db.query("select to_regclass('teloa_industry_loads') as present")).rows[0]?.present)return
 const ids=[...new Set(loadIds)].sort()
 const filter=scope===undefined?'':' and scope=$3'
 const rows=(await db.query('select id,status from teloa_industry_loads where owner_id=$1 and id=any($2::uuid[])'+filter+' order by id for share',scope===undefined?[ownerId,ids]:[ownerId,ids,scope])).rows
 if(rows.length!==ids.length||rows.some(row=>row.status!=='active'))throw new WorkError('teloa/conflict','团队已卸载或已升级，请在当前团队版本中重新选择技能。')
}
