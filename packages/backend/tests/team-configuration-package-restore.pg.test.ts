import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,realpath,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {listMarketLibraryAdoptions} from '../src/work/market-configuration-adoptions.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {RoleService} from '../src/work/roles.ts'
import {TeamConfigurationRevisionService,beginTeamConfigurationChange} from '../src/work/team-configuration-revisions.ts'
import {TeamPackageRestorationPlanner} from '../src/work/team-configuration-package-restore.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {WorkError,type DigitalRole} from '@teloa/contract'
import {applicationDefinition} from './fixtures/application-package.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'
import {BusinessScopeService} from '../src/work/business-scopes.ts'
import {BusinessDataService} from '../src/work/business-data.ts'
import {BusinessDefinitionSourceReader} from '../src/work/business-definition-source.ts'
import {ApplicationAccessService} from '../src/work/application-access.ts'
import {RoleMemoryService} from '../src/work/role-memory.ts'
import {ProjectService} from '../src/work/projects.ts'
import {ProjectContextService} from '../src/work/project-context.ts'
import {ProjectRuntimeService} from '../src/work/project-runtime.ts'
import {MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog} from '../src/capabilities/markdown-knowledge-catalog.ts'
import {createMarketContentHandler} from '../../harness-dsh/src/market-content.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {createMarketContentApi} from '../../client/ui-workbench/src/client/market-content-api.ts'
import {createCompleteBusinessSource} from '../../client/ui-workbench/src/client/complete-business-source.ts'
import {createBusinessShareApi} from '../../client/ui-workbench/src/client/business-share-flow.ts'
import {readIndustryArchive} from '../../client/ui-workbench/src/client/industry-archive.ts'
import {isIndustryManifest} from '../../client/ui-workbench/src/client/industry-manifest.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:8});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
test('包内对象恢复按实际台账定义预览，新增来源记录使旧确认失效并阻止不兼容恢复',async()=>{
 const owner=randomUUID(),scope='SOC',actor={ownerId:owner,kind:'human' as const,scopeIds:[scope]},market=new MarketContentStore(pool,identity)
 const loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),revisions=new TeamConfigurationRevisionService(pool)
 const sourceId='security-alert-http',space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 const publish=async(version:string,expanded:boolean)=>{
  const namespace='example.alerts',resources=[
   {id:'source',identity:{namespace,name:'source'},kind:'data-source',title:'告警来源',version:'1.0.0',required:true,source:{kind:'local',path:'source.json'}},
   {id:'alert',identity:{namespace,name:'alert'},kind:'object-type',title:'告警',version,required:true,source:{kind:'local',path:'object.json'}},
  ]
  return (await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'告警业务包'},manifestPath:'teloa.json',references:[],files:[
   file('teloa.json',{format:'teloa.business-package/v5',identity:{namespace,name:'team'},purpose:'team',id:'alerts',title:'告警业务包',version,scope,domain:scope,description:'告警记录',resources,relations:[],entrypoints:[]}),
   file('source.json',{format:'teloa.data-source/v1',sourceId,scopes:[scope]}),
   file('object.json',{format:'teloa.business-object-type/v1',id:'alert',version,domain:scope,title:'告警',unit:'条',lead:'查看告警',sourceId,
    fields:[{name:'state',label:'状态',type:'text',required:false,from:'状态'},...expanded?[{name:'severity',label:'等级',type:'text',required:false,from:'等级'}]:[]]}),
  ]})).content
 }
 const first=await publish('1.0.0',false),load=await loads.create(owner,{requestId:randomUUID(),contentId:first.id,contentHash:first.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const head=async()=>(await revisions.current(actor,{scope})).revision!,target=await head(),second=await publish('2.0.0',true)
 const {successor}=await loads.upgrade(owner,{requestId:randomUUID(),loadId:load.id,candidateContentId:second.id,expectedMappingHash:load.mappingHash,
  choices:{resources:{alert:'candidate'},roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'}})
 const candidate=await head(),definitions=new BusinessDefinitionSourceReader(market,loads,{activeSourceIds:async()=>new Set<string>()})
 const service=new TeamConfigurationRestoreService(pool,identity,new RoleService(pool,identity),new RoleLifecycleService(pool,identity),
  {authorize:async()=>({assertCurrent(){}})},undefined,undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(loads,market,undefined,undefined,definitions))
 const preview=(version:number)=>service.preview(actor,{scope,version}),confirm=(version:number,previewHash:string)=>service.confirm(actor,{scope,version,requestId:randomUUID(),previewHash})
 const compatible=await preview(target.version)
 assert.deepEqual(compatible.blockers,[])
 assert.equal(compatible.packageLayout!.dataImpact!.impact.blocked,false)
 await confirm(target.version,compatible.previewHash)
 const undo=await preview(candidate.version)
 assert.deepEqual(undo.blockers,[])
 const receipt=await confirm(candidate.version,undo.previewHash),active=receipt.result.snapshot.packages[0]!
 assert.equal(active.contentId,successor.contentId)
 const outdated=await preview(target.version),now=identity.now()
 assert.equal(outdated.packageLayout!.dataImpact!.dataRevision,'0')
 const data=new BusinessDataService(pool,{id:sourceId,scopes:[scope],query:async()=>({schema:'teloa.data-source-page/v1',sourceId,scope,capturedAt:now,items:[
  {scope,type:'alert',id:'alert-1',version:1,title:'新告警',source:'EDR',observedAt:now,receivedAt:now,quality:'complete',summary:'保留记录',fields:[{label:'状态',value:'新建'},{label:'等级',value:'高'}]},
 ]})})
 const observed=await data.query(actor,{scope,limit:10})
 await assert.rejects(confirm(target.version,outdated.previewHash),{code:'teloa/version-conflict'})
 const blocked=await preview(target.version),impact=blocked.packageLayout!.dataImpact!
 assert.ok(blocked.blockers.some(row=>row.code==='package-data-incompatible'))
 assert.equal(impact.dataRevision,'1')
 assert.deepEqual(impact.impact.fields.find(row=>row.field==='severity'),{objectType:'alert',field:'severity',reason:'removed-field',affectedRecords:1})
 await assert.rejects(confirm(target.version,blocked.previewHash),{code:'teloa/conflict'})
 assert.deepEqual(await head(),receipt.result)
 assert.equal((await loads.get(owner,{loadId:active.loadId})).status,'active')
 assert.equal((await pool.query('select snapshot_hash from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2',[owner,scope])).rows[0]?.snapshot_hash,observed.items[0]!.snapshotHash)

 const third=await publish('3.0.0',false)
 const upgrade={requestId:randomUUID(),loadId:active.loadId,candidateContentId:third.id,expectedMappingHash:active.mappingHash,
  choices:{resources:{alert:'candidate' as const},roles:{},relations:'keep' as const,entrypoints:'keep' as const,positioning:'keep' as const}}
 await assert.rejects(loads.upgrade(owner,upgrade),(error:unknown)=>{
  assert.ok(error instanceof WorkError)
  assert.equal(error.code,'teloa/conflict')
  assert.equal(error.details?.reason,'industry-upgrade-data-impact')
  return true
 })
 assert.deepEqual(await head(),receipt.result)

 const namespace='example.alert-actions',version='1.0.0'
 const actionPackage=(await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'告警动作'},manifestPath:'teloa.json',files:[
  file('teloa.json',{format:'teloa.business-package/v5',identity:{namespace,name:'actions'},id:'alert-actions',title:'告警动作',version,scope,domain:scope,
   description:'使用等级字段',relations:[],entrypoints:[],resources:[
    {id:'triage',kind:'business-action',title:'评估等级',version,required:true,identity:{namespace,name:'triage'},source:{kind:'local',path:'action.json'}},
    {id:'triage-work',kind:'work-template',title:'等级核对',version,required:true,identity:{namespace,name:'triage-work'},source:{kind:'local',path:'work.json'}},
   ]}),
  file('action.json',{format:'teloa.business-action/v1',id:'triage',version,domain:scope,title:'评估等级',objectType:'alert',
   inputs:[{from:'field',field:'severity'}],target:{kind:'work-template',localId:'triage-work'}}),
  file('work.json',{format:'teloa.work-template/v1',id:'triage-work',version,domain:scope,title:'等级核对',description:'核对等级',requirements:['等级'],output:'等级结论',skills:[]}),
 ]})).content
 const installed=await new MarketLibraryService(pool,market,identity).install(owner,{requestId:randomUUID(),contentId:actionPackage.id,contentHash:actionPackage.hash,resourceIds:['triage']})
 const action=await loads.adoptInstalledTeamResources(owner,{requestId:randomUUID(),scope,entryIds:[installed.resources[0]!.entry.id]},()=>{})
 const withAction=await head()
 await assert.rejects(loads.upgrade(owner,upgrade),{code:'teloa/conflict',message:'业务动作需要对象字段：severity。'})
 assert.deepEqual(await head(),withAction)
 const {successor:retained}=await loads.upgrade(owner,{...upgrade,requestId:randomUUID(),choices:{...upgrade.choices,resources:{alert:'keep'}}})
 assert.equal(retained.items.find(item=>item.localId==='alert')?.version,'2.0.0')
 assert.equal((await loads.get(owner,{loadId:action.items[0]!.loadId})).status,'active')
 const catalog=await new MarketLibraryService(pool,market,identity,listMarketLibraryAdoptions).list(owner,{})
 const retainedObject=catalog.moduleAdoptions?.find(item=>item.scope===scope&&item.kind==='object-type')
 assert.equal(retainedObject?.version,'2.0.0')
 assert.equal(retainedObject?.source.contentHash,second.hash)
 const db=await pool.connect()
 try{
  const bundle=await definitions.bundle(db,owner,retained.id)
  assert.equal(bundle.objectTypes[0]?.source.contentHash,second.hash)
  assert.ok(bundle.objectTypes[0]?.definition.fields.some(field=>field.name==='severity'))
 }finally{db.release()}
 assert.equal((await pool.query('select snapshot_hash from teloa_business_object_snapshots where owner_id=$1 and scope_id=$2',[owner,scope])).rows[0]?.snapshot_hash,observed.items[0]!.snapshotHash)
 const marketApi=createMarketContentApi(createMarketContentHandler(owner,async()=>({
  import:(actor,input)=>market.import(actor,input),get:(actor,input)=>market.get(actor,input),getImport:(actor,input)=>market.getImport(actor,input),
  list:(actor,input)=>market.list(actor,input),importGithub:async()=>assert.fail(),importGithubSkill:async()=>assert.fail(),
 })))
 const declarations={read:async()=>({objectTypes:[],views:[],actions:[],sources:[],available:{workTemplates:[],executionTools:[]}})}
 const complete=createCompleteBusinessSource({declarations,loads:{list:async()=>(await loads.list(owner,{})).items},roles:{list:async()=>[]},
  industryRoles:{list:async()=>[]},industryKnowledge:{list:async()=>[]},market:marketApi,skills:async()=>[],
  resources:{directory:async()=>({drafts:[],resources:[]}),sources:async()=>[],listKnowledgeVersions:async()=>[],readKnowledgeVersion:async()=>assert.fail()}})
 const share=createBusinessShareApi(declarations,marketApi,complete).complete!
 const exported=await share.plan({...await complete.read(scope),packageId:'retained-alerts',packageVersion:'1.0.0',title:'保留等级的告警包',description:'固定当前定义'})
 assert.ok(isIndustryManifest(exported.item.manifest))
 const object=exported.item.manifest.resources.find(item=>item.id==='alert')!
 assert.equal(object.version,'2.0.0')
 assert.ok(object.source.kind==='local')
 const exportedPath=object.source.path
 assert.match(new TextDecoder().decode(exported.item.packageContent!.files.find(file=>file.path===exportedPath)!.bytes),/"severity"/)
 const reimported=await marketApi.importIndustry(exported.item)
 assert.ok(reimported.contentStorage?.contentId)
})
async function fixture<T=undefined>(beforeUpgrade?:(context:{owner:string;scope:string;role:DigitalRole})=>Promise<T>){
 const owner=randomUUID(),scope='soc',actor={ownerId:owner,kind:'human' as const,scopeIds:[scope]},market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),revisions=new TeamConfigurationRevisionService(pool),roles=new RoleService(pool,identity)
 const source=async(version:string)=>{
  const app={...applicationDefinition(),version,companionSkills:[]},manifest={format:'teloa.business-package/v5',id:'team',identity:{namespace:'example.teams',name:'team'},title:'恢复团队',version,domain:scope,scope,description:'跨升级恢复',resources:[{id:'app',identity:app.identity,kind:'application',title:'日志',version,required:true,source:{kind:'local',path:'app.json'}},{id:'analyst',identity:{namespace:'example.roles',name:'analyst'},kind:'role',title:'分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}}],relations:[{kind:'role-connection',from:'analyst',to:'app'}],entrypoints:[]}
  return (await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'恢复团队'},manifestPath:'teloa.json',files:[file('teloa.json',manifest),file('app.json',app),file('role.json',{format:'teloa.role/v1',kind:'employee',name:'分析员',duty:'分析日志',dataScope:'已有资料',executionScope:'获准操作',runtimeConfig:{agentPresetId:'security-analyst'}})],references:[]})).content
 }
 const first=await source('1.0.0'),space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner),load=await loads.create(owner,{requestId:randomUUID(),contentId:first.id,contentHash:first.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const beforeEmployee=(await revisions.current(actor,{scope})).revision!
 const employee=await new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>assert.fail()},roles).instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(i=>i.kind==='role')!.instanceId}),target=(await revisions.current(actor,{scope})).revision!,next=await source('2.0.0')
 const seeded=await beforeUpgrade?.({owner,scope,role:employee.role!})
 const {successor}=await loads.upgrade(owner,{requestId:randomUUID(),loadId:load.id,candidateContentId:next.id,expectedMappingHash:load.mappingHash,choices:{resources:{app:'candidate'},roles:{},relations:'keep',entrypoints:'keep',positioning:'candidate'}})
 const planner=new TeamPackageRestorationPlanner(loads,market),prepare=async()=>{const db=await pool.connect();try{await db.query('begin isolation level repeatable read');const comparison=await revisions.compareInTransaction(db,actor,{scope,version:target.version}),result=await planner.prepareInTransaction(db,actor,comparison);await db.query('commit');return result!}catch(error){await db.query('rollback');throw error}finally{db.release()}}
 return {owner,scope,actor,market,loads,revisions,roles,load,successor,employee,beforeEmployee,target,planner,prepare,seeded}
}

test('恢复到员工准备前后切换包布局，沿用原员工及其固定应用依赖',async()=>{
 const f=await fixture(),role=f.employee.role!,lifecycle=new RoleLifecycleService(pool,identity)
 const service=new TeamConfigurationRestoreService(pool,identity,f.roles,lifecycle,{authorize:async()=>({assertCurrent(){}})},undefined,undefined,undefined,undefined,undefined,undefined,f.planner)
 const restore=async(version:number)=>{
  const p=await service.preview(f.actor,{scope:f.scope,version});assert.deepEqual(p.blockers,[])
  return service.confirm(f.actor,{scope:f.scope,version,requestId:randomUUID(),previewHash:p.previewHash})
 }
 const detached=await restore(f.beforeEmployee.version)
 assert.deepEqual(detached.employeeMembership,{attached:[],detached:[role.id]})
 assert.equal((await f.roles.get(f.owner,role.id))?.state,'retired')
 const attached=await restore(f.target.version)
 assert.deepEqual(attached.employeeMembership,{attached:[role.id],detached:[]})
 assert.deepEqual(attached.pausedRoleIds,[role.id])
 assert.equal((await f.roles.get(f.owner,role.id))?.state,'paused')
 assert.equal((await f.roles.list(f.owner,{})).length,1)
 assert.equal(attached.result.snapshot.packages[0]!.items.find(item=>item.kind==='role')?.carriedFrom,f.employee.itemInstanceId)
 await assert.rejects(lifecycle.change(f.owner,{roleId:role.id,expectedVersion:(await f.roles.get(f.owner,role.id))!.version,action:'resume',reason:'核对缺失的应用权限'}),{code:'teloa/dependency-unavailable'})
})

test('真实团队升级、回滚和下载重装各自保留旧记忆与当前来源许可',async t=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'teloa-team-memory-')));t.after(()=>rm(root,{recursive:true,force:true}))
 const memories=new RoleMemoryService(pool,identity),projects=new ProjectService(pool,identity),context=new ProjectContextService(pool,identity),tasks=new TaskService(pool,identity),knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),catalog=new MarkdownKnowledgeCatalog(knowledge)
 const roleText='employee-memory-private-'+randomUUID(),projectText='project-memory-private-'+randomUUID(),taskText='runtime-task-private-'+randomUUID(),knowledgeText='可随当前业务分发的操作资料。'
 const f=await fixture(async({owner,scope,role})=>{
  const actor={ownerId:owner,kind:'human' as const,scopeIds:[scope]}
  const task=await tasks.create(owner,{requestId:randomUUID(),fields:{title:'原始记忆依据',goal:taskText,scope}})
  const candidate=await memories.create(actor,{requestId:randomUUID(),roleId:role.id,expectedRoleVersion:role.version,title:'已确认员工经验',markdown:roleText,source:{kind:'task',id:task.id,version:task.version},visibility:{kind:'role',scopeIds:[scope]}})
  const memory=await memories.confirm(actor,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:candidate.stateVersion})
  const fields={scope,title:'原项目',goal:'核对运营资料',state:'planning',dueDate:null,links:[],references:[]},project=await projects.create(owner,{requestId:randomUUID(),fields})
  await context.mutate(owner,{requestId:randomUUID(),projectId:project.id,expectedVersion:0,change:{kind:'save-entry',entryId:null,entryKind:'memory',topic:'跟进原线索',markdown:projectText}})
  const saved=await context.get(owner,{projectId:project.id})
  const published=await knowledge.createPaste(actor,{requestId:randomUUID(),title:'公开给本团队的手册',markdown:knowledgeText,category:'sop',topics:[],scopeIds:[scope]})
  return {task,memory,fields,project,saved,published}
 })
 const {owner,scope,actor}=f,{task,memory,fields,project,saved,published}=f.seeded!,roleId=f.employee.role!.id
 const sessionId=randomUUID(),otherSession=randomUUID(),runtime=new ProjectRuntimeService(pool,identity,{inspect:async(self,id)=>{
  assert.equal(self,owner);return {sessionId:id,title:'项目对话',scope:id===sessionId?scope:'general',kind:'ordinary',submitted:false,running:false}
 }})
 t.after(()=>runtime.dispose())
 await runtime.bind(owner,{requestId:randomUUID(),sessionId,projectId:project.id,expectedVersion:0,memoryMode:'enabled'})
 const prepare=()=>runtime.prepare(owner,{sessionId,messageId:randomUUID(),query:'跟进原线索'})
 const afterUpgrade=(await f.roles.get(owner,roleId))!
 assert.equal((await f.loads.get(owner,{loadId:f.successor.id})).templateVersion,'2.0.0')
 assert.equal((await memories.confirmedForRun(pool,owner,scope,afterUpgrade))[0]?.id,memory.id)
 assert.ok((await prepare())!.text.includes(projectText))
 await assert.rejects(runtime.bind(owner,{requestId:randomUUID(),sessionId:otherSession,projectId:project.id,expectedVersion:0,memoryMode:'enabled'}),{code:'teloa/forbidden'})
 await new TaskTransitions(pool,identity).change(owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 const restore=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>({assertCurrent(){}})},undefined,undefined,undefined,undefined,undefined,undefined,f.planner)
 const review=await restore.preview(actor,{scope,version:f.target.version});assert.deepEqual(review.blockers,[])
 const receipt=await restore.confirm(actor,{scope,version:f.target.version,requestId:randomUUID(),previewHash:review.previewHash})
 const restoredLoad=await f.loads.get(owner,{loadId:receipt.result.snapshot.packages[0]!.loadId}),restoredRole=(await f.roles.get(owner,roleId))!
 assert.equal(restoredLoad.templateVersion,'1.0.0')
 assert.deepEqual(await context.get(owner,{projectId:project.id}),saved)
 assert.ok((await prepare())!.text.includes(projectText))
 assert.deepEqual(await memories.confirmedForRun(pool,owner,scope,restoredRole),[])
 assert.equal((await memories.readVersion(actor,{roleId,memoryId:memory.id,version:1})).content.markdown,roleText)
 await assert.rejects(memories.confirmedForRun(pool,owner,'other',restoredRole),{code:'teloa/forbidden'})
 const otherProject=await projects.create(owner,{requestId:randomUUID(),fields:{...fields,title:'新项目'}})
 assert.deepEqual((await context.get(owner,{projectId:otherProject.id})).entries,[])

 const rowText='business-row-private-'+randomUUID(),secret='fixture-account-material-'+randomUUID(),at=identity.now(),sourceId='export-verification-source'
 const data=new BusinessDataService(pool,{id:sourceId,scopes:[scope],query:async()=>({schema:'teloa.data-source-page/v1',sourceId,scope,capturedAt:at,items:[{
  scope,type:'alert',id:'private-row',version:1,title:'实际业务记录',source:'EDR',observedAt:at,receivedAt:at,quality:'complete',summary:rowText,fields:[],
 }]})})
 assert.equal((await data.query(actor,{scope,limit:10})).items[0]?.summary,rowText)
 const installed=(await new MarketLibraryService(pool,f.market,identity).install(owner,{requestId:randomUUID(),contentId:restoredLoad.contentId,contentHash:restoredLoad.contentHash,resourceIds:['app']})).resources[0]!.entry
 const access=new ApplicationAccessService(pool,f.market,applicationMaterialStore(memoryCredentialPort()),identity)
 const connection=await access.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:installed.id,name:'已配置的私有连接',environment:'验收',baseUrl:'http://127.0.0.1:9',network:'private',state:'active'})
 const credential=await access.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'员工私有账号',upstreamSubject:'test-reader',action:'replace',accountConfirmed:true,material:{token:secret}})
 await access.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:roleId},connectionId:connection.id,credentialId:credential.id,state:'active'})

 const market=createMarketContentApi(createMarketContentHandler(owner,async()=>({
  import:(actor,input)=>f.market.import(actor,input),get:(actor,input)=>f.market.get(actor,input),getImport:(actor,input)=>f.market.getImport(actor,input),list:(actor,input)=>f.market.list(actor,input),
  importGithub:async()=>assert.fail('测试不访问外网'),importGithubSkill:async()=>assert.fail('测试不访问外网'),
 })))
 const industryRoles=new IndustryRoleService(pool,identity,f.loads,new IndustryRoleSource(f.market,f.loads),{get:async()=>assert.fail()},f.roles),declarations={read:async()=>({objectTypes:[],views:[],actions:[],sources:[],available:{workTemplates:[],executionTools:[]}})}
 const source=createCompleteBusinessSource({declarations,loads:{list:async()=>(await f.loads.list(owner,{})).items},roles:{list:()=>f.roles.list(owner,{})},industryRoles:{list:async()=>(await industryRoles.list(owner,{})).items},industryKnowledge:{list:async()=>[]},market,resources:{directory:async()=>({drafts:[],resources:[]}),sources:async()=>(await catalog.list({actor})).references,listKnowledgeVersions:knowledgeId=>knowledge.listVersions(actor,{knowledgeId}),readKnowledgeVersion:(knowledgeId,version)=>knowledge.readVersion(actor,{knowledgeId,version})},skills:async()=>assert.fail()})
 const share=createBusinessShareApi(declarations,market,source).complete!,description='当前团队静态配置',snapshot=await source.read(scope)
 assert.equal(snapshot.knowledge?.[0]?.contentHash,published.version.contentHash)
 const preview=await share.plan({...snapshot,packageId:'memory-isolated-team',packageVersion:'1.0.0',title:'当前团队配置',description}),archive=await share.download(preview.item,preview.inspection.digest,description),[entry]=await readIndustryArchive(archive.bytes,archive.name)
 assert.ok(entry?.item);const files=entry.item.packageContent!.files.map(row=>new TextDecoder().decode(row.bytes)).join('\n')
 assert.ok(files.includes(knowledgeText))
 for(const value of [roleText,projectText,taskText,rowText,secret,project.id,memory.id,connection.id,credential.id,connection.name,credential.name])assert.ok(!files.includes(value))
 const imported=await market.importIndustry(entry.item),cloned=await f.loads.create(owner,{requestId:randomUUID(),contentId:imported.contentStorage!.contentId,contentHash:imported.packageContent!.hash,target:{kind:'existing',spaceId:restoredLoad.space.id,expectedVersion:restoredLoad.space.version}})
 const newRole=(await industryRoles.instantiate(owner,{requestId:randomUUID(),loadId:cloned.id,itemInstanceId:cloned.items.find(row=>row.kind==='role')!.instanceId})).role!
 assert.notEqual(newRole.id,roleId);assert.deepEqual(await memories.list(actor,{roleId:newRole.id}),[])
 assert.deepEqual((await context.get(owner,{projectId:project.id})).entries,saved.entries)
})
test('跨升级布局准备复验真实固定内容，生成稳定新采用身份，复用原员工且完全只读',async()=>{
 const f=await fixture(),before=await f.revisions.current(f.actor,{scope:f.scope}),first=await f.prepare(),second=await f.prepare()
 assert.deepEqual(first,second);assert.deepEqual(first.plan.removedLoadIds,[f.successor.id]);const restored=first.plan.restored[0]!;assert.equal(restored.sourceLoadId,f.load.id);assert.notEqual(restored.loadId,f.load.id);assert.notEqual(restored.loadId,f.successor.id)
 const employeeItem=f.load.items.find(i=>i.kind==='role')!,appItem=f.load.items.find(i=>i.kind==='application')!;assert.equal(restored.items.find(i=>i.sourceItemId===employeeItem.instanceId)!.carriedFrom,employeeItem.instanceId);assert.equal(restored.items.find(i=>i.sourceItemId===appItem.instanceId)!.carriedFrom,null)
 assert.ok('employees'in first.target);assert.equal(first.target.employees[0]!.roleId,f.employee.role!.id);assert.deepEqual(await f.revisions.current(f.actor,{scope:f.scope}),before);assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'superseded');assert.equal((await f.loads.get(f.owner,{loadId:f.successor.id})).status,'active');assert.equal((await pool.query('select 1 from teloa_industry_loads where id=$1',[restored.loadId])).rowCount,0)
})
test('定制恢复只切换所选包版本，要求成对选择升级布局并沿用独立员工',async()=>{
 const f=await fixture(),{scope,owner,actor}=f,version=f.target.version
 const independent=await f.roles.create(owner,{requestId:randomUUID(),fields:{name:'独立员工',kind:'employee',scopes:[scope],duty:'检查现有记录',dataScope:'当前业务',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility}})
 const service=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>({assertCurrent(){}})},undefined,undefined,undefined,undefined,undefined,undefined,f.planner)
 const full=await service.preview(actor,{scope,version}),selection=full.comparison.differences.filter(row=>row.layer==='package-layout').map(row=>row.key)
 assert.equal(selection.length,2)
 assert.equal(full.employees.find(row=>row.roleId===independent.id)?.membership,'detach')
 await assert.rejects(service.preview(actor,{scope,version,selection:[`package-layout:${f.load.id}`]}),{code:'teloa/conflict',details:{reason:'team-restore-selection-dependencies'}})
 const preview=await service.preview(actor,{scope,version,selection});assert.deepEqual(preview.blockers,[])
 const command={scope,version,selection,previewHash:preview.previewHash,requestId:randomUUID()},receipt=await service.confirm(actor,command)
 assert.equal(receipt.result.change.kind,'configuration-restore-selection');assert.deepEqual(receipt.request.selection,selection)
 assert.equal(receipt.packageLayout?.plan.restored[0]?.sourceLoadId,f.load.id);assert.equal(receipt.selectionBase,undefined)
 const [adopted]=receipt.result.snapshot.packages
 const restored=await f.loads.get(owner,{loadId:adopted!.loadId})
 assert.equal(restored.templateVersion,'1.0.0');assert.equal(restored.restoration?.configurationVersion,version)
 assert.deepEqual(await f.roles.get(owner,independent.id),independent)
 assert.deepEqual(await service.confirm(actor,command),receipt)
})
test('不能使用外域、缺少外层事务或落后的实际组合生成恢复计划',async()=>{
 const f=await fixture(),db=await pool.connect();try{
  await db.query('begin');const comparison=await f.revisions.compareInTransaction(db,f.actor,{scope:f.scope,version:f.target.version})
  await assert.rejects(f.planner.prepareInTransaction(db,{...f.actor,scopeIds:['other']},comparison),{code:'teloa/forbidden'})
  await assert.rejects(f.planner.prepareInTransaction(db,f.actor,comparison,{lock:true}),{code:'teloa/forbidden'})
  await db.query("update teloa_industry_loads set status='unloaded',unloaded_at=now() where owner_id=$1 and id=$2",[f.owner,f.successor.id]);await assert.rejects(f.planner.prepareInTransaction(db,f.actor,comparison),{code:'teloa/version-conflict'})
 }finally{await db.query('rollback');db.release()}
})
test('跨升级恢复建立新加载并沿用原员工，回执可重放且可再次恢复到升级后的组合',async()=>{
 const f=await fixture(),service=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>({assertCurrent(){}})},undefined,undefined,undefined,undefined,undefined,undefined,f.planner),before=await f.revisions.current(f.actor,{scope:f.scope})
 const preview=await service.preview(f.actor,{scope:f.scope,version:f.target.version});assert.deepEqual(preview.packageLayout,(await f.prepare()).plan);assert.deepEqual(preview.blockers,[])
 const command={scope:f.scope,version:f.target.version,requestId:randomUUID(),previewHash:preview.previewHash},receipt=await service.confirm(f.actor,command)
 assert.deepEqual(receipt.packageLayout!.base,before.revision);assert.deepEqual(receipt.target,f.target);assert.equal(receipt.result.version,before.revision!.version+1);assert.deepEqual(await service.confirm(f.actor,command),receipt)
 const restored=await f.loads.get(f.owner,{loadId:receipt.result.snapshot.packages[0]!.loadId});assert.equal(restored.status,'active');assert.deepEqual(restored.restoration,{loadId:f.load.id,configurationVersion:f.target.version,configurationHash:f.target.hash,requestId:command.requestId});assert.equal(restored.items.find(i=>i.kind==='role')!.carriedFrom,f.load.items.find(i=>i.kind==='role')!.instanceId)
 assert.equal((await f.loads.get(f.owner,{loadId:f.successor.id})).status,'superseded');assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'superseded');assert.equal((await pool.query('select count(*)::int n from teloa_roles where owner_id=$1',[f.owner])).rows[0].n,1)
 const undo=await service.preview(f.actor,{scope:f.scope,version:before.revision!.version});assert.deepEqual(undo.blockers,[]);const undone=await service.confirm(f.actor,{scope:f.scope,version:before.revision!.version,requestId:randomUUID(),previewHash:undo.previewHash})
 assert.equal(undone.result.snapshot.packages[0]!.templateVersion,'2.0.0');assert.notEqual(undone.result.snapshot.packages[0]!.loadId,f.successor.id);assert.equal((await f.loads.get(f.owner,{loadId:restored.id})).status,'superseded');assert.equal((await pool.query('select count(*)::int n from teloa_roles where owner_id=$1',[f.owner])).rows[0].n,1)
})
test('目标来源未就绪返回包阻塞，不提供未核验的映射；摘要不一致作为存储损坏拒绝',async()=>{
 const f=await fixture(),before=await f.revisions.current(f.actor,{scope:f.scope}),make=(market:ConstructorParameters<typeof TeamPackageRestorationPlanner>[1])=>new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),undefined,undefined,undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,market))
 const unavailable=make({getInTransaction:async()=>{throw new WorkError('teloa/source-unavailable','来源暂不可用')}}),preview=await unavailable.preview(f.actor,{scope:f.scope,version:f.target.version})
 assert.equal(preview.packageLayout,undefined);assert.deepEqual(preview.blockers.map(b=>b.code),['package-unavailable','package-unavailable']);assert.deepEqual(await f.revisions.current(f.actor,{scope:f.scope}),before)
 const corrupted=make({getInTransaction:async(...args)=>({...await f.market.getInTransaction(...args),hash:'0'.repeat(64)})});await assert.rejects(corrupted.preview(f.actor,{scope:f.scope,version:f.target.version}),{code:'teloa/storage-corrupt'})
})
test('原员工接入尚待恢复时不能将其当作可复用实例，准备期间不会补建员工',async()=>{
 const f=await fixture(),db=await pool.connect();try{
  await db.query('begin');const comparison=await f.revisions.compareInTransaction(db,f.actor,{scope:f.scope,version:f.target.version}),before=(await db.query('select count(*) from teloa_roles where owner_id=$1',[f.owner])).rows[0]
  await db.query("update teloa_industry_role_instances set phase='needs-recovery' where owner_id=$1 and id=$2",[f.owner,f.employee.id])
  await assert.rejects(f.planner.prepareInTransaction(db,f.actor,comparison),(error:unknown)=>error instanceof WorkError&&error.code==='teloa/conflict'&&error.details?.reason==='package-restore-pending-instance')
  assert.deepEqual((await db.query('select count(*) from teloa_roles where owner_id=$1',[f.owner])).rows[0],before)
 }finally{await db.query('rollback');db.release()}
})
test('布局写入、映射记录或最终授权失败时，加载状态、空间版本、修订与员工一起保留原状',async()=>{
 for(const stage of ['insert into teloa_industry_loads','insert into teloa_industry_load_restorations','insert into teloa_team_configuration_restores']){
  const f=await fixture(),before=await f.revisions.current(f.actor,{scope:f.scope}),space=(await pool.query('select version from teloa_business_spaces where id=$1',[f.load.space.id])).rows[0];let valid=true
  const observed=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,key){if(key==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(client.query,client,args);if(String(args[0]).startsWith(stage)){if(stage.includes('team_configuration_restores'))valid=false;else throw Error('injected layout write failure')}return result};const value=Reflect.get(client,key);return typeof value==='function'?value.bind(client):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
  const seal={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','本人授权失效')}},service=new TeamConfigurationRestoreService(observed,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>seal},undefined,undefined,undefined,undefined,undefined,undefined,f.planner),preview=await service.preview(f.actor,{scope:f.scope,version:f.target.version})
  await assert.rejects(service.confirm(f.actor,{scope:f.scope,version:f.target.version,requestId:randomUUID(),previewHash:preview.previewHash}));assert.deepEqual(await f.revisions.current(f.actor,{scope:f.scope}),before);assert.deepEqual((await pool.query('select version from teloa_business_spaces where id=$1',[f.load.space.id])).rows[0],space)
  assert.equal((await f.loads.get(f.owner,{loadId:f.successor.id})).status,'active');assert.equal((await pool.query('select count(*)::int n from teloa_industry_loads where owner_id=$1',[f.owner])).rows[0].n,2);assert.equal((await pool.query('select 1 from teloa_industry_load_restorations where owner_id=$1',[f.owner])).rowCount,0)
 }
})
test('两份并发恢复只提交一份；恢复血缘不可变，新加载映射损坏后读取拒绝',async()=>{
 const f=await fixture(),service=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>({assertCurrent(){}})},undefined,undefined,undefined,undefined,undefined,undefined,f.planner),preview=await service.preview(f.actor,{scope:f.scope,version:f.target.version}),command={scope:f.scope,version:f.target.version,previewHash:preview.previewHash}
 const results=await Promise.allSettled([service.confirm(f.actor,{...command,requestId:randomUUID()}),service.confirm(f.actor,{...command,requestId:randomUUID()})]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal(results.filter(r=>r.status==='rejected'&&r.reason.code==='teloa/version-conflict').length,1)
 const successful=results.find(r=>r.status==='fulfilled');assert.ok(successful?.status==='fulfilled');const id=successful.value.result.snapshot.packages[0]!.loadId
 await assert.rejects(pool.query('update teloa_industry_load_restorations set request_id=$1 where load_id=$2',[randomUUID(),id]),/immutable/)
 const db=await pool.connect();try{await db.query('begin');await db.query('update teloa_industry_load_items set carried_from=$1 where load_id=$2 and kind=\'role\'',[randomUUID(),id]);await assert.rejects(f.loads.getInTransaction(db,f.owner,{loadId:id}),{code:'teloa/storage-corrupt'})}finally{await db.query('rollback');db.release()}
 assert.equal((await f.loads.get(f.owner,{loadId:id})).status,'active')
})
test('只读准备、被修改的准备和跨事务复用不能提交布局',async()=>{
 const f=await fixture(),readonly=await f.prepare(),db=await pool.connect();let prepared:Awaited<ReturnType<typeof f.prepare>>,outer:Awaited<ReturnType<typeof beginTeamConfigurationChange>>
 try{
  await db.query('begin');outer=await beginTeamConfigurationChange(db,f.owner,[f.scope]);await assert.rejects(f.planner.applyInTransaction(db,f.actor,readonly,randomUUID(),outer,identity.now()),{code:'teloa/forbidden'})
  prepared=(await f.planner.prepareInTransaction(db,f.actor,await f.revisions.compareInTransaction(db,f.actor,{scope:f.scope,version:f.target.version}),{lock:true,outer}))!
  const digest=prepared.plan.stateHash;prepared.plan.stateHash='0'.repeat(64);await assert.rejects(f.planner.applyInTransaction(db,f.actor,prepared,randomUUID(),outer,identity.now()),{code:'teloa/forbidden'});prepared.plan.stateHash=digest
  await db.query('rollback');await db.query('begin');await assert.rejects(f.planner.applyInTransaction(db,f.actor,prepared,randomUUID(),outer,identity.now()),{code:'teloa/forbidden'})
 }finally{await db.query('rollback');db.release()}
})

test('归档后恢复配置沿用原团队和员工，保留任务及卸载回执，接单仍需另行检查',async()=>{
 const f=await fixture(),tasks=new TaskService(pool,identity),transitions=new TaskTransitions(pool,identity)
 const task=await tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'归档前工作',goal:'保留原记录',scope:f.scope}})
 await transitions.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 const history=await tasks.list(f.owner,{}),employee=(await f.roles.get(f.owner,f.employee.role!.id))!
 const command={requestId:randomUUID(),loadId:f.successor.id,expectedMappingHash:f.successor.mappingHash}
 const unloaded=await f.loads.unload(f.owner,command);assert.equal(unloaded.status,'unloaded')
 const gate=(await pool.query('select * from teloa_team_work_gates where owner_id=$1 and scope=$2',[f.owner,f.scope])).rows[0]
 const restore=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>({assertCurrent(){}})},undefined,undefined,undefined,undefined,undefined,undefined,f.planner)
 const preview=await restore.preview(f.actor,{scope:f.scope,version:f.target.version});assert.deepEqual(preview.blockers,[])
 const request={requestId:randomUUID(),scope:f.scope,version:f.target.version,previewHash:preview.previewHash},receipt=await restore.confirm(f.actor,request)
 const restored=await f.loads.get(f.owner,{loadId:receipt.result.snapshot.packages[0]!.loadId})
 assert.equal(restored.scope,f.scope);assert.equal(restored.space.id,f.load.space.id);assert.equal(restored.status,'active')
 assert.equal(restored.items.find(i=>i.kind==='role')!.carriedFrom,f.load.items.find(i=>i.kind==='role')!.instanceId)
 assert.deepEqual(await f.roles.get(f.owner,employee.id),employee)
 assert.equal((await pool.query('select count(*)::int n from teloa_roles where owner_id=$1',[f.owner])).rows[0].n,1)
 assert.deepEqual(await tasks.list(f.owner,{}),history)
 assert.deepEqual(await restore.confirm(f.actor,request),receipt)
 const replay=await f.loads.unload(f.owner,command)
 assert.deepEqual({...replay,space:unloaded.space},unloaded,'原卸载重试返回原加载，只更新所在空间的当前版本')
 assert.deepEqual(await f.loads.get(f.owner,{loadId:restored.id}),restored,'原卸载重试不能再移除恢复后的采用')
 assert.deepEqual((await pool.query('select * from teloa_team_work_gates where owner_id=$1 and scope=$2',[f.owner,f.scope])).rows[0],gate)
 assert.equal((await new BusinessScopeService(pool).list(f.owner)).find(s=>s.scope===f.scope)?.workState,'archived')
 await assert.rejects(tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'提前接单',goal:'尚未就绪',scope:f.scope}}),(e:unknown)=>e instanceof WorkError&&e.details?.reason==='team-archived')
})

test('等待归档不能恢复另一份配置，取消等待后可按原预览恢复',async()=>{
 const f=await fixture(),tasks=new TaskService(pool,identity)
 await tasks.create(f.owner,{requestId:randomUUID(),fields:{title:'在途工作',goal:'等待处理',scope:f.scope}})
 const service=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>({assertCurrent(){}})},undefined,undefined,undefined,undefined,undefined,undefined,f.planner)
 const preview=await service.preview(f.actor,{scope:f.scope,version:f.target.version}),request={requestId:randomUUID(),scope:f.scope,version:f.target.version,previewHash:preview.previewHash}
 const command={requestId:randomUUID(),loadId:f.successor.id,expectedMappingHash:f.successor.mappingHash}
 assert.ok((await f.loads.unload(f.owner,command)).pendingUnload)
 const before=await f.revisions.current(f.actor,{scope:f.scope})
 await assert.rejects(service.confirm(f.actor,request),(e:unknown)=>e instanceof WorkError&&e.details?.reason==='team-draining')
 assert.deepEqual(await f.revisions.current(f.actor,{scope:f.scope}),before)
 assert.equal((await pool.query('select 1 from teloa_team_configuration_restores where owner_id=$1 and request_id=$2',[f.owner,request.requestId])).rowCount,0)
 await f.loads.cancelUnload(f.owner,command)
 const receipt=await service.confirm(f.actor,request);assert.equal(receipt.result.snapshot.packages[0]!.templateVersion,'1.0.0')
})
