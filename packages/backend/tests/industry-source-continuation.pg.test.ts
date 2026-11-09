import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import * as api from '../src/index.ts'
import {readBusinessObjectTypeDefinition,readBusinessSourceMappingDefinition,groupWorkContinuationRunRequestId,type IndustrySkillUpgradePreview,type WorkResource} from '@teloa/contract'
import {readRunGroupContext} from '../src/work/task-run-group-context.ts'
import type {BusinessDefinitionSourceReader} from '../src/work/business-definition-source.ts'
import {WorkEventService} from '../src/work/work-events.ts'
import {businessWorkSourceReader} from '../src/work/business-work-event-source.ts'
import {createTaskRunHandler} from '../../harness-dsh/src/task-runs.ts'
import {SkillAvailabilityService} from '../src/market/skill-availability.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},scope='CONTINUATION',ownerAuthority={authorize:async()=>({assertCurrent(){}})}
const bytes=(value:unknown)=>new TextEncoder().encode(typeof value==='string'?value:JSON.stringify(value)),sha=(value:string)=>createHash('sha256').update(value).digest('hex')
const unavailable=async():Promise<never>=>{throw Error('不得访问外部服务')}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await api.initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

/** 包、员工、技能安装、计划、源事件和续办均使用正式服务；数据读取与技能发布端口使用固定边界响应。 */
async function fixture(withKnowledge=false,withSkillDeclaration=false){
 const owner=randomUUID(),actor={ownerId:owner,scopeIds:[scope]},market=new api.MarketContentStore(pool,identity),roles=new api.RoleService(pool,identity)
 const type=readBusinessObjectTypeDefinition({format:'teloa.business-object-type/v1',id:'alert',version:'1.0.0',domain:scope,title:'告警',unit:'条',lead:'待核对',sourceId:'alerts',fields:[{name:'id',label:'编号',type:'text',required:true,from:'编号'},{name:'state',label:'状态',type:'text',required:true,from:'状态'}]})
 const mapping=readBusinessSourceMappingDefinition({format:'teloa.business-source-mapping/v1',id:'alert-sync',version:'1.0.0',domain:scope,title:'同步',objectType:'alert',source:{kind:'mcp-tool',serverName:'fixture',tool:'read',arguments:{},itemsPath:'$.items[*]'},mapping:[{path:'$.id',field:'id'},{path:'$.state',field:'state'}],primaryKey:['id'],deletionSemantics:'compare',schedule:{kind:'every',seconds:60},acknowledgeShortInterval:false})
 const record=<T extends {id:string}>(definition:T)=>({definition,source:{loadId:'fixture',scope,localId:definition.id,version:'1.0.0',contentHash:sha('fixture'),fileHash:sha(JSON.stringify(definition)),definitionHash:sha(JSON.stringify(definition)),origin:'local' as const}})
 const definitions:Pick<BusinessDefinitionSourceReader,'forScope'>={forScope:async(_db,who,target)=>{assert.equal(who,owner);assert.equal(target,scope);return [{origin:{kind:'market',loadId:'fixture'},scope,domain:scope,objectTypes:[record(type)],mappings:[record(mapping)],views:[],actions:[],widgets:[],dashboards:[],sources:new Map()}]}}
 const warehouse=new api.BusinessWarehouseService(pool,identity),state={items:[{id:'alert-1',state:'new'}]},records=new api.BusinessRecordService(pool,identity,{definitions,warehouse,references:new api.BusinessSnapshotReferenceService(pool,identity)})
 let events:WorkEventService
 const sync=new api.BusinessSyncService(pool,identity,definitions,warehouse,async()=>({key:'fixture/alerts',fetch:async()=>({capturedAt:identity.now(),items:state.items})}),{sync:(db,who,ref,version)=>events.appendBusinessSource(db,who,ref,version),object:(db,who,ref,version)=>events.appendBusinessSource(db,who,ref,version)})
 const readSource=businessWorkSourceReader({records,sync}),plans=new api.PlanService(pool,identity,market,ownerAuthority,undefined,readSource)
 const loads:api.IndustryLoadService=new api.IndustryLoadService(pool,identity,api.createIndustryLoadSource(market),plans,{applyTemplateInTransaction:(db,who,input,outer)=>industryRoles.applyTemplateInTransaction(db,who,input,outer)})
 const industryRoles=new api.IndustryRoleService(pool,identity,loads,new api.IndustryRoleSource(market,loads),{get:unavailable},roles)
 const trigger={kind:'schedule' as const,cadence:'daily' as const,weekday:1,time:'09:00',timezone:'Asia/Singapore' as const}
 const content=async(version:string)=>{
  const resources=[{id:'role',kind:'role',title:'调查岗',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},{id:'work',kind:'work-template',title:'调查方法',version,required:true,source:{kind:'local',path:'work.json'}},{id:'plan',kind:'plan',title:'告警跟进',version,required:true,source:{kind:'local',path:'plan.json'}},{id:'method',kind:'skill',title:'调查技能',version,required:false,source:{kind:'local',path:'method/SKILL.md'}}]
  const manifest={format:'teloa.business-package/v2',id:'source-continuation',title:'告警跟进',version,domain:scope,description:'保留原工作的执行版本',resources,relations:[{kind:'role-work',from:'role',to:'work'},{kind:'role-work',from:'role',to:'plan'},{kind:'role-skill',from:'role',to:'method'}],entrypoints:['work']}
  return (await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'告警跟进'},manifestPath:'teloa.json',references:[],files:[{path:'teloa.json',bytes:bytes(manifest)},{path:'role.json',bytes:bytes({format:'teloa.role/v1',name:'调查岗',kind:'employee',duty:'保留原工作方法',dataScope:'本人告警',executionScope:'只读',runtimeConfig:{agentPresetId:'worker'}})},{path:'work.json',bytes:bytes({format:'teloa.work-template/v1',id:'work',title:'调查方法',version,domain:scope,description:'调查方法 '+version,requirements:['告警'],output:'调查结论',skills:[{id:'method',title:'调查技能',version}]})},{path:'plan.json',bytes:bytes({format:'teloa.plan/v1',version,title:'告警跟进',workTemplate:'work',dataScope:'当前告警',trigger})},{path:'method/SKILL.md',bytes:bytes('---\nname: alert-method\ndescription: 调查技能\n---\nMETHOD_'+version)}]})).content
 }
 const first=await content('1.0.0'),candidate=await content('2.0.0'),space=await new api.BusinessSpaceService(pool,identity).ensurePersonal(owner),load=await loads.create(owner,{requestId:randomUUID(),contentId:first.id,contentHash:first.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const installed=new api.SkillInstallationService(pool,identity,new api.SkillInstallSource(market,loads),{inspect:async bundle=>{const text=new TextDecoder().decode(bundle.files.find(file=>file.path==='SKILL.md')!.bytes),body=text.split('\n---\n')[1]!;return {name:'alert-method',description:'调查技能',bodyHash:sha(body),modelInvocable:true,userInvocable:true}},publish:async()=>{},verify:async()=>{},remove:async()=>{}})
 const install=async(target:api.IndustryLoadRecord)=>{
  const source={kind:'industry' as const,loadId:target.id,itemInstanceId:target.items.find(item=>item.localId==='method')!.instanceId},bundle=await new api.SkillInstallSource(market,loads).read(owner,source),installation=(await installed.install(owner,{requestId:randomUUID(),source,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})).installation
  const text=new TextDecoder().decode(bundle.files.find(file=>file.path==='SKILL.md')!.bytes),body=text.split('\n---\n')[1]!
  return {installation,skill:{name:'alert-method',provider:'teloa-market',source:'global',description:'调查技能',content:body,sha256:sha(body),managed:{installationId:installation.id,bundleHash:bundle.bundleHash,files:bundle.files.map(file=>({path:file.path,hash:file.hash,size:file.bytes.byteLength}))}} as const}
 }
 const originalSkill=await install(load),instance=await industryRoles.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(item=>item.kind==='role')!.instanceId})
 const evidence='原任务已固定的依据',reference={id:'fixture-evidence',title:'原依据',source:'fixture',version:sha(evidence),bytes:Buffer.byteLength(evidence)},resourceActor={...actor,kind:'human' as const}
 const resources=new api.ResourceService(pool,{list:async()=>({schema:'teloa.reference-list/v1',references:[reference]}),read:async()=>({...reference,schema:'teloa.reference/v1',text:evidence})},identity)
 let configuredRole=instance.role!,knowledgeResource:WorkResource|undefined
 if(withSkillDeclaration){const {id,ownerId,version,state,createdAt,updatedAt,...fields}=configuredRole;configuredRole=await roles.edit(owner,{roleId:id,expectedVersion:version,fields:{...fields,skills:['alert-method']}})}
 if(withKnowledge){const draft=await resources.create(resourceActor,{requestId:randomUUID(),title:reference.title,sourceId:reference.id,sourceVersion:reference.version,scopeIds:[scope]});knowledgeResource=await resources.apply(resourceActor,{draftId:draft.id,expectedVersion:draft.version});const {id,ownerId,version,state,createdAt,updatedAt,...fields}=configuredRole;configuredRole=await roles.edit(owner,{roleId:id,expectedVersion:version,fields:{...fields,knowledge:[knowledgeResource.id]}})}
 const grant=await new api.RoleToolGrantService(pool,identity.now,async()=>{}).change(owner,{roleId:configuredRole.id,expectedRoleVersion:configuredRole.version,action:'save',rules:[{name:'get_goal',allowed:[{}]}]})
 const role=(await new api.RoleLifecycleService(pool,identity).change(owner,{roleId:configuredRole.id,expectedVersion:grant.roleVersion,action:'resume',reason:'已确认工具'})).role
 await new api.RoleDelegationService(pool,identity,ownerAuthority).change(owner,{requestId:randomUUID(),roleId:role.id,expectedRoleVersion:role.version,expectedVersion:null,action:'save',fields:{scope,allowedTools:['get_goal'],knowledgeIds:knowledgeResource?[knowledgeResource.id]:[],memoryViewId:null,groupIds:[],safeRecovery:false}})
 const workSource=new api.IndustryWorkSource(market,loads),industryPlans=new api.IndustryPlanService(pool,identity,new api.IndustryPlanSource(market,loads,workSource),plans)
 let plan=(await industryPlans.create(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(item=>item.kind==='plan')!.instanceId,goal:'核对当前告警',delivery:'结论',trigger,roleId:role.id,expectedRoleVersion:role.version,notificationPolicy:'attention'})).plan
 plan=await plans.configureWorkConfirmed(owner,{requestId:randomUUID(),planId:plan.id,expectedVersion:plan.version,expectedConfigVersion:plan.configVersion,configuration:{completion:{kind:'manual'},triggers:[{kind:'local-event',eventKind:'business-object-version',sourceRef:{kind:'business-object-type',scope,type:'alert'},coalesce:'latest'}],budget:{maxGoalRounds:32,maxTokens:20000,maxElapsedMs:600000,maxConcurrent:4,maxRetries:3,stagnationRounds:3,money:null},overlap:'independent',missed:'coalesce',safeRecovery:false}})
 plan=await plans.changeConfirmed(owner,{requestId:randomUUID(),planId:plan.id,expectedVersion:plan.version,action:'enable'})
 events=new WorkEventService(pool,identity,{material:unavailable,business:readSource},market)
 const occurrences=new api.PlanOccurrenceService(pool,identity,market,(db,who,id)=>events.verifiedSourceInTransaction(db,who,id)),updates=new api.BusinessTaskSourceUpdateService(pool,identity),tasks=new api.BusinessTaskService(pool,identity,new api.TaskService(pool,identity),{definitions,loads,works:workSource})
 const synchronize=()=>sync.run(actor,{scope,mappingId:'alert-sync',trigger:'manual'})
 const drain=async()=>{const result=[];for(const event of await events.pending(owner)){const claim=await events.claim(owner,{planId:event.planId,definitionVersion:event.definitionVersion,eventId:event.event.id,controlGeneration:event.controlGeneration});if(claim)result.push(await occurrences.dispatchTask(owner,{claimId:claim.id,taskRequestId:claim.taskRequestId,now:identity.now()}))}return result}
 await synchronize();const task=(await drain())[0]!.task,sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId,status:'ready'})
 await new api.ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:1,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new api.TaskRunService(pool,identity,inspect,{allowedTools:['get_goal'],industrySkills:api.resolveIndustryRunSkillBindings,planContext:async(db,who,id,completion,includeMethodSource,singleOwner)=>{const base=await occurrences.executionContext(db,who,id,completion,includeMethodSource,undefined,singleOwner),work=await industryPlans.executionContextInTransaction(db,who,id);return base?{...base,...(work?{work}:{})}:undefined},businessContext:async(db,who,task)=>{const context=await tasks.executionContextInTransaction(db,{ownerId:who,scopeIds:[task.scope]},{taskId:task.id});if(!context)return;const carried=await api.readBusinessTaskSourceUpdatesForRun(db,who,task.id,task.version);return {taskId:task.id,sourceId:context.source.sourceId,object:context.object,...(carried.length?{updates:carried}:{})}}})
 const command={requestId:(await pool.query('select claim_id from teloa_plan_task_links where owner_id=$1 and task_id=$2',[owner,task.id])).rows[0].claim_id,taskId:task.id,expectedTaskVersion:1,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1}
 const firstRun=await runs.prepare(owner,command,async()=>[originalSkill.skill],async()=>knowledgeResource?[{id:knowledgeResource.id,version:knowledgeResource.version,title:knowledgeResource.title,sourceId:knowledgeResource.sourceId,sourceVersion:knowledgeResource.sourceVersion,scopeIds:knowledgeResource.scopeIds,text:evidence}]:[])
 const finish=async(run:api.TaskRun,reason:'completed'|'error'='completed')=>{await runs.claim(owner,{runId:run.id});return runs.record(owner,{runId:run.id,sessionId:run.sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'ended',turn:1,messageSeq:1,endSeq:2,reason}})}
 const pending=async()=>{state.items=[{id:'alert-1',state:randomUUID()}];await synchronize();assert.deepEqual(await drain(),[]);return (await updates.pending(owner)).at(-1)!}
 const upgrade=async()=>{
  const input={requestId:randomUUID(),loadId:load.id,candidateContentId:candidate.id,expectedMappingHash:load.mappingHash,choices:{resources:{work:'candidate' as const,plan:'candidate' as const,method:'candidate' as const},roles:{},relations:'candidate' as const,entrypoints:'candidate' as const,positioning:'candidate' as const}}
  let preview:IndustrySkillUpgradePreview|undefined
  await assert.rejects(loads.upgrade(owner,input),(error:any)=>{assert.equal(error.details?.reason,'industry-skill-adoption-review',error.message);preview=error.details.skillAdoptions;return true})
  return loads.upgrade(owner,{...input,skillAdoptionDigest:preview!.digest})
 }
 const handler=createTaskRunHandler(owner,async()=>runs,{resolvePreset:async id=>id!,inspectSourceFollowup:async()=>{},check:async()=>{},send:unavailable,stop:async()=>{},events:async()=>[]},undefined,{conversations:{} as never,links:{} as never,admitRun:async()=>{}})
 return {owner,role,roles,load,loads,installed,originalSkill,install,plan,plans,runs,firstRun,command,task,finish,pending,updates,upgrade,handler,events,resources,resourceActor,knowledgeResource}
}

test('整包换版后原来源续办固定旧计划、员工及 Skill，新采用不覆盖旧内容，领取与幂等回放可继续',async()=>{
 const f=await fixture();await f.finish(f.firstRun);const pending=await f.pending()
 const result=await f.upgrade(),replacement=await f.install(result.successor)
 const {id,ownerId,version,state,createdAt,updatedAt,...fields}=f.role
 const updated=await f.roles.edit(f.owner,{roleId:id,expectedVersion:version,fields:{...fields,duty:'新版职责说明',runtimeConfig:{agentPresetId:'new-worker'}}})
 assert.ok(updated.version>f.role.version);const continued=await f.updates.continueTask(f.owner,pending.id);assert.equal(continued.state,'continued')
 const command={...f.command,requestId:api.businessTaskSourceUpdateRunRequestId(f.owner,pending.id),expectedTaskVersion:continued.taskVersion!}
 const callback=async(_id:unknown,_role:unknown,_db:unknown,_ids:unknown,previous?:api.TaskRun)=>{assert.equal(previous?.id,f.firstRun.id);return structuredClone(previous!.skills)}
 const next=await f.runs.prepare(f.owner,command,callback,unavailable,unavailable,async(_session,preset)=>preset!,unavailable)
 assert.equal(next.roleVersion,f.firstRun.roleVersion);assert.equal(next.agentPresetId,'worker');assert.deepEqual(next.skills,f.firstRun.skills);assert.notEqual(next.skills[0]!.managed!.installationId,replacement.installation.id)
 assert.equal(JSON.parse(next.inputText).planContext.work.method,'调查方法 1.0.0');assert.equal(JSON.parse(next.inputText).businessContext.updates.length,1)
 assert.deepEqual((await f.runs.get(f.owner,{runId:f.firstRun.id})).inputText,f.firstRun.inputText)
 assert.equal((await f.runs.prepare(f.owner,command,unavailable)).id,next.id);assert.equal((await f.runs.claim(f.owner,{runId:next.id})).dispatch,true)
 assert.equal((await f.plans.get(f.owner,{planId:f.plan.id})).triggerRetirement?.successorLoadId,result.successor.id)
})

for(const withdrawn of [false,true])test('续办保留已固定资料正文并复核当前撤回：'+withdrawn,async()=>{
 const f=await fixture(true);assert.equal(f.firstRun.knowledge.length,1);await f.finish(f.firstRun);const pending=await f.pending();await f.upgrade();const continued=await f.updates.continueTask(f.owner,pending.id)
 if(withdrawn)await f.resources.withdraw(f.resourceActor,{resourceId:f.knowledgeResource!.id,expectedVersion:f.knowledgeResource!.version})
 const prepare=()=>f.runs.prepare(f.owner,{...f.command,requestId:api.businessTaskSourceUpdateRunRequestId(f.owner,pending.id),expectedTaskVersion:continued.taskVersion!},async()=>f.firstRun.skills,unavailable,unavailable)
 if(withdrawn)await assert.rejects(prepare(),{code:'teloa/forbidden'})
 else{const next=await prepare();assert.deepEqual(next.knowledge,f.firstRun.knowledge);assert.equal((await f.runs.claim(f.owner,{runId:next.id})).dispatch,true)}
})

test('换版后明确失败续办沿原告警会话与固定技能，普通新请求不能借旧包准备',async()=>{
 const f=await fixture();await f.finish(f.firstRun);const pending=await f.pending(),continued=await f.updates.continueTask(f.owner,pending.id)
 const second=await f.runs.prepare(f.owner,{...f.command,requestId:api.businessTaskSourceUpdateRunRequestId(f.owner,pending.id),expectedTaskVersion:continued.taskVersion!},async()=>f.firstRun.skills)
 await f.updates.settle(f.owner,{id:pending.id,state:'continued',runId:second.id,reason:null});await f.runs.claim(f.owner,{runId:second.id});await f.runs.record(f.owner,{runId:second.id,sessionId:second.sessionId,nativeRequestId:second.nativeRequestId,evidence:{state:'accepted'}});await f.updates.settle(f.owner,{id:pending.id,state:'accepted',runId:second.id,reason:null});await f.runs.record(f.owner,{runId:second.id,sessionId:second.sessionId,nativeRequestId:second.nativeRequestId,evidence:{state:'ended',turn:1,messageSeq:1,endSeq:2,reason:'error'}})
 const upgraded=await f.upgrade();await f.install(upgraded.successor)
 const {id,ownerId,version,state,createdAt,updatedAt,...fields}=f.role,current=await f.roles.edit(f.owner,{roleId:id,expectedVersion:version,fields:{...fields,duty:'更新后的职责'}})
 const {candidate}=await f.runs.sourceFollowupTarget(f.owner,{runId:second.id}),request={kind:candidate.kind,requestId:randomUUID(),runId:second.id,expectedTaskVersion:candidate.expectedTaskVersion,sourceUpdateId:candidate.sourceUpdateId,instruction:'按原版本完成剩余核对。'}
 await assert.rejects(f.runs.prepare(f.owner,{...f.command,requestId:randomUUID(),expectedTaskVersion:candidate.expectedTaskVersion,expectedRoleVersion:current.version},async()=>second.skills),{code:'teloa/conflict'})
 const next=await f.handler('task-runs/source-followup/prepare',request,AbortSignal.timeout(15000)) as api.TaskRun
 assert.equal(next.sessionId,second.sessionId);assert.equal(next.roleVersion,second.roleVersion);assert.deepEqual(next.skills,second.skills);assert.equal((await f.runs.claim(f.owner,{runId:next.id})).dispatch,true)
})

for(const boundary of ['skill-disabled','pause-resume','foreign-owner','other-session','missing-ref','changed-skill','changed-mode'] as const)test('跨升级续办保持当前拒绝边界：'+boundary,async()=>{
 const f=await fixture();await f.finish(f.firstRun);const pending=await f.pending(),upgraded=await f.upgrade(),replacement=await f.install(upgraded.successor),continued=await f.updates.continueTask(f.owner,pending.id)
 assert.equal(continued.state,'continued')
 const command={...f.command,requestId:api.businessTaskSourceUpdateRunRequestId(f.owner,pending.id),expectedTaskVersion:continued.taskVersion!}
 if(boundary==='skill-disabled'){const service=new SkillAvailabilityService(pool,identity),preview=await service.preview(f.owner,{installationId:f.originalSkill.installation.id});await service.change(f.owner,{requestId:randomUUID(),installationId:f.originalSkill.installation.id,expectedVersion:preview.availability.version,expectedBundleHash:f.originalSkill.installation.bundleHash,expectedImpactDigest:preview.impactDigest,action:'disable'})}
 if(boundary==='pause-resume'){const lifecycle=new api.RoleLifecycleService(pool,identity),paused=await lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'pause',reason:'本人暂停'});await lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:paused.role.version,action:'resume',reason:'重新在岗'})}
 if(boundary==='missing-ref')await pool.query('delete from teloa_task_run_skill_refs where owner_id=$1 and run_id=$2',[f.owner,f.firstRun.id])
 const before=(await pool.query('select count(*)::int n from teloa_task_runs where owner_id=$1',[f.owner])).rows[0].n
 const code={'skill-disabled':'teloa/conflict','pause-resume':'teloa/version-conflict','foreign-owner':'teloa/forbidden','other-session':'teloa/forbidden','missing-ref':'teloa/storage-corrupt','changed-skill':'teloa/version-conflict','changed-mode':'teloa/conflict'}[boundary]
 await assert.rejects(f.runs.prepare(boundary==='foreign-owner'?randomUUID():f.owner,{...command,...(boundary==='other-session'?{sessionId:randomUUID()}:{})},async()=>[boundary==='changed-skill'?replacement.skill:f.originalSkill.skill],undefined,undefined,undefined,undefined,undefined,boundary==='changed-mode'?{permissionMode:'read-only'}:undefined),{code})
 assert.equal((await pool.query('select count(*)::int n from teloa_task_runs where owner_id=$1',[f.owner])).rows[0].n,before)
 assert.equal((await pool.query('select input_text from teloa_task_runs where owner_id=$1 and id=$2',[f.owner,f.firstRun.id])).rows[0].input_text,f.firstRun.inputText)
})

test('来源续办等待员工锁时不占任务和来源行，释放后仅推进一次，避免与准备互等',{timeout:15000},async()=>{
 const f=await fixture();await f.finish(f.firstRun);const pending=await f.pending(),db=await pool.connect(),probe=await pool.connect(),waitingPool=new Pool({connectionString:container.getConnectionUri(),application_name:'source-continuation-wait',max:1})
 let work:Promise<api.BusinessTaskSourceUpdate>|undefined
 try{
  await db.query('begin');await db.query('select id from teloa_roles where owner_id=$1 and id=$2 for update',[f.owner,f.role.id])
  work=new api.BusinessTaskSourceUpdateService(waitingPool,identity).continueTask(f.owner,pending.id)
  let waiting=false
  for(let n=0;n<100&&!waiting;n++){waiting=(await pool.query("select 1 from pg_stat_activity where application_name='source-continuation-wait' and wait_event_type='Lock' and cardinality(pg_blocking_pids(pid))>0")).rowCount!>0;if(!waiting)await new Promise(resolve=>setTimeout(resolve,10))}
  assert.equal(waiting,true,'实际续办应先等待员工锁')
  await probe.query('begin');await probe.query('select id from teloa_tasks where owner_id=$1 and id=$2 for update nowait',[f.owner,f.task.id]);await probe.query('select id from teloa_business_task_source_updates where owner_id=$1 and id=$2 for update nowait',[f.owner,pending.id]);await probe.query('commit')
  await db.query('commit');const result=await work;assert.equal(result.state,'continued');assert.deepEqual(await f.updates.continueTask(f.owner,pending.id),result)
 }finally{await probe.query('rollback');await db.query('rollback');await work?.catch(()=>{});probe.release();db.release();await waitingPool.end()}
})

test('整包升级后的群原任务续办固定原 Skill 安装，当前采用供新工作；禁用原安装仍即时拒绝',async()=>{
 const f=await fixture(false,true);await f.finish(f.firstRun)
 const groups=new api.CollaborationService(pool,identity),grants=new api.GroupAgentGrantService(pool,identity.now),inputs=new api.GroupWorkInputService(pool,identity)
 const group=await groups.create(f.owner,{requestId:randomUUID(),expectedVersion:0,fields:{name:'包内员工群',scope,announcement:'',rules:{historyVisibleToNewMembers:true,draftsVisibleInGroup:true,mentionAllAllowed:true},memberRoleIds:[f.role.id]}})
 await grants.change(f.owner,{requestId:randomUUID(),groupId:group.id,roleId:f.role.id,expectedGroupVersion:group.version,expectedRoleVersion:f.role.version,action:'save',resources:[],canPost:true,canAutoRun:true})
 const send=(text:string)=>groups.send(f.owner,{requestId:randomUUID(),groupId:group.id,expectedVersion:group.version,text})
 const task=(await new api.GroupTaskService(pool,identity,new api.TaskService(pool,identity)).create(f.owner,{requestId:randomUUID(),groupId:group.id,messageId:(await send('调查本群记录')).id,expectedGroupVersion:group.version,goal:'调查本群记录',assignee:{roleId:f.role.id,expectedVersion:f.role.version},trigger:'routed',executionMode:'work',routingAttemptVersion:1})).task
 const sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:f.owner,sessionId,status:'ready'})
 await new api.ObjectConversationService(pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new api.TaskRunService(pool,identity,inspect,{allowedTools:['get_goal'],roleSkillBindings:api.resolveRoleIndustryRunSkillBindings,groupContext:(db,owner,task,role,references,selection)=>readRunGroupContext(db,owner,task,role,undefined,pool,references,selection)})
 const command={requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:f.role.id,expectedRoleVersion:f.role.version,sessionId,expectedLinkVersion:1}
 const original=await runs.prepare(f.owner,command,async()=>[f.originalSkill.skill]);assert.equal(original.skills[0]?.managed?.installationId,f.originalSkill.installation.id)
 await runs.claim(f.owner,{runId:original.id});await runs.record(f.owner,{runId:original.id,sessionId,nativeRequestId:original.nativeRequestId,evidence:{state:'ended',turn:1,messageSeq:1,endSeq:2,reason:'completed'}})
 const result=await f.upgrade(),replacement=await f.install(result.successor),current=(await f.roles.get(f.owner,f.role.id))!
 const {id,ownerId,version,state,createdAt,updatedAt,...fields}=current
 await f.roles.edit(f.owner,{roleId:id,expectedVersion:version,fields:{...fields,duty:'新版群调查方法',runtimeConfig:{agentPresetId:'new-worker'}}})
 const message=await send('继续调查原记录，补充结论'),taskVersion=(await pool.query('select version from teloa_tasks where owner_id=$1 and id=$2',[f.owner,task.id])).rows[0].version,db=await pool.connect()
 let reserved
 try{reserved=await inputs.reserveInTransaction(db,f.owner,{requestId:randomUUID(),groupId:group.id,messageId:message.id,taskId:task.id,expectedTaskVersion:taskVersion,operation:'continue'})}finally{db.release()}
 const receipt=await inputs.continueTask(f.owner,reserved.requestId);assert.equal(receipt.state,'continued')
 const next=await runs.prepare(f.owner,{...command,requestId:groupWorkContinuationRunRequestId(f.owner,receipt.requestId),expectedTaskVersion:receipt.taskVersion},async(_session,_role,_db,_ids,previous)=>structuredClone(previous!.skills),unavailable,unavailable,async(_session,preset)=>preset!,unavailable)
 assert.equal(next.agentPresetId,'worker');assert.deepEqual(next.skills,original.skills);assert.notEqual(next.skills[0]!.managed!.installationId,replacement.installation.id)
 assert.equal(JSON.parse(next.inputText).groupContinuation.text,message.text);assert.equal((await runs.get(f.owner,{runId:original.id})).inputText,original.inputText)
 assert.equal((await runs.claim(f.owner,{runId:next.id})).dispatch,true,'原安装在整包升级后仍能实际领取续办')
 const availability=new SkillAvailabilityService(pool,identity),preview=await availability.preview(f.owner,{installationId:f.originalSkill.installation.id})
 await availability.change(f.owner,{requestId:randomUUID(),installationId:f.originalSkill.installation.id,expectedVersion:preview.availability.version,expectedBundleHash:f.originalSkill.installation.bundleHash,expectedImpactDigest:preview.impactDigest,action:'disable'})
 await assert.rejects(runs.executionAdmission(f.owner,next.id))
})
