import test,{after,before,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtemp,readFile,writeFile,rm,realpath} from 'node:fs/promises'
import {existsSync} from 'node:fs'
import {registerHooks} from 'node:module'
import {tmpdir} from 'node:os'
import {dirname,join} from 'node:path'
import {ManagedSkillFiles} from '../../harness-dsh/src/managed-skill-files.ts'
import {createSkillAdoptionHandler,verifySkillAdoptionTarget} from '../../harness-dsh/src/skill-adoptions.ts'
import {createTeamConfigurationHandler} from '../../harness-dsh/src/team-configuration.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {Pool} from './postgres-test-lifecycle.ts'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {WorkError,type IndustrySkillUpgradePreview,type IndustryUpdateChoices,type IndustryModelDependency,type IndustryModelPhase,type IndustryModelProbe} from '@teloa/contract'
import {MarketContentStore,initializeMarketContents} from '../src/market/content-store.ts'
import {IndustryLoadService,initializeIndustryLoads} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {IndustryRoleService,initializeIndustryRoles} from '../src/work/industry-roles.ts'
import {RoleLifecycleService,initializeRoleLifecycle} from '../src/work/role-lifecycle.ts'
import {RoleService,initializeRoles} from '../src/work/roles.ts'
import {TaskService,initializeTasks} from '../src/work/tasks.ts'
import {IndustryWorkSource} from '../src/work/industry-work-source.ts'
import {IndustryTaskService,initializeIndustryTasks} from '../src/work/industry-tasks.ts'
import {PlanService,initializePlans} from '../src/work/plans.ts'
import {IndustryPlanSource} from '../src/work/industry-plan-source.ts'
import {IndustryPlanService,initializeIndustryPlans} from '../src/work/industry-plans.ts'
import {PlanOccurrenceService,initializePlanOccurrences} from '../src/work/plan-occurrences.ts'
import {ObjectConversationService,initializeObjectConversations} from '../src/work/object-conversations.ts'
import {TaskRunService,initializeTaskRuns} from '../src/work/task-runs.ts'
import {readRoleIndustrySkillNames,readRoleIndustrySkillSelection,resolveRoleIndustryRunSkillBindings,resolveIndustryRunSkillBindings} from '../src/work/industry-skill-bindings.ts'
import {SkillInstallationService,type NativeSkillMetadata,type SkillInstallation,type SkillInstallationFilesPort} from '../src/market/skill-installations.ts'
import {SkillInstallSource,type SkillInstallSourceBundle,type SkillInstallSourceIdentity,type SkillInstallSourceInput} from '../src/market/skill-install-source.ts'
import {SkillSelectionService} from '../src/market/skill-selection-changes.ts'
import {SkillAvailabilityService} from '../src/market/skill-availability.ts'
import {roleSkillProgramCandidates} from '../src/work/role-skill-programs.ts'
import {SkillAdoptionService} from '../src/market/skill-adoptions.ts'
import {initializeSkillAdoptions} from '../src/market/skill-adoption-schema.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import type {SkillAdoptionSource} from '@teloa/contract'
import type {RunSkill} from '../src/work/task-run-skills.ts'
import {initializeCollaboration} from '../src/work/collaboration.ts'
import {initializeGroupAgentGrants} from '../src/work/group-agent-grants.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const encoder=new TextEncoder(),hash=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex')
const identity={id:randomUUID,now:()=>new Date().toISOString()}

const packageChoices=(resources:IndustryUpdateChoices['resources']={}):IndustryUpdateChoices=>({resources,roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'})
async function upgradeContent(f:Fixture,version:string,changed=false,optional=false){
 const manifest={...f.manifest,version,resources:f.manifest.resources.map(item=>item.kind==='skill'?{...item,required:!optional,version:changed?'3.0.0':item.version}:item)}
 const files=f.files.map(file=>file.path==='teloa.json'?{...file,bytes:encoder.encode(JSON.stringify(manifest))}:changed&&file.path==='work.json'?{...file,bytes:encoder.encode(JSON.stringify({...JSON.parse(new TextDecoder().decode(file.bytes)),skills:[{id:'brief',title:'简报',version:'3.0.0'}]}))}:changed&&file.path==='skills/brief/SKILL.md'?{...file,bytes:encoder.encode('---\nname: research-brief\ndescription: 新包简报\n---\n候选新方法')}:file)
 const references=(await f.market.get({ownerId:f.owner,kind:'human'},{contentId:f.load.contentId})).references
 return (await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'更新研究工作'},manifestPath:'teloa.json',files,references})).content
}
async function upgradeReview(f:Fixture,input:unknown):Promise<IndustrySkillUpgradePreview>{
 let preview:IndustrySkillUpgradePreview|undefined
 await assert.rejects(f.loads.upgrade(f.owner,input),(error:any)=>{assert.equal(error.details?.reason,'industry-skill-adoption-review',String(error.code)+': '+String(error.message));preview=error.details.skillAdoptions;return true})
 assert.ok(preview);return preview
}
async function upgradeCommand(f:Fixture,version='1.1.0',changed=false,optional=false){
 const content=await upgradeContent(f,version,changed,optional)
 return {requestId:randomUUID(),loadId:f.load.id,candidateContentId:content.id,expectedMappingHash:f.load.mappingHash,choices:packageChoices({...((changed||optional)?{brief:'keep'}:{}),...(changed?{work:'candidate'}:{})})}
}
function successorFixture(f:Fixture,load:Fixture['load']):Fixture{return {...f,load,skillItem:load.items.find(i=>i.localId==='brief')!,workItem:load.items.find(i=>i.localId==='work')!,planItem:load.items.find(i=>i.localId==='daily')!}}

async function skillChangeCommand(f:Fixture,change:'rename'|'remove'){
 const manifest={...f.manifest,version:'1.1.0',resources:f.manifest.resources.flatMap(item=>item.kind!=='skill'?[item]:change==='remove'?[]:[{...item,version:'3.0.0'}]),relations:f.manifest.relations.filter(link=>change!=='remove'||link.to!=='brief')}
 const files=f.files.flatMap(file=>{
  if(file.path==='teloa.json')return [{...file,bytes:encoder.encode(JSON.stringify(manifest))}]
  if(file.path==='work.json')return [{...file,bytes:encoder.encode(JSON.stringify({...JSON.parse(new TextDecoder().decode(file.bytes)),skills:change==='remove'?[]:[{id:'brief',title:'简报',version:'3.0.0'}]}))}]
  if(file.path==='skills/brief/SKILL.md')return change==='remove'?[]:[{...file,bytes:encoder.encode('---\nname: updated-brief\ndescription: 更新后的方法\n---\n新版本方法')}]
  return [file]
 })
 const content=(await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'技能调整'},manifestPath:'teloa.json',files,references:[]})).content
 return {requestId:randomUUID(),loadId:f.load.id,candidateContentId:content.id,expectedMappingHash:f.load.mappingHash,choices:{...packageChoices({brief:change==='remove'?'skip':'candidate',work:'candidate'}),relations:'candidate' as const}}
}

test('升级更名同步预览和迁移沿用员工绑定，保留独立方法并暂停待准备',async()=>{
 const f=await fixture({roleSkills:['research-brief','standalone-method']}),old=await installVersions(f),command=await skillChangeCommand(f,'rename'),preview=await upgradeReview(f,command)
 assert.deepEqual(preview.roleChanges,[{roleId:f.role.id,roleVersion:f.role.version,name:f.role.name,state:'active',before:f.role.skills,after:['updated-brief','standalone-method']}])
 assert.equal((await f.roles.get(f.owner,f.role.id))!.state,'active','预览不暂停员工')
 const result=await f.loads.upgrade(f.owner,{...command,skillAdoptionDigest:preview.digest}),changed=(await f.roles.get(f.owner,f.role.id))!
 assert.equal(changed.state,'paused');assert.equal(changed.version,f.role.version+2);assert.deepEqual(changed.skills,['updated-brief','standalone-method']);assert.equal(changed.duty,f.role.duty)
 assert.deepEqual(result.successor.upgrade?.skillAdoptions?.preview.roleChanges,preview.roleChanges)
 const latest={...successorFixture(f,result.successor),role:changed},source=new SkillInstallSource(f.market,f.loads),files=new Files(),input={kind:'industry' as const,loadId:latest.load.id,itemInstanceId:latest.skillItem.instanceId},bundle=await source.read(f.owner,input)
 files.metadata.set(bundle.bundleHash,{name:'updated-brief',description:'更新后的方法',modelInvocable:true,userInvocable:true,bodyHash:hash('新版本方法')})
 const installed=(await new SkillInstallationService(pool,identity,source,files).install(f.owner,{requestId:randomUUID(),source:input,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})).installation
 const method:RunSkill={name:'updated-brief',provider:'teloa-market',source:'global',description:installed.native.description,content:'新版本方法',sha256:hash('新版本方法'),managed:{installationId:installed.id,bundleHash:bundle.bundleHash,files:bundle.files.map(file=>({path:file.path,hash:file.hash,size:file.bytes.byteLength}))}}
 latest.role=(await new RoleLifecycleService(pool,identity,undefined,undefined,undefined,skillReadiness(latest,files)).change(f.owner,{roleId:changed.id,expectedVersion:changed.version,action:'resume',reason:'新方法已准备'})).role
 const {service,command:prepareInput}=await preparation(latest,(await ordinaryTask(latest)).id)
 const run=await service.prepare(f.owner,prepareInput,async(_id,role,_db,_industry,_previous,bindings)=>{assert.deepEqual(role.skills,latest.role.skills);assert.deepEqual(bindings,[{name:'updated-brief',installationId:installed.id}]);return [method,standaloneSkill]},undefined,undefined,async()=> 'default-agent')
 assert.equal(run.skills[0]?.managed?.installationId,installed.id);assert.equal((await old.service.get(f.owner,{installationId:old.old.id})).state,'installed')
})

test('保留采用时不跟随候选更名，也不修改或暂停员工',async()=>{
 const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),command=await skillChangeCommand(f,'rename');command.choices.resources.brief='keep'
 const preview=await upgradeReview(f,command);assert.equal(preview.roleChanges,undefined)
 const result=await f.loads.upgrade(f.owner,{...command,skillAdoptionDigest:preview.digest}),current=(await f.roles.get(f.owner,f.role.id))!
 assert.deepEqual(current,f.role);assert.equal((await roleBindings(successorFixture(f,result.successor)))[0]?.installationId,installed.old.id)
})

test('未准备的旧方法不能在候选更名后假装保留；明确采用候选后可迁移绑定',async()=>{
 const f=await fixture({roleSkills:['research-brief']}),command=await skillChangeCommand(f,'rename');command.choices.resources.brief='keep'
 await assert.rejects(f.loads.upgrade(f.owner,command),{code:'teloa/dependency-unavailable'})
 assert.deepEqual(await f.roles.get(f.owner,f.role.id),f.role)
 command.choices.resources.brief='candidate';const preview=await upgradeReview(f,command)
 assert.equal(preview.items.length,0);assert.deepEqual(preview.roleChanges?.[0]?.after,['updated-brief'])
 await f.loads.upgrade(f.owner,{...command,skillAdoptionDigest:preview.digest});assert.deepEqual((await f.roles.get(f.owner,f.role.id))!.skills,['updated-brief'])
})

test('候选解除员工技能关系时，保留关系与采用候选分别产生真实结果',async()=>{
 for(const choice of ['keep','candidate'] as const){
  const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f)
  const manifest={...f.manifest,version:'1.1.0',relations:f.manifest.relations.filter(link=>link.kind!=='role-skill')},files=f.files.map(file=>file.path==='teloa.json'?{...file,bytes:encoder.encode(JSON.stringify(manifest))}:file)
  const content=(await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'调整关系'},manifestPath:'teloa.json',files,references:[]})).content
  const command={requestId:randomUUID(),loadId:f.load.id,candidateContentId:content.id,expectedMappingHash:f.load.mappingHash,choices:{...packageChoices(),relations:choice}},preview=await upgradeReview(f,command)
  assert.equal(!!preview.roleChanges,choice==='candidate')
  const history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:[f.load.scope]},before=await history.current(actor,{scope:f.load.scope})
  const result=await f.loads.upgrade(f.owner,{...command,skillAdoptionDigest:preview.digest}),role=(await f.roles.get(f.owner,f.role.id))!
  const after=await history.current(actor,{scope:f.load.scope});assert.equal(after.matchesCurrent,true);assert.equal(after.revision?.version,before.revision!.version+1)
  assert.equal(after.revision?.change.kind,'package-upgrade');const snapshot=after.revision!.snapshot;assert.equal(snapshot.format,'teloa.team-configuration/v2')
  if(snapshot.format==='teloa.team-configuration/v2')assert.deepEqual(snapshot.employees.find(item=>item.roleId===role.id)?.definition.skills,role.skills)
  assert.equal(result.successor.relations.some(link=>link.kind==='role-skill'),choice==='keep')
  if(choice==='keep'){assert.deepEqual(role,f.role);assert.equal((await roleBindings(successorFixture(f,result.successor)))[0]?.installationId,installed.old.id)}
  else{assert.deepEqual(role.skills,[]);assert.equal(role.state,'paused')}
 }
})

test('移除仍绑定的技能包含员工变更，无安装记录也要确认；原请求重放不覆写后来配置',async()=>{
 const f=await fixture({roleSkills:['research-brief','standalone-method']}),command=await skillChangeCommand(f,'remove'),preview=await upgradeReview(f,command)
 assert.equal(preview.items.length,0);assert.deepEqual(preview.roleChanges?.[0]?.after,['standalone-method'])
 const input={...command,skillAdoptionDigest:preview.digest},result=await f.loads.upgrade(f.owner,input),changed=(await f.roles.get(f.owner,f.role.id))!
 assert.deepEqual(changed.skills,['standalone-method']);assert.equal(changed.state,'paused');assert.equal(result.successor.items.some(item=>item.kind==='skill'),false)
 const {id,ownerId,state,version,createdAt,updatedAt,...fields}=changed
 const later=await f.roles.edit(f.owner,{roleId:id,expectedVersion:version,fields:{...fields,duty:'之后的职责'}})
 assert.deepEqual(await f.loads.upgrade(f.owner,input),result);assert.deepEqual(await f.roles.get(f.owner,id),later)
})

test('员工在确认后修改会使升级预览过期；写入失败回滚员工暂停、绑定、采用及升级回执',async()=>{
 const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),command=await skillChangeCommand(f,'remove'),before=await upgradeReview(f,command)
 const {id,ownerId,state,version,createdAt,updatedAt,...fields}=f.role
 const current=await f.roles.edit(f.owner,{roleId:id,expectedVersion:version,fields:{...fields,duty:'并发修改职责'}})
 const preview=await upgradeReview(f,{...command,skillAdoptionDigest:before.digest});assert.notEqual(preview.digest,before.digest);assert.equal(preview.roleChanges?.[0]?.roleVersion,current.version)
 const apply=f.loads.roles!.applySkillBindingsInTransaction!
 f.loads.roles!.applySkillBindingsInTransaction=async(...args)=>{await apply(...args);throw new WorkError('teloa/storage-unavailable','注入升级失败')}
 await assert.rejects(f.loads.upgrade(f.owner,{...command,skillAdoptionDigest:preview.digest}),{code:'teloa/storage-unavailable'})
 assert.deepEqual(await f.roles.get(f.owner,id),current);assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active')
 assert.equal((await pool.query('select installation_id from teloa_skill_install_usages where owner_id=$1 and load_id=$2',[f.owner,f.load.id])).rows[0].installation_id,installed.old.id)
 assert.equal((await pool.query('select count(*)::int n from teloa_industry_load_upgrade_requests where owner_id=$1',[f.owner])).rows[0].n,0)
 assert.equal((await pool.query("select count(*)::int n from teloa_role_transitions where role_id=$1 and base_version>=$2",[id,current.version])).rows[0].n,0)
 f.loads.roles!.applySkillBindingsInTransaction=apply
 await f.loads.upgrade(f.owner,{...command,skillAdoptionDigest:preview.digest});assert.deepEqual((await f.roles.get(f.owner,id))!.skills,[])
})

test('共享员工的跨域技能声明不能被一次单域升级隐式改写',async()=>{
 const f=await fixture({domain:'SOC',roleSkills:['research-brief']});await installVersions(f)
 await fixture({owner:f.owner,domain:'AppSec'})
 const paused=(await new RoleLifecycleService(pool,identity).change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'pause',reason:'配置共享范围'})).role
 const {id,ownerId,state,version,createdAt,updatedAt,...fields}=paused
 const shared=await f.roles.edit(f.owner,{roleId:id,expectedVersion:version,fields:{...fields,scopes:['SOC','AppSec']}})
 const command=await skillChangeCommand(f,'remove')
 await assert.rejects(f.loads.upgrade(f.owner,command),error=>error instanceof WorkError&&error.code==='teloa/conflict'&&error.message.includes('其他业务'))
 assert.deepEqual(await f.roles.get(f.owner,id),shared);assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active')
})

before(async()=>{
 useLocalContainerRuntime()
 container=await new PostgreSqlContainer('postgres:17-alpine').start()
 pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeMarketContents(pool);await initializeRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeTasks(pool);await initializeIndustryLoads(pool);await initializeIndustryRoles(pool);await initializeRoleLifecycle(pool);await initializeIndustryTasks(pool);await initializePlans(pool);await initializeIndustryPlans(pool);await initializePlanOccurrences(pool);await initializeObjectConversations(pool);await initializeTaskRuns(pool)
},{timeout:180_000})
after(async()=>{await pool?.end();await container?.stop()})

type Fixture=Awaited<ReturnType<typeof fixture>>
async function fixture(options:{paused?:boolean;publicSkill?:boolean;duplicatePublicSkill?:boolean;modelDependencies?:IndustryModelDependency[];owner?:string;domain?:string;roleSkills?:string[];optionalSkill?:boolean;skillText?:string;program?:boolean}={}){
 const owner=options.owner??randomUUID(),domain=options.domain??'general',market=new MarketContentStore(pool,identity)
 const atomic=options.publicSkill?await market.import({ownerId:owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'公共研究简报'},metadata:{id:'research-brief',title:'研究简报',version:'1.0.0',categories:[]},files:[{path:'SKILL.md',bytes:encoder.encode('---\nname: research-brief\ndescription: 形成研究简报\n---\n固定方法')}]}):undefined
 const manifest={format:options.modelDependencies?'teloa.business-package/v3':'teloa.business-package/v2',id:'research-'+domain,title:'研究工作',version:'1.0.0',domain,description:'研究工作',resources:[
  {id:'work',kind:'work-template',title:'资料核对',version:'1.0.0',required:true,source:{kind:'local',path:'work.json'}},
  {id:'daily',kind:'plan',title:'每日核对',version:'1.0.0',required:true,source:{kind:'local',path:'plan.json'}},
  {id:'analyst',kind:'role',title:'分析岗',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},
  {id:'brief',kind:'skill',title:'简报',version:'1.0.0',required:!options.optionalSkill,source:options.publicSkill?{kind:'public',id:'research-brief',version:'1.0.0'}:{kind:'local',path:'skills/brief/SKILL.md'},...(options.modelDependencies?{modelDependencies:options.modelDependencies}:{})},
  ...(options.duplicatePublicSkill?[{id:'brief-copy',kind:'skill',title:'复用简报',version:'1.0.0',required:true,source:{kind:'public',id:'research-brief',version:'1.0.0'}}]:[]),
 ],relations:[
  {kind:'role-work',from:'analyst',to:'work'},
  {kind:'role-work',from:'analyst',to:'daily'},
  {kind:'role-skill',from:'analyst',to:'brief'},
  ...(options.duplicatePublicSkill?[{kind:'role-skill',from:'analyst',to:'brief-copy'}]:[]),
 ],entrypoints:['work']}
 const work={format:'teloa.work-template/v1',id:'work',title:'资料核对',version:'1.0.0',domain,description:'逐项核对资料',requirements:['资料'],output:'研究简报',skills:[{id:'brief',title:'简报',version:'1.0.0'}]}
 const files=[
  {path:'teloa.json',bytes:encoder.encode(JSON.stringify(manifest))},
  {path:'work.json',bytes:encoder.encode(JSON.stringify(work))},
  {path:'plan.json',bytes:encoder.encode(JSON.stringify({format:'teloa.plan/v1',version:'1.0.0',title:'每日核对',workTemplate:'work',dataScope:'当天资料',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'}}))},
  {path:'role.json',bytes:encoder.encode(JSON.stringify({format:'teloa.role/v1',name:'分析岗',kind:'employee',duty:'核对',dataScope:'资料',executionScope:'代拟'}))},
  {path:'skills/brief/SKILL.md',bytes:encoder.encode(options.skillText??'---\nname: research-brief\ndescription: 形成研究简报\n---\n固定方法')},
  ...(options.program?[{path:'skills/brief/teloa.skill-program.json',bytes:encoder.encode(JSON.stringify({format:'teloa.skill-program/v1',runtime:'node',scripts:[{id:'main',entry:'main.mjs',applications:[]}]}))},{path:'skills/brief/main.mjs',bytes:encoder.encode('export default input=>input')}]:[]),
 ]
 const saved=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'研究工作'},manifestPath:'teloa.json',files:options.publicSkill?files.filter(file=>!file.path.startsWith('skills/')):files,references:atomic?['brief',...(options.duplicatePublicSkill?['brief-copy']:[])].map(resourceId=>({resourceId,sourceContentId:atomic.content.id,sourceItemId:'atomic-'+atomic.content.hash,sourceResourceId:'research-brief',sourceHash:atomic.content.hash})):[]})
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner),loads:IndustryLoadService=new IndustryLoadService(pool,identity,createIndustryLoadSource(market),undefined,{applyTemplateInTransaction:(db,owner,input,outer)=>industryRoles.applyTemplateInTransaction(db,owner,input,outer),applySkillBindingsInTransaction:(db,owner,change,outer)=>industryRoles.applySkillBindingsInTransaction(db,owner,change,new RoleLifecycleService(pool,identity),outer)}),load=await loads.create(owner,{requestId:randomUUID(),contentId:saved.content.id,contentHash:saved.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const roleItem=load.items.find(item=>item.localId==='analyst')!,skillItem=load.items.find(item=>item.localId==='brief')!,workItem=load.items.find(item=>item.localId==='work')!,planItem=load.items.find(item=>item.localId==='daily')!
 const roles=new RoleService(pool,identity),industryRoles=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>{throw Error('没有知识依赖')}},roles),createdRole=await industryRoles.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:roleItem.instanceId})
 let configured=createdRole.role!
 if(options.roleSkills){const {id,ownerId,state,version,createdAt,updatedAt,...fields}=configured;configured=await roles.edit(owner,{roleId:id,expectedVersion:version,fields:{...fields,skills:options.roleSkills}})}
 // 原运行回归覆盖已在岗但依赖缺失的历史员工；新启用用例从真实的 paused 初始状态开始。
 if(!options.paused)await pool.query("update teloa_roles set state='active',version=version+1 where owner_id=$1 and id=$2",[owner,configured.id])
 const role=options.paused?configured:(await roles.get(owner,configured.id))!
 const workSource=new IndustryWorkSource(market,loads),tasks=new TaskService(pool,identity),industryTasks=new IndustryTaskService(pool,identity,workSource,tasks),plans=new PlanService(pool,identity,market),industryPlans=new IndustryPlanService(pool,identity,new IndustryPlanSource(market,loads,workSource),plans)
 return {owner,market,load,loads,role,roles,industryRoles,skillItem,workItem,planItem,tasks,industryTasks,plans,industryPlans,manifest,files}
}

class Reader{
 readonly owner:string;readonly values=new Map<string,SkillInstallSourceBundle>()
 constructor(owner:string){this.owner=owner}
 async read(owner:string,input:SkillInstallSourceInput){if(owner!==this.owner)throw new WorkError('teloa/forbidden','本人不匹配');const found=this.values.get(JSON.stringify(input));if(!found)throw new WorkError('teloa/source-unavailable','来源不存在');return structuredClone(found)}
}
class Files implements SkillInstallationFilesPort{async remove(){}
 readonly metadata=new Map<string,NativeSkillMetadata>()
 async inspect(bundle:SkillInstallSourceBundle){const found=this.metadata.get(bundle.bundleHash);if(!found)throw new WorkError('teloa/source-unavailable','元数据不存在');return found}
 async publish(){}async verify(){}
}
function skillReadiness(f:Fixture,files:Pick<SkillInstallationFilesPort,'verify'>,models?:IndustryModelProbe){return {...(models?{models}:{}),verify:async(db:Parameters<typeof readRoleIndustrySkillSelection>[0],owner:string,installation:SkillInstallation)=>verifySkillAdoptionTarget(owner,installation,new SkillInstallSource({get:(actor,input)=>f.market.getInTransaction(db,actor,input)},{get:(actor,input)=>f.loads.getInTransaction(db,actor,input)},models),files)}}
async function actualSkill(t:TestContext,f:Fixture,modelInvocable=true){
 const root=await realpath(await mkdtemp(join(tmpdir(),'teloa-role-readiness-')));t.after(()=>rm(root,{recursive:true,force:true}))
 const parse=async(directory:string)=>{const text=await readFile(join(directory,'SKILL.md'),'utf8'),body=text.slice(text.indexOf('\n---\n')+5);return {name:/\nname: ([^\n]+)/.exec(text)![1]!,description:/\ndescription: ([^\n]+)/.exec(text)![1]!,modelInvocable,userInvocable:true,bodyHash:hash(body)}}
 const files=new ManagedSkillFiles(join(root,'skills'),parse,()=>{}),source=new SkillInstallSource(f.market,f.loads),service=new SkillInstallationService(pool,identity,source,files)
 const install=async(item=f.skillItem)=>{const input={kind:'industry' as const,loadId:f.load.id,itemInstanceId:item.instanceId},bundle=await source.read(f.owner,input);return (await service.install(f.owner,{requestId:randomUUID(),source:input,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})).installation}
 return {files,source,service,install,installation:await install()}
}
const resumeInput=(f:Fixture)=>({roleId:f.role.id,expectedVersion:f.role.version,action:'resume',reason:'准备完成，启用员工'})

test('员工启用检查真实必需技能，空方法声明也不能绕过；缺少核验端口不放行',async t=>{
 const f=await fixture({paused:true}),input=resumeInput(f);let plansCreated=0
 const plans={createInTransaction:async(...args:Parameters<typeof f.plans.createInTransaction>)=>{const value=await f.plans.createInTransaction(...args);plansCreated++;return value},changeInTransaction:f.plans.changeInTransaction.bind(f.plans)},lifecycle=new RoleLifecycleService(pool,identity,{plans})
 await assert.rejects(lifecycle.change(f.owner,input),{code:'teloa/dependency-unavailable'})
 assert.deepEqual(await f.roles.get(f.owner,f.role.id),f.role)
 assert.equal(plansCreated,1);assert.equal((await pool.query('select count(*)::int n from teloa_plans where owner_id=$1',[f.owner])).rows[0].n,0,'检查失败回滚同事务创建的系统计划')
 assert.equal((await pool.query('select count(*)::int n from teloa_role_transitions where role_id=$1',[f.role.id])).rows[0].n,0)
 const actual=await actualSkill(t,f)
 await assert.rejects(lifecycle.change(f.owner,input),error=>error instanceof WorkError&&error.details?.reason==='role-skill-source-unverified')
 const single=new Pool({connectionString:container.getConnectionUri(),max:1,connectionTimeoutMillis:1500});t.after(()=>single.end())
 const ready=await new RoleLifecycleService(single,identity,{plans},undefined,undefined,skillReadiness(f,actual.files)).change(f.owner,input)
 assert.equal(ready.role.state,'active');assert.deepEqual(ready.role.skills,[],'检查资源不自动添加方法或工具授权')
 assert.equal((await pool.query('select count(*)::int n from teloa_role_transitions where role_id=$1',[f.role.id])).rows[0].n,1)
 assert.equal(plansCreated,3);assert.equal((await pool.query("select count(*)::int n from teloa_plans where owner_id=$1 and state='active'",[f.owner])).rows[0].n,1)
})

test('员工创建已提交但包内映射尚待恢复时，不得当成无依赖员工启用',async t=>{
 const f=await fixture({paused:true}),actual=await actualSkill(t,f),service=new RoleLifecycleService(pool,identity,undefined,undefined,undefined,skillReadiness(f,actual.files))
 await pool.query("update teloa_industry_role_instances set role_id=null,phase='needs-recovery' where owner_id=$1 and role_id=$2",[f.owner,f.role.id])
 await assert.rejects(service.change(f.owner,resumeInput(f)),error=>error instanceof WorkError&&error.details?.reason==='role-package-preparation-pending')
 assert.deepEqual(await f.roles.get(f.owner,f.role.id),f.role)
 const recovered=await f.industryRoles.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:f.load.items.find(item=>item.kind==='role')!.instanceId})
 assert.equal(recovered.role!.id,f.role.id)
 assert.equal((await service.change(f.owner,resumeInput(f))).role.state,'active')
})

test('必需技能停用、未完成发布、不可由 AI 使用或文件被改写时，启用整笔回滚',async t=>{
 for(const condition of ['disabled','preparing','not-model-invocable','file-changed'] as const){
  const f=await fixture({paused:true,roleSkills:['research-brief']}),actual=await actualSkill(t,f,condition!=='not-model-invocable')
  if(condition==='disabled'){const service=new SkillAvailabilityService(pool,identity),preview=await service.preview(f.owner,{installationId:actual.installation.id});await service.change(f.owner,{requestId:randomUUID(),installationId:actual.installation.id,expectedVersion:preview.availability.version,expectedBundleHash:actual.installation.bundleHash,expectedImpactDigest:preview.impactDigest,action:'disable'})}
  if(condition==='preparing')await pool.query("update teloa_skill_installations set state='preparing' where id=$1",[actual.installation.id])
  if(condition==='file-changed')await writeFile(actual.files.path(actual.installation.id),'被本地改写')
  await assert.rejects(new RoleLifecycleService(pool,identity,undefined,undefined,undefined,skillReadiness(f,actual.files)).change(f.owner,resumeInput(f)),error=>error instanceof WorkError&&['teloa/dependency-unavailable','teloa/conflict','teloa/storage-corrupt'].includes(error.code),condition)
  assert.deepEqual(await f.roles.get(f.owner,f.role.id),f.role)
  assert.equal((await pool.query('select count(*)::int n from teloa_role_transitions where role_id=$1',[f.role.id])).rows[0].n,0)
 }
})

test('可选技能尚未准备或停用不阻止员工启用，也不调用必需来源核验',async t=>{
 for(const installed of [false,true]){
  const f=await fixture({paused:true,optionalSkill:true,roleSkills:['research-brief','standalone-method']})
  if(installed){const actual=await actualSkill(t,f),service=new SkillAvailabilityService(pool,identity),preview=await service.preview(f.owner,{installationId:actual.installation.id});await service.change(f.owner,{requestId:randomUUID(),installationId:actual.installation.id,expectedVersion:preview.availability.version,expectedBundleHash:actual.installation.bundleHash,expectedImpactDigest:preview.impactDigest,action:'disable'})}
  const result=await new RoleLifecycleService(pool,identity,undefined,undefined,undefined,{verify:async()=>assert.fail('不核验未就绪的可选安装')}).change(f.owner,resumeInput(f))
  assert.equal(result.role.state,'active');assert.deepEqual(result.role.skills,f.role.skills)
  const db=await pool.connect();try{assert.deepEqual((await readRoleIndustrySkillSelection(db,f.owner,f.load.scope,f.role.id,f.role.skills)).unavailable,['research-brief'])}finally{db.release()}
 }
})

test('启用检查当前模型状态，必需模型缺失回滚；可选模型不阻塞',async t=>{
 const dependency:IndustryModelDependency={catalogId:'teloa.model.whisper',version:'1.0.0',usage:'speech-to-text',required:true}
 for(const required of [true,false]){
  const f=await fixture({paused:true,modelDependencies:[{...dependency,required}]}),actual=await actualSkill(t,f);let phase:IndustryModelPhase='unavailable'
  const ports=skillReadiness(f,actual.files,async()=>phase),service=new RoleLifecycleService(pool,identity,undefined,undefined,undefined,ports)
  if(required){await assert.rejects(service.change(f.owner,resumeInput(f)),{code:'teloa/dependency-unavailable'});assert.deepEqual(await f.roles.get(f.owner,f.role.id),f.role);phase='standby';assert.equal((await service.change(f.owner,resumeInput(f))).role.state,'active')}
  else assert.equal((await service.change(f.owner,resumeInput(f))).role.state,'active')
 }
})

test('宿主核验固定技能之后再次复核管理权限，等待期间失效不能提交启用',async t=>{
 const f=await fixture({paused:true}),actual=await actualSkill(t,f),source=skillReadiness(f,actual.files),calls:string[]=[];let allowed=true
 const service=new RoleLifecycleService(pool,identity,undefined,undefined,async()=>{calls.push('authorization');if(!allowed)throw new WorkError('teloa/forbidden','业务对话授权已经失效')},{...source,verify:async(...args)=>{calls.push('source');await source.verify(...args);allowed=false}})
 await assert.rejects(service.change(f.owner,resumeInput(f)),{code:'teloa/forbidden'})
 assert.deepEqual(calls,['source','authorization']);assert.deepEqual(await f.roles.get(f.owner,f.role.id),f.role)
 assert.equal((await pool.query('select count(*)::int n from teloa_role_transitions where role_id=$1',[f.role.id])).rows[0].n,0)
})

test('必需公共技能重复引用只核验一份固定安装；旧启用请求不重验也不复活暂停员工',async t=>{
 const f=await fixture({paused:true,publicSkill:true,duplicatePublicSkill:true,roleSkills:['research-brief']}),actual=await actualSkill(t,f)
 assert.equal((await actual.install(f.load.items.find(item=>item.localId==='brief-copy')!)).id,actual.installation.id)
 let verified=0;const source=skillReadiness(f,actual.files),service=new RoleLifecycleService(pool,identity,undefined,undefined,undefined,{...source,verify:async(...args)=>{verified++;await source.verify(...args)}}),input=resumeInput(f),result=await service.change(f.owner,input)
 assert.equal(verified,1)
 const paused=await service.change(f.owner,{roleId:f.role.id,expectedVersion:result.role.version,action:'pause',reason:'暂停后旧请求不能重新启用'})
 await writeFile(actual.files.path(actual.installation.id),'已不可用')
 const replay=await service.change(f.owner,input)
 assert.deepEqual(replay.role,paused.role);assert.equal(replay.appliedVersion,result.appliedVersion);assert.equal(verified,1)
 await assert.rejects(service.change(f.owner,{...input,expectedVersion:paused.role.version}),{code:'teloa/storage-corrupt'})
})

async function waitForDatabaseLock(application:string){
 for(let attempt=0;attempt<100;attempt++){
  if((await pool.query("select 1 from pg_stat_activity where application_name=$1 and wait_event_type='Lock' and cardinality(pg_blocking_pids(pid))>0",[application])).rows.length)return
  await new Promise(resolve=>setTimeout(resolve,10))
 }
 assert.fail('并发请求没有进入预期的数据库锁等待')
}
function readinessGate(){let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done});return {promise,resolve}}

test('启用与技能停用或采用并发时按固定锁序串行，旧影响摘要不能覆盖新员工状态',async t=>{
 for(const action of ['disable','adopt'] as const){
  const f=await fixture({paused:true,roleSkills:['research-brief']}),actual=await actualSkill(t,f),name='teloa-readiness-'+randomUUID(),competingPool=new Pool({connectionString:container.getConnectionUri(),application_name:name,max:1});t.after(()=>competingPool.end())
  let change:()=>Promise<unknown>
  if(action==='disable'){
   const service=new SkillAvailabilityService(competingPool,identity),preview=await service.preview(f.owner,{installationId:actual.installation.id})
   change=()=>service.change(f.owner,{requestId:randomUUID(),installationId:actual.installation.id,expectedVersion:preview.availability.version,expectedBundleHash:actual.installation.bundleHash,expectedImpactDigest:preview.impactDigest,action:'disable'})
  }else{
   const content=(await f.market.import({ownerId:f.owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'新版方法'},metadata:{id:'research-brief',title:'新版方法',version:'2.0.0',categories:[]},files:[{path:'SKILL.md',bytes:encoder.encode('---\nname: research-brief\ndescription: 新版方法\n---\n新的方法')}]})).content
   const input={kind:'atomic' as const,contentId:content.id},bundle=await actual.source.read(f.owner,input),target=(await actual.service.install(f.owner,{requestId:randomUUID(),source:input,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})).installation
   const verifier=skillReadiness(f,actual.files),service=new SkillAdoptionService(competingPool,identity,verifier.verify),source=adoptionSource(f,target),preview=await service.preview(f.owner,{source})
   change=()=>service.change(f.owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest})
  }
  const entered=readinessGate(),release=readinessGate(),service=new RoleLifecycleService(pool,identity,undefined,undefined,async()=>{entered.resolve();await release.promise},skillReadiness(f,actual.files))
  const resume=service.change(f.owner,resumeInput(f));await entered.promise
  const competing=change().then(result=>({result,error:undefined}),error=>({result:undefined,error}))
  try{await waitForDatabaseLock(name)}finally{release.resolve()}
  assert.equal((await resume).role.state,'active')
  const rejected=await competing;assert.equal(rejected.error?.code,'teloa/version-conflict',action)
  assert.equal((await roleBindings(f))[0]?.installationId,actual.installation.id)
 }
})

test('技能维护先持有安装锁时，等待中的员工启用读取提交后的停用状态',async t=>{
 const f=await fixture({paused:true,roleSkills:['research-brief']}),actual=await actualSkill(t,f),name='teloa-resume-'+randomUUID(),resumingPool=new Pool({connectionString:container.getConnectionUri(),application_name:name,max:1});t.after(()=>resumingPool.end())
 const maintenance=await pool.connect();await maintenance.query('begin');await maintenance.query('select id from teloa_skill_installations where id=$1 for update',[actual.installation.id])
 const resume=new RoleLifecycleService(resumingPool,identity,undefined,undefined,undefined,skillReadiness(f,actual.files)).change(f.owner,resumeInput(f)).then(result=>({result,error:undefined}),error=>({result:undefined,error}))
 try{
  await waitForDatabaseLock(name)
  await maintenance.query("update teloa_skill_install_availability set availability='disabled',version=version+1 where installation_id=$1",[actual.installation.id]);await maintenance.query('commit')
 }finally{await maintenance.query('rollback');maintenance.release()}
 assert.equal((await resume).error?.code,'teloa/conflict');assert.deepEqual(await f.roles.get(f.owner,f.role.id),f.role)
})
function sourceBundle(owner:string,source:SkillInstallSourceIdentity,version:string){
 const content='研究方法 '+version,entry=encoder.encode(`---\nname: research-brief\ndescription: 研究 ${version}\n---\n${content}`),file={path:'SKILL.md',hash:hash(entry),bytes:entry},bundleHash=hash(JSON.stringify([[file.path,file.hash]])),metadata={name:'research-brief',description:'研究 '+version,modelInvocable:true,userInvocable:true,bodyHash:hash(content)}
 return {bundle:{ownerId:owner,source,entryPath:'SKILL.md' as const,files:[file],bundleHash},metadata,content}
}
async function installVersions(f:Fixture){
 const reader=new Reader(f.owner),files=new Files(),industryInput={kind:'industry' as const,loadId:f.load.id,itemInstanceId:f.skillItem.instanceId},industrySource={kind:'industry-local' as const,loadId:f.load.id,itemInstanceId:f.skillItem.instanceId,contentId:f.load.contentId,contentHash:f.load.contentHash,resourceId:'brief',resourceVersion:'1.0.0'},oldBundle=sourceBundle(f.owner,industrySource,'1.0.0')
 reader.values.set(JSON.stringify(industryInput),oldBundle.bundle);files.metadata.set(oldBundle.bundle.bundleHash,oldBundle.metadata)
 const service=new SkillInstallationService(pool,identity,reader,files),old=(await service.install(f.owner,{requestId:randomUUID(),source:industryInput,expectedBundleHash:oldBundle.bundle.bundleHash})).installation
 const targetInput={kind:'atomic' as const,contentId:randomUUID()},targetSource={kind:'atomic' as const,contentId:targetInput.contentId,contentHash:hash('target-content'),resourceId:'research-brief',resourceVersion:'2.0.0'},targetBundle=sourceBundle(f.owner,targetSource,'2.0.0')
 reader.values.set(JSON.stringify(targetInput),targetBundle.bundle);files.metadata.set(targetBundle.bundle.bundleHash,targetBundle.metadata)
 const target=(await service.install(f.owner,{requestId:randomUUID(),source:targetInput,expectedBundleHash:targetBundle.bundle.bundleHash})).installation
 const skills=new Map([[old.id,runSkill(old,oldBundle.content)],[target.id,runSkill(target,targetBundle.content)]])
 return {service,old,target,skills,usage:{loadId:f.load.id,itemInstanceId:f.skillItem.instanceId}}
}
function runSkill(installation:SkillInstallation,content:string):RunSkill{
 const files=[{path:'SKILL.md',hash:hash(encoder.encode(`---\nname: research-brief\ndescription: 研究 ${installation.source.resourceVersion}\n---\n${content}`)),size:encoder.encode(`---\nname: research-brief\ndescription: 研究 ${installation.source.resourceVersion}\n---\n${content}`).byteLength}]
 return {name:installation.native.name,provider:'teloa-market',source:'global',description:installation.native.description,content,sha256:installation.native.bodyHash,resourceBase:{kind:'directory',path:'/skills/'+installation.id},managed:{installationId:installation.id,bundleHash:installation.bundleHash,files}}
}
async function switchVersion(owner:string,current:SkillInstallation,target:SkillInstallation,industryUsages:{loadId:string;itemInstanceId:string}[]){
 const selections=new SkillSelectionService(pool,identity),preview=await selections.preview(owner,{currentInstallationId:current.id,targetInstallationId:target.id})
 return selections.change(owner,{requestId:randomUUID(),nativeName:current.native.name,currentInstallationId:current.id,targetInstallationId:target.id,expectedSelectionVersion:preview.selection.version,expectedCurrentBundleHash:current.bundleHash,expectedTargetBundleHash:target.bundleHash,expectedImpactDigest:preview.impactDigest,industryUsages})
}
async function directTask(f:Fixture){return f.industryTasks.create(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:f.workItem.instanceId,goal:'核对资料',inputs:['当天资料'],assignee:{roleId:f.role.id,expectedVersion:f.role.version}})}
async function resolve(owner:string,taskId:string,roleId:string){const db=await pool.connect();try{return await resolveIndustryRunSkillBindings(db,owner,taskId,roleId)}finally{db.release()}}
async function prepare(f:Fixture,taskId:string,skills:Map<string,RunSkill>,models?:IndustryModelProbe){
 const {service,command}=await preparation(f,taskId,models)
 return service.prepare(f.owner,command,async(_session,_role,_db,installationIds=[],_previous,bindings=[])=>[...new Set([...bindings.map(binding=>binding.installationId),...installationIds])].map(id=>skills.get(id)!),undefined,undefined,async()=> 'default-agent')
}
async function preparation(f:Fixture,taskId:string,models?:IndustryModelProbe){
 const sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,sessionId,ownerId:f.owner,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:taskId,expectedObjectVersion:1,sessionId,expectedLinkVersion:0,action:'link'})
 const service=new TaskRunService(pool,identity,inspect,{allowedTools:[],industryContext:f.industryTasks.executionContextInTransaction.bind(f.industryTasks),industrySkills:(db,owner,task,role)=>resolveIndustryRunSkillBindings(db,owner,task,role,models),roleSkillBindings:(db,owner,scope,role,names)=>resolveRoleIndustryRunSkillBindings(db,owner,scope,role,names,models)})
 return {service,command:{requestId:randomUUID(),taskId,expectedTaskVersion:1,roleId:f.role.id,expectedRoleVersion:f.role.version,sessionId,expectedLinkVersion:1}}
}
async function ordinaryTask(f:Fixture){return f.tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'普通资料核对',goal:'整理资料',scope:f.load.scope},assignee:{roleId:f.role.id,expectedVersion:f.role.version}})}
async function roleBindings(f:Fixture,options:{owner?:string;scope?:string;roleId?:string;names?:string[];models?:IndustryModelProbe}={}){
 const db=await pool.connect()
 try{return (await resolveRoleIndustryRunSkillBindings(db,options.owner??f.owner,options.scope??f.load.scope,options.roleId??f.role.id,options.names??f.role.skills,options.models)).bindings}finally{db.release()}
}
const standaloneSkill:RunSkill={name:'standalone-method',provider:'runtime',source:'runtime',description:'独立方法',content:'ONLY_STANDALONE',sha256:hash('ONLY_STANDALONE')}
async function prepareOptional(f:Fixture){
 const task=await ordinaryTask(f),{service,command}=await preparation(f,task.id)
 const run=await service.prepare(f.owner,command,async(_session,role,_db,industry,_previous,bindings)=>{
  assert.deepEqual(role.skills,['standalone-method']);assert.deepEqual(bindings,[]);assert.equal(industry,undefined)
  return [standaloneSkill]
 },undefined,undefined,async()=> 'default-agent')
 assert.deepEqual(run.skills.map(skill=>skill.name),['standalone-method'])
 assert.deepEqual((await new RoleService(pool,identity).get(f.owner,f.role.id))!.skills,['research-brief','standalone-method'])
 return {run,service,command}
}

test('未准备的必需技能阻止普通任务，员工技能名为空也不能绕过',async()=>{
 for(const roleSkills of [[],['research-brief']]){
  const f=await fixture({roleSkills}),task=await ordinaryTask(f),{service,command}=await preparation(f,task.id)
  await assert.rejects(service.prepare(f.owner,command,async()=>{throw Error('不能先尝试全局技能')},undefined,undefined,async()=> 'default-agent'),{code:'teloa/dependency-unavailable'})
  assert.equal((await pool.query('select count(*)::int n from teloa_task_runs where owner_id=$1',[f.owner])).rows[0].n,0)
 }
})

test('未准备的可选本地或公共技能只排除本项；不会占用全局默认或排除独立方法',async()=>{
 for(const publicSkill of [false,true]){
  const f=await fixture({publicSkill,optionalSkill:true,roleSkills:['research-brief','standalone-method']})
  const {run,service}=await prepareOptional(f)
  assert.equal((await service.get(f.owner,{runId:run.id})).skills[0]?.content,'ONLY_STANDALONE')
  const {service:guard,command}=await preparation(f,(await ordinaryTask(f)).id)
  await assert.rejects(guard.prepare(f.owner,command,async()=>[standaloneSkill,{...standaloneSkill,name:'research-brief'}],undefined,undefined,async()=> 'default-agent'),{code:'teloa/conflict'})
 }
})

test('可选采用停用后只排除该方法；已准备运行保留原安装，新运行不回退全局新版',async()=>{
 const f=await fixture({optionalSkill:true,roleSkills:['research-brief','standalone-method']}),installed=await installVersions(f)
 await switchVersion(f.owner,installed.old,installed.target,[])
 const {service,command}=await preparation(f,(await ordinaryTask(f)).id)
 const before=await service.prepare(f.owner,command,async()=>[installed.skills.get(installed.old.id)!,standaloneSkill],undefined,undefined,async()=> 'default-agent')
 const availability=new SkillAvailabilityService(pool,identity),preview=await availability.preview(f.owner,{installationId:installed.old.id})
 await availability.change(f.owner,{requestId:randomUUID(),installationId:installed.old.id,expectedVersion:preview.availability.version,expectedBundleHash:installed.old.bundleHash,expectedImpactDigest:preview.impactDigest,action:'disable'})
 await prepareOptional(f)
 assert.equal((await service.get(f.owner,{runId:before.id})).skills[0]?.managed?.installationId,installed.old.id)
 await assert.rejects(service.claim(f.owner,{runId:before.id}),{code:'teloa/conflict'})
})

test('升级明确跳过可选技能后，沿用员工仍不借用全局同名版本',async()=>{
 const f=await fixture({roleSkills:['research-brief','standalone-method']}),installed=await installVersions(f)
 await switchVersion(f.owner,installed.old,installed.target,[])
 const input=await upgradeCommand(f,'1.1.0',true,true);input.choices.resources.brief='skip'
 const preview=await upgradeReview(f,input),upgraded=await f.loads.upgrade(f.owner,{...input,skillAdoptionDigest:preview.digest}),latest=successorFixture(f,upgraded.successor)
 assert.equal(latest.skillItem.status,'skipped')
 const changed=(await f.roles.get(f.owner,f.role.id))!;assert.equal(changed.state,'paused');assert.deepEqual(changed.skills,['standalone-method'])
 const resumed=(await new RoleLifecycleService(pool,identity).change(f.owner,{roleId:changed.id,expectedVersion:changed.version,action:'resume',reason:'其余技能已就绪'})).role
 const next={...latest,role:resumed},{service,command}=await preparation(next,(await ordinaryTask(next)).id)
 const run=await service.prepare(f.owner,command,async(_session,role)=>{assert.deepEqual(role.skills,['standalone-method']);return [standaloneSkill]},undefined,undefined,async()=> 'default-agent')
 assert.deepEqual(run.skills,[standaloneSkill])
})

test('安装尚在发布阶段时，可选项不阻断其它方法，必需项仍阻止任务准备',async()=>{
 for(const optionalSkill of [false,true]){
  const f=await fixture({optionalSkill,roleSkills:['research-brief','standalone-method']}),installed=await installVersions(f)
  await pool.query("update teloa_skill_installations set state='preparing' where id=$1",[installed.old.id])
  if(optionalSkill)await prepareOptional(f)
  else await assert.rejects(prepare(f,(await ordinaryTask(f)).id,installed.skills),{code:'teloa/conflict'})
 }
})

test('旧快照没有方法名或声明有歧义时，未准备项保持阻塞，不能猜测全局采用',async()=>{
 for(const legacy of [true,false]){
  const f=await fixture({optionalSkill:true,roleSkills:['research-brief','standalone-method'],...(legacy?{}:{skillText:'---\nname: research-brief\nname: shadow\n---\n方法'})})
  if(legacy)await pool.query("update teloa_industry_loads set source_snapshot=jsonb_set(source_snapshot,'{resources}',(select jsonb_agg(r-'skillName'-'skillNameDigest') from jsonb_array_elements(source_snapshot->'resources') r)) where id=$1",[f.load.id])
  await assert.rejects(roleBindings(f),{code:'teloa/dependency-unavailable'})
  const db=await pool.connect()
  try{const selection=await readRoleIndustrySkillSelection(db,f.owner,f.load.scope,f.role.id,f.role.skills,undefined,false);assert.deepEqual(selection.bindings,[]);assert.deepEqual(selection.unavailable,f.role.skills);assert.equal(selection.complete,false)}finally{db.release()}
  if(legacy){const installed=await installVersions(f);assert.deepEqual(await roleBindings(f),[{name:'research-brief',installationId:installed.old.id}],'旧快照已有真实采用时继续按精确安装读取')}
 }
})

test('方法名摘要损坏不能改用全局版本，加载目录和运行准备均拒绝',async()=>{
 const f=await fixture({optionalSkill:true,roleSkills:['research-brief']})
 await pool.query("update teloa_industry_loads set source_snapshot=jsonb_set(source_snapshot,'{resources}',(select jsonb_agg(case when r->>'kind'='skill' then r||'{\"skillName\":\"other-name\"}'::jsonb else r end) from jsonb_array_elements(source_snapshot->'resources') r)) where id=$1",[f.load.id])
 await assert.rejects(roleBindings(f),{code:'teloa/storage-corrupt'})
 await assert.rejects(f.loads.get(f.owner,{loadId:f.load.id}),{code:'teloa/storage-corrupt'})
})

test('可选技能模型暂不可用不妨碍独立方法；必需技能模型检查仍阻断',async()=>{
 const dependency:IndustryModelDependency={catalogId:'teloa.model.sensevoice',version:'1.0.0',usage:'speech-to-text',required:true}
 const f=await fixture({optionalSkill:true,roleSkills:['research-brief','standalone-method'],modelDependencies:[dependency]}),installed=await installVersions(f)
 const task=await ordinaryTask(f),{service,command}=await preparation(f,task.id,async()=> 'disabled')
 const run=await service.prepare(f.owner,command,async(_session,role)=>{assert.deepEqual(role.skills,['standalone-method']);return [standaloneSkill]},undefined,undefined,async()=> 'default-agent')
 assert.deepEqual(run.skills,[standaloneSkill]);assert.equal(installed.old.native.name,'research-brief')
})
const adoptionSource=(f:Fixture,target:SkillInstallation):SkillAdoptionSource=>({kind:'select',changes:[{loadId:f.load.id,itemInstanceId:f.skillItem.instanceId,targetInstallationId:target.id}]})
async function adopt(service:SkillAdoptionService,owner:string,source:SkillAdoptionSource){const preview=await service.preview(owner,{source}),command={requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest};return {preview,command,receipt:await service.change(owner,command)}}
async function keepUpgrade(f:Fixture,version:string){const command=await upgradeCommand(f,version),review=await upgradeReview(f,command);return successorFixture(f,(await f.loads.upgrade(f.owner,{...command,skillAdoptionDigest:review.digest})).successor)}

test('真实写口形成同一团队组合修订：安装、独立采用、整包升级与恢复均保存当时组合',{timeout:60_000},async()=>{
 const f=await fixture({domain:'SOC',roleSkills:['research-brief']}),history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:['SOC']},at=async(version:number)=>history.get(actor,{scope:'SOC',version})
 const first=await at(1);assert.equal(first.change.kind,'package-load');assert.equal(first.snapshot.skills.length,0)
 assert.equal((await at(2)).change.kind,'employee-create');assert.equal((await at(3)).change.kind,'employee-edit')
 const installed=await installVersions(f),second=await at(4)
 assert.equal(second.change.kind,'skill-install');assert.equal(second.snapshot.skills[0]?.installationId,installed.old.id)
 const service=new SkillAdoptionService(pool,identity,async()=>{}),chosen=await adopt(service,f.owner,adoptionSource(f,installed.target)),third=await at(5)
 assert.equal(third.change.requestId,chosen.receipt.requestId);assert.equal(third.snapshot.skills[0]?.installationId,installed.target.id);assert.equal(third.snapshot.packages[0]?.templateVersion,'1.0.0')
 const upgraded=await keepUpgrade(f,'1.1.0'),fourth=await at(6)
 assert.equal(fourth.change.kind,'package-upgrade');assert.equal(fourth.snapshot.packages[0]?.templateVersion,'1.1.0');assert.equal(fourth.snapshot.skills[0]?.loadId,upgraded.load.id);assert.equal(fourth.snapshot.skills[0]?.installationId,installed.target.id)
 const restored=await adopt(service,f.owner,{kind:'restore',requestId:chosen.receipt.requestId}),fifth=await at(7)
 assert.equal(fifth.snapshot.packages[0]?.templateVersion,'1.1.0');assert.equal(fifth.snapshot.skills[0]?.installationId,installed.old.id);assert.equal(fifth.change.requestId,restored.receipt.requestId)
 assert.deepEqual(await at(4),second,'新采用不改变旧组合的资源版本');assert.equal((await history.current(actor,{scope:'SOC'})).matchesCurrent,true)
 await service.change(f.owner,restored.command);assert.equal((await history.current(actor,{scope:'SOC'})).revision?.version,7,'重放不再追加修订')
 const page=await history.history(actor,{scope:'SOC',limit:3}),next=await history.history(actor,{scope:'SOC',limit:3,before:page.nextBefore!}),last=await history.history(actor,{scope:'SOC',limit:3,before:next.nextBefore!})
 assert.deepEqual([...page.items,...next.items,...last.items].map(item=>item.version),[7,6,5,4,3,2,1]);assert.equal(last.nextBefore,null);assert.ok(page.items.every(item=>!('snapshot' in item)))
 assert.deepEqual(page.items[0]?.coverage,['package-layout','skill-adoptions','business-configuration','employee-definitions'])
 const {createTeamConfigurationApi}=await import('../../client/ui-workbench/src/client/team-configuration-api.ts')
 const api=createTeamConfigurationApi(createTeamConfigurationHandler(f.owner,async()=>['SOC'],async()=>history),f.owner)
 assert.deepEqual(await api.get('SOC',4),second);assert.deepEqual(await api.history('SOC',{limit:3}),page);assert.deepEqual(await api.current('SOC'),await history.current(actor,{scope:'SOC'}))
})

test('团队组合随批量实际采用一并回滚，不记录失败半批次或改变未选团队',{timeout:60_000},async()=>{
 const a=await fixture({domain:'SOC'}),installed=await installVersions(a),b=await fixture({owner:a.owner,domain:'AppSec'});await installVersions(b)
 const c=await fixture({owner:a.owner,domain:'general'}),history=new TeamConfigurationRevisionService(pool),actor={ownerId:a.owner,scopeIds:['SOC','AppSec','general']},before=await Promise.all(actor.scopeIds.map(scope=>history.current(actor,{scope})))
 const service=new SkillAdoptionService(pool,identity,async()=>{}),source={kind:'select' as const,changes:[{loadId:a.load.id,itemInstanceId:a.skillItem.instanceId,targetInstallationId:installed.target.id},{loadId:b.load.id,itemInstanceId:b.skillItem.instanceId,targetInstallationId:installed.target.id}]},preview=await service.preview(a.owner,{source}),command={requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest}
 const name='reject_team_revision_'+randomUUID().replaceAll('-','')
 await pool.query(`create function ${name}() returns trigger language plpgsql as $$ begin if new.owner_id='${a.owner}' and new.scope='SOC' and new.change->>'kind'='skill-adoption' then raise exception 'test team revision write failed'; end if;return new;end $$;create trigger ${name} before insert on teloa_team_configuration_revisions for each row execute function ${name}()`)
 try{await assert.rejects(service.change(a.owner,command),{code:'teloa/storage-unavailable'})}finally{await pool.query(`drop trigger ${name} on teloa_team_configuration_revisions;drop function ${name}()`)}
 assert.deepEqual(await Promise.all(actor.scopeIds.map(scope=>history.current(actor,{scope}))),before)
 assert.equal((await pool.query('select count(*)::int n from teloa_skill_adoption_requests where owner_id=$1',[a.owner])).rows[0].n,0)
 const receipt=await service.change(a.owner,command)
 for(const scope of ['SOC','AppSec']){const current=await history.current(actor,{scope});assert.equal(current.revision?.version,4);assert.equal(current.revision?.change.requestId,receipt.requestId);assert.equal(current.revision?.snapshot.skills[0]?.installationId,installed.target.id)}
 assert.deepEqual(await history.current(actor,{scope:'general'}),before[2]);assert.equal((await c.loads.get(c.owner,{loadId:c.load.id})).status,'active')
})

test('旧写口显式迁移技能采用也形成团队修订，仅切换全局默认不改变团队组合',{timeout:60_000},async()=>{
 const f=await fixture({domain:'SOC'}),installed=await installVersions(f),history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:['SOC']},before=await history.current(actor,{scope:'SOC'})
 await switchVersion(f.owner,installed.old,installed.target,[])
 assert.deepEqual(await history.current(actor,{scope:'SOC'}),before)
 const other=await fixture({domain:'AppSec'}),versions=await installVersions(other)
 const migrated=await switchVersion(other.owner,versions.old,versions.target,[versions.usage]),current=await history.current({ownerId:other.owner,scopeIds:['AppSec']},{scope:'AppSec'})
 assert.equal(current.revision?.version,4);assert.equal(current.revision?.change.kind,'skill-selection');assert.equal(current.revision?.change.requestId,migrated.receipt.requestId);assert.equal(current.revision?.snapshot.skills[0]?.installationId,versions.target.id)
})

test('旧数据未记录的采用修订只标为观察基线，历史读取不擅自补写或冒充当前组合',{timeout:60_000},async()=>{
 const f=await fixture({domain:'SOC'}),installed=await installVersions(f),history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:['SOC']},old=await history.get(actor,{scope:'SOC',version:3}),revision=randomUUID()
 await pool.query('update teloa_skill_install_usages set adoption_revision=$4 where owner_id=$1 and load_id=$2 and item_instance_id=$3',[f.owner,f.load.id,f.skillItem.instanceId,revision])
 const current=await history.current(actor,{scope:'SOC'});assert.equal(current.matchesCurrent,false);assert.equal(current.revision?.version,3)
 const service=new SkillAdoptionService(pool,identity,async()=>{});await adopt(service,f.owner,adoptionSource(f,installed.target))
 const observed=await history.get(actor,{scope:'SOC',version:4}),latest=await history.get(actor,{scope:'SOC',version:5})
 assert.deepEqual(observed.change,{kind:'observed',requestId:null});assert.equal(observed.snapshot.skills[0]?.revision,revision);assert.equal(latest.change.kind,'skill-adoption');assert.deepEqual(await history.get(actor,{scope:'SOC',version:3}),old)
})

test('卸载只移除当前包组合；团队历史保留真实技能文件和独立身份',{timeout:60_000},async t=>{
 const f=await fixture({domain:'SOC'}),actual=await actualSkill(t,f),history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:['SOC']},saved=await history.get(actor,{scope:'SOC',version:3})
 const command={requestId:randomUUID(),loadId:f.load.id,expectedMappingHash:f.load.mappingHash};await f.loads.unload(f.owner,command)
 const current=await history.current(actor,{scope:'SOC'});assert.equal(current.revision?.version,4);assert.deepEqual(current.revision?.snapshot.packages,[]);assert.deepEqual(current.revision?.snapshot.skills,[]);assert.equal(current.matchesCurrent,true)
 await f.loads.unload(f.owner,command);assert.equal((await history.current(actor,{scope:'SOC'})).revision?.version,4)
 await assert.rejects(actual.service.uninstall(f.owner,{requestId:randomUUID(),installationId:actual.installation.id,expectedVersion:actual.installation.version,expectedBundleHash:actual.installation.bundleHash,confirm:true}),(error:any)=>error.details?.blockers.includes('adoption-history'))
 assert.equal(existsSync(actual.files.path(actual.installation.id)),true);assert.deepEqual(await history.get(actor,{scope:'SOC',version:3}),saved)
 assert.equal((await f.roles.get(f.owner,f.role.id))?.id,f.role.id)
})

test('团队组合历史隔离本人和业务，冻结记录与引用，损坏摘要不能读取或继续写入',{timeout:60_000},async()=>{
 const f=await fixture({domain:'SOC',roleSkills:['research-brief']}),installed=await installVersions(f),history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:['SOC']}
 await assert.rejects(history.history({...actor,scopeIds:['AppSec']},{scope:'SOC'}),{code:'teloa/forbidden'})
 assert.deepEqual((await history.history({...actor,ownerId:randomUUID()},{scope:'SOC'})).items,[])
 await assert.rejects(pool.query('update teloa_team_configuration_revisions set snapshot_hash=$2 where owner_id=$1',[f.owner,'0'.repeat(64)]),/history is immutable/)
 await assert.rejects(pool.query('delete from teloa_team_configuration_skill_refs where owner_id=$1',[f.owner]),/history is immutable/)
 const db=await pool.connect();try{await db.query('begin');await db.query("set local session_replication_role='replica'");await db.query('update teloa_team_configuration_revisions set snapshot_hash=$2 where owner_id=$1 and version=4',[f.owner,'0'.repeat(64)]);await db.query('commit')}finally{await db.query('rollback');db.release()}
 await assert.rejects(history.current(actor,{scope:'SOC'}),{code:'teloa/storage-corrupt'})
 const service=new SkillAdoptionService(pool,identity,async()=>{}),source=adoptionSource(f,installed.target),preview=await service.preview(f.owner,{source})
 await assert.rejects(service.change(f.owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest}),{code:'teloa/storage-corrupt'})
 assert.equal((await roleBindings(f))[0]?.installationId,installed.old.id)
})

test('真实文件、宿主与客户端：独立技能批次跨连续整包沿用升级恢复，再次恢复仍追加历史',{timeout:60_000},async t=>{
 const hook=registerHooks({resolve(specifier,context,next){if(specifier.endsWith('.js')&&specifier.startsWith('.')&&context.parentURL?.includes('/ui-workbench/src/client/')){const source=new URL(specifier.slice(0,-3)+'.ts',context.parentURL);if(existsSync(source))return next(source.href,context)}return next(specifier,context)}})
 const {createSkillAdoptionApi}=await import('../../client/ui-workbench/src/client/skill-adoption-api.ts').finally(()=>hook.deregister())
 const f=await fixture({publicSkill:true,duplicatePublicSkill:true,roleSkills:['research-brief']}),actual=await actualSkill(t,f),content=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'简报新版'},metadata:{id:'research-brief',title:'研究简报',version:'2.0.0',categories:[]},files:[{path:'SKILL.md',bytes:encoder.encode('---\nname: research-brief\ndescription: 新版研究方法\n---\n新版正文')}]})
 await actual.install(f.load.items.find(item=>item.localId==='brief-copy')!)
 const input={kind:'atomic' as const,contentId:content.content.id},bundle=await actual.source.read(f.owner,input),target=(await actual.service.install(f.owner,{requestId:randomUUID(),source:input,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})).installation
 const service=new SkillAdoptionService(pool,identity,skillReadiness(f,actual.files).verify),handler=createSkillAdoptionHandler(f.owner,async()=>service),api=createSkillAdoptionApi(handler)
 const selected=await api.preview(target,{kind:'select',changes:f.load.items.filter(item=>item.kind==='skill').map(item=>({loadId:f.load.id,itemInstanceId:item.instanceId,targetInstallationId:target.id}))}),original=await api.change(target,selected)
 const first=await keepUpgrade(f,'1.1.0'),second=await keepUpgrade(first,'1.2.0')
 const preview=await api.preview(target,{kind:'restore',requestId:original.requestId})
 assert.equal(preview.changes.length,2);assert.ok(preview.changes.every(item=>item.loadId===second.load.id))
 assert.deepEqual(preview.changes.map(item=>item.itemInstanceId).sort(),second.load.items.filter(item=>item.kind==='skill').map(item=>item.instanceId).sort())
 assert.equal(preview.changes[0]?.target.installationId,actual.installation.id)
 const restored=await api.change(target,preview)
 assert.deepEqual(await roleBindings(second),[{name:'research-brief',installationId:actual.installation.id}])
 assert.equal((await f.loads.get(f.owner,{loadId:second.load.id})).status,'active','资源恢复不倒退整包加载或其余配置')
 assert.notEqual(restored.results[0]?.revision,original.results[0]?.revision)
 const third=await keepUpgrade(second,'1.3.0'),redo=await api.preview(target,{kind:'restore',requestId:restored.requestId})
 assert.equal(redo.changes[0]?.loadId,third.load.id)
 await api.change(target,redo)
 assert.deepEqual(await roleBindings(third),[{name:'research-brief',installationId:target.id}])
 assert.equal((await api.history(target)).length,3)
 assert.equal((await f.roles.get(f.owner,f.role.id))?.version,f.role.version,'采用恢复不修改员工授权或状态')
})

test('混合批次在部分团队升级后定位各自当前采用，恢复不修改未选团队',{timeout:60_000},async()=>{
 const a=await fixture({domain:'SOC',roleSkills:['research-brief']}),installed=await installVersions(a),b=await fixture({owner:a.owner,domain:'AppSec',roleSkills:['research-brief']}),c=await fixture({owner:a.owner,domain:'general',roleSkills:['research-brief']});await installVersions(b);await installVersions(c)
 const service=new SkillAdoptionService(pool,identity,async()=>{}),original=await adopt(service,a.owner,{kind:'select',changes:[{loadId:a.load.id,itemInstanceId:a.skillItem.instanceId,targetInstallationId:installed.target.id},{loadId:b.load.id,itemInstanceId:b.skillItem.instanceId,targetInstallationId:installed.target.id}]})
 const originalOrder=original.receipt.preview.changes.map(item=>item.scope)
 const successorId=a.load.id<b.load.id?'ffffffff-ffff-4fff-8fff-ffffffffffff':'00000000-0000-4000-8000-000000000000';let identities=0
 const upgrader=new IndustryLoadService(pool,{now:identity.now,id:()=>identities++===0?successorId:randomUUID()},createIndustryLoadSource(a.market))
 const upgraded=await keepUpgrade({...a,loads:upgrader},'1.1.0'),before=await roleBindings(c),restored=await adopt(service,a.owner,{kind:'restore',requestId:original.receipt.requestId})
 assert.equal(upgraded.load.id,successorId)
 assert.deepEqual(restored.receipt.preview.changes.map(item=>item.scope),originalOrder.reverse(),'新实例排序反转仍可核验并重放原回执')
 assert.deepEqual(restored.receipt.preview.changes.map(row=>row.loadId).sort(),[upgraded.load.id,b.load.id].sort())
 assert.deepEqual(await roleBindings(upgraded),[{name:'research-brief',installationId:installed.old.id}]);assert.deepEqual(await roleBindings(b),[{name:'research-brief',installationId:installed.old.id}]);assert.deepEqual(await roleBindings(c),before)
 const later=await adopt(service,a.owner,adoptionSource(upgraded,installed.target))
 assert.deepEqual(await service.change(a.owner,restored.command),restored.receipt,'迟到恢复回包不能再次覆盖已发生的新采用')
 assert.equal((await roleBindings(upgraded))[0]?.installationId,installed.target.id);assert.notEqual(later.receipt.requestId,restored.receipt.requestId)
})

test('恢复不能借整包沿用洗掉升级前后的往返修改，当前安装相同也拒绝旧批次',{timeout:60_000},async()=>{
 for(const changedBeforeUpgrade of [true,false]){
  const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),service=new SkillAdoptionService(pool,identity,async()=>{}),original=await adopt(service,f.owner,adoptionSource(f,installed.target))
  let current=f
  if(!changedBeforeUpgrade)current=await keepUpgrade(f,'1.1.0')
  await adopt(service,f.owner,adoptionSource(current,installed.old));await adopt(service,f.owner,adoptionSource(current,installed.target))
  if(changedBeforeUpgrade)current=await keepUpgrade(f,'1.1.0')
  await assert.rejects(service.preview(f.owner,{source:{kind:'restore',requestId:original.receipt.requestId}}),{code:'teloa/version-conflict'})
  assert.equal((await roleBindings(current))[0]?.installationId,installed.target.id)
  assert.equal((await pool.query('select count(*)::int n from teloa_skill_adoption_requests where owner_id=$1',[f.owner])).rows[0].n,3)
 }
})

test('整包改选候选、跳过或卸载后不能把旧技能批次认作当前采用',{timeout:60_000},async()=>{
 for(const action of ['candidate','skip','unload'] as const){
  const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),service=new SkillAdoptionService(pool,identity,async()=>{}),original=await adopt(service,f.owner,adoptionSource(f,installed.target))
  if(action==='unload')await f.loads.unload(f.owner,{requestId:randomUUID(),loadId:f.load.id,expectedMappingHash:f.load.mappingHash})
  else{const command=await upgradeCommand(f,'1.1.0',true,action==='skip');command.choices.resources.brief=action;const review=await upgradeReview(f,command);await f.loads.upgrade(f.owner,{...command,skillAdoptionDigest:review.digest})}
  await assert.rejects(service.preview(f.owner,{source:{kind:'restore',requestId:original.receipt.requestId}}),{code:'teloa/version-conflict'})
  assert.equal((await pool.query('select count(*)::int n from teloa_skill_adoption_requests where owner_id=$1',[f.owner])).rows[0].n,1)
 }
})

test('恢复预览后的再次升级使旧摘要失效，重新预览后核验当前范围与停用状态',{timeout:60_000},async()=>{
 const f=await fixture({domain:'SOC',roleSkills:['research-brief']}),installed=await installVersions(f),service=new SkillAdoptionService(pool,identity,async()=>{}),original=await adopt(service,f.owner,adoptionSource(f,installed.target))
 const first=await keepUpgrade(f,'1.1.0'),source={kind:'restore' as const,requestId:original.receipt.requestId},preview=await service.preview(f.owner,{source}),second=await keepUpgrade(first,'1.2.0')
 await assert.rejects(service.change(f.owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest}),{code:'teloa/version-conflict'})
 await assert.rejects(service.preview(f.owner,{source},{scope:'AppSec',assertCurrent:async()=>{}}),{code:'teloa/forbidden'})
 const current=await service.preview(f.owner,{source},{scope:'SOC',assertCurrent:async()=>{}});assert.equal(current.changes[0]?.loadId,second.load.id)
 const availability=new SkillAvailabilityService(pool,identity),state=await availability.preview(f.owner,{installationId:installed.old.id})
 await availability.change(f.owner,{requestId:randomUUID(),installationId:installed.old.id,expectedVersion:state.availability.version,expectedBundleHash:installed.old.bundleHash,expectedImpactDigest:state.impactDigest,action:'disable'})
 await assert.rejects(service.change(f.owner,{requestId:randomUUID(),source,expectedImpactDigest:current.impactDigest}),{code:'teloa/conflict'})
 assert.equal((await roleBindings(second))[0]?.installationId,installed.target.id)
 assert.equal((await pool.query('select count(*)::int n from teloa_skill_adoption_requests where owner_id=$1',[f.owner])).rows[0].n,1)
})

test('跨升级恢复核对完整历史摘要；旧升级没有采用快照时不会按同名猜测恢复',{timeout:60_000},async()=>{
 for(const damage of ['digest','missing'] as const){
  const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),service=new SkillAdoptionService(pool,identity,async()=>{}),original=await adopt(service,f.owner,adoptionSource(f,installed.target)),next=await keepUpgrade(f,'1.1.0')
  await assert.rejects(pool.query('update teloa_industry_upgrade_plans set skill_adoptions_digest=$3 where owner_id=$1 and successor_load_id=$2',[f.owner,next.load.id,'0'.repeat(64)]),/history is immutable/)
  // 仅在隔离测试数据库模拟损坏／缺少旧迁移记录；正常写口的不可变触发器已在上方核验。
  const db=await pool.connect()
  try{await db.query('begin');await db.query("set local session_replication_role='replica'")
   if(damage==='digest')await db.query('update teloa_industry_upgrade_plans set skill_adoptions_digest=$3 where owner_id=$1 and successor_load_id=$2',[f.owner,next.load.id,'0'.repeat(64)])
   else await db.query('update teloa_industry_upgrade_plans set skill_adoptions=null,skill_adoptions_digest=null where owner_id=$1 and successor_load_id=$2',[f.owner,next.load.id])
   await db.query('commit')
  }finally{await db.query('rollback');db.release()}
  await assert.rejects(service.preview(f.owner,{source:{kind:'restore',requestId:original.receipt.requestId}}),{code:damage==='digest'?'teloa/storage-corrupt':'teloa/version-conflict'})
  assert.equal((await pool.query('select installation_id from teloa_skill_install_usages where owner_id=$1 and load_id=$2',[f.owner,next.load.id])).rows[0].installation_id,installed.target.id)
 }
})

test('跨升级恢复锁定当前加载，并发整包升级等待后拒绝过期采用摘要',{timeout:60_000},async t=>{
 const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),service=new SkillAdoptionService(pool,identity,async()=>{}),original=await adopt(service,f.owner,adoptionSource(f,installed.target)),current=await keepUpgrade(f,'1.1.0')
 const history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:[f.load.scope]},before=await history.current(actor,{scope:f.load.scope})
 const command=await upgradeCommand(current,'1.2.0'),review=await upgradeReview(current,command),entered=readinessGate(),release=readinessGate(),restorer=new SkillAdoptionService(pool,identity,async()=>{entered.resolve();await release.promise})
 const source={kind:'restore' as const,requestId:original.receipt.requestId},preview=await restorer.preview(f.owner,{source}),restoring=restorer.change(f.owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest})
 await entered.promise
 const name='teloa-restore-upgrade-'+randomUUID(),competingPool=new Pool({connectionString:container.getConnectionUri(),application_name:name,max:1});t.after(()=>competingPool.end())
 const upgrader=new IndustryLoadService(competingPool,identity,createIndustryLoadSource(f.market)),upgrading=upgrader.upgrade(f.owner,{...command,skillAdoptionDigest:review.digest}).then(result=>({result,error:undefined}),error=>({result:undefined,error}))
 try{await waitForDatabaseLock(name)}finally{release.resolve()}
 await restoring
 assert.equal((await upgrading).error?.code,'teloa/version-conflict')
 assert.equal((await f.loads.get(f.owner,{loadId:current.load.id})).status,'active')
 assert.deepEqual(await roleBindings(current),[{name:'research-brief',installationId:installed.old.id}])
 assert.equal((await pool.query('select count(*)::int n from teloa_skill_adoption_requests where owner_id=$1',[f.owner])).rows[0].n,2)
 const after=await history.current(actor,{scope:f.load.scope});assert.equal(after.revision?.version,before.revision!.version+1);assert.equal(after.revision?.snapshot.skills[0]?.installationId,installed.old.id);assert.equal(after.matchesCurrent,true)
})

test('团队独立采用不改变全局默认或其他团队；新任务沿实际采用执行',async()=>{
 const first=await fixture({domain:'SOC',roleSkills:['research-brief']}),a=await installVersions(first),second=await fixture({owner:first.owner,domain:'AppSec',roleSkills:['research-brief']}),b=await installVersions(second),verified:string[]=[]
 const service=new SkillAdoptionService(pool,identity,async(_db,owner,installation)=>{assert.equal(owner,first.owner);verified.push(installation.id)})
 const directory=await service.directory(first.owner,{targetInstallationId:a.target.id});assert.equal(directory.items.length,2);assert.equal(directory.items.find(row=>row.loadId===second.load.id)?.employees[0]?.id,second.role.id)
 const {receipt}=await adopt(service,first.owner,adoptionSource(second,a.target))
 assert.deepEqual(verified,[a.target.id]);assert.equal(receipt.preview.changes.length,1)
 assert.equal((await new SkillSelectionService(pool,identity).get(first.owner,{nativeName:'research-brief'})).installationId,a.old.id)
 assert.equal((await roleBindings(first))[0]?.installationId,a.old.id);assert.equal((await roleBindings(second))[0]?.installationId,a.target.id)
 const run=await prepare(second,(await ordinaryTask(second)).id,a.skills);assert.equal(run.skills[0]?.managed?.installationId,a.target.id);assert.deepEqual(run.allowedTools,[])
 assert.equal((await service.history(first.owner,{targetInstallationId:a.target.id})).items[0]?.requestId,receipt.requestId)
 await assert.rejects(service.directory(randomUUID(),{targetInstallationId:a.target.id}),{code:'teloa/forbidden'})
 assert.equal((await b.service.get(first.owner,{installationId:b.old.id})).state,'installed')
})

test('批量采用与恢复追加独立记录，恢复保留未选团队，原请求重试不重复应用',async()=>{
 const first=await fixture({domain:'SOC',roleSkills:['research-brief']}),a=await installVersions(first),second=await fixture({owner:first.owner,domain:'AppSec',roleSkills:['research-brief']}),b=await installVersions(second),third=await fixture({owner:first.owner,domain:'general',roleSkills:['research-brief']});await installVersions(third)
 let verifies=0;const service=new SkillAdoptionService(pool,identity,async()=>{verifies++})
 const source:SkillAdoptionSource={kind:'select',changes:[{loadId:first.load.id,itemInstanceId:first.skillItem.instanceId,targetInstallationId:a.target.id},{loadId:second.load.id,itemInstanceId:second.skillItem.instanceId,targetInstallationId:b.target.id}]}
 const original=await adopt(service,first.owner,source);assert.equal(verifies,2)
 assert.deepEqual(await service.change(first.owner,original.command),original.receipt);assert.equal(verifies,2)
 assert.equal((await roleBindings(third))[0]?.installationId,a.old.id)
 const restored=await adopt(service,first.owner,{kind:'restore',requestId:original.receipt.requestId})
 assert.equal((await roleBindings(first))[0]?.installationId,a.old.id);assert.equal((await roleBindings(second))[0]?.installationId,b.old.id)
 assert.notEqual(restored.receipt.results[0]?.revision,original.receipt.preview.changes[0]?.revision)
 assert.equal((await pool.query('select count(*)::int n from teloa_skill_adoption_requests where owner_id=$1',[first.owner])).rows[0].n,2)
 assert.deepEqual(await service.change(first.owner,original.command),original.receipt,'迟到重试只返回原结果，不再次迁移')
 assert.equal((await roleBindings(first))[0]?.installationId,a.old.id)
 const revision=(await service.directory(first.owner,{targetInstallationId:a.target.id})).items.find(r=>r.loadId===first.load.id)!.revision
 await initializeSkillAdoptions(pool)
 assert.equal((await service.directory(first.owner,{targetInstallationId:a.target.id})).items.find(r=>r.loadId===first.load.id)!.revision,revision)
})

test('采用往返修改后，旧团队预览、旧全局预览和旧批次恢复都不能覆盖后续决定',async()=>{
 const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),service=new SkillAdoptionService(pool,identity,async()=>{}),selections=new SkillSelectionService(pool,identity)
 const before=await service.preview(f.owner,{source:adoptionSource(f,installed.target)}),global=await selections.preview(f.owner,{currentInstallationId:installed.old.id,targetInstallationId:installed.target.id})
 const original=await adopt(service,f.owner,adoptionSource(f,installed.target));await adopt(service,f.owner,adoptionSource(f,installed.old));await adopt(service,f.owner,adoptionSource(f,installed.target))
 await assert.rejects(service.preview(f.owner,{source:{kind:'restore',requestId:original.receipt.requestId}}),{code:'teloa/version-conflict'})
 await adopt(service,f.owner,adoptionSource(f,installed.old))
 await assert.rejects(service.change(f.owner,{requestId:randomUUID(),source:before.source,expectedImpactDigest:before.impactDigest}),{code:'teloa/version-conflict'})
 await assert.rejects(selections.change(f.owner,{requestId:randomUUID(),nativeName:'research-brief',currentInstallationId:installed.old.id,targetInstallationId:installed.target.id,expectedSelectionVersion:global.selection.version,expectedCurrentBundleHash:installed.old.bundleHash,expectedTargetBundleHash:installed.target.bundleHash,expectedImpactDigest:global.impactDigest,industryUsages:[installed.usage]}),{code:'teloa/version-conflict'})
})

test('重新准备包内原技能不能覆盖手动采用，已完成原安装请求仍可读回',async()=>{
 const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),service=new SkillAdoptionService(pool,identity,async()=>{})
 const original=(await pool.query('select request_id,request_spec from teloa_skill_install_requests where owner_id=$1 and installation_id=$2',[f.owner,installed.old.id])).rows[0]
 await adopt(service,f.owner,adoptionSource(f,installed.target))
 await assert.rejects(installed.service.install(f.owner,{...original.request_spec,requestId:randomUUID()}),{code:'teloa/version-conflict'})
 assert.equal((await installed.service.install(f.owner,{...original.request_spec,requestId:original.request_id})).installation.id,installed.old.id)
 assert.equal((await roleBindings(f))[0]?.installationId,installed.target.id)
})

test('目标停用、未接入来源核验或固定文件核验失败均不能改变采用关系',async()=>{
 const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),service=new SkillAdoptionService(pool,identity),source=adoptionSource(f,installed.target),preview=await service.preview(f.owner,{source}),command={requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest}
 await assert.rejects(service.change(f.owner,command),{code:'teloa/source-unavailable'})
 await assert.rejects(new SkillAdoptionService(pool,identity,async()=>{throw new WorkError('teloa/storage-corrupt','固定文件被改写')}).change(f.owner,command),{code:'teloa/storage-corrupt'})
 const availability=new SkillAvailabilityService(pool,identity),state=await availability.preview(f.owner,{installationId:installed.target.id})
 await availability.change(f.owner,{requestId:randomUUID(),installationId:installed.target.id,expectedVersion:state.availability.version,expectedBundleHash:installed.target.bundleHash,expectedImpactDigest:state.impactDigest,action:'disable'})
 await assert.rejects(service.preview(f.owner,{source}),{code:'teloa/conflict'})
 assert.equal((await roleBindings(f))[0]?.installationId,installed.old.id)
 assert.equal((await pool.query('select count(*)::int n from teloa_skill_adoption_requests where owner_id=$1',[f.owner])).rows[0].n,0)
})

test('采用回执写入失败回滚整批；并发原请求只保留一个修订和一份历史',async()=>{
 const f=await fixture({domain:'SOC',roleSkills:['research-brief']}),installed=await installVersions(f),other=await fixture({owner:f.owner,domain:'AppSec',roleSkills:['research-brief']}),otherInstalled=await installVersions(other)
 const source:SkillAdoptionSource={kind:'select',changes:[{loadId:f.load.id,itemInstanceId:f.skillItem.instanceId,targetInstallationId:installed.target.id},{loadId:other.load.id,itemInstanceId:other.skillItem.instanceId,targetInstallationId:installed.target.id}]};let verified=0
 const service=new SkillAdoptionService(pool,identity,async()=>{verified++}),preview=await service.preview(f.owner,{source}),command={requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest}
 await pool.query("create function reject_adoption_receipt() returns trigger language plpgsql as $$ begin raise exception 'test receipt failure'; end $$; create trigger reject_adoption_receipt before insert on teloa_skill_adoption_requests for each row execute function reject_adoption_receipt()")
 try{await assert.rejects(service.change(f.owner,command),{code:'teloa/storage-unavailable'})}finally{await pool.query('drop trigger reject_adoption_receipt on teloa_skill_adoption_requests; drop function reject_adoption_receipt()')}
 assert.equal((await roleBindings(f))[0]?.installationId,installed.old.id)
 assert.equal((await roleBindings(other))[0]?.installationId,otherInstalled.old.id)
 assert.equal((await pool.query('select count(*)::int n from teloa_skill_adoption_requests where owner_id=$1',[f.owner])).rows[0].n,0)
 verified=0;const [a,b]=await Promise.all([service.change(f.owner,command),service.change(f.owner,command)]);assert.deepEqual(a,b);assert.equal(verified,1)
 assert.equal((await pool.query('select count(*)::int n from teloa_skill_adoption_requests where owner_id=$1',[f.owner])).rows[0].n,1)
 assert.equal(a.results.length,2);assert.equal((await roleBindings(other))[0]?.installationId,installed.target.id)
 await assert.rejects(service.change(f.owner,{...command,source:adoptionSource(f,installed.old)}),{code:'teloa/conflict'})
})

test('真实公共资源的重复员工引用必须一致采用，批量预览先拒绝冲突，竞争切换只生效一次',async()=>{
 const f=await fixture({publicSkill:true,duplicatePublicSkill:true,roleSkills:['research-brief']}),reader=new SkillInstallSource(f.market,f.loads),files=new Files(),installer=new SkillInstallationService(pool,identity,reader,files)
 const install=async(source:SkillInstallSourceInput)=>{const bundle=await reader.read(f.owner,source);files.metadata.set(bundle.bundleHash,{name:'research-brief',description:'形成研究简报',modelInvocable:true,userInvocable:true,bodyHash:hash('固定方法')});return (await installer.install(f.owner,{requestId:randomUUID(),source,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})).installation}
 const original=await install({kind:'industry',loadId:f.load.id,itemInstanceId:f.skillItem.instanceId}),copy=f.load.items.find(item=>item.localId==='brief-copy')!
 assert.equal((await install({kind:'industry',loadId:f.load.id,itemInstanceId:copy.instanceId})).id,original.id)
 const content=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'简报新版'},metadata:{id:'research-brief',title:'研究简报',version:'2.0.0',categories:[]},files:[{path:'SKILL.md',bytes:encoder.encode('---\nname: research-brief\ndescription: 形成研究简报\n---\n新方法')}]})
 const target=await install({kind:'atomic',contentId:content.content.id}),service=new SkillAdoptionService(pool,identity,async()=>{})
 await assert.rejects(service.preview(f.owner,{source:adoptionSource(f,target)}),error=>error instanceof WorkError&&error.code==='teloa/conflict'&&error.message.includes('同名技能'))
 assert.deepEqual(await roleBindings(f),[{name:'research-brief',installationId:original.id}])
 const source:SkillAdoptionSource={kind:'select',changes:[{loadId:f.load.id,itemInstanceId:f.skillItem.instanceId,targetInstallationId:target.id},{loadId:f.load.id,itemInstanceId:copy.instanceId,targetInstallationId:target.id}]}
 const changed=await adopt(service,f.owner,source)
 assert.deepEqual(await roleBindings(f),[{name:'research-brief',installationId:target.id}])
 await adopt(service,f.owner,{kind:'restore',requestId:changed.receipt.requestId})
 assert.deepEqual(await roleBindings(f),[{name:'research-brief',installationId:original.id}])
 const preview=await service.preview(f.owner,{source}),competing=await Promise.allSettled([1,2].map(()=>service.change(f.owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest})))
 assert.equal(competing.filter(result=>result.status==='fulfilled').length,1);assert.equal(competing.filter(result=>result.status==='rejected').length,1)
 assert.equal((await service.history(f.owner,{targetInstallationId:target.id})).items.length,3)
})

test('采用历史保留回滚所需安装；恢复后的闲置版本只可停用，回执篡改拒绝恢复',async()=>{
 const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),service=new SkillAdoptionService(pool,identity,async()=>{}),original=await adopt(service,f.owner,adoptionSource(f,installed.target))
 await adopt(service,f.owner,{kind:'restore',requestId:original.receipt.requestId})
 await assert.rejects(installed.service.uninstall(f.owner,{requestId:randomUUID(),installationId:installed.target.id,expectedVersion:installed.target.version,expectedBundleHash:installed.target.bundleHash,confirm:true}),error=>error instanceof WorkError&&error.code==='teloa/conflict'&&JSON.stringify(error.details).includes('adoption-history'))
 await pool.query("update teloa_skill_adoption_requests set receipt=jsonb_set(receipt,'{preview,changes,0,title}','\"伪造技能名\"'::jsonb) where owner_id=$1 and request_id=$2",[f.owner,original.receipt.requestId])
 await assert.rejects(service.history(f.owner,{targetInstallationId:installed.target.id}),{code:'teloa/storage-corrupt'})
})

test('普通员工任务采用当前团队已准备的技能版本，不随全局同名选择变化',async()=>{
 const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),task=await ordinaryTask(f)
 await switchVersion(f.owner,installed.old,installed.target,[])
 assert.equal((await pool.query('select count(*)::int n from teloa_industry_task_sources where task_id=$1',[task.id])).rows[0].n,0)
 assert.equal(await resolve(f.owner,task.id,f.role.id),undefined)
 assert.deepEqual(await roleBindings(f),[{name:'research-brief',installationId:installed.old.id}])
 const run=await prepare(f,task.id,installed.skills)
 assert.deepEqual(run.skills.map(skill=>skill.managed?.installationId),[installed.old.id])
 assert.deepEqual(run.allowedTools,[],'版本采用不附带任何工具授权')
 assert.deepEqual((await pool.query('select installation_id from teloa_task_run_skill_refs where run_id=$1',[run.id])).rows.map(row=>row.installation_id),[installed.old.id])
})

test('同一用户的两个团队可采用同名技能的不同版本，切换后旧 Run 仍固定原安装',async()=>{
 const first=await fixture({domain:'SOC',roleSkills:['research-brief']}),a=await installVersions(first)
 const second=await fixture({owner:first.owner,domain:'AppSec',roleSkills:['research-brief']}),b=await installVersions(second)
 assert.equal(first.load.space.id,second.load.space.id,'两个业务域属于同一个个人工作空间')
 await switchVersion(first.owner,a.old,a.target,[b.usage])
 assert.deepEqual(await roleBindings(first),[{name:'research-brief',installationId:a.old.id}])
 assert.deepEqual(await roleBindings(second),[{name:'research-brief',installationId:a.target.id}])
 const firstTask=await ordinaryTask(first),secondTask=await ordinaryTask(second),old=await preparation(second,secondTask.id)
 const run=await old.service.prepare(second.owner,old.command,async(_session,_role,_db,industry,_previous,bindings)=>{assert.equal(industry,undefined);return bindings!.map(binding=>a.skills.get(binding.installationId)!)},undefined,undefined,async()=> 'default-agent')
 assert.equal((await prepare(first,firstTask.id,a.skills)).skills[0]?.managed?.installationId,a.old.id)
 await switchVersion(first.owner,a.target,a.old,[b.usage])
 assert.equal((await prepare(second,(await ordinaryTask(second)).id,a.skills)).skills[0]?.managed?.installationId,a.old.id)
 const claimed=await old.service.claim(second.owner,{runId:run.id})
 assert.equal(claimed.dispatch,true)
 assert.equal(claimed.run.skills[0]?.managed?.installationId,a.target.id)
 assert.equal((await pool.query('select installation_id from teloa_task_run_skill_refs where run_id=$1',[run.id])).rows[0].installation_id,a.target.id)
})

test('采用解析只读取本人、实际员工、实际任务业务域和已声明技能的关系',async()=>{
 const f=await fixture({domain:'SOC',roleSkills:['research-brief']}),installed=await installVersions(f)
 assert.deepEqual(await roleBindings(f,{owner:randomUUID()}),[])
 assert.deepEqual(await roleBindings(f,{roleId:randomUUID()}),[])
 assert.deepEqual(await roleBindings(f,{scope:'AppSec'}),[])
 assert.deepEqual(await roleBindings(f,{names:['unrelated']}),[])
 assert.deepEqual(await roleBindings(f,{names:[]}),[])
 assert.deepEqual(await roleBindings(f),[{name:'research-brief',installationId:installed.old.id}])
 await pool.query('update teloa_industry_loads set relations=$2 where id=$1',[f.load.id,JSON.stringify(f.load.relations.filter(link=>link.kind!=='role-skill'))])
 assert.deepEqual(await roleBindings(f),[],'不能从包内存在同名技能推导员工采用关系')
 await pool.query("update teloa_industry_loads set relations=$2,status='unloaded' where id=$1",[f.load.id,JSON.stringify(f.load.relations)])
 assert.deepEqual(await roleBindings(f),[],'已卸载团队不再提供采用关系')
})

test('员工采用的安装已停用时阻止普通任务准备，不回退到仍启用的全局新版',async()=>{
 const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),task=await ordinaryTask(f)
 await switchVersion(f.owner,installed.old,installed.target,[])
 const availability=new SkillAvailabilityService(pool,identity),preview=await availability.preview(f.owner,{installationId:installed.old.id})
 await availability.change(f.owner,{requestId:randomUUID(),installationId:installed.old.id,expectedVersion:preview.availability.version,expectedBundleHash:installed.old.bundleHash,expectedImpactDigest:preview.impactDigest,action:'disable'})
 await assert.rejects(roleBindings(f),{code:'teloa/conflict'})
 await assert.rejects(prepare(f,task.id,installed.skills),{code:'teloa/conflict'})
 assert.equal((await pool.query('select count(*)::int n from teloa_task_runs where owner_id=$1',[f.owner])).rows[0].n,0)
})

test('宿主忽略团队固定安装或采用关系摘要损坏时，不能保存普通员工执行',async()=>{
 const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),task=await ordinaryTask(f),prepared=await preparation(f,task.id)
 await assert.rejects(prepared.service.prepare(f.owner,prepared.command,async()=>[installed.skills.get(installed.target.id)!]),{code:'teloa/conflict'})
 assert.equal((await pool.query('select count(*)::int n from teloa_task_runs where owner_id=$1',[f.owner])).rows[0].n,0)
 await pool.query('update teloa_skill_install_usages set usage_hash=$2 where owner_id=$1',[f.owner,hash('invalid-usage')])
 await assert.rejects(roleBindings(f),{code:'teloa/storage-corrupt'})
})

test('岗位声明和行业工作同时引用同一安装，只保存一份技能与运行引用',async()=>{
 const f=await fixture({roleSkills:['research-brief']}),installed=await installVersions(f),task=await directTask(f),run=await prepare(f,task.task.id,installed.skills)
 assert.deepEqual(run.skills.map(skill=>skill.managed?.installationId),[installed.old.id])
 assert.equal((await pool.query('select count(*)::int n from teloa_task_run_skill_refs where run_id=$1',[run.id])).rows[0].n,1)
})

test('全局已切新版但行业未迁移时，解析和新执行仍固定行业旧版本',async()=>{
 const f=await fixture(),installed=await installVersions(f),task=await directTask(f)
 const changed=await switchVersion(f.owner,installed.old,installed.target,[])
 assert.equal(changed.current.installationId,installed.target.id)
 assert.deepEqual(await resolve(f.owner,task.task.id,f.role.id),{installationIds:[installed.old.id]})
 const run=await prepare(f,task.task.id,installed.skills)
 assert.equal(run.skills[0]?.managed?.installationId,installed.old.id)
 assert.equal((await pool.query('select installation_id from teloa_task_run_skill_refs where run_id=$1',[run.id])).rows[0].installation_id,installed.old.id)
})

test('行业引用明确迁移后，新任务准备固定新版安装',async()=>{
 const f=await fixture(),installed=await installVersions(f),task=await directTask(f)
 await switchVersion(f.owner,installed.old,installed.target,[installed.usage])
 assert.deepEqual(await resolve(f.owner,task.task.id,f.role.id),{installationIds:[installed.target.id]})
 const run=await prepare(f,task.task.id,installed.skills)
 assert.equal(run.skills[0]?.managed?.installationId,installed.target.id)
 assert.equal((await pool.query('select installation_id from teloa_task_run_skill_refs where run_id=$1',[run.id])).rows[0].installation_id,installed.target.id)
})

test('缺少行业 usage、role-skill 或 role-work 时拒绝绑定',async()=>{
 const missing=await fixture(),missingTask=await directTask(missing)
 await assert.rejects(resolve(missing.owner,missingTask.task.id,missing.role.id),{code:'teloa/dependency-unavailable'})
 const f=await fixture(),task=await directTask(f),original=f.load.relations
 await installVersions(f)
 await pool.query('update teloa_industry_loads set relations=$2 where id=$1',[f.load.id,JSON.stringify(original.filter(link=>link.kind!=='role-skill'))])
 await assert.rejects(resolve(f.owner,task.task.id,f.role.id),{code:'teloa/conflict'})
 await pool.query('update teloa_industry_loads set relations=$2 where id=$1',[f.load.id,JSON.stringify(original.filter(link=>link.kind!=='role-work'||link.to!==f.workItem.instanceId))])
 await assert.rejects(resolve(f.owner,task.task.id,f.role.id),{code:'teloa/conflict'})
})

test('行业计划 occurrence 任务按计划岗位关系解析同一精确安装',async()=>{
 const f=await fixture(),installed=await installVersions(f),created=await f.industryPlans.create(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:f.planItem.instanceId,goal:'每日核对',delivery:'简报',notificationPolicy:'attention',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'10:00',timezone:'Asia/Singapore'},roleId:f.role.id,expectedRoleVersion:f.role.version}),active=await f.plans.change(f.owner,{planId:created.plan.id,requestId:randomUUID(),expectedVersion:created.plan.version,action:'enable'}),occurrences=new PlanOccurrenceService(pool,{id:randomUUID},f.market),claim=await occurrences.claim(f.owner,{planId:active.id,now:'2030-01-02T02:00:00.000Z'}),dispatched=await occurrences.dispatchTask(f.owner,{claimId:claim.occurrence!.id,taskRequestId:claim.occurrence!.taskRequestId,now:'2030-01-02T02:00:01.000Z'})
 assert.equal((await pool.query('select count(*)::int n from teloa_industry_task_sources where task_id=$1',[dispatched.task.id])).rows[0].n,0)
 assert.deepEqual(await resolve(f.owner,dispatched.task.id,f.role.id),{installationIds:[installed.old.id]})
})

test('公共 Skill 独立调用不继承模型条件，但声明必需模型的方案 Run 按当前加载阻断',async()=>{
 const dependency:IndustryModelDependency={catalogId:'teloa.model.sensevoice',version:'1.0.0',usage:'speech-to-text',required:true}
 const f=await fixture({publicSkill:true,modelDependencies:[dependency],roleSkills:['research-brief']})
 let phase:IndustryModelPhase='disabled',probes=0
 const probe:IndustryModelProbe=async model=>{assert.deepEqual(model,dependency);probes++;return phase}
 const reader=new SkillInstallSource(f.market,f.loads,probe),source:SkillInstallSourceInput={kind:'industry',loadId:f.load.id,itemInstanceId:f.skillItem.instanceId},bundle=await reader.read(f.owner,source)
 const files=new Files()
 files.metadata.set(bundle.bundleHash,{name:'research-brief',description:'形成研究简报',modelInvocable:true,userInvocable:true,bodyHash:hash('固定方法')})
 const installation=(await new SkillInstallationService(pool,identity,reader,files).install(f.owner,{requestId:randomUUID(),source,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})).installation
 assert.equal(installation.source.kind,'industry-public')
 await reader.assertModelsReady(f.owner,installation.source)
 assert.equal(probes,0,'共享公共 Skill 的安装与独立调用不强制准备方案依赖')
 const task=await directTask(f),db=await pool.connect()
 try{
  await assert.rejects(resolveIndustryRunSkillBindings(db,f.owner,task.task.id,f.role.id,probe),{code:'teloa/dependency-unavailable'})
  await assert.rejects(roleBindings(f,{models:probe}),{code:'teloa/dependency-unavailable'})
  phase='ready'
  assert.deepEqual(await resolveIndustryRunSkillBindings(db,f.owner,task.task.id,f.role.id,probe),{installationIds:[installation.id]})
  assert.deepEqual(await roleBindings(f,{models:probe}),[{name:'research-brief',installationId:installation.id}])
 }finally{db.release()}
 phase='disabled'
 await assert.rejects(prepare(f,task.task.id,new Map(),probe),{code:'teloa/dependency-unavailable'})
 assert.equal((await pool.query('select count(*)::int n from teloa_task_runs where owner_id=$1',[f.owner])).rows[0].n,0,'必需模型缺失不能创建可提交的执行')
 const before=probes
 await reader.assertModelsReady(f.owner,installation.source)
 assert.equal(probes,before,'方案执行受阻不连坐共享原子技能')
})

test('岗位的行业职责技能（技能代发授权页候选，规格 2026-09-27 §5.1 审查修复 R1）：按 role-skill 关系与已启用 usage 列出技能名；无 usage、无关系、其他岗位、已卸载均不列',async()=>{
 const f=await fixture()
 const names=async(owner:string,roleId:string)=>{const db=await pool.connect();try{return await readRoleIndustrySkillNames(db,owner,roleId)}finally{db.release()}}
 assert.deepEqual(await names(f.owner,f.role.id),[],'还没有行业 usage')
 await installVersions(f)
 assert.deepEqual(await names(f.owner,f.role.id),['research-brief'])
 assert.deepEqual(await names(f.owner,randomUUID()),[],'其他岗位')
 assert.deepEqual(await names(randomUUID(),f.role.id),[],'其他本人')
 const original=f.load.relations
 await pool.query('update teloa_industry_loads set relations=$2 where id=$1',[f.load.id,JSON.stringify(original.filter(link=>link.kind!=='role-skill'))])
 assert.deepEqual(await names(f.owner,f.role.id),[],'没有职责关系')
 await pool.query('update teloa_industry_loads set relations=$2 where id=$1',[f.load.id,JSON.stringify(original)])
 await pool.query("update teloa_industry_loads set status='unloaded' where id=$1",[f.load.id])
 assert.deepEqual(await names(f.owner,f.role.id),[],'已卸载或被替代的加载不再提供')
})

test('独立采用的 Skill 经连续整包升级保留，原员工的普通任务、包内工作和持续计划使用新加载',async()=>{
 const f=await fixture({domain:'SOC',roleSkills:['research-brief']}),installed=await installVersions(f),adoptions=new SkillAdoptionService(pool,identity,async()=>{})
 await adopt(adoptions,f.owner,adoptionSource(f,installed.target))
 const input=await upgradeCommand(f),preview=await upgradeReview(f,input)
 assert.equal(preview.items[0]?.resourceVersion,'2.0.0');assert.equal(preview.items[0]?.packageVersion,'1.0.0');assert.equal(preview.items[0]?.action,'keep')
 const confirmed={...input,skillAdoptionDigest:preview.digest},first=await f.loads.upgrade(f.owner,confirmed)
 assert.deepEqual(await f.loads.upgrade(f.owner,confirmed),first)
 const current=successorFixture(f,first.successor),nextInput=await upgradeCommand(current,'1.2.0',true),nextPreview=await upgradeReview(current,nextInput),second=await f.loads.upgrade(f.owner,{...nextInput,skillAdoptionDigest:nextPreview.digest})
 const latest=successorFixture(f,second.successor)
 assert.deepEqual((await pool.query('select load_id from teloa_skill_install_usages where owner_id=$1',[f.owner])).rows.map(row=>row.load_id),[latest.load.id])
 assert.equal(second.successor.upgrade?.skillAdoptions?.preview.items[0]?.installationId,installed.target.id)
 assert.equal(second.successor.upgrade?.skillAdoptions?.carried[0]?.itemInstanceId,latest.skillItem.instanceId)
 assert.notEqual(second.successor.upgrade?.skillAdoptions?.carried[0]?.revision,first.successor.upgrade?.skillAdoptions?.carried[0]?.revision)
 assert.equal((await roleBindings(latest))[0]?.installationId,installed.target.id)
 assert.deepEqual(await adoptions.directory(f.owner,{targetInstallationId:installed.old.id}).then(page=>page.items.map(i=>[i.loadId,i.employees[0]?.id])),[[latest.load.id,f.role.id]])
 const ordinary=await prepare(latest,(await ordinaryTask(latest)).id,installed.skills)
 assert.equal(ordinary.skills[0]?.managed?.installationId,installed.target.id);assert.deepEqual(ordinary.allowedTools,[])
 const direct=await directTask(latest),bound=await resolve(f.owner,direct.task.id,f.role.id)
 assert.deepEqual(bound?.installationIds,[installed.target.id])
 const plan=await latest.industryPlans.create(f.owner,{requestId:randomUUID(),loadId:latest.load.id,itemInstanceId:latest.planItem.instanceId,goal:'核对升级后资料',delivery:'简报',notificationPolicy:'attention',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'},roleId:f.role.id,expectedRoleVersion:f.role.version})
 assert.equal(plan.source.loadId,latest.load.id)
 assert.equal((await new SkillSelectionService(pool,identity).get(f.owner,{nativeName:'research-brief'})).installationId,installed.old.id)
 const db=await pool.connect();try{assert.deepEqual(await readRoleIndustrySkillNames(db,f.owner,f.role.id),['research-brief'])}finally{db.release()}
 await assert.rejects(pool.query('update teloa_industry_upgrade_plans set skill_adoptions=null where owner_id=$1 and successor_load_id=$2',[f.owner,latest.load.id]),/immutable/)
})

test('确认后采用 A→B→A 仍拒绝旧升级预览，不改变加载或空间版本',async()=>{
 const f=await fixture({domain:'SOC'}),installed=await installVersions(f),service=new SkillAdoptionService(pool,identity,async()=>{}),input=await upgradeCommand(f),preview=await upgradeReview(f,input)
 await adopt(service,f.owner,adoptionSource(f,installed.target));await adopt(service,f.owner,adoptionSource(f,installed.old))
 const fresh=await upgradeReview(f,{...input,skillAdoptionDigest:preview.digest})
 assert.notEqual(fresh.digest,preview.digest);assert.equal(fresh.items[0]?.installationId,installed.old.id)
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active')
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).space.version,f.load.space.version)
 assert.equal((await pool.query('select count(*)::int n from teloa_industry_load_upgrade_requests where owner_id=$1',[f.owner])).rows[0].n,0)
})

test('停用使升级确认过期，重新确认保留版本也不恢复可用性',async()=>{
 const f=await fixture({domain:'SOC',roleSkills:['research-brief']}),installed=await installVersions(f),input=await upgradeCommand(f),preview=await upgradeReview(f,input)
 const availability=new SkillAvailabilityService(pool,identity),impact=await availability.preview(f.owner,{installationId:installed.old.id})
 await availability.change(f.owner,{requestId:randomUUID(),installationId:installed.old.id,expectedVersion:impact.availability.version,expectedBundleHash:installed.old.bundleHash,expectedImpactDigest:impact.impactDigest,action:'disable',reason:'停止使用旧技能'})
 const disabled=await upgradeReview(f,{...input,skillAdoptionDigest:preview.digest});assert.equal(disabled.items[0]?.availability,'disabled')
 const result=await f.loads.upgrade(f.owner,{...input,skillAdoptionDigest:disabled.digest})
 assert.equal(result.successor.upgrade?.skillAdoptions?.preview.items[0]?.availability,'disabled')
 await assert.rejects(roleBindings(successorFixture(f,result.successor)),{code:'teloa/conflict'})
})

test('候选版本待重新准备；跳过的可选技能在新加载保持跳过',async()=>{
 for(const action of ['candidate','skip'] as const){
  const f=await fixture({domain:'SOC'});await installVersions(f)
  const input=await upgradeCommand(f,'1.1.0',true,action==='skip');input.choices=packageChoices({...input.choices.resources,brief:action})
  const preview=await upgradeReview(f,input),result=await f.loads.upgrade(f.owner,{...input,skillAdoptionDigest:preview.digest})
  assert.equal(result.successor.upgrade?.skillAdoptions?.carried.length,0)
  assert.equal(result.successor.items.find(i=>i.localId==='brief')?.status,action==='skip'?'skipped':'pending-adapter')
  assert.equal((await pool.query('select count(*)::int n from teloa_skill_install_usages where owner_id=$1 and load_id=$2',[f.owner,result.successor.id])).rows[0].n,0)
  if(action==='skip'){
   const current=successorFixture(f,result.successor),next=await upgradeCommand(current,'1.2.0',true,true);next.choices=packageChoices()
   const later=await f.loads.upgrade(f.owner,next);assert.equal(later.successor.items.find(i=>i.localId==='brief')?.status,'skipped')
  }
 }
})

test('升级写入失败整笔回滚实际采用；保留历史防止硬卸载',async()=>{
 const f=await fixture({domain:'SOC'}),installed=await installVersions(f),input=await upgradeCommand(f),preview=await upgradeReview(f,input)
 await pool.query(`create or replace function fail_skill_upgrade() returns trigger language plpgsql as $$ begin if new.owner_id='${f.owner}' then raise exception 'injected upgrade failure'; end if; return new; end $$; create trigger fail_skill_upgrade before insert on teloa_industry_upgrade_plans for each row execute function fail_skill_upgrade()`)
 try{await assert.rejects(f.loads.upgrade(f.owner,{...input,skillAdoptionDigest:preview.digest}),/injected upgrade failure/)}finally{await pool.query('drop trigger fail_skill_upgrade on teloa_industry_upgrade_plans; drop function fail_skill_upgrade()')}
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active')
 assert.equal((await pool.query('select count(*)::int n from teloa_skill_install_usages where owner_id=$1',[f.owner])).rows[0].n,1)
 const result=await f.loads.upgrade(f.owner,{...input,skillAdoptionDigest:preview.digest})
 // 模拟卸载后移除使用引用；历史依然独立保护该安装，不依赖可变 usage 留存。
 await pool.query('delete from teloa_skill_install_usages where owner_id=$1',[f.owner])
 await assert.rejects(installed.service.uninstall(f.owner,{requestId:randomUUID(),installationId:installed.old.id,expectedVersion:installed.old.version,expectedBundleHash:installed.old.bundleHash,confirm:true}),(error:any)=>error.code==='teloa/conflict'&&error.details.blockers.includes('adoption-history'))
 assert.equal((await f.loads.get(f.owner,{loadId:result.successor.id})).upgrade?.skillAdoptions?.preview.digest,preview.digest)
})

test('并发独立采用与整包升级按加载锁串行；升级不会丢掉确认期间的新修订',async()=>{
 const f=await fixture({domain:'SOC'}),installed=await installVersions(f),input=await upgradeCommand(f),preview=await upgradeReview(f,input)
 let release!:()=>void,entered!:()=>void;const gate=new Promise<void>(r=>release=r),started=new Promise<void>(r=>entered=r)
 const service=new SkillAdoptionService(pool,identity,async()=>{entered();await gate}),source=adoptionSource(f,installed.target),adoption=await service.preview(f.owner,{source})
 const pending=service.change(f.owner,{requestId:randomUUID(),source,expectedImpactDigest:adoption.impactDigest})
 await started
 const upgrading=upgradeReview(f,{...input,skillAdoptionDigest:preview.digest})
 release();await pending
 const fresh=await upgrading;assert.equal(fresh.items[0]?.installationId,installed.target.id);assert.notEqual(fresh.digest,preview.digest)
})

test('真实固定包与受管文件经过独立采用和整包升级后，准备运行固定本地采用的正文及附件',async t=>{
 const f=await fixture({domain:'SOC',roleSkills:['research-brief']}),root=await realpath(await mkdtemp(join(tmpdir(),'teloa-upgrade-skill-')));t.after(()=>rm(root,{recursive:true,force:true}))
 const parse=async(directory:string)=>{const text=await readFile(join(directory,'SKILL.md'),'utf8'),body=text.slice(text.indexOf('\n---\n')+5);return {name:/\nname: ([^\n]+)/.exec(text)![1]!,description:/\ndescription: ([^\n]+)/.exec(text)![1]!,modelInvocable:true,userInvocable:true,bodyHash:hash(body)}}
 const files=new ManagedSkillFiles(join(root,'skills'),parse,()=>{}),source=new SkillInstallSource(f.market,f.loads),service=new SkillInstallationService(pool,identity,source,files)
 const local=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'本地简报'},metadata:{id:'research-brief',title:'本地简报',version:'2.0.0',categories:[]},files:[{path:'SKILL.md',bytes:encoder.encode('---\nname: research-brief\ndescription: 本地简报\n---\n本地采用的新方法')},{path:'references/example.txt',bytes:encoder.encode('本地附件')}]})
 const choices=[{kind:'industry' as const,loadId:f.load.id,itemInstanceId:f.skillItem.instanceId},{kind:'atomic' as const,contentId:local.content.id}],installed:SkillInstallation[]=[],bundles=new Map<string,SkillInstallSourceBundle>(),skills=new Map<string,RunSkill>()
 for(const choice of choices){const bundle=await source.read(f.owner,choice),saved=(await service.install(f.owner,{requestId:randomUUID(),source:choice,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})).installation;await files.verify(saved.id,bundle,saved.native);installed.push(saved);bundles.set(saved.id,bundle);const text=await readFile(files.path(saved.id),'utf8');skills.set(saved.id,{name:saved.native.name,provider:'teloa-market',source:'global',description:saved.native.description,content:text.slice(text.indexOf('\n---\n')+5),sha256:saved.native.bodyHash,resourceBase:{kind:'directory',path:dirname(files.path(saved.id))},managed:{installationId:saved.id,bundleHash:bundle.bundleHash,files:bundle.files.map(file=>({path:file.path,hash:file.hash,size:file.bytes.byteLength}))}})}
 const adoptions=new SkillAdoptionService(pool,identity,async(_db,_owner,saved)=>files.verify(saved.id,bundles.get(saved.id)!,saved.native))
 await adopt(adoptions,f.owner,adoptionSource(f,installed[1]!));const input=await upgradeCommand(f),preview=await upgradeReview(f,input),upgraded=await f.loads.upgrade(f.owner,{...input,skillAdoptionDigest:preview.digest}),current=successorFixture(f,upgraded.successor)
 const run=await prepare(current,(await ordinaryTask(current)).id,skills)
 assert.equal(run.skills[0]?.content,'本地采用的新方法');assert.equal(run.skills[0]?.managed?.installationId,installed[1]!.id);assert.equal(run.skills[0]?.managed?.files.length,2);const base=run.skills[0]!.resourceBase;assert.ok(base?.kind==='directory');assert.equal(await readFile(join(base.path,'references/example.txt'),'utf8'),'本地附件')
 await adopt(adoptions,f.owner,adoptionSource(current,installed[0]!))
 assert.equal((await f.loads.get(f.owner,{loadId:current.load.id})).upgrade?.skillAdoptions?.preview.items[0]?.installationId,installed[1]!.id)
 assert.equal((await roleBindings(current))[0]?.installationId,installed[0]!.id)
 assert.equal(run.skills[0]?.content,'本地采用的新方法')
})

test('准备请求读取来源后遇到整包升级，不得在旧加载上补写采用引用',async()=>{
 const f=await fixture({domain:'SOC'}),reader=new SkillInstallSource(f.market,f.loads),input={kind:'industry' as const,loadId:f.load.id,itemInstanceId:f.skillItem.instanceId},bundle=await reader.read(f.owner,input)
 const files=new Files();files.metadata.set(bundle.bundleHash,{name:'research-brief',description:'形成研究简报',modelInvocable:true,userInvocable:true,bodyHash:hash('固定方法')})
 let release!:()=>void,entered!:()=>void;const gate=new Promise<void>(r=>release=r),started=new Promise<void>(r=>entered=r)
 const service=new SkillInstallationService(pool,identity,{read:async()=>{entered();await gate;return bundle}},files)
 const prepared=service.install(f.owner,{requestId:randomUUID(),source:input,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash});const denied=assert.rejects(prepared,{code:'teloa/conflict'})
 await started
 try{await f.loads.upgrade(f.owner,await upgradeCommand(f))}finally{release()}
 await denied
 assert.equal((await pool.query('select count(*)::int n from teloa_skill_install_usages where owner_id=$1',[f.owner])).rows[0].n,0)
})

test('脚本候选沿真实团队采用，全局改选不替换团队程序；团队程序停用不退回同名版本',async t=>{
 const f=await fixture({paused:true,roleSkills:['research-brief'],program:true}),actual=await actualSkill(t,f),db=await pool.connect()
 try{
  const atomicFiles=f.files.filter(file=>file.path.startsWith('skills/brief/')).map(file=>({path:file.path.slice('skills/brief/'.length),bytes:file.path.endsWith('main.mjs')?encoder.encode('export default input=>({global:input})'):file.bytes}))
  const imported=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'独立全局版本'},metadata:{id:'research-brief',title:'独立研究方法',version:'2.0.0',categories:[]},files:atomicFiles}),input={kind:'atomic' as const,contentId:imported.content.id},bundle=await actual.source.read(f.owner,input)
  const target=(await actual.service.install(f.owner,{requestId:randomUUID(),source:input,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})).installation
  await switchVersion(f.owner,actual.installation,target,[])
  assert.deepEqual(await roleSkillProgramCandidates(db,f.owner,f.role),[{skill:'research-brief',script:'main',installationId:actual.installation.id,bundleHash:actual.installation.bundleHash}])
  const availability=new SkillAvailabilityService(pool,identity),preview=await availability.preview(f.owner,{installationId:actual.installation.id})
  await availability.change(f.owner,{requestId:randomUUID(),installationId:actual.installation.id,expectedVersion:preview.availability.version,expectedBundleHash:actual.installation.bundleHash,expectedImpactDigest:preview.impactDigest,action:'disable'})
  assert.deepEqual(await roleSkillProgramCandidates(db,f.owner,f.role),[])
  assert.equal((await new SkillSelectionService(pool,identity).get(f.owner,{nativeName:'research-brief'})).installationId,target.id)
 }finally{db.release()}
})
