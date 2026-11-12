import {isDeepStrictEqual} from 'node:util'
import type {PoolClient} from 'pg'
import {WorkError,marketEmployeeTemplateFields,roleDefinition,roleWriteDefinition,type DigitalRole,type RoleTemplateDefinition,
 type MarketEmployeeTemplateChange,type MarketEmployeeTemplateChoice} from '@teloa/contract'
import {compatibleRoleConfiguration} from './role-configuration-revisions.ts'
import {readStoredRole,type RoleService} from './roles.ts'
import type {RoleLifecycleService} from './role-lifecycle.ts'
import type {IndustryLoadItem,IndustryLoadRecord} from './industry-loads.ts'
import type {TeamConfigurationChangeSet} from './team-configuration-revisions.ts'

function templateFields(definition:RoleTemplateDefinition|DigitalRole){
 const {model:_model,fallbackModel:_fallback,...runtime}=definition.runtimeConfig??{}
 return {...definition,runtimeConfig:Object.keys(runtime).length?runtime:undefined}
}
const display=(value:unknown)=>(typeof value==='string'?value:value===undefined?'':JSON.stringify(value)).slice(0,8000)

export async function readMarketEmployeeTemplateRole(db:PoolClient,owner:string,load:IndustryLoadRecord,item:IndustryLoadItem,lock:boolean){
 const itemId=item.carriedFrom??item.instanceId
 const holder=(await db.query(`select role_id,phase,scope from teloa_industry_role_instances
  where owner_id=$1 and item_instance_id=$2`,[owner,itemId])).rows[0]
 if(!holder)return undefined
 if(holder.phase!=='prepared'||!holder.role_id)throw new WorkError('teloa/conflict','请先核对原员工的准备结果，再切换模板版本。')
 const {rows}=await db.query(`select r.*,exists(
  select 1 from teloa_industry_load_items i join teloa_industry_loads l on l.id=i.load_id
  join teloa_industry_role_instances other on other.owner_id=l.owner_id and other.item_instance_id=coalesce(i.carried_from,i.instance_id)
  where l.owner_id=$1 and l.id<>$3 and l.status='active' and i.kind='role' and other.role_id=r.id
 ) as shared from teloa_roles r where r.owner_id=$1 and r.id=$2${lock?' for update of r':''}`,[owner,holder.role_id,load.id])
 if(rows.length!==1||holder.scope!==load.scope)throw new WorkError('teloa/storage-corrupt','员工模板的实际采用身份不一致。')
 const role=readStoredRole(rows[0])
 if(role.kind!=='employee'||role.state==='retired'||rows[0].shared||role.scopes.length!==1||role.scopes[0]!==load.scope)
  throw new WorkError('teloa/conflict','模板切换要求员工仍属于此团队，且当前仅有这一处采用。',{roleId:role.id})
 return role
}

export function planMarketEmployeeTemplateChange(role:DigitalRole,baseline:RoleTemplateDefinition,next:RoleTemplateDefinition,dependenciesChanged:boolean){
 const base=templateFields(baseline),local=templateFields(role),candidate=templateFields(next),fields:MarketEmployeeTemplateChange['fields']=[]
 for(const field of marketEmployeeTemplateFields){
  if(isDeepStrictEqual(local[field],candidate[field]))continue
  const packageChanged=!isDeepStrictEqual(base[field],candidate[field]),localChanged=!isDeepStrictEqual(base[field],local[field])
  fields.push({field,current:display(local[field]),candidate:display(candidate[field]),
   change:packageChanged?localChanged?'conflict':'update':'keep-local'})
 }
 return {role,baseline,candidate,fields,dependenciesChanged}
}
export type MarketEmployeeTemplatePlan=ReturnType<typeof planMarketEmployeeTemplateChange>

export function resolveMarketEmployeeTemplateChange(plan:MarketEmployeeTemplatePlan,choice:MarketEmployeeTemplateChoice['choice'],skills=plan.role.skills){
 const {role}=plan
 const {id:_id,ownerId:_owner,state:_state,version:_version,createdAt:_created,updatedAt:_updated,...current}=role
 const replacements=Object.fromEntries(plan.fields.filter(field=>field.change==='update'||field.change==='conflict'&&choice==='use-template')
  .map(({field})=>[field,plan.candidate[field]]))
 const candidate=roleDefinition({...current,...replacements,skills})
 const runtimeConfig={...candidate.runtimeConfig,...(role.runtimeConfig?.model?{model:role.runtimeConfig.model}:{}),
  ...(role.runtimeConfig?.fallbackModel?{fallbackModel:role.runtimeConfig.fallbackModel}:{})}
 const fields=roleWriteDefinition({...candidate,runtimeConfig:Object.keys(runtimeConfig).length?runtimeConfig:undefined})
 const pause=role.state==='active'&&(plan.dependenciesChanged||!compatibleRoleConfiguration(role,fields))
 return {role,fields,pause,edit:!isDeepStrictEqual(roleDefinition(current),fields)}
}
export type MarketEmployeeTemplateWrite=ReturnType<typeof resolveMarketEmployeeTemplateChange>

/** 配置、暂停和采用由调用方的同一个团队事务提交。 */
export async function applyMarketEmployeeTemplateChange(db:PoolClient,owner:string,change:MarketEmployeeTemplateWrite,
 roles:Pick<RoleService,'editInTransaction'>,lifecycle:Pick<RoleLifecycleService,'changeInTransaction'>,outer:TeamConfigurationChangeSet){
 let {role}=change
 if(change.pause)role=(await lifecycle.changeInTransaction(db,owner,{roleId:role.id,expectedVersion:role.version,action:'pause',reason:'员工模板换版后需要核对就绪状态'})).role
 if(change.edit)await roles.editInTransaction(db,owner,{roleId:role.id,expectedVersion:role.version,
  expectedProfile:{name:role.name,...(role.avatarKey?{avatarKey:role.avatarKey}:{})},fields:change.fields},outer)
}
