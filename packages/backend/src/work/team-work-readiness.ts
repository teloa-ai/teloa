import type {PoolClient} from 'pg'
import {WorkError,assertIndustryModelsReady,readApplicationExecutorStatus,type IndustryModelProbe,type TeamWorkResumeBlocker,type TeamWorkResumeEmployee,type TeamWorkResumePlan} from '@teloa/contract'
import type {IndustryLoadService} from './industry-loads.ts'
import {RoleReadinessService} from './role-readiness.ts'
import {readStoredRole} from './roles.ts'
import {readStoredPlan} from './plans.ts'
import {applicationReadinessForLoad} from './role-application-readiness.ts'
import {packageKnowledgeStates,packageKnowledgeReadiness} from './knowledge-adoption-state.ts'
import {readEnabledIndustrySkillUsage} from '../market/skill-installations.ts'
import {readSkillProgramViewInTransaction,skillProgramPermitFromView} from '../market/skill-program-permissions.ts'
import {teamConfigurationHash} from './team-configuration-composition.ts'

export type TeamWorkReadinessPorts={
 models?:IndustryModelProbe
 knowledge?:(db:PoolClient,owner:string,scope:string,resourceIds:readonly string[])=>Promise<void>
 definitions?:(db:PoolClient,owner:string,scope:string)=>Promise<void>
}
const bounded=<T>(values:T[])=>{if(values.length>1000)throw new WorkError('teloa/conflict','团队配置超过单次恢复检查上限，请先整理当前配置。');return values}
const pending=(message:string)=>new WorkError('teloa/dependency-unavailable',message)

/** 在团队生命周期、配置锁之后核对当前采用；不执行程序、授予权限或改变员工与计划状态。 */
export async function inspectTeamWorkReadiness(db:PoolClient,owner:string,scope:string,loads:Pick<IndustryLoadService,'getInTransaction'>,roles:RoleReadinessService,ports:TeamWorkReadinessPorts){
 const loadIds=bounded((await db.query("select id from teloa_industry_loads where owner_id=$1 and scope=$2 and status='active' order by id limit 1001 for share",[owner,scope])).rows).map(r=>String(r.id))
 const records=[]
 for(const id of loadIds){const load=await loads.getInTransaction(db,owner,{loadId:id});const content=await roles.market.getInTransaction(db,{ownerId:owner,kind:'human'},{contentId:load.contentId});if(content.hash!==load.contentHash)throw new WorkError('teloa/storage-corrupt','团队采用与固定来源不一致。');records.push(load)}
 const blockers:TeamWorkResumeBlocker[]=[],facts:unknown[]=[records],requiredRoleIds=new Set<string>(),models=new Map<string,ReturnType<IndustryModelProbe>>()
 const probe:IndustryModelProbe=d=>{const key=teamConfigurationHash(d);let result=models.get(key);if(!result){result=ports.models?ports.models(d):Promise.resolve('unavailable');models.set(key,result)}return result}
 const check=async(target:Omit<TeamWorkResumeBlocker,'message'>,operation:()=>Promise<void>)=>{
  try{await operation()}catch(error){
   if(!(error instanceof WorkError)||!['teloa/dependency-unavailable','teloa/source-unavailable','teloa/conflict','teloa/forbidden','teloa/model-unavailable'].includes(error.code))throw error
   blockers.push({...target,message:error.message.slice(0,2048)});facts.push([target.kind,target.id,error.code,error.details??null])
  }
 }
 if(!loadIds.length)blockers.push({kind:'team',id:scope,title:scope,message:'请先恢复历史配置或准备当前团队资源，再恢复接单。'})
 // 页面或业务对话采用的配置同样需要核验，不只检查包里声明的定义。
 const verifiedSkills=new Set<string>();let needsExecutor=false,needsDefinitions=!!(await db.query('select 1 from teloa_business_configuration_heads where owner_id=$1 and scope_id=$2',[owner,scope])).rowCount
 for(const load of records){
  const applications=load.items.some(i=>i.kind==='application')?await applicationReadinessForLoad(db,owner,load.id,roles.market):{}
  const knowledge=load.items.some(i=>i.kind==='knowledge')?await packageKnowledgeStates(db,owner,[load.id]):[]
  const knowledgeFacts=knowledge.length?await packageKnowledgeReadiness(db,owner,load.id):{}
  facts.push([load.id,applications,knowledgeFacts])
  for(const item of load.items.filter(i=>i.required))await check({kind:'resource',id:item.instanceId,title:item.title},async()=>{
   if(item.status==='skipped'||item.status==='detached')throw pending('必需资源未采用或已停用，请先处理当前配置。')
   await assertIndustryModelsReady(item.modelDependencies,probe)
   switch(item.kind){
    case 'role':{
     const holder=(await db.query('select role_id,phase from teloa_industry_role_instances where owner_id=$1 and item_instance_id=$2',[owner,item.carriedFrom??item.instanceId])).rows[0]
     if(!holder?.role_id||holder.phase!=='prepared')throw pending('请先完成原员工的资源准备。')
     requiredRoleIds.add(holder.role_id);facts.push(holder);break
    }
    case 'application':{
     const value=applications[item.instanceId]
     if(!value?.ready)throw pending('应用连接、员工身份绑定或工具授权尚未就绪。')
     needsExecutor ||= value.preparation?.local===true;break
    }
    case 'skill':{
     const installation=await readEnabledIndustrySkillUsage(db,owner,load.id,item.instanceId)
     if(!installation)throw pending('必需技能尚未完成安装和采用。')
     const program=await readSkillProgramViewInTransaction(db,owner,installation.id,'share');facts.push([installation,program])
     if(program.definition){skillProgramPermitFromView(program);needsExecutor=true}
     if(!verifiedSkills.has(installation.id)){
      if(!roles.ports.skills)throw pending('技能固定来源核验尚未接通。')
      await roles.ports.skills.verify(db,owner,installation);verifiedSkills.add(installation.id)
     }
     break
    }
    case 'knowledge':{
     const value=knowledge.find(k=>k.itemInstanceId===item.instanceId)
     if(!value||knowledgeFacts[item.instanceId]?.state!=='active')throw pending('必需资料尚未接入或已撤回。')
     if(!ports.knowledge)throw pending('资料固定来源核验尚未接通。')
     await ports.knowledge(db,owner,scope,[value.current.id]);break
    }
    case 'object-type':case 'business-view':case 'business-action':case 'business-configuration':needsDefinitions=true;break
    case 'work-template':case 'plan':break // 固定定义已核验；恢复不会自动创建任务或启用计划。
    default:{
     // 独立适配器仍须已完成准备；暂停/重启中的原生扩展不能只凭加载投影通过。
     const table={mcp:'teloa_industry_mcp_instances',plugin:'teloa_industry_plugin_instances','data-source':'teloa_industry_data_source_instances','execution-tool':'teloa_industry_execution_tool_instances'}[item.kind]
     const row=(await db.query(`select state,revision from ${table} where owner_id=$1 and item_instance_id=$2`,[owner,item.carriedFrom??item.instanceId])).rows[0]
     if(row?.state!=='active')throw pending('必需资源尚未完成当前连接或运行准备。')
     facts.push([item.instanceId,row]);break
    }
   }
  })
 }
 if(needsDefinitions)await check({kind:'team',id:scope,title:scope},async()=>{if(!ports.definitions)throw pending('请先完成业务定义和依赖检查。');await ports.definitions(db,owner,scope)})
 const current=bounded((await db.query("select * from teloa_roles where owner_id=$1 and definition->>'kind'='employee' and definition->'scopes' ? $2 order by id limit 1001",[owner,scope])).rows).map(readStoredRole)
 for(const id of requiredRoleIds)if(!current.some(r=>r.id===id))throw new WorkError('teloa/storage-corrupt','团队必需员工不属于当前业务。')
 // 在取得任何员工锁之前固定所有员工的安装和采用，避免批量检查产生反向锁序。
 const selected=current.filter(r=>r.state==='active'||requiredRoleIds.has(r.id)),prepared=new Map<string,Awaited<ReturnType<RoleReadinessService['prepareInTransaction']>>>()
 for(const role of selected)await check({kind:'employee',id:role.id,title:role.name},async()=>{prepared.set(role.id,await roles.prepareInTransaction(db,owner,role.id))})
 const locked=current.length?(await db.query('select * from teloa_roles where owner_id=$1 and id=any($2::uuid[]) order by id for share',[owner,current.map(r=>r.id)])).rows.map(readStoredRole):[]
 if(teamConfigurationHash(locked)!==teamConfigurationHash(current))throw new WorkError('teloa/version-conflict','团队员工已变化，请重新核对。')
 const employees:TeamWorkResumeEmployee[]=current.map(r=>({id:r.id,name:r.name,version:r.version,state:r.state}))
 for(const role of selected.filter(r=>prepared.has(r.id)))await check({kind:'employee',id:role.id,title:role.name},async()=>{
  if(role.state==='retired')throw pending('必需员工已退休，请先调整当前配置。')
  const value=prepared.get(role.id)!,local=await roles.assertAccessInTransaction(db,owner,role,value)
  // 团队共用一次节点观察，在全部文件检查之后进行。
  await roles.assertResourcesInTransaction(db,owner,role,value,false);needsExecutor ||= local
  facts.push([role,value])
 })
 if(needsExecutor)await check({kind:'team',id:scope,title:scope},async()=>{
  const status=readApplicationExecutorStatus(await roles.ports.executor?.()??{state:'unconfigured'});facts.push(status)
  if(status.state!=='ready')throw pending(status.state==='unconfigured'?'团队所需运行节点尚未配置。':'团队所需运行节点暂不可用。')
 })
 const planRows=bounded((await db.query('select * from teloa_plans where owner_id=$1 and scope=$2 order by id limit 1001 for share',[owner,scope])).rows).map(readStoredPlan)
 const plans:TeamWorkResumePlan[]=planRows.map(p=>({id:p.id,title:p.title,version:p.version,state:p.state}))
 facts.push(planRows,await Promise.all([...models].map(async([key,value])=>[key,await value])))
 // 每个对象展示第一项阻塞；全部检查事实仍进入摘要，不能因同样的错误标题复用旧确认。
 const first=new Map<string,TeamWorkResumeBlocker>();for(const blocker of blockers){const key=blocker.kind+':'+blocker.id;if(!first.has(key))first.set(key,blocker)}
 const unique=[...first.values()].sort((a,b)=>(a.kind+':'+a.id).localeCompare(b.kind+':'+b.id))
 return {loadIds,employees,plans,blockers:unique,evidenceHash:teamConfigurationHash(facts)}
}
