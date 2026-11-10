import type {PoolClient} from 'pg'
import {WorkError,type DigitalRole,type IndustryModelProbe} from '@teloa/contract'
import type {SkillInstallation} from '../market/skill-installations.ts'
import {readRoleIndustrySkillSelection} from './industry-skill-bindings.ts'

export type RoleIndustrySkillReadinessPorts={models?:IndustryModelProbe;verify:(db:PoolClient,owner:string,installation:SkillInstallation)=>Promise<void>}
type Prepared={loadIds:string[];storageReady:boolean;usages?:string}
const corrupt=()=>new WorkError('teloa/storage-corrupt','员工技能就绪记录不完整。')
const changed=()=>new WorkError('teloa/version-conflict','员工的团队或技能采用已变化，请重新核对后启用。')
const bounded=<T>(rows:T[])=>{if(rows.length>1000)throw new WorkError('teloa/conflict','员工关联的技能超过单次就绪检查上限。');return rows}
const roleIdentity=`(r.role_id=$2 or r.downstream_request_id=(select request_id from teloa_roles where owner_id=$1 and id=$2))`
const roleLink=`exists(select 1 from teloa_industry_load_items ri join teloa_industry_role_instances r
 on r.owner_id=l.owner_id and r.item_instance_id=coalesce(ri.carried_from,ri.instance_id)
 where ri.load_id=l.id and ri.kind='role' and ${roleIdentity})`
const skillLink=`exists(select 1 from teloa_industry_load_items ri join teloa_industry_role_instances r
 on r.owner_id=l.owner_id and r.item_instance_id=coalesce(ri.carried_from,ri.instance_id)
 where ri.load_id=l.id and ri.kind='role' and r.role_id=$2 and r.phase in ('prepared','needs-recovery')
 and l.relations @> jsonb_build_array(jsonb_build_object('kind','role-skill','from',ri.instance_id::text,'to',i.instance_id::text)))`
async function loads(db:PoolClient,owner:string,roleId:string,lock=false){
 return bounded((await db.query(`select l.id,l.scope from teloa_industry_loads l where l.owner_id=$1 and l.status='active' and ${roleLink} order by l.id limit 1001 ${lock?'for share of l':''}`,[owner,roleId])).rows)
}
async function usages(db:PoolClient,owner:string,roleId:string,loadIds:string[],lock=false){
 return bounded((await db.query(`select u.* from teloa_skill_install_usages u join teloa_industry_loads l on l.owner_id=u.owner_id and l.id=u.load_id
 join teloa_industry_load_items i on i.load_id=l.id and i.instance_id=u.item_instance_id and i.kind='skill'
 where l.owner_id=$1 and l.id=any($3::uuid[]) and ${skillLink} order by u.load_id,u.item_instance_id limit 1001 ${lock?'for share of u':''}`,[owner,roleId,loadIds])).rows)
}

/** 在员工写锁之前固定加载、安装、采用和启停，遵循升级及技能维护的锁序。 */
export async function prepareRoleIndustrySkills(db:PoolClient,owner:string,roleId:string,programInstallationIds:readonly string[]=[]):Promise<Prepared>{
 const present=(await db.query(`select to_regclass('teloa_industry_role_instances') is not null roles,
  to_regclass('teloa_skill_installations') is not null and to_regclass('teloa_skill_install_usages') is not null and to_regclass('teloa_skill_install_availability') is not null skills`)).rows[0]
 const loadIds=present.roles?(await loads(db,owner,roleId,true)).map(row=>row.id):[],prepared:Prepared={loadIds,storageReady:!!present.skills}
 if(!prepared.storageReady){if(programInstallationIds.length)throw new WorkError('teloa/dependency-unavailable','员工脚本安装尚未就绪。');return prepared}
 if(!loadIds.length&&!programInstallationIds.length)return prepared
 const before=loadIds.length?await usages(db,owner,roleId,loadIds):[],ids=[...new Set([...before.map(row=>row.installation_id),...programInstallationIds])].sort()
 if(ids.length){
  const installed=(await db.query('select id from teloa_skill_installations where owner_id=$1 and id=any($2::uuid[]) order by id for share',[owner,ids])).rows
  if(installed.length!==ids.length)throw corrupt()
 }
 // 先读到的采用可能在安装锁等待期间改变；不能在员工锁之后再追加另一套安装锁。
 if(loadIds.length&&JSON.stringify(await usages(db,owner,roleId,loadIds,true))!==JSON.stringify(before))throw changed()
 prepared.usages=JSON.stringify(before)
 if(ids.length&&(await db.query('select installation_id from teloa_skill_install_availability where owner_id=$1 and installation_id=any($2::uuid[]) order by installation_id for share',[owner,ids])).rows.length!==ids.length)throw corrupt()
 return prepared
}

/** 只检查实际关联的包内必需能力；可选项仍由运行入口按当前可用范围排除。 */
export async function assertRoleIndustrySkillsReady(db:PoolClient,owner:string,role:DigitalRole,prepared:Prepared,ports?:RoleIndustrySkillReadinessPorts):Promise<void>{
 if(!(await db.query("select to_regclass('teloa_industry_role_instances') is not null present")).rows[0]?.present)return
 const current=await loads(db,owner,role.id)
 if(JSON.stringify(current.map(row=>row.id))!==JSON.stringify(prepared.loadIds))throw changed()
 if(!current.length)return
 // 员工创建可能已提交而实例映射尚待恢复；按原创建请求辨认，不能暂时当作无包依赖的独立员工。
 const unresolved=(await db.query(`select 1 from teloa_industry_loads l join teloa_industry_load_items ri on ri.load_id=l.id and ri.kind='role'
  join teloa_industry_role_instances r on r.owner_id=l.owner_id and r.item_instance_id=coalesce(ri.carried_from,ri.instance_id)
  where l.owner_id=$1 and l.id=any($3::uuid[]) and ${roleIdentity} and (r.role_id is distinct from $2::uuid or r.phase not in ('prepared','needs-recovery')) limit 1`,[owner,role.id,prepared.loadIds])).rows.length>0
 if(unresolved)throw new WorkError('teloa/dependency-unavailable','员工的业务包准备记录尚未完成，请先继续准备再启用。',{reason:'role-package-preparation-pending',roleId:role.id})
 if(!prepared.storageReady){
  if((await db.query(`select 1 from teloa_industry_loads l join teloa_industry_load_items i on i.load_id=l.id and i.kind='skill' and i.required where l.owner_id=$1 and l.id=any($3::uuid[]) and ${skillLink} limit 1`,[owner,role.id,prepared.loadIds])).rows.length)throw new WorkError('teloa/dependency-unavailable','员工的必需技能尚未准备，请先完成技能采用。',{reason:'role-skill-unprepared',roleId:role.id})
  return
 }
 if(JSON.stringify(await usages(db,owner,role.id,prepared.loadIds))!==prepared.usages)throw changed()
 const verified=new Set<string>(),models=new Map<string,ReturnType<IndustryModelProbe>>()
 const probe:IndustryModelProbe=dependency=>{const key=JSON.stringify(dependency);let result=models.get(key);if(!result){result=ports?.models?ports.models(dependency):Promise.resolve('unavailable');models.set(key,result)}return result}
 for(const scope of [...new Set(current.map(row=>row.scope))])await readRoleIndustrySkillSelection(db,owner,scope,role.id,role.skills,probe,true,async installation=>{
  if(verified.has(installation.id))return
  if(!installation.native.modelInvocable)throw new WorkError('teloa/dependency-unavailable','员工必需技能未开放给 AI 调用：'+installation.native.name,{reason:'role-skill-not-model-invocable',roleId:role.id,installationId:installation.id})
  if(!ports)throw new WorkError('teloa/dependency-unavailable','员工必需技能的固定来源核验尚未接入，不能启用。',{reason:'role-skill-source-unverified',roleId:role.id,installationId:installation.id})
  await ports.verify(db,owner,installation);verified.add(installation.id)
 })
}
