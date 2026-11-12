import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {initializeTeloaDatabase,openResourceDatabase,ApplicationAccessService,ArtifactService,MarketContentStore,MarketLibraryService,PlanCatchupService,PlanOccurrenceService,PlanService,ProjectService,TaskRunService,ConversationService,WorkControlService,type OwnerPlanAuthority,type TaskRun} from '@teloa/backend'
import {applicationCallAllowed,applicationCallToolName,applicationGrantRule,methodReuseBasisHash,WorkError,type ApplicationOperationGrant,type Conversation} from '@teloa/contract'
import {applicationPackage} from '../../backend/tests/fixtures/application-package.ts'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {applicationMaterialStore} from '../src/application-credentials.ts'
import {createApplicationHttpTransport} from '../src/application-http.ts'
import {executeApplicationCall} from '../src/application-tool.ts'
import {memoryCredentialPort} from '../src/managed-mcp-credentials.ts'
import {createPlanRuntime} from '../src/plan-runtime.ts'
import type {TaskRunPorts} from '../src/task-run-driver.ts'

test('本人计划定时准备沿项目默认和批准的操作固定账号，配置变化与撤权分别约束后续调用',{timeout:120000},async t=>{
 useLocalContainerRuntime()
 const authorization:(string|undefined)[]=[],server=createServer((request,response)=>{
  authorization.push(request.headers.authorization);request.resume()
  response.writeHead(200,{'content-type':'application/json'}).end('{"hits":1}')
 })
 server.listen(0,'127.0.0.1')
 await once(server,'listening');t.after(()=>new Promise<void>(resolve=>server.close(()=>resolve())))
 const address=server.address();assert.ok(address&&typeof address==='object')
 const baseUrl='http://127.0.0.1:'+address.port
 const container=await new PostgreSqlContainer('postgres:17-alpine').withDatabase('teloa').withPullPolicy({shouldPull:()=>false}).start(),temporary=await mkdtemp(join(tmpdir(),'teloa-owner-plan-')),file=join(temporary,'database.json')
 await writeFile(file,JSON.stringify({connectionString:container.getConnectionUri()}),{mode:0o600})
 const {pool}=await openResourceDatabase(file,{id:randomUUID,now:()=>new Date().toISOString()})
 try{
  await initializeTeloaDatabase(pool)
  const owner=randomUUID();let now='2026-10-17T10:00:00.000Z',rows:Conversation[]=[],sends=0
  const identity={id:randomUUID,now:()=>now},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity)
  const applications=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity)
  const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'计划应用验收'},manifestPath:'teloa.json',files:applicationPackage({skill:false}).files,references:[]})
  const entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
  const subject={kind:'owner'} as const
  const connect=async(environment:string,token:string)=>{
   const connection=await applications.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:environment,environment,baseUrl,network:'private',state:'active'})
   const credential=await applications.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:environment,upstreamSubject:environment,action:'replace',accountConfirmed:true,material:{token}})
   await applications.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:connection.id,credentialId:credential.id,state:'active'})
   return connection.id
  }
  const approved=await connect('计划验收','plan-approved'),other=await connect('其他环境','owner-other')
  const grant=(connectionId:string):ApplicationOperationGrant=>({application:'example.apps/logs',connectionId,operation:'search',parameterLimits:'{"query":["allowed"]}',confirmation:'never'})
  await applications.saveOwnerPermissions(owner,{requestId:randomUUID(),expectedVersion:0,grants:[grant(approved),grant(other)]})
  const preference=await applications.saveDefault(owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:approved})
  const modelPolicy={primary:{provider:'minimax',model:'MiniMax-M3',reasoningEffort:'high'}}
  const policy={allowedTools:['get_goal',applicationCallToolName],argumentRules:[{name:'get_goal',allowed:[{}]},applicationGrantRule([grant(approved)])],agentPresetId:'owner-worker',modelPolicy},lease={assertCurrent(){}}
  const ownerPlans:OwnerPlanAuthority={verifySource:async()=>lease,capture:async()=>({policy,admission:lease}),authorize:async()=>lease}
  const plans=new PlanService(pool,identity,undefined,undefined,undefined,undefined,ownerPlans),schedule={kind:'schedule',cadence:'daily',weekday:1,time:'11:00',timezone:'Asia/Singapore'}
  const configuration={completion:{kind:'manual'},triggers:[{kind:'schedule',schedule}],budget:{maxGoalRounds:4,maxTokens:10000,maxElapsedMs:600000,maxConcurrent:1,maxRetries:1,stagnationRounds:2,money:null},overlap:'forbid',missed:'coalesce',safeRecovery:false}
  const originalSource={kind:'session' as const,id:'original',scope:'general',version:'4',title:'固定原稿'},artifact=await new ArtifactService(pool,identity,async(_owner,source)=>({source,sessionIds:[source.id]})).create(owner,{requestId:randomUUID(),source:originalSource,content:{title:'核对方法',sections:[{id:'result',title:'完整原稿',text:'原稿的完整合成事实和行动清单'}],snapshotIds:[],note:'仅合成资料'}})
  const paused=await plans.createOwnerConfirmed(owner,{requestId:randomUUID(),fields:{title:'本人每日核对',goal:'核对本人已授权资料',scope:'general',roleId:null,executor:{kind:'owner'},dataScope:'仅明确选择的资料',delivery:'核对结论',notificationPolicy:'attention',trigger:schedule},source:{kind:'method-reuse',artifactId:artifact.artifactId,version:artifact.number,basisHash:await methodReuseBasisHash(artifact),acceptedSource:{sessionId:'original',messageId:'owner-message',messageSeq:3,requestId:randomUUID()}},configuration,intent:'save-paused'})
  const sessions=new Set<string>(),conversations=new ConversationService({read:async()=>rows,write:async value=>{rows=structuredClone(value)}},{create:async id=>{sessions.add(id);return id},inspect:async id=>{assert.ok(sessions.has(id))}},identity)
  const controls=new WorkControlService(pool,identity,{ownerAuthority:{authorize:async()=>lease},inspectRun:async()=>({settled:true,unknownOperationIds:[]})})
  const ports:TaskRunPorts={resolvePreset:async declared=>{assert.equal(declared,policy.agentPresetId);return policy.agentPresetId},check:async()=>{},prepareModels:async declared=>{assert.deepEqual(declared,{model:modelPolicy.primary});return modelPolicy},prepareOwnerPolicy:async(_session,_preset,_signal,target)=>{assert.deepEqual(target.ownerPlanPolicy,policy);return {allowedTools:policy.allowedTools,argumentRules:policy.argumentRules}},controlState:run=>controls.stateForRun(owner,{runId:run.id}),send:async()=>{sends++},stop:async()=>{},events:async()=>[]}
  const getRuns=async()=>new TaskRunService(pool,identity,(actor,id)=>conversations.bySession(actor,id),{allowedTools:[],ownerPlans,ownerApplications:true,runReservation:(actor,id)=>conversations.isTaskRunReserved(actor,id),planContext:(db,actor,id,completion,includeMethodSource)=>runtime.executionContext(db,actor,id,completion,includeMethodSource)})
  const runtime=createPlanRuntime({owner,getPool:async()=>pool,ownerPlans,conversations,getRunService:getRuns,runPorts:ports}),signal=new AbortController().signal
  await runtime.coordinator.recover(now,signal);assert.equal(sends,0)
  const plan=await plans.changeConfirmed(owner,{requestId:randomUUID(),planId:paused.id,expectedVersion:paused.version,action:'enable'})
  const project=await new ProjectService(pool,identity).create(owner,{requestId:randomUUID(),fields:{scope:'general',title:'计划项目',goal:'按项目核对日志',state:'planning',dueDate:null,links:[{kind:'plan',id:plan.id}],references:[]}})
  const target=(connectionId:string)=>({application:'example.apps/logs',connectionId})
  const projectTarget=(expectedVersion:number,connectionId:string)=>applications.saveProjectTargets(owner,{requestId:randomUUID(),projectId:project.id,expectedVersion,targets:[target(connectionId)]})
  await projectTarget(0,other)
  await runtime.coordinator.recover(now,signal)
  now='2026-10-18T03:00:00.000Z';await runtime.coordinator.tick(now,signal)
  assert.equal(sends,0)
  const catchup=new PlanCatchupService(pool,identity,new PlanOccurrenceService(pool,identity,market,undefined,ownerPlans))
  const catchupRequest={planId:plan.id,kind:'schedule',fromAt:'2026-10-17T00:00:00.000Z',throughAt:now,limit:1,limits:{maxTokens:1000,maxGoalRounds:3,maxElapsedMs:600000,maxConcurrent:1}}
  await assert.rejects(catchup.preview(owner,catchupRequest),error=>error instanceof WorkError&&error.details?.configuredTarget==='selected')
  const tasks=(await pool.query('select id from teloa_tasks where owner_id=$1',[owner])).rows;assert.equal(tasks.length,1)
  const taskId=tasks[0].id,runs=await getRuns()
  assert.deepEqual(await runs.list(owner,{taskId}),[])
  await assert.rejects(runs.preparationTarget(owner,{taskId,expectedTaskVersion:1}),error=>error instanceof WorkError&&error.details?.configuredTarget==='selected')
  assert.deepEqual((await applications.taskTargets(owner,{taskId})).candidates.map(candidate=>candidate.id),[approved])
  await assert.rejects(applications.saveTaskTargets(owner,{requestId:randomUUID(),taskId,expectedTaskVersion:1,expectedVersion:0,targets:[target(other)]}),{code:'teloa/dependency-unavailable'})
  await projectTarget(1,approved)
  assert.equal((await catchup.preview(owner,catchupRequest)).request.planId,plan.id)
  await runtime.coordinator.tick(now,signal);assert.equal(sends,1)
  const run=(await runs.list(owner,{taskId}))[0]!
  assert.equal(run.state,'accepted');assert.deepEqual(run.executor,plan.executor);assert.deepEqual(run.modelPolicy,modelPolicy);assert.equal(run.roleId,null)
  assert.equal(JSON.parse(run.inputText).planContext.delivery,'核对结论');assert.deepEqual(JSON.parse(run.inputText).planContext.methodSource.content,artifact.content)
  await runtime.coordinator.tick(now,signal);assert.equal(sends,1)
  const transport=createApplicationHttpTransport(),execute=async(run:TaskRun)=>executeApplicationCall({
   owner,service:async()=>applications,caller:async(_execution,args)=>{
    const access=await runs.toolPolicy(owner,{sessionId:run.sessionId})
    if(!access?.allowedTools.includes(applicationCallToolName)||!applicationCallAllowed(access.argumentRules,args))throw new WorkError('teloa/forbidden','原计划未批准此操作。')
    return {id:run.id,roleId:null,sessionId:run.sessionId}
   },
  },{name:applicationCallToolName,callId:randomUUID(),signal,arguments:{application:'example.apps/logs',operation:'search',parameters:'{"query":"allowed"}'}} as Parameters<typeof executeApplicationCall>[1],transport)
  t.after(()=>transport.dispose())
  await projectTarget(2,other)
  await applications.saveDefault(owner,{requestId:randomUUID(),expectedVersion:preference.version,subject,connectionId:other})
  assert.equal(JSON.parse(await execute(run)).status,200)
  assert.deepEqual(authorization,['Bearer plan-approved'])
  await applications.saveOwnerPermissions(owner,{requestId:randomUUID(),expectedVersion:1,grants:[grant(other)]})
  await assert.rejects(execute(run),{code:'teloa/forbidden'})
  assert.deepEqual(authorization,['Bearer plan-approved'])
  await plans.change(owner,{requestId:randomUUID(),planId:plan.id,expectedVersion:plan.version,action:'pause'})
  const db=await pool.connect();try{await db.query('begin');await assert.rejects(runs.executionAdmissionInTransaction(db,owner,run.id),{code:'teloa/forbidden'});await db.query('rollback')}finally{db.release()}
  assert.equal((await pool.query('select count(*)::int n from teloa_roles where owner_id=$1',[owner])).rows[0].n,0)
 }finally{await pool.end();await container.stop();await rm(temporary,{recursive:true,force:true})}
})
