import {readPlanIndustrySelection,PlanIndustrySelectionVerifier,planIndustrySource} from './plan-industry-selection.ts'
import type {PoolClient} from 'pg'
import {createHash} from 'node:crypto'
import {WorkError,isRecord,isBusinessScopeKey,industryResourceModelDependencies,assertIndustryModelsReady,readIndustrySkillUpgradeSnapshot,type DigitalRole,type IndustryModelProbe} from '@teloa/contract'
import {readEnabledIndustrySkillUsage,readEnabledSkillInstallation,readIndustrySkillUsageInstallation,readStoredSkillInstallation,type SkillInstallation} from '../market/skill-installations.ts'
import {readStoredSkillAvailability} from '../market/skill-availability.ts'
import {readStoredSkillSelection} from '../market/skill-selections.ts'
import {industrySkillNameDigest} from './industry-skill-name.ts'
import type {RoleRunSkillSelection} from './task-run-skills.ts'
import {isStandaloneIndustryWork,readStandaloneWorkEmployee} from './standalone-industry-work.ts'
import type {BusinessTaskActionSource} from './business-tasks.ts'
import {industrySkillUpgradeSnapshotDigest} from './industry-skill-upgrade.ts'
import {readIndustryDefinitionPins} from './industry-definition-artifact.ts'

export type IndustryRunSkillBindings={installationIds:string[]}

/** 普通交办沿真实员工和任务业务域读取已准备的采用版本。不会给员工添加技能名。 */
export async function resolveRoleIndustryRunSkillBindings(db:PoolClient,ownerId:string,scope:string,roleId:string,names:readonly string[],models?:IndustryModelProbe):Promise<RoleRunSkillSelection>{
 const selected=await readRoleIndustrySkillSelection(db,ownerId,scope,roleId,names,models)
 return {bindings:selected.bindings,unavailable:selected.unavailable}
}

/** 普通员工会话也固定采用修订；A→B→A 不能使等待中的旧读取重新有效。 */
export async function readRoleIndustrySkillSelection(db:PoolClient,ownerId:string,scope:string,roleId:string,names:readonly string[],models?:IndustryModelProbe,requireEnabled=true,verifyRequired?:(installation:SkillInstallation)=>Promise<void>,lock=true):Promise<RoleRunSkillSelection&{revision:string;complete:boolean}>{
 if(!ownerId||!isBusinessScopeKey(scope)||!uuid(roleId)||names.length>30||new Set(names).size!==names.length||names.some(name=>!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)))throw corrupt()
 const digest=(rows:unknown[])=>createHash('sha256').update(JSON.stringify(rows)).digest('hex')
 const columns=`l.id as load_id,l.content_id,l.content_hash,l.relations,l.source_snapshot,
  i.instance_id,i.local_id,i.title,i.version,i.required,i.status,u.installation_id,u.adoption_revision,s.native_name,
  to_jsonb(u) as usage,to_jsonb(s) as installation,to_jsonb(a) as availability`
 const installations=`left join teloa_skill_install_usages u on u.owner_id=l.owner_id and u.load_id=l.id and u.item_instance_id=i.instance_id
  left join teloa_skill_installations s on s.owner_id=u.owner_id and s.id=u.installation_id
  left join teloa_skill_install_availability a on a.owner_id=s.owner_id and a.installation_id=s.id`
 // 团队采用只提供版本来源。实际员工定义仍须授权该方法，包内显式关联优先。
 const rows=(await db.query(`with linked as (select ${columns},ri.instance_id as role_item,null::jsonb as role_skills
  from teloa_industry_loads l join teloa_industry_load_items ri on ri.load_id=l.id and ri.kind='role'
  join teloa_industry_role_instances r on r.owner_id=l.owner_id and r.item_instance_id=coalesce(ri.carried_from,ri.instance_id)
  join teloa_industry_load_items i on i.load_id=l.id and i.kind='skill'
  ${installations}
  where r.owner_id=$1 and r.role_id=$2 and l.scope=$3 and l.status='active' and r.phase in ('prepared','needs-recovery')
  order by l.id,i.instance_id limit 1001 ${lock?'for share of l,ri,r,i':''}
 ), standalone as (select ${columns},null::uuid as role_item,r.definition->'skills' as role_skills
  from teloa_roles r join teloa_industry_loads l on l.owner_id=r.owner_id
  join teloa_industry_load_items i on i.load_id=l.id and i.local_id=l.standalone_resource_id and i.kind='skill'
  ${installations}
  where r.owner_id=$1 and r.id=$2 and r.definition->>'kind'='employee' and r.state<>'retired'
   and r.definition->'scopes' ? $3 and r.definition->'skills' ?| $4::text[] and l.scope=$3 and l.status='active'
   and (s.native_name=any($4::text[]) or l.source_snapshot#>>'{resources,0,skillName}'=any($4::text[])
    or (u.installation_id is null and l.source_snapshot#>>'{resources,0,skillName}' is null))
  order by l.id,i.instance_id limit 1001 ${lock?'for share of l,i,r':''}
 )
 select * from (select * from linked union all select * from standalone) candidates
 order by role_item is null,load_id,instance_id limit 1001`,[ownerId,roleId,scope,names])).rows
 if(rows.length>1000)throw new WorkError('teloa/conflict','员工技能采用关系超过本次核对上限。')
 const selected=new Map<string,string>(),unavailable=new Set<string>(),explicit=new Set<string>(),revisions:unknown[]=[]
 let complete=true,unknown=false
 for(const row of rows){
  const standalone=row.role_item===null
  if(!uuid(row.load_id)||!uuid(row.instance_id)||!Array.isArray(row.relations)||(!standalone&&!uuid(row.role_item)))throw corrupt()
  if(!standalone&&!(row.relations as unknown[]).map(relation).some(link=>link.kind==='role-skill'&&link.from===row.role_item&&link.to===row.instance_id))continue
  const snapshot=row.source_snapshot
  if(!isRecord(snapshot)||!Array.isArray(snapshot.resources))throw corrupt()
  const resource=snapshot.resources.find(value=>isRecord(value)&&value.localId===row.local_id)
  if(!isRecord(resource)||resource.kind!=='skill'||resource.version!==row.version||resource.title!==row.title||resource.required!==row.required||typeof row.required!=='boolean'||!['pending-adapter','skipped'].includes(row.status)||typeof resource.available!=='boolean'||resource.available!==(row.status==='pending-adapter'))throw corrupt()
  if(Object.hasOwn(resource,'skillName')!==Object.hasOwn(resource,'skillNameDigest')||resource.skillName!==undefined&&(typeof resource.skillName!=='string'||!(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).test(resource.skillName)||resource.skillNameDigest!==industrySkillNameDigest(row.content_id,row.content_hash,row.local_id,row.version,resource.skillName)))throw corrupt()
  if(row.installation_id!==null&&(!uuid(row.installation_id)||typeof row.native_name!=='string'))throw corrupt()
  const name=typeof resource.skillName==='string'?resource.skillName:undefined
  const required=!standalone&&row.required
  if(standalone){
   if(row.relations.length||!Array.isArray(row.role_skills))throw corrupt()
   const matches=(method:string)=>names.includes(method)&&row.role_skills.includes(method)&&!explicit.has(method)
   if(name!==undefined||row.installation_id!==null){
    if(!matches(name??row.native_name))continue
    if(name!==undefined&&row.installation_id!==null&&name!==row.native_name)throw corrupt()
   }else if(!names.some(matches))continue
  }else{
   if(name!==undefined)explicit.add(name)
   if(row.installation_id!==null)explicit.add(row.native_name)
  }
  revisions.push([row.load_id,row.role_item,row.instance_id,required,row.status,row.installation_id,row.adoption_revision,name??null])
  if(row.installation_id===null){
   complete=false
   if(requireEnabled&&required)throw new WorkError('teloa/dependency-unavailable','员工的必需技能尚未准备，请先完成技能采用。',{loadId:row.load_id,itemInstanceId:row.instance_id})
   if(name===undefined)unknown=true
   else if(names.includes(name))unavailable.add(name)
   continue
  }
  if(name!==undefined&&name!==row.native_name&&names.includes(name))unavailable.add(name)
  if(!names.includes(row.native_name)&&!required)continue
  if(!uuid(row.adoption_revision))throw corrupt()
  if(row.status!=='pending-adapter')throw new WorkError('teloa/dependency-unavailable','员工技能采用项尚未就绪。')
  const installationId=readIndustrySkillUsageInstallation(row.usage,ownerId,row.load_id,row.instance_id)
  if(!isRecord(row.installation)||!isRecord(row.availability))throw corrupt()
  // jsonb 日期是字符串；沿单项读口的相同校验器，保持损坏记录失败关闭。
  const installation=readStoredSkillInstallation({...row.installation,created_at:new Date(String(row.installation.created_at)),updated_at:new Date(String(row.installation.updated_at))},ownerId)
  const availability=readStoredSkillAvailability({...row.availability,updated_at:new Date(String(row.availability.updated_at))},ownerId)
  if(installation.id!==installationId||installation.id!==row.installation_id||installation.native.name!==row.native_name||availability.installationId!==installation.id)throw corrupt()
  if(installation.state!=='installed'){
   complete=false
   if(requireEnabled&&required)throw new WorkError('teloa/conflict','必需技能安装尚未完成，不能固定到执行。')
   unavailable.add(installation.native.name);continue
  }
  if(availability.availability!=='enabled'){
   complete=false
   if(requireEnabled&&required)throw new WorkError('teloa/conflict','必需技能已停用，不能固定到新执行。')
   unavailable.add(installation.native.name);continue
  }
  try{await assertIndustryModelsReady(industryResourceModelDependencies(resource.kind,resource.modelDependencies).modelDependencies,models)}catch(error){
   if(!(error instanceof WorkError)||error.code!=='teloa/dependency-unavailable')throw error
   if(requireEnabled&&required)throw error
   complete=false;unavailable.add(installation.native.name);continue
  }
  if(required)await verifyRequired?.(installation)
  const previous=selected.get(installation.native.name)
  if(previous&&previous!==installation.id)throw new WorkError('teloa/conflict','当前员工在此业务采用了同名技能的不同版本，请明确采用关系后再执行。')
  selected.set(installation.native.name,installation.id)
 }
 // 旧快照或复杂声明无法识别名称时不猜全局版本；已核实的精确采用仍可读取。
 if(unknown){
  if(requireEnabled&&names.some(name=>!selected.has(name)))throw new WorkError('teloa/dependency-unavailable','尚未准备的包内技能无法确定方法名，请先准备或重新核对该资源。')
  for(const name of names)if(!selected.has(name))unavailable.add(name)
 }
 if([...unavailable].some(name=>selected.has(name)))throw new WorkError('teloa/conflict','当前员工的同名技能同时存在可用和不可用的采用项，请先明确采用关系。')
 return {bindings:names.flatMap(name=>{const installationId=selected.get(name);return installationId?[{name,installationId}]:[]}),unavailable:names.filter(name=>unavailable.has(name)),revision:digest(revisions),complete}
}

/** 配置候选共用实际采用。仅员工声明的普通技能可用全局选择补齐。 */
export async function readRoleManagedSkillInstallations(db:PoolClient,owner:string,role:DigitalRole,names:readonly string[],models?:IndustryModelProbe):Promise<SkillInstallation[]>{
 const requested=[...new Set(names)]
 if(!requested.length)return []
 const present=(await db.query("select to_regclass('teloa_industry_role_instances') is not null industry,to_regclass('teloa_skill_selections') is not null installed")).rows[0]
 if(!present.installed)return []
 const globals=new Map((await db.query('select * from teloa_skill_selections where owner_id=$1 and native_name=any($2::text[])',[owner,requested.filter(name=>role.skills.includes(name))])).rows.map(row=>{const selected=readStoredSkillSelection(row,owner);return [selected.nativeName,selected.installationId]}))
 const selected=new Map<string,string>()
 for(const scope of role.scopes)for(let start=0;start<requested.length;start+=30){
  const names=requested.slice(start,start+30)
  const adopted:RoleRunSkillSelection=present.industry?await readRoleIndustrySkillSelection(db,owner,scope,role.id,names,models,false,undefined,false):{bindings:[],unavailable:[]}
  for(const name of names){
   if(adopted.unavailable.includes(name))continue
   const id=adopted.bindings.find(binding=>binding.name===name)?.installationId??globals.get(name)
   if(id)selected.set(id,name)
  }
 }
 if(!selected.size)return []
 const rows=(await db.query(`select i.*,a.installation_id availability_id,a.owner_id availability_owner,a.availability,a.version availability_version,a.updated_at availability_updated_at
  from teloa_skill_installations i left join teloa_skill_install_availability a on a.installation_id=i.id and a.owner_id=i.owner_id
  where i.owner_id=$1 and i.id=any($2::uuid[]) order by i.id`,[owner,[...selected.keys()]])).rows
 if(rows.length!==selected.size)throw corrupt()
 return rows.flatMap(row=>{
  const installed=readStoredSkillInstallation(row,owner)
  if(installed.native.name!==selected.get(installed.id))throw corrupt()
  const availability=readStoredSkillAvailability({installation_id:row.availability_id,owner_id:row.availability_owner,availability:row.availability,version:row.availability_version,updated_at:row.availability_updated_at},owner)
  return installed.state==='installed'&&installed.native.modelInvocable&&availability.availability==='enabled'?[installed]:[]
 })
}

const uuid=(value:unknown):value is string=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value)
const stableId=(value:unknown):value is string=>typeof value==='string'&&/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(value)
const semver=(value:unknown):value is string=>typeof value==='string'&&value.length<=80&&/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(value)
const corrupt=()=>new WorkError('teloa/storage-corrupt','行业任务技能绑定记录损坏，已停止准备执行。')

type DeclaredSkill={id:string;title:string;version:string}
type Origin={loadId:string;workItemInstanceId:string;skills:DeclaredSkill[];work:Record<string,unknown>}
type Relation={kind:string;from:string;to:string}

function skills(value:unknown):DeclaredSkill[]{
 if(!Array.isArray(value)||value.length>100)throw corrupt()
 const seen=new Set<string>()
 return value.map(item=>{
  if(!isRecord(item)||Object.keys(item).length!==3||Object.keys(item).some(key=>!['id','title','version'].includes(key))||!stableId(item.id)||typeof item.title!=='string'||!item.title.trim()||item.title.length>120||!semver(item.version)||seen.has(item.id))throw corrupt()
  seen.add(item.id);return {id:item.id,title:item.title.trim(),version:item.version}
 })
}
function origin(value:unknown,kind:'task'|'plan'):Origin{
 if(!isRecord(value)||!uuid(value.loadId)||!uuid(value.itemInstanceId))throw corrupt()
 const work=kind==='task'?value:value.work
 if(!isRecord(work))throw corrupt()
 return {loadId:value.loadId,workItemInstanceId:value.itemInstanceId,skills:skills(work.skills),work}
}
function relation(value:unknown):Relation{
 if(!isRecord(value)||Object.keys(value).length!==3||typeof value.kind!=='string'||!value.kind||!uuid(value.from)||!uuid(value.to))throw corrupt()
 return {kind:value.kind,from:value.from,to:value.to}
}

/** 已创建的独立任务继续按版本切换时冻结的采用准备，当前停用和员工授权仍由运行入口检查。 */
async function supersededStandaloneSkills(db:PoolClient,owner:string,loadId:string){
 const rows=(await db.query(`select n.id,n.content_id,p.skill_adoptions,p.skill_adoptions_digest
  from teloa_industry_upgrade_plans p join teloa_industry_loads n on n.id=p.successor_load_id and n.owner_id=p.owner_id
  where p.owner_id=$1 and p.load_id=$2 and n.supersedes=$2 and n.standalone_resource_id is not null
   and exists(select 1 from teloa_industry_loads active_load where active_load.owner_id=n.owner_id and active_load.scope=n.scope and active_load.template_id=n.template_id
    and active_load.status='active' and active_load.standalone_resource_id is not null) limit 2`,[owner,loadId])).rows
 if(!rows.length)return
 if(rows.length!==1)throw corrupt()
 const row=rows[0]
 if(row.skill_adoptions===null&&row.skill_adoptions_digest===null)return []
 try{
  const stored=readIndustrySkillUpgradeSnapshot(row.skill_adoptions)
  if(stored.preview.loadId!==loadId||stored.preview.candidateContentId!==row.content_id||
   industrySkillUpgradeSnapshotDigest(owner,loadId,row.id,stored)!==row.skill_adoptions_digest)throw corrupt()
  return stored.preview.items
 }catch{throw corrupt()}
}

/**
 * 从已经固定的行业任务或行业计划来源，解析本轮真正需要的 Skill 安装。
 * 工作模板声明决定本轮用哪些 Skill，岗位关系决定是否允许，usage 决定精确版本。
 */
export async function resolveIndustryRunSkillBindings(db:PoolClient,ownerId:string,taskId:string,roleId:string,options?:IndustryModelProbe|{models?:IndustryModelProbe;action?:BusinessTaskActionSource}):Promise<IndustryRunSkillBindings|undefined>{
 if(typeof ownerId!=='string'||!ownerId||!uuid(taskId)||!uuid(roleId))throw corrupt()
 const {models,action}=typeof options==='function'?{models:options}:options??{}
 const direct=(await db.query('select source_snapshot from teloa_industry_task_sources where owner_id=$1 and task_id=$2 for share',[ownerId,taskId])).rows[0]
 const planned=(await db.query(`select s.source_snapshot,to_jsonb(s) source,to_jsonb(p) plan from teloa_tasks t join teloa_plan_occurrences o on o.owner_id=t.owner_id and o.task_request_id=t.request_id join teloa_industry_plan_sources s on s.owner_id=o.owner_id and s.plan_id=o.plan_id join teloa_plans p on p.owner_id=o.owner_id and p.id=o.plan_id where t.owner_id=$1 and t.id=$2 for share of s`,[ownerId,taskId])).rows[0]
 if(direct&&planned||action&&(direct||planned))throw corrupt()
 if(action&&(action.taskId!==taskId||action.ownerId!==ownerId))throw corrupt()
 if(!direct&&!planned&&(!action||action.action.source.loadId!==action.template.loadId))return undefined
 const fixed=action?origin(action.template,'task'):direct?origin(direct.source_snapshot,'task'):origin(planned.source_snapshot,'plan')
 if(planned){const selection=readPlanIndustrySelection(planned.plan);if(selection){const source=planIndustrySource(planned.plan,{...planned.source,created_at:new Date(planned.source.created_at)});await new PlanIndustrySelectionVerifier(db,ownerId).verify(source,planned.source.snapshot_digest,selection,true);fixed.loadId=selection.loadId;fixed.workItemInstanceId=selection.itemInstanceId}}
 const loadRow=(await db.query('select scope,relations,status,source_snapshot,standalone_resource_id,content_hash from teloa_industry_loads where owner_id=$1 and id=$2 for share',[ownerId,fixed.loadId])).rows[0]
 if(!loadRow||!Array.isArray(loadRow.relations))throw corrupt()
 if(action&&loadRow.standalone_resource_id===null)return undefined
 const historical=loadRow.status==='superseded'&&loadRow.standalone_resource_id&&(action||direct)?
  await supersededStandaloneSkills(db,ownerId,fixed.loadId):undefined
 if(loadRow.status!=='active'&&!historical)throw new WorkError('teloa/conflict','行业模板已卸载或已被升级替代，不能继续准备执行。')
 const relations:Relation[]=(loadRow.relations as unknown[]).map(relation)
 if(action&&(loadRow.standalone_resource_id!==action.action.id||loadRow.content_hash!==action.template.contentHash||loadRow.scope!==action.template.scope))throw corrupt()
 const standalone=!!action||await isStandaloneIndustryWork(db,ownerId,loadRow.scope,fixed.loadId,fixed.workItemInstanceId,!!historical)
 const employee=standalone?await readStandaloneWorkEmployee(db,ownerId,loadRow.scope,roleId):undefined
 let roleItemId:string|undefined
 if(!standalone){
  const roleRows=(await db.query(`select ri.instance_id as item_instance_id,r.phase from teloa_industry_load_items ri join teloa_industry_role_instances r on r.item_instance_id=coalesce(ri.carried_from,ri.instance_id) where r.owner_id=$1 and ri.load_id=$2 and ri.kind='role' and r.role_id=$3 for share of ri,r`,[ownerId,fixed.loadId,roleId])).rows
  if(roleRows.length!==1||!uuid(roleRows[0].item_instance_id)||!['prepared','needs-recovery'].includes(String(roleRows[0].phase)))throw new WorkError('teloa/conflict','行业任务负责人未绑定到该行业加载中的真实员工。')
  roleItemId=roleRows[0].item_instance_id
  if(!relations.some(link=>link.kind==='role-work'&&link.from===roleItemId&&link.to===fixed.workItemInstanceId))throw new WorkError('teloa/conflict','行业任务与当前员工没有可执行关联。')
 }
 const itemRows=(await db.query('select local_id,instance_id,kind,title,version,status from teloa_industry_load_items where load_id=$1 order by local_id for share',[fixed.loadId])).rows
 const items=new Map<string,{instanceId:string;kind:string;title:string;version:string;status:string}>()
 for(const row of itemRows){if(!stableId(row.local_id)||!uuid(row.instance_id)||typeof row.kind!=='string'||typeof row.title!=='string'||!row.title||!semver(row.version)||!['pending-adapter','skipped'].includes(String(row.status))||items.has(row.local_id))throw corrupt();items.set(row.local_id,{instanceId:row.instance_id,kind:row.kind,title:row.title,version:row.version,status:row.status})}
 const installationIds:string[]=[],nativeNames=new Set<string>()
 const snapshot=loadRow.source_snapshot
 if(!isRecord(snapshot)||!Array.isArray(snapshot.resources))throw corrupt()
 const pin=typeof fixed.work.itemLocalId==='string'?readIndustryDefinitionPins(snapshot).get(fixed.work.itemLocalId):undefined
 const retainedWork=pin&&pin.contentId===fixed.work.contentId&&pin.contentHash===fixed.work.contentHash
 for(const declared of fixed.skills){
  const item=items.get(declared.id)
  const matchesDeclaration=item?.title===declared.title&&item.version===declared.version
  if(!item||item.kind!=='skill'||item.status!=='pending-adapter'||!matchesDeclaration&&!retainedWork)throw new WorkError('teloa/dependency-unavailable','行业工作声明的技能与加载目录不一致。')
  if(roleItemId&&!relations.some(link=>link.kind==='role-skill'&&link.from===roleItemId&&link.to===item.instanceId))throw new WorkError('teloa/conflict','当前员工没有使用该行业技能的职责关系。')
  // 模型声明来自固定加载快照，不从 Skill 正文或模型输出推断；停用后再次执行也需重验。
  const resource=snapshot.resources.find(row=>isRecord(row)&&row.localId===declared.id)
  if(!isRecord(resource)||resource.kind!=='skill')throw corrupt()
  await assertIndustryModelsReady(industryResourceModelDependencies(resource.kind,resource.modelDependencies).modelDependencies,models)
  const saved=historical?.find(skill=>skill.itemInstanceId===item.instanceId)
  const installation=historical?(saved?await readEnabledSkillInstallation(db,ownerId,saved.installationId):null):
   await readEnabledIndustrySkillUsage(db,ownerId,fixed.loadId,item.instanceId)
  if(!installation)throw new WorkError('teloa/dependency-unavailable','请先安装行业工作所需的技能。')
  if(retainedWork&&installation.source.resourceVersion!==declared.version)throw new WorkError('teloa/dependency-unavailable','当前采用的技能版本与保留的工作模板不兼容。')
  if(saved&&(saved.bundleHash!==installation.bundleHash||saved.nativeName!==installation.native.name))throw corrupt()
  if(nativeNames.has(installation.native.name)||installationIds.includes(installation.id))throw corrupt()
  nativeNames.add(installation.native.name);installationIds.push(installation.id)
 }
 if(employee&&installationIds.length){
  const names=[...nativeNames]
  if(names.some(name=>!employee.skills.includes(name)))throw new WorkError('teloa/forbidden','负责人尚未绑定此工作需要的技能。')
  const scoped=await readRoleIndustrySkillSelection(db,ownerId,loadRow.scope,employee.id,names,models)
  const chosen=new Map(scoped.bindings.map(binding=>[binding.name,binding.installationId]))
  const remaining=names.filter(name=>!chosen.has(name)&&!scoped.unavailable.includes(name))
  if(remaining.length){
   const rows=(await db.query('select * from teloa_skill_selections where owner_id=$1 and native_name=any($2::text[]) for share',[ownerId,remaining])).rows
   for(const row of rows){const selection=readStoredSkillSelection(row,ownerId);chosen.set(selection.nativeName,selection.installationId)}
  }
  if(names.some((name,index)=>chosen.get(name)!==installationIds[index]))throw new WorkError('teloa/forbidden','负责员工的技能采用与此工作需要的固定版本不一致。')
 }
 return {installationIds}
}

/**
 * 岗位的行业职责技能名（技能代发授权页候选，规格 2026-09-27 §5.1 审查修复 R1 M-1）：
 * 只看仍在用（active）的行业加载里，本岗位实例经 `role-skill` 关系指向、且已有启用 usage 的技能安装；按名去重、保持出现顺序。
 * 只用于授权页列出候选，不参与运行准备；运行时仍按 `resolveIndustryRunSkillBindings` 固定精确安装。
 */
export async function readRoleIndustrySkillNames(db:PoolClient,ownerId:string,roleId:string):Promise<string[]>{
 if(typeof ownerId!=='string'||!ownerId||!uuid(roleId))throw corrupt()
 const rows=(await db.query(`select l.id as load_id,ri.instance_id as item_instance_id,l.relations from teloa_industry_loads l join teloa_industry_load_items ri on ri.load_id=l.id and ri.kind='role' join teloa_industry_role_instances r on r.owner_id=l.owner_id and r.item_instance_id=coalesce(ri.carried_from,ri.instance_id) where r.owner_id=$1 and r.role_id=$2 and l.status='active' and r.phase in ('prepared','needs-recovery') order by l.id,ri.instance_id`,[ownerId,roleId])).rows
 const names:string[]=[]
 for(const row of rows){
  if(!uuid(row.load_id)||!uuid(row.item_instance_id)||!Array.isArray(row.relations))throw corrupt()
  const targets=(row.relations as unknown[]).map(relation).filter(link=>link.kind==='role-skill'&&link.from===row.item_instance_id).map(link=>link.to)
  for(const target of targets){
   // 已停用的安装（readEnabledSkillInstallation 回 conflict）不列入候选；其余错误原样上抛。
   const installation=await readEnabledIndustrySkillUsage(db,ownerId,row.load_id,target).catch((error:unknown)=>{if(error instanceof WorkError&&error.code==='teloa/conflict')return null;throw error})
   if(installation&&!names.includes(installation.native.name))names.push(installation.native.name)
  }
 }
 return names
}
