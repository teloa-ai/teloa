import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtemp,readFile,realpath,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {SkillInstallationService} from '../src/market/skill-installations.ts'
import {ManagedSkillFiles} from '../../harness-dsh/src/managed-skill-files.ts'
import {verifySkillAdoptionTarget} from '../../harness-dsh/src/skill-adoptions.ts'
import {SkillInstallSource} from '../src/market/skill-install-source.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {IndustryPlanService} from '../src/work/industry-plans.ts'
import {IndustryPlanSource} from '../src/work/industry-plan-source.ts'
import {IndustryWorkSource} from '../src/work/industry-work-source.ts'
import {IndustryTaskService} from '../src/work/industry-tasks.ts'
import {TaskService} from '../src/work/tasks.ts'
import {PlanService} from '../src/work/plans.ts'
import {PlanOccurrenceService} from '../src/work/plan-occurrences.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {resolveIndustryRunSkillBindings} from '../src/work/industry-skill-bindings.ts'
import {CollaborationService} from '../src/work/collaboration.ts'
import {GroupAgentGrantService} from '../src/work/group-agent-grants.ts'
import {GroupRunMessageService} from '../src/work/group-run-messages.ts'
import {createTaskRunGroupPublisher} from '../../harness-dsh/src/task-run-group-publisher.ts'
import {WorkEventService} from '../src/work/work-events.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {RoleDelegationService} from '../src/work/role-delegations.ts'
import {ownerAuthority} from './role-work-test-fixture.ts'
import {PlanCatchupService} from '../src/work/plan-catchup.ts'
import {createIndustryPlansHandler} from '../../harness-dsh/src/industry-plans.ts'
import {createIndustryPlanApi} from '../../client/ui-workbench/src/client/industry-plan-api.ts'
import {readSavedPlan} from '../../client/ui-workbench/src/client/plan-api.ts'
import {readPlanScheduleSummary} from '../../client/ui-workbench/src/client/plan-schedule-summary.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {TeamPackageRestorationPlanner} from '../src/work/team-configuration-package-restore.ts'
import {WorkError,industryConnectorAdoptionChoices,readIndustrySkillUpgradePreview,readTeamConfigurationRestorePreview,type IndustryConnectorSelection} from '@teloa/contract'
import {storedPlanIndustrySelection} from '../src/work/plan-industry-selection.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>'2030-01-02T01:00:00.000Z'},now='2030-01-03T02:00:00.000Z'
const encode=(value:unknown)=>new TextEncoder().encode(JSON.stringify(value))
const trigger={kind:'schedule' as const,cadence:'daily' as const,weekday:1,time:'09:00',timezone:'Asia/Singapore' as const}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

async function fixture(withReport=false,eventPlan=false,v5=false,methodTest?:TestContext){
 const owner=randomUUID(),market=new MarketContentStore(pool,identity),plans=new PlanService(pool,identity,market,ownerAuthority),roles=new RoleService(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market),plans)
 const scope=v5?'audit':'general'
 const content=async(version:string,resourceVersion=version,workTemplate='work')=>{
  const resources=[
   {id:'work',kind:'work-template',title:'核对方法',version:resourceVersion,required:true,source:{kind:'local',path:'work.json'}},
   {id:'daily',kind:'plan',title:'每日核对',version:resourceVersion,required:true,source:{kind:'local',path:'plan.json'}},
   {id:'role',kind:'role',title:'核对岗',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},
   ...methodTest?[{id:'method',kind:'skill',title:'核对技能',version:resourceVersion,required:true,source:{kind:'local',path:'method/SKILL.md'}}]:[],
  ],namespace='example.plan-upgrade'
  const manifest={format:v5?'teloa.business-package/v5':'teloa.business-package/v2',id:'plan-upgrade',title:'每日核对',version,domain:scope,description:'升级期间继续原工作',
   ...(v5?{scope,identity:{namespace,name:'team'}}:{}),resources:v5?resources.map(item=>({...item,identity:{namespace,name:item.id}})):resources,
   relations:[{kind:'role-work',from:'role',to:'work'},{kind:'role-work',from:'role',to:'daily'},
    ...methodTest?[{kind:'role-skill',from:'role',to:'method'}]:[]],entrypoints:['work']}
  const files=[{path:'teloa.json',bytes:encode(manifest)},
   {path:'work.json',bytes:encode({format:'teloa.work-template/v1',id:'work',title:'核对方法',version:resourceVersion,domain:'general',description:'核对方法 '+resourceVersion,requirements:['资料'],output:'来源简报',
    skills:methodTest?[{id:'method',title:'核对技能',version:resourceVersion}]:[]})},
   {path:'plan.json',bytes:encode({format:'teloa.plan/v1',version:resourceVersion,title:'每日核对',workTemplate,dataScope:'当天资料',trigger})},
   {path:'role.json',bytes:encode({format:'teloa.role/v1',name:'核对岗',kind:'employee',duty:'核对资料',dataScope:'已授权资料',executionScope:'只读整理',runtimeConfig:{agentPresetId:'plan-operator'}})},
   ...methodTest?[{path:'method/SKILL.md',bytes:new TextEncoder().encode('---\nname: audit-method\ndescription: 核对技能\n---\n核对过程 '+resourceVersion)}]:[]]
  return (await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'每日核对'},manifestPath:'teloa.json',files,references:[]})).content
 }
 const first=await content('1.0.0'),candidate=await content('2.0.0'),load=await loads.create(owner,{requestId:randomUUID(),contentId:first.id,contentHash:first.hash,target:{kind:'new',spaceId:randomUUID(),name:'计划升级'}})
 const roleInstance=await new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>{throw Error('无外部员工')}},roles).instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(i=>i.kind==='role')!.instanceId})
 let lifecycle=new RoleLifecycleService(pool,identity)
 let role=roleInstance.role!,installationId:string|undefined
 let readRunSkill:Parameters<TaskRunService['prepare']>[2]
 if(methodTest){
  const root=await realpath(await mkdtemp(join(tmpdir(),'teloa-plan-method-')))
  methodTest.after(()=>rm(root,{recursive:true,force:true}))
  const files=new ManagedSkillFiles(join(root,'skills'),async directory=>{
   const text=await readFile(join(directory,'SKILL.md'),'utf8')
   return {name:'audit-method',description:'核对技能',modelInvocable:true,userInvocable:true,bodyHash:createHash('sha256').update(text.slice(text.indexOf('\n---\n')+5)).digest('hex')}
  },()=>{})
  const reader=new SkillInstallSource(market,loads),source={kind:'industry' as const,loadId:load.id,itemInstanceId:load.items.find(item=>item.kind==='skill')!.instanceId}
  const bundle=await reader.read(owner,source)
  const {installation}=await new SkillInstallationService(pool,identity,reader,files).install(owner,{requestId:randomUUID(),source,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})
  installationId=installation.id
  readRunSkill=async(_session,_role,_db,ids)=>{
   assert.deepEqual(ids,[installation.id])
   await files.verify(installation.id,bundle,installation.native)
   const document=await readFile(files.path(installation.id),'utf8'),body=document.slice(document.indexOf('\n---\n')+5)
   return [{name:installation.native.name,provider:'teloa-market',source:'custom',description:installation.native.description,
    content:body,sha256:installation.native.bodyHash,resourceBase:{kind:'directory',path:join(files.root,installation.id)},
    managed:{installationId:installation.id,bundleHash:installation.bundleHash,
     files:bundle.files.map(file=>({path:file.path,hash:file.hash,size:file.bytes.byteLength}))}}]
  }
  lifecycle=new RoleLifecycleService(pool,identity,undefined,undefined,undefined,{verify:async(db,actor,installation)=>{
   const fixed=new SkillInstallSource({get:(owner,input)=>market.getInTransaction(db,owner,input)},{get:(owner,input)=>loads.getInTransaction(db,owner,input)})
   await verifySkillAdoptionTarget(actor,installation,fixed,files)
  }})
  const {id,ownerId:_owner,state:_state,version,createdAt:_created,updatedAt:_updated,...fields}=role
  role=await roles.edit(owner,{roleId:id,expectedVersion:version,fields:{...fields,skills:['audit-method']}})
 }
 role=(await lifecycle.change(owner,{roleId:role.id,expectedVersion:role.version,action:'resume',reason:'资源已准备'})).role
 if(eventPlan){
  role=(await lifecycle.change(owner,{roleId:role.id,expectedVersion:role.version,action:'pause',reason:'设置长期委托'})).role
  const grant=await new RoleToolGrantService(pool,identity.now,async()=>{}).change(owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules:[{name:'read_reference',allowed:[{id:'plan-upgrade-note'}]}]})
  role=(await lifecycle.change(owner,{roleId:role.id,expectedVersion:grant.roleVersion,action:'resume',reason:'授权已配置'})).role
 }
 const industryPlans=new IndustryPlanService(pool,identity,new IndustryPlanSource(market,loads,new IndustryWorkSource(market,loads)),plans)
 const created=await industryPlans.create(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(i=>i.kind==='plan')!.instanceId,goal:'逐项核对当天资料',delivery:'带来源简报',trigger,roleId:role.id,expectedRoleVersion:role.version,notificationPolicy:'attention'})
 const groups=new CollaborationService(pool,identity),grants=new GroupAgentGrantService(pool,identity.now)
 const group=withReport?await groups.create(owner,{requestId:randomUUID(),expectedVersion:0,fields:{name:'核对汇报',scope:load.scope,announcement:'',rules:{historyVisibleToNewMembers:true,draftsVisibleInGroup:true,mentionAllAllowed:true},memberRoleIds:[role.id]}}):undefined
 let configured=created.plan
 if(group){
  await grants.change(owner,{requestId:randomUUID(),groupId:group.id,roleId:role.id,expectedGroupVersion:group.version,expectedRoleVersion:role.version,action:'save',resources:[],canPost:true,canAutoRun:true})
  configured=await plans.change(owner,{planId:configured.id,requestId:randomUUID(),expectedVersion:configured.version,expectedConfigVersion:configured.configVersion,action:'update',fields:{title:configured.title,goal:configured.goal,dataScope:configured.dataScope,delivery:configured.delivery,trigger,notificationPolicy:'attention',groupId:group.id}})
 }
 if(eventPlan){
  await new RoleDelegationService(pool,identity,ownerAuthority).change(owner,{requestId:randomUUID(),roleId:role.id,expectedRoleVersion:role.version,expectedVersion:null,action:'save',fields:{scope:load.scope,allowedTools:['read_reference'],knowledgeIds:[],memoryViewId:null,groupIds:[group!.id],safeRecovery:false}})
  configured=await plans.configureWorkConfirmed(owner,{requestId:randomUUID(),planId:configured.id,expectedVersion:configured.version,expectedConfigVersion:configured.configVersion,configuration:{completion:{kind:'manual'},triggers:[{kind:'local-event',eventKind:'group-message',sourceId:group!.id,coalesce:'latest'}],budget:{maxGoalRounds:32,maxTokens:2000,maxElapsedMs:600000,maxConcurrent:1,maxRetries:3,stagnationRounds:3,money:null},overlap:'forbid',missed:'coalesce',safeRecovery:false}})
 }
 const plan=await plans.changeConfirmed(owner,{planId:configured.id,requestId:randomUUID(),expectedVersion:configured.version,action:'enable'}),events=new WorkEventService(pool,{...identity,now:()=>now},undefined,market),occurrences=new PlanOccurrenceService(pool,{id:randomUUID},market,(db,owner,id)=>events.verifiedSourceInTransaction(db,owner,id))
 const upgrade={requestId:randomUUID(),loadId:load.id,candidateContentId:candidate.id,expectedMappingHash:load.mappingHash,choices:{resources:{work:'candidate' as const,daily:'candidate' as const},roles:{},relations:'candidate' as const,entrypoints:'candidate' as const,positioning:'candidate' as const}}
 const append=async()=>{
  const message=await groups.send(owner,{requestId:randomUUID(),groupId:group!.id,expectedVersion:group!.version,text:'请核对这一批资料。'}),db=await pool.connect()
  try{await db.query('begin');const event=await events.appendSource(db,{kind:'group-message',sourceId:group!.id,receiptId:message.id});await db.query('commit');return event}catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 const claim=async(planId=plan.id)=>{if(!eventPlan)return occurrences.claim(owner,{planId,now});await append();const queued=(await events.pending(owner))[0]!;assert.ok(queued);const occurrence=await events.claim(owner,{planId,definitionVersion:queued.definitionVersion,eventId:queued.event.id,controlGeneration:queued.controlGeneration});return {occurrence,dispatch:!!occurrence}}
 const prepare=async(planId=plan.id)=>{
  const claimed=await claim(planId);assert.equal(claimed.dispatch,true);const occurrence=claimed.occurrence!
  const dispatched=await occurrences.dispatchTask(owner,{claimId:occurrence.id,taskRequestId:occurrence.taskRequestId,now}),task=dispatched.task,sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,sessionId,ownerId:owner,status:'ready'})
  await new ObjectConversationService(pool,inspect,()=>now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:1,sessionId,expectedLinkVersion:0,action:'link'})
  const runs=new TaskRunService(pool,{...identity,now:()=>now},inspect,{allowedTools:[],industrySkills:resolveIndustryRunSkillBindings,planContext:async(db,actor,taskId)=>{const base=await occurrences.executionContext(db,actor,taskId),work=await industryPlans.executionContextInTransaction(db,actor,taskId);return base?{...base,...(work?{work}:{})}:undefined}})
  const command={requestId:occurrence.id,taskId:task.id,expectedTaskVersion:1,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1},run=await runs.prepare(owner,command,readRunSkill)
  return {runs,run,occurrence,task,command}
 }
 return {content,owner,market,loads,load,plans,plan,industryPlans,lifecycle,role,occurrences,upgrade,claim,prepare,groups,grants,group,events,append,installationId}
}

async function restoration(f:Awaited<ReturnType<typeof fixture>>,connection=pool){
 const actor={ownerId:f.owner,scopeIds:[f.load.scope]},history=new TeamConfigurationRevisionService(connection),roles=new RoleService(connection,identity),planner=new TeamPackageRestorationPlanner(f.loads,f.market),service=new TeamConfigurationRestoreService(connection,identity,roles,f.lifecycle,{authorize:async()=>({assertCurrent(){}})},undefined,undefined,undefined,undefined,undefined,undefined,planner)
 const restore=async(version:number)=>{const preview=await service.preview(actor,{scope:f.load.scope,version});assert.deepEqual(preview.blockers,[]);const request={requestId:randomUUID(),scope:f.load.scope,version,previewHash:preview.previewHash},receipt=await service.confirm(actor,request);return {preview,receipt,request}}
 const enable=async()=>{const p=await f.plans.get(f.owner,{planId:f.plan.id});return f.plans.activateRestoredConfirmed(f.owner,{requestId:randomUUID(),planId:p.id,expectedVersion:p.version,restorationRequestId:p.configurationRestoration!.retirement.requestId})}
 return {actor,history,service,restore,enable,current:()=>history.current(actor,{scope:f.load.scope})}
}

test('v5 整包升级保留实际工作模板，重复发布可重新选择，历史计划沿混合版本派发',async()=>{
 const f=await fixture(false,false,true),r=await restoration(f),first=await r.current()
 const broken=await f.content('2.1.0','2.1.0','missing-work')
 const keep={...f.upgrade.choices,resources:{work:'keep' as const,daily:'candidate' as const}}
 await assert.rejects(f.loads.upgrade(f.owner,{...f.upgrade,candidateContentId:broken.id,choices:keep}),{
  code:'teloa/conflict',details:{reason:'industry-upgrade-definition-dependency',resourceId:'daily',dependencyId:'missing-work'},
 })
 assert.deepEqual(await r.current(),first)

 const request={...f.upgrade,choices:keep}
 const {successor}=await f.loads.upgrade(f.owner,request)
 const work=successor.items.find(item=>item.kind==='work-template')!,daily=successor.items.find(item=>item.kind==='plan')!
 assert.deepEqual(work.definitionSource,{contentId:f.load.contentId,contentHash:f.load.contentHash})
 assert.equal(work.version,'1.0.0')
 assert.deepEqual((await f.loads.upgrade(f.owner,request)).successor,successor)
 const taskService=new IndustryTaskService(pool,identity,new IndustryWorkSource(f.market,f.loads),new TaskService(pool,identity))
 const task=await taskService.create(f.owner,{requestId:randomUUID(),loadId:successor.id,itemInstanceId:work.instanceId,
  goal:'按保留方法核对资料',inputs:['原记录'],assignee:{roleId:f.role.id,expectedVersion:f.role.version}})
 assert.equal(task.source.method,'核对方法 1.0.0')
 assert.equal(task.source.contentId,f.load.contentId)

 const host=createIndustryPlansHandler(f.owner,async()=>f.industryPlans),api=createIndustryPlanApi(host,undefined,readSavedPlan)
 const preview=await api.preview(successor.id,daily.instanceId)
 assert.equal(preview.planVersion,'2.0.0')
 assert.equal(preview.contentId,successor.contentId)
 assert.equal(preview.work.contentId,f.load.contentId)
 const created=await api.create({requestId:randomUUID(),loadId:successor.id,itemInstanceId:daily.instanceId,goal:'持续核对',
  delivery:'带来源简报',trigger,roleId:f.role.id,expectedRoleVersion:f.role.version,notificationPolicy:'attention'})
 const mixed=(await r.current()).revision!
 assert.deepEqual(mixed.snapshot.packages[0]?.items.find(item=>item.kind==='work-template')?.definitionSource,work.definitionSource)

 const repeated=await f.content('3.0.0','2.0.0')
 const {successor:latest}=await f.loads.upgrade(f.owner,{...f.upgrade,requestId:randomUUID(),loadId:successor.id,
  expectedMappingHash:successor.mappingHash,candidateContentId:repeated.id,choices:{...keep,resources:{work:'candidate'}}})
 const newPreview=await api.preview(latest.id,latest.items.find(item=>item.kind==='plan')!.instanceId)
 assert.equal(newPreview.work.method,'核对方法 2.0.0')
 assert.equal(newPreview.work.contentId,repeated.id)

 const {receipt}=await r.restore(mixed.version)
 const restored=receipt.result.snapshot.packages[0]!
 const currentPlan=await f.plans.get(f.owner,{planId:created.plan.id})
 await f.plans.activateRestoredConfirmed(f.owner,{requestId:randomUUID(),planId:currentPlan.id,expectedVersion:currentPlan.version,
  restorationRequestId:currentPlan.configurationRestoration!.retirement.requestId})
 const listed=await api.list(restored.loadId)
 assert.equal(listed.find(row=>row.planId===created.plan.id)?.work.method,'核对方法 1.0.0')
 const {run}=await f.prepare(created.plan.id)
 assert.match(run.inputText,/核对方法 1\.0\.0/)
 assert.equal((await taskService.source(f.owner,{taskId:task.task.id}))?.method,'核对方法 1.0.0')
})

test('v5 工作模板和技能按实际版本检查组合，保留的任务只解析原安装',async t=>{
 const f=await fixture(false,false,true,t)
 const {loadId,candidateContentId,expectedMappingHash}=f.upgrade
 const comparison=await f.loads.previewUpgrade(f.owner,{loadId,candidateContentId,expectedMappingHash})
 assert.deepEqual(comparison.resources.find(row=>row.id==='method'),{
  id:'method',title:'核对技能',baseline:'1.0.0',current:'1.0.0',candidate:'2.0.0',change:'package-only',
 })
 const choices={...f.upgrade.choices,resources:{...f.upgrade.choices.resources,method:'keep' as const}}
 await assert.rejects(f.loads.upgrade(f.owner,{...f.upgrade,comparisonDigest:comparison.digest,choices}),{
  code:'teloa/conflict',details:{reason:'industry-upgrade-definition-dependency',resourceId:'work',dependencyId:'method'},
 })
 const keeping={...f.upgrade,requestId:randomUUID(),comparisonDigest:comparison.digest,choices:{...choices,resources:{...choices.resources,work:'keep' as const}}}
 let digest:string|undefined
 await assert.rejects(f.loads.upgrade(f.owner,keeping),(error:unknown)=>{
  assert.ok(error instanceof WorkError)
  assert.equal(error.details?.reason,'industry-skill-adoption-review')
  digest=readIndustrySkillUpgradePreview(error.details?.skillAdoptions).digest
  return true
 })
 const {successor}=await f.loads.upgrade(f.owner,{...keeping,requestId:randomUUID(),skillAdoptionDigest:digest})
 const taskService=new IndustryTaskService(pool,identity,new IndustryWorkSource(f.market,f.loads),new TaskService(pool,identity))
 const {task,source}=await taskService.create(f.owner,{requestId:randomUUID(),loadId:successor.id,
  itemInstanceId:successor.items.find(item=>item.kind==='work-template')!.instanceId,goal:'复核记录',inputs:['记录一'],
  assignee:{roleId:f.role.id,expectedVersion:f.role.version}})
 assert.equal(source.skills[0]?.version,'1.0.0')
 const db=await pool.connect()
 try{
  assert.deepEqual(await resolveIndustryRunSkillBindings(db,f.owner,task.id,f.role.id),{installationIds:[f.installationId]})
 }finally{db.release()}
})

test('同批派生包内任务和自动化，实际派工固定新版，恢复原版保留已生成工作',async t=>{
 const f=await fixture(false,false,true,t),r=await restoration(f),before=(await r.current()).revision!
 const item=(load:typeof f.load,id:string)=>load.items.find(row=>row.localId===id)!
 const directory=await f.loads.connectorCandidates(f.owner,{loadId:f.load.id})
 const work=directory.items.find(row=>row.localId==='work')!.workflowTemplate!
 const daily=directory.items.find(row=>row.localId==='daily')!.workflowTemplate!
 assert.ok(work.definition.format==='teloa.work-template/v1'&&daily.definition.format==='teloa.plan/v1')
 const editedWork={...work.definition,description:'逐笔比对原始凭证',output:'附凭证差异的简报'}
 const editedPlan={...daily.definition,dataScope:'只处理本日凭证',trigger:{...daily.definition.trigger,time:'10:00'}}
 const changes:IndustryConnectorSelection[]=[
  {localId:'work',entryId:null,workflowEdit:{...work,definition:editedWork}},
  {localId:'daily',entryId:null,workflowEdit:{...daily,definition:editedPlan}},
 ]
 const selection={loadId:f.load.id,expectedMappingHash:f.load.mappingHash,changes}
 const count=async()=>Number((await pool.query('select count(*) n from teloa_market_contents where owner_id=$1',[f.owner])).rows[0].n)
 const originalCount=await count()
 await assert.rejects(f.loads.previewConnectorAdoption(f.owner,{...selection,changes:[
  {localId:'daily',entryId:null,workflowEdit:{...daily,definition:{...editedPlan,workTemplate:'missing-work'}}},
 ]}),{code:'teloa/conflict',details:{reason:'industry-upgrade-definition-dependency',resourceId:'daily',dependencyId:'missing-work'}})
 await assert.rejects(f.loads.previewConnectorAdoption(f.owner,{...selection,changes:[
  {localId:'work',entryId:null,workflowEdit:{...work,fileHash:'0'.repeat(64),definition:editedWork}},
 ]}),{code:'teloa/version-conflict'})
 await assert.rejects(f.loads.previewConnectorAdoption(f.owner,{...selection,changes:[
  {localId:'work',entryId:null,workflowEdit:{...work,definition:{...editedWork,skills:[{...editedWork.skills[0]!,version:'9.0.0'}]}}},
 ]}),{code:'teloa/conflict',details:{reason:'industry-upgrade-definition-dependency',resourceId:'work',dependencyId:'method'}})
 const preview=await f.loads.previewConnectorAdoption(f.owner,selection)
 assert.equal(preview.plansToPause,1)
 assert.deepEqual(preview.items.find(row=>row.localId==='daily')?.workflow?.before,daily.definition)
 assert.equal(preview.items.find(row=>row.localId==='work')?.workflow?.after.title,editedWork.title)
 assert.equal(await count(),originalCount)
 assert.equal((await r.current()).revision?.hash,before.hash)
 const command={requestId:randomUUID(),loadId:f.load.id,expectedMappingHash:f.load.mappingHash,candidateContentId:f.load.contentId,
  choices:industryConnectorAdoptionChoices(changes),connectorAdoption:{changes,previewHash:preview.previewHash}}
 const {successor}=await f.loads.upgrade(f.owner,command)
 assert.equal((await f.loads.upgrade(f.owner,command)).successor.id,successor.id)
 assert.equal(await count(),originalCount+2)
 assert.equal(successor.contentId,f.load.contentId);assert.equal(successor.templateVersion,f.load.templateVersion)
 const comparison=await f.loads.previewUpgrade(f.owner,{loadId:successor.id,candidateContentId:f.upgrade.candidateContentId,expectedMappingHash:successor.mappingHash})
 for(const id of ['work','daily']){
  const row=comparison.resources.find(row=>row.id===id)!
  assert.deepEqual([row.baseline,row.current,row.candidate,row.change],['1.0.0',item(successor,id).version,'2.0.0','conflict'])
 }
 const retirement=(await f.plans.get(f.owner,{planId:f.plan.id})).triggerRetirement
 assert.equal(retirement?.successorLoadId,successor.id)
 await assert.rejects(f.claim(),{code:'teloa/conflict',details:{reason:'plan-triggers-retired',retirement}})
 const taskService=new IndustryTaskService(pool,identity,new IndustryWorkSource(f.market,f.loads),new TaskService(pool,identity))
 const taskInput={requestId:randomUUID(),loadId:successor.id,itemInstanceId:item(successor,'work').instanceId,goal:'核对资料',
  inputs:['原始凭证'],assignee:{roleId:f.role.id,expectedVersion:f.role.version}}
 await assert.rejects(taskService.create(f.owner,{...taskInput,loadId:f.load.id,itemInstanceId:item(f.load,'work').instanceId}),{code:'teloa/conflict'})
 const task=await taskService.create(f.owner,taskInput)
 assert.equal(task.source.method,editedWork.description);assert.equal(task.source.output,editedWork.output)
 const planInput={requestId:randomUUID(),loadId:successor.id,itemInstanceId:item(successor,'daily').instanceId,
  goal:'核对凭证',delivery:'简报',trigger:editedPlan.trigger,roleId:f.role.id,expectedRoleVersion:f.role.version,notificationPolicy:'attention' as const}
 const planApi=createIndustryPlanApi(createIndustryPlansHandler(f.owner,async()=>f.industryPlans),undefined,readSavedPlan)
 await assert.rejects(f.industryPlans.create(f.owner,{...planInput,loadId:f.load.id,itemInstanceId:item(f.load,'daily').instanceId}),{code:'teloa/conflict'})
 const selected=await planApi.preview(successor.id,item(successor,'daily').instanceId)
 assert.deepEqual(selected.trigger,editedPlan.trigger);assert.equal(selected.work.method,editedWork.description)
 const created=await planApi.create(planInput)
 assert.equal(created.plan.state,'paused')
 assert.equal(created.plan.dataScope,editedPlan.dataScope)
 const enabled=await f.plans.changeConfirmed(f.owner,{planId:created.plan.id,requestId:randomUUID(),expectedVersion:created.plan.version,action:'enable'})
 const {run}=await f.prepare(enabled.id)
 assert.equal(JSON.parse(run.inputText!).planContext.work.method,editedWork.description)
 assert.deepEqual(run.skills.filter(skill=>skill.managed).map(skill=>skill.managed!.installationId),[f.installationId])
 const originalChoices=changes.map(({localId})=>({localId,entryId:null}))
 const rollback=await f.loads.previewConnectorAdoption(f.owner,{loadId:successor.id,expectedMappingHash:successor.mappingHash,changes:originalChoices})
 const reverted=(await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:successor.id,expectedMappingHash:successor.mappingHash,
  candidateContentId:successor.contentId,choices:industryConnectorAdoptionChoices(originalChoices),
  connectorAdoption:{changes:originalChoices,previewHash:rollback.previewHash}})).successor
 assert.equal((await planApi.preview(reverted.id,item(reverted,'daily').instanceId)).work.method,'核对方法 1.0.0')
 assert.deepEqual(await taskService.create(f.owner,taskInput),task)
 assert.deepEqual(await f.industryPlans.source(f.owner,{planId:created.plan.id}),created.source)
 assert.equal((await f.loads.get(f.owner,{loadId:successor.id})).status,'superseded')
})

test('已安装任务和自动化按稳定身份换版，发布编号不同仍可创建和启用计划',async()=>{
 const f=await fixture(false,false,true),version='3.0.0',title='独立任务和自动化发行'
 const resources=[
  {id:'publisher-work',kind:'work-template',title:'发布版核对方法',name:'work',definition:{
   format:'teloa.work-template/v1',id:'publisher-work',version,title:'发布版核对方法',domain:'general',
   description:'采用发行版方法',requirements:['新资料'],output:'新简报',skills:[],
  }},
  {id:'publisher-daily',kind:'plan',title:'发布版核对计划',name:'daily',definition:{
   format:'teloa.plan/v1',version,title:'发布版核对计划',workTemplate:'publisher-work',dataScope:'当天资料',trigger,
  }},
 ]
 const manifest={format:'teloa.business-package/v5',id:'workflow-release',identity:{namespace:'example.plan-upgrade',name:'workflow-release'},
  title,description:title,version,domain:'audit',scope:'publisher',relations:[],entrypoints:[],
  resources:resources.map(row=>({id:row.id,kind:row.kind,title:row.title,identity:{namespace:'example.plan-upgrade',name:row.name},
   version,required:true,source:{kind:'local',path:row.id+'.json'}}))}
 const {content}=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),
  source:{kind:'upload',name:title},manifestPath:'teloa.json',references:[],files:[
   {path:'teloa.json',bytes:encode(manifest)},...resources.map(row=>({path:row.id+'.json',bytes:encode(row.definition)})),
  ]})
 const library=new MarketLibraryService(pool,f.market,identity)
 const entries=(await library.install(f.owner,{requestId:randomUUID(),contentId:content.id,
  contentHash:content.hash,resourceIds:resources.map(row=>row.id)})).resources
 const changes=resources.map(row=>({localId:row.name,entryId:entries.find(entry=>entry.localId===row.id)!.entry.id}))
 const selection={loadId:f.load.id,expectedMappingHash:f.load.mappingHash,changes}
 const preview=await f.loads.previewConnectorAdoption(f.owner,selection)
 const {successor}=await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:f.load.id,expectedMappingHash:f.load.mappingHash,
  candidateContentId:f.load.contentId,choices:industryConnectorAdoptionChoices(changes),
  connectorAdoption:{changes,previewHash:preview.previewHash}})
 const daily=successor.items.find(row=>row.localId==='daily')!
 const api=createIndustryPlanApi(createIndustryPlansHandler(f.owner,async()=>f.industryPlans),undefined,readSavedPlan)
 const proposed=await api.preview(successor.id,daily.instanceId)
 assert.equal(proposed.resourceId,'publisher-daily');assert.equal(proposed.work.templateId,'publisher-work')
 assert.equal(proposed.work.itemLocalId,'work')
 const created=await api.create({requestId:randomUUID(),loadId:successor.id,itemInstanceId:daily.instanceId,
  goal:'按发行版计划核对',delivery:'新简报',trigger,notificationPolicy:'attention',roleId:f.role.id,expectedRoleVersion:f.role.version})
 assert.deepEqual(await f.industryPlans.source(f.owner,{planId:created.plan.id}),created.source)
 const plan=await f.plans.changeConfirmed(f.owner,{planId:created.plan.id,requestId:randomUUID(),expectedVersion:created.plan.version,action:'enable'})
 const {run}=await f.prepare(plan.id)
 assert.equal(JSON.parse(run.inputText!).planContext.work.method,'采用发行版方法')
})

test('跨包恢复映射同一计划，原来源保留且新任务通过恢复后的采用派发',async()=>{
 const f=await fixture(),r=await restoration(f),target=(await r.current()).revision!,source=await f.industryPlans.source(f.owner,{planId:f.plan.id})
 await f.loads.upgrade(f.owner,f.upgrade);const {preview,receipt,request}=await r.restore(target.version),currentLoad=receipt.result.snapshot.packages[0]!.loadId
 assert.equal(preview.comparison.differences.some(d=>d.layer==='automation-definitions'),false,'布局切换本身也必须准备自动化采用')
 assert.deepEqual(preview.automationConfiguration!.plans.map(p=>p.planId),[f.plan.id]);const {automationConfiguration:_,...missing}=preview;assert.throws(()=>readTeamConfigurationRestorePreview(missing))
 const pending=await f.plans.get(f.owner,{planId:f.plan.id});assert.equal(pending.configurationRestoration!.configuration!.packageSource!.loadId,currentLoad);assert.equal(pending.version,f.plan.version)
 const enabled=await r.enable();assert.equal(enabled.id,f.plan.id);assert.equal(enabled.state,'active');assert.equal((await r.current()).revision!.version,receipt.result.version)
 assert.deepEqual(await f.industryPlans.source(f.owner,{planId:f.plan.id}),source);const host=createIndustryPlansHandler(f.owner,async()=>f.industryPlans),api=createIndustryPlanApi(host,undefined,readSavedPlan),items=await api.list(currentLoad);assert.equal(items.length,1);assert.deepEqual(items[0],{...source,selection:{loadId:currentLoad,itemInstanceId:pending.configurationRestoration!.configuration!.packageSource!.itemInstanceId}})
 const work=await f.prepare();assert.equal(JSON.parse(work.run.inputText!).planContext.work.sourceDigest,receipt.result.snapshot.format==='teloa.team-configuration/v7'?receipt.result.snapshot.plans[0]!.packageSource!.snapshotDigest:assert.fail())
 await work.runs.claim(f.owner,{runId:work.run.id});assert.equal((await work.runs.get(f.owner,{runId:work.run.id})).inputText,work.run.inputText)
 assert.deepEqual(await r.service.confirm(r.actor,request),receipt,'旧确认只返回原结果，不改写在途任务')
})

test('连续升级恢复沿用计划采用链，升级停发与卸载暂停均定位当前包而非原包',async()=>{
 const f=await fixture(),r=await restoration(f),target=(await r.current()).revision!,source=await f.industryPlans.source(f.owner,{planId:f.plan.id})
 await f.loads.upgrade(f.owner,f.upgrade);const first=await r.restore(target.version);await r.enable()
 const firstLoad=await f.loads.get(f.owner,{loadId:first.receipt.result.snapshot.packages[0]!.loadId})
 await f.loads.upgrade(f.owner,{...f.upgrade,requestId:randomUUID(),loadId:firstLoad.id,expectedMappingHash:firstLoad.mappingHash,candidateContentId:(await f.content('3.0.0')).id})
 assert.equal((await f.plans.get(f.owner,{planId:f.plan.id})).triggerRetirement!.loadId,firstLoad.id)
 const second=await r.restore(first.receipt.result.version);await r.enable();const secondLoad=await f.loads.get(f.owner,{loadId:second.receipt.result.snapshot.packages[0]!.loadId})
 assert.notEqual(secondLoad.id,firstLoad.id);assert.equal(secondLoad.restoration!.loadId,firstLoad.id);assert.deepEqual(await f.industryPlans.source(f.owner,{planId:f.plan.id}),source)
 await f.loads.unload(f.owner,{requestId:randomUUID(),loadId:secondLoad.id,expectedMappingHash:secondLoad.mappingHash})
 assert.equal((await f.plans.get(f.owner,{planId:f.plan.id})).state,'paused');assert.deepEqual(await r.history.get(r.actor,{scope:f.load.scope,version:target.version}),target)
})

test('恢复未启用的计划可再次升级，当前失效采用不能借旧恢复请求启用',async()=>{
 const f=await fixture(),r=await restoration(f),target=(await r.current()).revision!
 await f.loads.upgrade(f.owner,f.upgrade);const first=await r.restore(target.version),load=await f.loads.get(f.owner,{loadId:first.receipt.result.snapshot.packages[0]!.loadId})
 await f.loads.upgrade(f.owner,{...f.upgrade,requestId:randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash,candidateContentId:(await f.content('3.0.0')).id})
 await assert.rejects(r.enable(),{code:'teloa/conflict'});await r.restore(first.receipt.result.version);await r.enable()
})

test('当前采用损坏或指向不同发行版拒绝启用，固定历史仍可读取',async()=>{
 const f=await fixture(),r=await restoration(f),target=(await r.current()).revision!,upgraded=await f.loads.upgrade(f.owner,f.upgrade)
 await r.restore(target.version);const row=(await pool.query('select * from teloa_plans where id=$1',[f.plan.id])).rows[0],selected=row.industry_selection
 await pool.query('update teloa_plans set industry_selection=$2 where id=$1',[row.id,JSON.stringify(storedPlanIndustrySelection(row,{snapshotDigest:selected.snapshotDigest,loadId:upgraded.successor.id,itemInstanceId:upgraded.successor.items.find(i=>i.kind==='plan')!.instanceId}))])
 await assert.rejects(r.enable(),{code:'teloa/storage-corrupt'});assert.deepEqual(await r.history.get(r.actor,{scope:f.load.scope,version:target.version}),target)
 await pool.query("update teloa_plans set industry_selection=jsonb_set(industry_selection,'{digest}',to_jsonb($2::text)) where id=$1",[row.id,'0'.repeat(64)])
 await assert.rejects(f.plans.get(f.owner,{planId:row.id}),{code:'teloa/storage-corrupt'})
})

test('跨包恢复保留原固定运行，原任务结束前不启用新的计划配置',async()=>{
 const f=await fixture(),r=await restoration(f),target=(await r.current()).revision!,work=await f.prepare()
 await f.loads.upgrade(f.owner,f.upgrade);await r.restore(target.version)
 assert.equal((await work.runs.get(f.owner,{runId:work.run.id})).inputText,work.run.inputText);await work.runs.claim(f.owner,{runId:work.run.id})
 await assert.rejects(r.enable(),{code:'teloa/conflict'});await assert.rejects(f.claim(),{code:'teloa/conflict'})
})

test('再次切换采用前等待尚未固定配置的领取，阻塞恢复不改变当前组合',async()=>{
 const f=await fixture(),r=await restoration(f),target=(await r.current()).revision!
 await f.loads.upgrade(f.owner,f.upgrade);await r.restore(target.version);await r.enable();const claim=await f.claim();assert.ok(claim.occurrence)
 const before=await r.current(),preview=await r.service.preview(r.actor,{scope:f.load.scope,version:target.version})
 assert.ok(preview.blockers.some(b=>b.code==='package-unavailable'));await assert.rejects(r.service.confirm(r.actor,{requestId:randomUUID(),scope:f.load.scope,version:target.version,previewHash:preview.previewHash}),{code:'teloa/conflict'});assert.deepEqual(await r.current(),before)
})

test('跨包恢复写入计划采用后失败撤销布局、采用、修订及回执',async()=>{
 const f=await fixture(),r=await restoration(f),target=(await r.current()).revision!;await f.loads.upgrade(f.owner,f.upgrade)
 const before=await r.current(),plan=await f.plans.get(f.owner,{planId:f.plan.id}),loads=(await pool.query('select id,status from teloa_industry_loads where owner_id=$1 order by id',[f.owner])).rows;let reached=false
 const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,key){if(key==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(client.query,client,args);if(String(args[0]).startsWith('update teloa_plans set trigger_retirement=')){reached=true;throw Error('injected plan selection failure')}return result};const value=Reflect.get(client,key);return typeof value==='function'?value.bind(client):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 await assert.rejects((await restoration(f,wrapped)).restore(target.version),/injected plan selection failure/);assert.equal(reached,true);assert.deepEqual(await r.current(),before);assert.deepEqual(await f.plans.get(f.owner,{planId:f.plan.id}),plan);assert.deepEqual((await pool.query('select id,status from teloa_industry_loads where owner_id=$1 order by id',[f.owner])).rows,loads)
})

for(const state of ['prepared','submitting','accepted','active'] as const)test('真实计划升级保留 '+state+' 的固定运行，关闭后续触发而不改变配置版本',async()=>{
 const f=await fixture(),work=await f.prepare()
 if(state!=='prepared')await work.runs.claim(f.owner,{runId:work.run.id})
 if(state==='accepted'||state==='active')await work.runs.record(f.owner,{runId:work.run.id,sessionId:work.run.sessionId,nativeRequestId:work.run.nativeRequestId,evidence:state==='accepted'?{state}:{state,turn:0,messageSeq:1}})
 const before=await work.runs.get(f.owner,{runId:work.run.id}),upgraded=await f.loads.upgrade(f.owner,f.upgrade),plan=await f.plans.get(f.owner,{planId:f.plan.id})
 assert.equal(plan.version,f.plan.version);assert.equal(plan.configVersion,f.plan.configVersion);assert.equal(plan.state,'active')
 assert.deepEqual(plan.triggerRetirement,{reason:'package-upgrade',loadId:f.load.id,successorLoadId:upgraded.successor.id,requestId:f.upgrade.requestId,at:identity.now(),planVersion:f.plan.version,configVersion:f.plan.configVersion})
 assert.deepEqual(readSavedPlan(plan),plan)
 const after=await work.runs.get(f.owner,{runId:work.run.id});assert.equal(after.state,state);assert.equal(after.inputText,before.inputText)
 const claimed=await work.runs.claim(f.owner,{runId:work.run.id});assert.equal(claimed.dispatch,state==='prepared');assert.equal(claimed.run.inputText,before.inputText)
 if(state!=='active')await work.runs.record(f.owner,{runId:work.run.id,sessionId:work.run.sessionId,nativeRequestId:work.run.nativeRequestId,evidence:{state:'active',turn:0,messageSeq:1}})
 assert.equal((await work.runs.executionScope(f.owner,{runId:work.run.id})).taskId,work.task.id)
 assert.equal(JSON.parse(before.inputText).planContext.work.method,'核对方法 1.0.0')
 assert.equal((await f.occurrences.pendingExecutions(f.owner,{limit:10})).items[0]?.job.taskId,work.task.id)
 const overview=await f.occurrences.overview(f.owner,{planId:f.plan.id});assert.equal(overview.nextAt,null);assert.equal(overview.triggerRetirement?.requestId,f.upgrade.requestId)
 assert.deepEqual(readPlanScheduleSummary({available:true,overview,health:null},f.plan.id).overview,overview)
 await assert.rejects(f.occurrences.claim(f.owner,{planId:f.plan.id,now:'2030-01-04T02:00:00.000Z'}),{code:'teloa/conflict'})
 await assert.rejects(f.occurrences.trigger(f.owner,{planId:f.plan.id,requestId:randomUUID(),expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,now}),{code:'teloa/conflict'})
 assert.deepEqual(await f.loads.upgrade(f.owner,f.upgrade),upgraded)
 const next=await f.industryPlans.create(f.owner,{requestId:randomUUID(),loadId:upgraded.successor.id,itemInstanceId:upgraded.successor.items.find(i=>i.kind==='plan')!.instanceId,goal:'新版本核对',delivery:'新简报',trigger,roleId:f.role.id,expectedRoleVersion:f.role.version,notificationPolicy:'attention'})
 assert.equal(next.plan.state,'paused');assert.equal(next.plan.triggerRetirement,undefined);assert.equal(next.source.work.method,'核对方法 2.0.0')
})

test('领取尚无任务、任务尚无固定运行均阻止升级，原领取可以继续完成准备',async()=>{
 for(const dispatched of [false,true]){
  const f=await fixture(),claimed=await f.claim(),occurrence=claimed.occurrence!
  if(dispatched)await f.occurrences.dispatchTask(f.owner,{claimId:occurrence.id,taskRequestId:occurrence.taskRequestId,now})
  await assert.rejects(f.loads.upgrade(f.owner,f.upgrade),error=>{assert.deepEqual((error as {details:unknown}).details,{blockers:[{kind:'plan-occurrence',id:occurrence.id}]});return true})
  assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active');assert.equal((await f.plans.get(f.owner,{planId:f.plan.id})).triggerRetirement,undefined)
  assert.equal((await pool.query('select count(*)::int n from teloa_industry_load_upgrade_requests where owner_id=$1',[f.owner])).rows[0].n,0)
 }
})

test('旧计划停发后仍可明确暂停和归档，但不能重新启用或改写固定配置',async()=>{
 const f=await fixture();await f.loads.upgrade(f.owner,f.upgrade)
 const paused=await f.plans.change(f.owner,{planId:f.plan.id,requestId:randomUUID(),expectedVersion:f.plan.version,action:'pause'})
 assert.ok(paused.triggerRetirement);assert.deepEqual(readSavedPlan(paused),paused)
 await assert.rejects(f.plans.change(f.owner,{planId:f.plan.id,requestId:randomUUID(),expectedVersion:paused.version,action:'enable'}),{code:'teloa/conflict'})
 await assert.rejects(f.plans.change(f.owner,{planId:f.plan.id,requestId:randomUUID(),expectedVersion:paused.version,expectedConfigVersion:paused.configVersion,action:'update',fields:{title:'另一目标',goal:paused.goal,dataScope:paused.dataScope,delivery:paused.delivery,trigger,notificationPolicy:'attention'}}),{code:'teloa/conflict'})
 const archived=await f.plans.change(f.owner,{planId:f.plan.id,requestId:randomUUID(),expectedVersion:paused.version,action:'archive',note:'保留原工作历史'})
 assert.equal(archived.state,'archived');assert.ok(archived.triggerRetirement)
})

test('旧计划的恢复日程与补跑预览不能越过升级停止新触发',async()=>{
 const f=await fixture();await f.loads.upgrade(f.owner,f.upgrade)
 await assert.rejects(f.occurrences.recover(f.owner,{planId:f.plan.id,now}),{code:'teloa/conflict'})
 const catchup=new PlanCatchupService(pool,identity,f.occurrences,ownerAuthority)
 await assert.rejects(catchup.preview(f.owner,{planId:f.plan.id,kind:'schedule',fromAt:'2030-01-01T00:00:00.000Z',throughAt:identity.now(),limit:1,limits:{maxTokens:1000,maxGoalRounds:2,maxElapsedMs:60000,maxConcurrent:1}}),{code:'teloa/conflict'})
 assert.equal((await pool.query('select count(*)::int n from teloa_plan_catchup_batches where owner_id=$1',[f.owner])).rows[0].n,0)
})

test('缺少完整运行快照仍等待，任务原请求被改写则明确报来源损坏',async()=>{
 for(const corrupt of [false,true]){
  const f=await fixture(),work=await f.prepare()
  if(corrupt)await pool.query("update teloa_tasks set request_spec=request_spec||'{\"unexpected\":true}'::jsonb where id=$1",[work.task.id])
  else {const input=JSON.parse(work.run.inputText);delete input.schema;delete input.lineage;input.role={id:f.role.id,version:f.role.version,name:f.role.name,duty:f.role.duty,dataScope:f.role.dataScope,executionScope:f.role.executionScope,runtimeConfig:f.role.runtimeConfig};await pool.query('update teloa_task_runs set input_text=$2 where id=$1',[work.run.id,JSON.stringify(input)])}
  await assert.rejects(f.loads.upgrade(f.owner,f.upgrade),{code:corrupt?'teloa/storage-corrupt':'teloa/conflict'})
  assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active');assert.equal((await f.plans.get(f.owner,{planId:f.plan.id})).triggerRetirement,undefined)
 }
})

test('计划停发不保留被撤销的员工执行权',async()=>{
 const f=await fixture(),work=await f.prepare();await f.loads.upgrade(f.owner,f.upgrade)
 await f.lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'pause',reason:'撤销后续执行'})
 await assert.rejects(work.runs.claim(f.owner,{runId:work.run.id}))
 assert.equal((await work.runs.get(f.owner,{runId:work.run.id})).inputText,work.run.inputText)
})

test('升级不撤销原群汇报，原任务可完成并向原群交付一次',async()=>{
 const f=await fixture(true),work=await f.prepare();assert.equal(work.occurrence.reportGroup?.groupId,f.group!.id)
 await f.loads.upgrade(f.owner,f.upgrade);await work.runs.claim(f.owner,{runId:work.run.id})
 const ended=await work.runs.record(f.owner,{runId:work.run.id,sessionId:work.run.sessionId,nativeRequestId:work.run.nativeRequestId,evidence:{state:'ended',turn:1,messageSeq:2,endSeq:3,reason:'completed'}})
 const messages=new GroupRunMessageService(pool,identity),publisher=createTaskRunGroupPublisher({post:input=>messages.post(f.owner,input),failure:(run,code)=>messages.failure(f.owner,{runId:run.id,nativeRequestId:run.nativeRequestId,code}),report:()=>{}})
 await publisher(ended,'原版核对已完成。');await publisher(ended,'原版核对已完成。')
 const posted=await f.groups.messages(f.owner,{groupId:f.group!.id});assert.equal(posted.length,1);const message=posted[0]!;assert.ok('taskId' in message);assert.equal(message.taskId,work.task.id)
})

test('升级后明确暂停旧计划或撤销群许可仍阻止原汇报执行',async()=>{
 for(const revoke of ['pause','grant']){
  const f=await fixture(true),work=await f.prepare();await f.loads.upgrade(f.owner,f.upgrade)
  if(revoke==='pause')await f.plans.change(f.owner,{planId:f.plan.id,requestId:randomUUID(),expectedVersion:f.plan.version,action:'pause'})
  else await f.grants.change(f.owner,{requestId:randomUUID(),groupId:f.group!.id,roleId:f.role.id,expectedGroupVersion:f.group!.version,expectedRoleVersion:f.role.version,action:'revoke',resources:[],canPost:false,canAutoRun:false})
  await assert.rejects(work.runs.claim(f.owner,{runId:work.run.id}))
  assert.equal((await f.groups.messages(f.owner,{groupId:f.group!.id})).length,0)
 }
})

test('事件计划升级保留原事件与控制世代，已有队列和后来新事件均不产生新任务',async()=>{
 const f=await fixture(true,true),work=await f.prepare(),queued=await f.append();assert.equal((await f.events.pending(f.owner)).length,1)
 const controls=await pool.query('select * from teloa_work_controls where owner_id=$1 order by id',[f.owner])
 await f.loads.upgrade(f.owner,f.upgrade);assert.deepEqual(await f.events.pending(f.owner),[])
 assert.deepEqual((await pool.query('select * from teloa_work_controls where owner_id=$1 order by id',[f.owner])).rows,controls.rows)
 const before=(await pool.query('select count(*)::int n from teloa_plan_work_events where owner_id=$1',[f.owner])).rows[0].n
 await f.append();assert.equal((await pool.query('select count(*)::int n from teloa_plan_work_events where owner_id=$1',[f.owner])).rows[0].n,before)
 await assert.rejects(f.events.claim(f.owner,{planId:f.plan.id,definitionVersion:f.plan.configVersion,eventId:queued.id,controlGeneration:1}),{code:'teloa/conflict'})
 assert.equal((await work.runs.claim(f.owner,{runId:work.run.id})).dispatch,true)
 assert.equal((await work.runs.get(f.owner,{runId:work.run.id})).inputText,work.run.inputText)
 assert.equal((await pool.query('select count(*)::int n from teloa_tasks where owner_id=$1',[f.owner])).rows[0].n,1)
})

test('停发记录绑定本人、计划及配置，损坏时不能作为可运行计划读取',async()=>{
 const f=await fixture();await f.loads.upgrade(f.owner,f.upgrade)
 const row=(await pool.query('select trigger_retirement from teloa_plans where id=$1',[f.plan.id])).rows[0]
 await pool.query("update teloa_plans set trigger_retirement=jsonb_set(trigger_retirement,'{requestId}',to_jsonb($2::text)) where id=$1",[f.plan.id,randomUUID()])
 await assert.rejects(f.plans.get(f.owner,{planId:f.plan.id}),{code:'teloa/storage-corrupt'})
 await pool.query('update teloa_plans set trigger_retirement=$2 where id=$1',[f.plan.id,JSON.stringify(row.trigger_retirement)])
 await assert.rejects(f.plans.get(randomUUID(),{planId:f.plan.id}),{code:'teloa/forbidden'})
})

function hookedPool(afterQuery:(sql:string)=>Promise<void>):Pool{
 return {query:pool.query.bind(pool),connect:async()=>{const db=await pool.connect();return {query:async(...args:Parameters<typeof db.query>)=>{const result=await (db.query as (...args:Parameters<typeof db.query>)=>ReturnType<typeof db.query>)(...args);if(typeof args[0]==='string')await afterQuery(args[0]);return result},release:db.release.bind(db)}}} as Pool
}
const signal=()=>{let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done});return {resolve,promise}}

test('停发写入后升级失败整笔回滚，丢失提交回包则恢复同一个继任加载',async()=>{
 const f=await fixture(),work=await f.prepare(),before=await f.plans.get(f.owner,{planId:f.plan.id})
 const failing=new IndustryLoadService(hookedPool(async sql=>{if(sql.startsWith('update teloa_plans set trigger_retirement='))throw Error('测试升级失败')}),identity,createIndustryLoadSource(f.market),f.plans)
 await assert.rejects(failing.upgrade(f.owner,f.upgrade),/测试升级失败/)
 assert.deepEqual(await f.plans.get(f.owner,{planId:f.plan.id}),before);assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active')
 assert.equal((await pool.query('select count(*)::int n from teloa_industry_loads where owner_id=$1',[f.owner])).rows[0].n,1)
 let lost=false
 const lossy=new IndustryLoadService(hookedPool(async sql=>{if(sql==='commit'&&!lost){lost=true;throw Error('测试提交回包丢失')}}),identity,createIndustryLoadSource(f.market),f.plans)
 await assert.rejects(lossy.upgrade(f.owner,f.upgrade),/测试提交回包丢失/)
 const recovered=await f.loads.upgrade(f.owner,f.upgrade);assert.equal((await f.plans.get(f.owner,{planId:f.plan.id})).triggerRetirement?.successorLoadId,recovered.successor.id)
 assert.equal((await pool.query('select count(*)::int n from teloa_industry_loads where owner_id=$1',[f.owner])).rows[0].n,2)
 assert.equal((await work.runs.claim(f.owner,{runId:work.run.id})).dispatch,true)
})

test('升级持有员工锁时新领取等待，提交后复核停止新触发而不产生任务',async()=>{
 const f=await fixture(),locked=signal(),release=signal(),name='plan-intake-'+f.owner
 const gated=new IndustryLoadService(hookedPool(async sql=>{if(sql.startsWith('with recursive predecessors')){locked.resolve();await release.promise}}),identity,createIndustryLoadSource(f.market),f.plans)
 const upgrade=gated.upgrade(f.owner,f.upgrade),claimPool=new Pool({connectionString:container.getConnectionUri(),application_name:name,max:1})
 try{
  await locked.promise
  const claim=new PlanOccurrenceService(claimPool,{id:randomUUID},f.market).claim(f.owner,{planId:f.plan.id,now}).then(()=>null,error=>error)
  let blocked=false
  for(let n=0;n<100;n++){blocked=(await pool.query('select 1 from pg_stat_activity where application_name=$1 and cardinality(pg_blocking_pids(pid))>0',[name])).rowCount!>0;if(blocked)break;await new Promise(resolve=>setTimeout(resolve,10))}
  assert.equal(blocked,true,'真实数据库中领取等待升级持有的员工锁')
  release.resolve();await upgrade
  const error=await claim;assert.equal(error?.code,'teloa/conflict');assert.equal(error?.details?.reason,'plan-triggers-retired')
  assert.equal((await pool.query('select count(*)::int n from teloa_plan_occurrences where owner_id=$1',[f.owner])).rows[0].n,0)
 }finally{release.resolve();await upgrade.catch(()=>{});await claimPool.end()}
})
