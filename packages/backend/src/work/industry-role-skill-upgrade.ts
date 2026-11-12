import type {PoolClient} from 'pg'
import {WorkError,isRecord,type IndustrySkillUpgradeItem,type IndustrySkillUpgradeRoleChange,type IndustryUpdateChoices} from '@teloa/contract'
import {readStoredRole,type RoleService} from './roles.ts'
import type {RoleLifecycleService} from './role-lifecycle.ts'
import type {IndustryLoadRecord,IndustryLoadSourceSnapshot} from './industry-loads.ts'
import {industrySkillNameDigest} from './industry-skill-name.ts'

const corrupt=()=>new WorkError('teloa/storage-corrupt','升级中的员工技能绑定记录不一致。')
export type IndustrySkillUpgradeTarget={snapshot:IndustryLoadSourceSnapshot;carriedFrom:ReadonlyMap<string,string>}

/** 比较真实员工声明与本次采用结果，不能把旧名称遗留成一项全局方法授权。 */
export async function previewIndustryRoleSkillUpgrade(db:PoolClient,owner:string,current:IndustryLoadRecord,items:IndustrySkillUpgradeItem[],choices:IndustryUpdateChoices,target:IndustrySkillUpgradeTarget,lock=true):Promise<IndustrySkillUpgradeRoleChange[]>{
 const present=(await db.query("select to_regclass('teloa_industry_role_instances') as roles")).rows[0]?.roles
 if(!present)return []
 const saved=(await db.query('select source_snapshot from teloa_industry_loads where owner_id=$1 and id=$2',[owner,current.id])).rows[0]?.source_snapshot
 if(!isRecord(saved)||!Array.isArray(saved.resources))throw corrupt()
 const rows=(await db.query(`select ri.local_id,ri.instance_id,coalesce(ri.carried_from,ri.instance_id) as origin_item,to_jsonb(p) as role,
  exists(select 1 from teloa_industry_load_items oi join teloa_industry_loads ol on ol.id=oi.load_id
   join teloa_industry_role_instances ro on ro.owner_id=ol.owner_id and ro.item_instance_id=coalesce(oi.carried_from,oi.instance_id)
   where ol.owner_id=$1 and ol.id<>$2 and ol.status='active' and oi.kind='role' and ro.role_id=r.role_id) as shared
  from teloa_industry_load_items ri join teloa_industry_role_instances r on r.owner_id=$1 and r.item_instance_id=coalesce(ri.carried_from,ri.instance_id)
  join teloa_roles p on p.owner_id=r.owner_id and p.id=r.role_id
  where ri.load_id=$2 and ri.kind='role' and r.phase in ('prepared','needs-recovery') order by p.id${lock?' for share of ri,r,p':''}`,[owner,current.id])).rows
 const changes:IndustrySkillUpgradeRoleChange[]=[]
 for(const row of rows){
  // 新建或另行应用模板的员工由原流程处理；本步骤只迁移沿用员工的技能绑定。
  const successor=target.snapshot.resources.find(item=>item.kind==='role'&&target.carriedFrom.get(item.localId)===row.origin_item)
  if(!successor||choices.roles[row.instance_id]==='use-template')continue
  const role=readStoredRole({...row.role,created_at:new Date(row.role.created_at),updated_at:new Date(row.role.updated_at)})
  if(role.state==='retired'||!role.skills.length)continue
  if(role.kind!=='employee'||role.ownerId!==owner)throw corrupt()
  const replacements=new Map<string,Set<string>>()
  for(const link of current.relations.filter(link=>link.kind==='role-skill'&&link.from===row.instance_id)){
   const before=current.items.find(item=>item.instanceId===link.to&&item.kind==='skill')
   if(!before)throw corrupt()
   const resource=saved.resources.find(item=>isRecord(item)&&item.localId===before.localId)
   if(!isRecord(resource)||resource.kind!=='skill')throw corrupt()
   const installed=items.find(item=>item.itemInstanceId===before.instanceId)
   const name=installed?.nativeName??resource.skillName
   const choice=choices.resources[before.localId]??'keep',candidate=target.snapshot.resources.find(item=>item.localId===before.localId&&item.kind==='skill')
   const linked=target.snapshot.relations.some(link=>link.kind==='role-skill'&&link.from===successor.localId&&link.to===before.localId)
   if(name===undefined&&choices.resources[before.localId]===undefined&&candidate&&linked)continue
   if(typeof name!=='string'||!(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).test(name))throw new WorkError('teloa/dependency-unavailable','原技能的方法名尚未核实，请先准备或核对员工绑定再升级。',{roleId:role.id,itemInstanceId:before.instanceId})
   if(!installed&&resource.skillNameDigest!==industrySkillNameDigest(current.contentId,current.contentHash,before.localId,before.version,name))throw corrupt()
   if(!role.skills.includes(name))continue
   let next:string|undefined
   if(choice==='keep'&&!candidate)throw new WorkError('teloa/dependency-unavailable','目标包已移除此技能；保留该技能需要先明确其采用位置。',{roleId:role.id,itemInstanceId:before.instanceId})
   if(candidate?.available&&linked&&choice!=='skip'&&choice!=='detach'){
    if(choice==='keep'&&!installed&&candidate.skillName!==name)throw new WorkError('teloa/dependency-unavailable','旧技能尚未采用，不能把保留旧方法变成使用同名全局方法。请先准备原技能或选择候选版本。',{roleId:role.id,itemInstanceId:before.instanceId})
    next=choice==='keep'?name:candidate.skillName
    if(!next)throw new WorkError('teloa/dependency-unavailable','候选技能的方法名尚未核实，不能自动改变员工绑定。',{roleId:role.id,itemInstanceId:before.instanceId})
   }
   const names=replacements.get(name)??new Set<string>();if(next)names.add(next);replacements.set(name,names)
  }
  const after=[...new Set(role.skills.flatMap(name=>replacements.has(name)?[...replacements.get(name)!]:[name]))]
  if(JSON.stringify(after)===JSON.stringify(role.skills))continue
  if(row.shared||role.scopes.length!==1||role.scopes[0]!==current.scope)throw new WorkError('teloa/conflict','该员工还用于其他业务或包，请先明确共享员工的技能调整范围。',{roleId:role.id})
  if(after.length>30)throw new WorkError('teloa/conflict','升级后的员工技能超过上限，请先调整绑定。',{roleId:role.id})
  changes.push({roleId:role.id,roleVersion:role.version,name:role.name,state:role.state,before:[...role.skills],after})
 }
 if(new Set(changes.map(item=>item.roleId)).size!==changes.length)throw corrupt()
 return changes
}

/** 复用员工状态与配置写口。改动后保持暂停，必需依赖就绪后按正式启用流程恢复。 */
export async function applyIndustryRoleSkillUpgrade(db:PoolClient,owner:string,change:IndustrySkillUpgradeRoleChange,roles:Pick<RoleService,'editInTransaction'>,lifecycle:Pick<RoleLifecycleService,'changeInTransaction'>,outer:import('./team-configuration-revisions.ts').TeamConfigurationChangeSet){
 const row=(await db.query('select * from teloa_roles where owner_id=$1 and id=$2 for update',[owner,change.roleId])).rows[0]
 if(!row)throw corrupt()
 let current=readStoredRole(row)
 if(current.version!==change.roleVersion||current.state!==change.state||JSON.stringify(current.skills)!==JSON.stringify(change.before))throw new WorkError('teloa/version-conflict','员工技能绑定已变化，请重新核对升级。')
 if(current.state==='active')current=(await lifecycle.changeInTransaction(db,owner,{roleId:current.id,expectedVersion:current.version,action:'pause',reason:'业务包升级调整技能绑定，请核对就绪状态后重新启用。'})).role
 const {id,ownerId:_owner,state:_state,version,createdAt:_created,updatedAt:_updated,...fields}=current
 await roles.editInTransaction(db,owner,{roleId:id,expectedVersion:version,expectedProfile:{name:current.name,...(current.avatarKey?{avatarKey:current.avatarKey}:{})},fields:{...fields,skills:change.after}},outer)
}
