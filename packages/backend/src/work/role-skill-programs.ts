import {isDeepStrictEqual} from 'node:util'
import type {PoolClient} from 'pg'
import {WorkError,skillProgramUseGrants,type DigitalRole,type IndustryModelProbe,type SkillProgramUseGrant,type SkillProgramView} from '@teloa/contract'
import {readRoleIndustrySkillSelection} from './industry-skill-bindings.ts'
import {readStoredSkillSelection} from '../market/skill-selections.ts'
import {readInstalledSkillInstallation} from '../market/skill-installations.ts'
import {readSkillProgramViewInTransaction,skillProgramPermitFromView} from '../market/skill-program-permissions.ts'
import {readRoleToolGrant} from './role-tool-grants.ts'
import {readReadyApplicationOperations} from './application-access.ts'
import type {RoleRunSkillSelection} from './task-run-skills.ts'

const pending=()=>new WorkError('teloa/dependency-unavailable','员工脚本尚未就绪，请核对技能采用、程序许可及所需应用操作。',{reason:'role-skill-program-unconfigured'})
async function currentGrant(db:PoolClient,owner:string,roleId:string){
 if(!(await db.query("select to_regclass('teloa_role_tool_grants') is not null present")).rows[0]?.present)return undefined
 const row=(await db.query('select g.* from teloa_role_tool_grants g join teloa_roles r on r.id=g.role_id where r.owner_id=$1 and g.role_id=$2 order by g.role_version desc limit 1',[owner,roleId])).rows[0]
 return row?readRoleToolGrant(row):undefined
}
/** 只枚举员工声明的方法；团队实际采用优先，不把未准备的包内方法退回全局同名安装。 */
async function sources(db:PoolClient,owner:string,role:DigitalRole,models?:IndustryModelProbe):Promise<SkillProgramView[]>{
 if(!role.skills.length)return []
 const present=(await db.query("select to_regclass('teloa_industry_role_instances') is not null industry,to_regclass('teloa_skill_program_definitions') is not null programs")).rows[0]
 if(!present.programs)return []
 const global=new Map<string,string>()
 for(const row of (await db.query('select * from teloa_skill_selections where owner_id=$1 and native_name=any($2::text[])',[owner,role.skills])).rows){const selected=readStoredSkillSelection(row,owner);global.set(selected.nativeName,selected.installationId)}
 const selected=new Map<string,string>()
 for(const scope of role.scopes){
  // 候选和保存只读元数据，不持有反向加载锁；启用入口已按加载→安装→员工顺序固定采用。
  const adopted:RoleRunSkillSelection=present.industry?await readRoleIndustrySkillSelection(db,owner,scope,role.id,role.skills,models,false,undefined,false):{bindings:[],unavailable:[]}
  for(const name of role.skills){
   if(adopted.unavailable.includes(name))continue
   const id=adopted.bindings.find(binding=>binding.name===name)?.installationId??global.get(name)
   if(id)selected.set(id,name)
  }
 }
 const result:SkillProgramView[]=[]
 for(const [id,name] of [...selected].sort(([a],[b])=>a.localeCompare(b))){
  const installation=await readInstalledSkillInstallation(db,owner,id)
  if(installation.native.name!==name)throw new WorkError('teloa/storage-corrupt','员工技能采用与安装名称不一致。')
  if(!installation.native.modelInvocable||installation.state!=='installed')continue
  const view=await readSkillProgramViewInTransaction(db,owner,id)
  if(view.definition&&view.availability==='enabled')result.push(view)
 }
 return result
}
export async function roleSkillProgramCandidates(db:PoolClient,owner:string,role:DigitalRole,models?:IndustryModelProbe):Promise<SkillProgramUseGrant[]>{
 const views=await sources(db,owner,role,models)
 return views.flatMap(view=>view.definition!.manifest.scripts.map(script=>({...view.definition!.source,script:script.id})))
}
/** 在取得员工锁前读取许可范围；安装 ID 随行业技能一起按统一顺序加锁。 */
export async function prepareRoleSkillPrograms(db:PoolClient,owner:string,roleId:string){
 const grant=await currentGrant(db,owner,roleId),uses=skillProgramUseGrants(grant?.state==='active'?grant.rules:[])
 return {grant,uses,installationIds:[...new Set(uses.map(use=>use.installationId))].sort()}
}
export async function assertRoleSkillProgramsReady(db:PoolClient,owner:string,role:DigitalRole,prepared:Awaited<ReturnType<typeof prepareRoleSkillPrograms>>,models?:IndustryModelProbe):Promise<void>{
 if(!isDeepStrictEqual(await currentGrant(db,owner,role.id),prepared.grant))throw new WorkError('teloa/version-conflict','员工脚本授权已变化，请重新核对后启用。')
 if(!prepared.uses.length)return
 const views=await sources(db,owner,role,models),required=[]
 for(const use of prepared.uses){
  const view=views.find(view=>view.installationId===use.installationId),script=view?.definition?.manifest.scripts.find(script=>script.id===use.script)
  if(!view||!script||view.definition!.source.skill!==use.skill||view.definition!.source.bundleHash!==use.bundleHash)throw pending()
  skillProgramPermitFromView(view);required.push(...script.applications)
 }
 if(required.length){
  const ready=await readReadyApplicationOperations(db,owner,{kind:'employee',id:role.id},prepared.grant!.rules)
  if(required.some(need=>!ready.some(operation=>isDeepStrictEqual(need,operation))))throw pending()
 }
}
