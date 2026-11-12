import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,realpath,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from '../../backend/tests/postgres-test-lifecycle.ts'
import {TeamNativeWorkService,initializeTeloaDatabase,BusinessScopeService,BusinessSpaceService,RoleService,ConversationService,FileConversationRepository,ConversationWorkService,BusinessConfigurationDraftService,BusinessConversationBindingService,type ProjectRuntimeActor} from '@teloa/backend'
import {CollaborationService,ObjectConversationService,ProjectRuntimeService,ProjectService,RoleLifecycleService,TaskRunService} from '@teloa/backend'
import {MarketContentStore,IndustryLoadService,createIndustryLoadSource} from '@teloa/backend'
import {encodeEmployeeMention} from '@teloa/contract'
import {testRoleResponsibility} from '../../backend/tests/role-test-fixture.ts'
import {ProjectEmployeeService} from '../../backend/src/work/project-employees.ts'
import {createTeamNativeScopeInspector} from '../src/team-native-work-scope.ts'
import {lockTeamWorkLifecycle,beginTeamUnload} from '../../backend/src/work/team-work-lifecycle.ts'
import {createUserMessage,ToolCallId} from '@deepseek-ai/dsh-llm'
import {TeamService} from '@deepseek-ai/dsh-experimental-agent-team'
import {defineTool} from '@deepseek-ai/dsh-tools'
import {WorkAccess} from '@teloa/backend'
import {createTeamNativeWorkHost,teamNativeWorkHost} from '../src/team-native-work.ts'
import {createRoleNativeRetirementRecovery,createTeamNativeUnloadRecovery,recoverTeamNativeWork} from '../src/team-native-work-recovery.ts'
import {createIndustryLoadsHandler} from '../src/industry-loads.ts'
import {createIndustryLoadApi} from '../../client/ui-workbench/src/client/industry-load-api.ts'
import {createRoleLifecycleApi} from '../../client/ui-workbench/src/client/role-lifecycle-api.ts'
import {applicationPackage} from '../../backend/tests/fixtures/application-package.ts'
import {createNativeWorkInput} from '../src/native-work-input.ts'
import {nativeInputIdentity} from '../src/native-input-access.ts'
import {patchedSessionFixture} from './fixtures/native-final-session.ts'
import {nativeHotCausalityFixture,hotGate,textAnswer,toolAnswer} from './fixtures/native-hot-causality.ts'
import {nativeHotSubagentFixture} from './fixtures/native-hot-subagent.ts'
import {patchedNativePackage} from './fixtures/native-patched-package.ts'
import {until} from './fixtures/native-subagent-admission.ts'
import {createProjectRuntimeAdapters} from '../src/project-runtime-adapters.ts'
import type {NativeInputCheckpoint,NativeProgressCheckpointInput,NativeInputRestore} from '../src/native-input-checkpoint.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},scope='team_native_test'
before(async()=>{container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:180000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const rows=async(owner:string)=>(await pool.query('select * from teloa_team_native_work where owner_id=$1 order by created_at,id',[owner])).rows
const restoreInput:NativeInputRestore=input=>Object.freeze({roots:Object.freeze(input.messages.map(item=>{const rpcId=Reflect.get(item.source,'rpcId'),value=nativeInputIdentity(item,typeof rpcId==='string'?rpcId:undefined);return Object.freeze({sessionId:input.sessionId,...value,nativeRequestId:value.nativeRequestId??null})})),assertCurrent:()=>{input.signal.throwIfAborted();return undefined}})
async function drain(owner:string){
 const db=await pool.connect()
 try{await db.query('begin');await lockTeamWorkLifecycle(db,owner,scope);await beginTeamUnload(db,owner,{scope,loadId:randomUUID(),requestId:randomUUID(),mappingHash:'d'.repeat(64),now:identity.now()});await db.query('commit')}catch(error){await db.query('rollback');throw error}finally{db.release()}
}
async function fixture(t:TestContext,outstanding=()=>false,checkpoint?:NativeInputCheckpoint,canRestore=false){
 const owner=randomUUID(),root=await realpath(await mkdtemp(join(tmpdir(),'teloa-native-team-')))
 t.after(()=>rm(root,{recursive:true,force:true}))
 const service=new TeamNativeWorkService(pool,identity),checkpoints:NativeProgressCheckpointInput[]=[]
 const f=await nativeHotCausalityFixture(t,{persistenceRoot:root,...canRestore?{restore:restoreInput}:{},...checkpoint?{checkpoint}:{},team:ctx=>createTeamNativeWorkHost(ctx,{owner,runtimeId:randomUUID(),service,inspect:async()=>({scopes:[scope],binding:'a'.repeat(64)}),outstanding}),progress:async input=>{checkpoints.push(input)}})
 return {...f,owner,service,checkpoints,root}
}

test('员工待归档保留原生轮次，宿主冷读真实终态后按原退役回执归档',{timeout:30000},async t=>{
 const owner=randomUUID(),root=await realpath(await mkdtemp(join(tmpdir(),'teloa-role-retirement-')))
 t.after(()=>rm(root,{recursive:true,force:true}))
 const roles=new RoleService(pool,identity),role=await roles.create(owner,{requestId:randomUUID(),fields:{name:'核对员',kind:'employee',scopes:['general'],duty:'核对',dataScope:'已授权',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility}})
 const ledger=new TeamNativeWorkService(pool,identity)
 const inspect=createTeamNativeScopeInspector({owner,excluded:()=>false,inspect:async(_db,sessionId)=>({sessionId,title:'员工对话',kind:'employee',scope:'general',roleId:role.id,roleVersion:role.version,submitted:false,running:false}),ordinaryScope:async()=>undefined,runState:async()=>undefined})
 const f=await nativeHotCausalityFixture(t,{persistenceRoot:root,team:ctx=>createTeamNativeWorkHost(ctx,{owner,runtimeId:randomUUID(),service:ledger,inspect,outstanding:()=>false})})
 const save=ledger.checkpoint.bind(ledger)
 ledger.checkpoint=async(...args)=>{if(args[2].terminal)throw Error('终态写库失败');await save(...args)}
 const gate=hotGate();t.after(gate.release);f.adapter.prepareGate=gate;f.adapter.scripts.push(textAnswer)
 const input=await f.send('原员工会话');await gate.entered
 assert.deepEqual((await rows(owner))[0].role_ids,[role.id])
 let now=Date.now()
 const clock={...identity,now:()=>new Date(now).toISOString()},lifecycle=new RoleLifecycleService(pool,clock)
 const page=createRoleLifecycleApi((endpoint,command)=>{assert.equal(endpoint,'roles/lifecycle');return lifecycle.change(owner,command)})
 const reason='结束当前岗位工作',pending=await page.change(role.id,role.version,'retire',reason)
 assert.equal(pending.appliedVersion,null);assert.equal(pending.role.state,'active');assert.equal(page.pending(),undefined)
 assert.deepEqual((await roles.list(owner,{}))[0]?.retirement,pending.role.retirement)
 await assert.rejects(f.send('新员工会话消息',f.other,false),{code:'teloa/conflict',details:{reason:'role-retiring'}})
 gate.release();await f.agent.whenIdle()
 assert.equal((await rows(owner))[0].state,'accepted')
 await f.ctx.fiber.dispose()

 const restarted=await nativeHotCausalityFixture(t,{sessionIdPrefix:'retirement-restart',persistenceRoot:root,restore:restoreInput})
 const freshLedger=new TeamNativeWorkService(pool,identity),recover=createRoleNativeRetirementRecovery(restarted.ctx,owner,freshLedger)
 const freshLifecycle=new RoleLifecycleService(pool,clock),signal=AbortSignal.timeout(20_000),errors:string[]=[]
 assert.deepEqual(await freshLedger.pendingForRoleRetirement(randomUUID(),role.id),[])
 assert.equal(await recover(randomUUID(),signal),0)
 now+=6000
 await freshLifecycle.advancePendingRetirements(owner,signal,(_,code)=>errors.push(code),recover)
 assert.deepEqual(errors,[])
 const reopened=createRoleLifecycleApi((_endpoint,command)=>freshLifecycle.change(owner,command))
 const result=await reopened.change(role.id,role.version,'retire',reason)
 assert.equal(result.role.state,'retired');assert.equal(result.appliedVersion,role.version+1)
 const [work]=await rows(owner)
 assert.equal(work.message_id,input.id);assert.equal(work.state,'ended');assert.ok(work.terminal_evidence)
 assert.equal(restarted.ctx.agents.get(f.agent.id),undefined)
})

test('真实输入先登记再执行：待归档拒绝新输入，原轮次仍完成模型与工具并结清',{timeout:20000},async t=>{
 const gate=hotGate();t.after(gate.release)
 const f=await fixture(t);f.adapter.prepareGate=gate;f.adapter.scripts.push(toolAnswer,textAnswer)
 const message=await f.send('native-team-first');await gate.entered
 const [accepted]=await rows(f.owner);assert.equal(accepted.state,'accepted');assert.equal(accepted.message_id,message.id);assert.ok(accepted.accepted_evidence)
 await drain(f.owner)
 await assert.rejects(f.send('native-team-new'),error=>Reflect.get(error as object,'details')?.reason==='team-draining')
 assert.equal((await rows(f.owner)).length,1)
 gate.release();await f.agent.whenIdle()
 const [ended]=await rows(f.owner);assert.equal(ended.state,'ended');assert.ok(ended.terminal_evidence)
 assert.equal(f.adapter.requests.length,2);assert.equal(f.counters.tools,1)
 const terminal=f.checkpoints.find(input=>input.phase==='turn-end');assert.equal(ended.terminal_evidence.seq,terminal?.snapshot.events.at(-1)?.seq)
})

for(const mode of ['manual','scheduler'] as const)test(`原生结束及撤回回执丢失后，${mode==='manual'?'页面原请求':'常驻核对'}冷读日志完成原归档`,{timeout:30000},async t=>{
 const f=await fixture(t,()=>false,undefined,true),market=new MarketContentStore(pool,identity),pack=applicationPackage({skill:false})
 let now=Date.now()
 const loads=new IndustryLoadService(pool,{...identity,now:()=>new Date(now).toISOString()},createIndustryLoadSource(market))
 const {content}=await market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'原生归档'},manifestPath:'teloa.json',files:[
  {path:'teloa.json',bytes:new TextEncoder().encode(JSON.stringify({...pack.manifest,scope,purpose:'team'}))},...pack.files.filter(file=>file.path!=='teloa.json'),
 ]})
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(f.owner)
 const load=await loads.create(f.owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const signal=AbortSignal.timeout(20_000),command={requestId:randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash}
 let journal:string|null=null
 const journalPort={read:()=>journal,write:(value:string)=>{journal=value},clear:()=>{journal=null}}
 const original=createIndustryLoadsHandler(f.owner,async()=>loads,createTeamNativeUnloadRecovery(f.ctx,f.owner,f.service))
 const page=createIndustryLoadApi((endpoint,input)=>original(endpoint,input,signal),undefined,journalPort)
 const save=f.service.checkpoint.bind(f.service)
 f.service.checkpoint=async(...args)=>{if(args[2].terminal)throw Error('模拟终态写库故障');await save(...args)}
 f.service.cancelled=async()=>{throw Error('模拟撤回写库故障')}
 const gate=hotGate();t.after(gate.release);f.adapter.prepareGate=gate;f.adapter.scripts.push(textAnswer)
 const finished=await f.send('recover-finished');await gate.entered
 const removed=await f.send('recover-removed',f.other,false)
 const pending=await page.unload(command)
 assert.equal(pending.status,'active');assert.equal(pending.pendingUnload?.requestId,command.requestId)
 assert.deepEqual(pending.pendingUnload?.blockers.map(item=>item.kind),['native-input','native-input'])
 assert.ok(journal)
 await assert.rejects(f.send('new-input-blocked',f.other,false),error=>Reflect.get(error as object,'details')?.reason==='team-draining')
 f.other.inbox.remove(removed.id)
 await assert.rejects(teamNativeWorkHost(f.ctx)!.flush(),/撤回写库故障/)
 gate.release();await f.agent.whenIdle()
 assert.ok(f.checkpoints.some(input=>input.phase==='turn-end'&&input.snapshot.events.at(-1)?.type==='turn/end'))
 assert.deepEqual((await rows(f.owner)).map(row=>row.state),['accepted','accepted'])
 await f.ctx.fiber.dispose()

 const restarted=await nativeHotCausalityFixture(t,{sessionIdPrefix:'archive-restart',persistenceRoot:f.root,restore:restoreInput})
 const ledger=new TeamNativeWorkService(pool,identity),recover=createTeamNativeUnloadRecovery(restarted.ctx,f.owner,ledger)
 assert.equal(await recover({...command,requestId:randomUUID()},signal),0)
 assert.deepEqual(await ledger.pendingForUnload(randomUUID(),command),[])
 const handler=createIndustryLoadsHandler(f.owner,async()=>loads,recover)
 const reopened=createIndustryLoadApi((endpoint,input)=>handler(endpoint,input,signal),undefined,journalPort)
 if(mode==='scheduler'){
  now+=6_000
  assert.deepEqual(await loads.advancePendingUnloads(f.owner,signal,undefined,recover),{checked:1,completed:1})
 }
 assert.equal((await reopened.recoverUnload()).status,'unloaded')
 assert.equal(journal,null)
 const states=(await rows(f.owner)).map(row=>[row.message_id,row.state,!!row.terminal_evidence])
 assert.deepEqual(states,[[finished.id,'ended',true],[removed.id,'cancelled',true]])
 assert.deepEqual(await ledger.pendingForUnload(f.owner,command),[])
 assert.equal(await recover(command,signal),0)
 for(const input of [finished,removed]){
  const fixed=nativeInputIdentity(input,Reflect.get(input.source,'rpcId'))
  await assert.rejects(ledger.continuing(f.owner,[{sessionId:input===finished?f.agent.id:f.other.id,...fixed,nativeRequestId:fixed.nativeRequestId??null}]),{code:'teloa/conflict'})
 }
 assert.equal(restarted.ctx.agents.get(f.agent.id),undefined)
 assert.equal(restarted.ctx.agents.get(f.other.id),undefined)
 assert.equal(restarted.adapter.requests.length,0)
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_load_unload_requests where owner_id=$1',[f.owner])).rows[0].count,1)
})

test('真实 append 前失败释放登记，append 后调用方抛错保留受理事实',{timeout:20000},async t=>{
 for(const append of [false,true]){
  const owner=randomUUID(),f=await patchedSessionFixture(t),service=new TeamNativeWorkService(pool,identity)
  f.ctx.provide('teloaTeamNativeWork' as never,createTeamNativeWorkHost(f.ctx,{owner,runtimeId:randomUUID(),service,inspect:async()=>({scopes:[scope],binding:'a'.repeat(64)}),outstanding:()=>false}) as never)
  const work=createNativeWorkInput(f.ctx,new WorkAccess());t.after(()=>work.close())
  const message=createUserMessage({source:{kind:'user',rpcId:'after-append'},content:[{type:'text',text:'受理边界'}]})
  await assert.rejects(work.withNewInput(f.agent,message,{producer:'prompt',identity:'boundary'},()=>{if(append)f.agent.inbox.append('next-turn',message);throw Error('caller failed')}),/caller failed/)
  const [row]=await rows(owner);assert.equal(row.state,append?'accepted':'rejected');assert.equal(!!row.accepted_evidence,append)
  assert.equal(f.agent.inbox.nextTurn.length,append?1:0)
 }
})

test('队列编辑保留原稿登记并仅执行最新版本，原文相同的编辑也不会重复占用',{timeout:20000},async t=>{
 const f=await fixture(t,()=>false,undefined,true),original=await f.send('editable-queue',f.agent,false)
 const edit=async(text:string)=>{
  const message={...f.agent.inbox.nextTurn[0]!,content:[{type:'text' as const,text}]}
  await f.work.withNewInput(f.agent,message,{producer:'queue',identity:'edit'},()=>{f.agent.inbox.replace(message.id,message)})
 }
 await edit('修改后的正文');await edit('修改后的正文')
 const pending=await rows(f.owner);assert.deepEqual(pending.map(row=>row.state),['cancelled','accepted']);assert.equal(new Set(pending.map(row=>row.message_id)).size,1);assert.equal(pending[0].message_id,original.id)
 f.adapter.scripts.push(textAnswer);await f.work.wakePending(f.agent);await f.agent.whenIdle()
 const done=await rows(f.owner);assert.deepEqual(done.map(row=>row.state),['cancelled','ended']);assert.equal(f.adapter.requests.length,1)
})

test('待归档拒绝修改队列的新内容，真实移除仍可释放阻塞；公开取消事件不能作证明',{timeout:20000},async t=>{
 const f=await fixture(t),original=await f.send('remove-queue',f.agent,false),host=teamNativeWorkHost(f.ctx)!
 const fake=await fixture(t);await fake.send('forged-discard',fake.agent,false)
 const forged={type:'agent/inbox/spliced',seq:fake.agent.session.seq,time:Date.now(),data:{target:'next-turn',start:0,removedCount:1,inserted:[],outcome:'canceled'}}
 fake.ctx.emit('session/event',fake.agent.session,forged as never);await teamNativeWorkHost(fake.ctx)!.flush();assert.equal((await rows(fake.owner))[0].state,'accepted')
 await drain(f.owner)
 const changed={...original,content:[{type:'text' as const,text:'归档期间的新内容'}]}
 await assert.rejects(f.work.withNewInput(f.agent,changed,{producer:'queue',identity:'edit'},()=>{f.agent.inbox.replace(original.id,changed)}),error=>Reflect.get(error as object,'details')?.reason==='team-draining')
 f.agent.inbox.remove(original.id);await host.flush();assert.equal((await rows(f.owner))[0].state,'cancelled')
 assert.equal(f.adapter.requests.length,0)
})

test('编辑发布前失败保留原队列，原请求可重试；取消持久化失败保留阻塞',{timeout:20000},async t=>{
 const f=await fixture(t),original=await f.send('failed-edit',f.agent,false),changed={...original,content:[{type:'text' as const,text:'新稿'}]}
 await assert.rejects(f.work.withNewInput(f.agent,changed,{producer:'queue',identity:'edit'},()=>{throw Error('edit failed')}),/edit failed/)
 assert.deepEqual((await rows(f.owner)).map(row=>row.state),['accepted','rejected'])
 await f.work.withNewInput(f.agent,changed,{producer:'queue',identity:'edit'},()=>{f.agent.inbox.replace(original.id,changed)})
 assert.deepEqual((await rows(f.owner)).map(row=>row.state),['cancelled','accepted'])
 f.service.cancelled=async()=>{throw Error('storage unavailable')}
 f.agent.inbox.remove(original.id)
 const host=teamNativeWorkHost(f.ctx)!
 await assert.rejects(host.flush(),/storage unavailable/)
 assert.equal((await rows(f.owner))[1].state,'accepted')
})

test('后台结果未处理不结清，独立新轮次不得误结清旧工作根',{timeout:20000},async t=>{
 let outstanding=true
 const f=await fixture(t,()=>outstanding);f.adapter.scripts.push(toolAnswer,textAnswer)
 const input=await f.send('pending-result');await f.agent.whenIdle()
 const [pending]=await rows(f.owner);assert.equal(pending.state,'accepted')
 const terminal=f.checkpoints.find(point=>point.phase==='turn-end')!;assert.ok(terminal)
 const fixed={id:pending.id,sessionId:f.agent.id,...nativeInputIdentity(input,'pending-result'),nativeRequestId:'pending-result',accepted:pending.accepted_evidence}
 assert.equal(recoverTeamNativeWork(terminal.snapshot,[fixed]).size,0)
 // 真实第二次独立输入合并到后续工作轮次，不用公开伪造 turn/end 清理旧根。
 outstanding=false;f.adapter.scripts.push(textAnswer)
 await f.send('next-independent');await f.agent.whenIdle()
 const found=await rows(f.owner)
 assert.equal(found[0].state,'accepted','未在本轮因果根中的旧后台工作必须仍待核对')
 assert.equal(found[1].state,'ended')
})

test('原工具捕获的真实续作在待归档期间仍可回流，结束后的迟到回调不能重新执行',{timeout:20000},async t=>{
 let outstanding=true
 const f=await fixture(t,()=>outstanding)
 let complete:ReturnType<typeof f.work.captureSubagentCompletion>|undefined,late:typeof complete
 f.setToolAction(async()=>{complete=f.work.captureSubagentCompletion(f.agent);late=f.work.captureSubagentCompletion(f.agent)})
 f.adapter.scripts.push(toolAnswer,textAnswer)
 const root=await f.send('root-with-result');await f.agent.whenIdle();assert.equal((await rows(f.owner))[0].state,'accepted')
 await drain(f.owner);outstanding=false;f.adapter.scripts.push(textAnswer)
 const result=createUserMessage({source:{kind:'subagent-settled',form:'notice',summary:'原工具结果',senderSessionId:f.other.id},content:[{type:'text',text:'原工具结果'}]})
 assert.ok(complete&&late)
 await complete({agent:f.agent,message:result,childId:'original-child'},()=>f.agent.followup(result));await f.agent.whenIdle()
 const found=await rows(f.owner);assert.equal(found.length,1);assert.equal(found[0].message_id,root.id);assert.equal(found[0].state,'ended')
 const extra=createUserMessage({source:{kind:'subagent-settled',form:'notice',summary:'迟到结果',senderSessionId:f.other.id},content:[{type:'text',text:'迟到结果'}]})
 await assert.rejects(late({agent:f.agent,message:extra,childId:'original-child'},()=>f.agent.followup(extra)),{code:'teloa/forbidden'})
 assert.ok(!f.events().some(event=>event.type==='user/message'&&event.data.id===extra.id))
})

test('终态写库等待期间先关闭原续作根，迟到回调不能穿过提交间隙',{timeout:20000},async t=>{
 const gate=hotGate();t.after(gate.release)
 const f=await fixture(t),save=f.service.checkpoint.bind(f.service)
 f.service.checkpoint=async(...args)=>{if(args[2].terminal)await gate.wait();return save(...args)}
 let late:ReturnType<typeof f.work.captureSubagentCompletion>|undefined
 f.setToolAction(async()=>{late=f.work.captureSubagentCompletion(f.agent)})
 f.adapter.scripts.push(toolAnswer,textAnswer);await f.send('terminal-commit-gap');await gate.entered
 assert.equal((await rows(f.owner))[0].state,'accepted');assert.ok(late)
 const message=createUserMessage({source:{kind:'subagent-settled',form:'notice',summary:'迟到',senderSessionId:f.other.id},content:[{type:'text',text:'迟到'}]})
 await assert.rejects(late({agent:f.agent,message,childId:f.other.id},()=>f.agent.followup(message)),{code:'teloa/forbidden'})
 gate.release();await f.agent.whenIdle();assert.equal((await rows(f.owner))[0].state,'ended')
})

test('真实JSONL冷恢复继承原登记，完成后撤销所恢复根的迟到续作',{timeout:20000},async t=>{
 const gate=hotGate();t.after(gate.release)
 const f=await fixture(t,()=>false,input=>gate.wait(input.signal))
 const message=await f.send('cold-team-root');await gate.entered
 await f.ctx.fiber.dispose();gate.release()
 assert.equal((await rows(f.owner))[0].state,'accepted')
 await drain(f.owner)
 const service=new TeamNativeWorkService(pool,identity)
 const restored=await nativeHotCausalityFixture(t,{sessionIdPrefix:'restorer',persistenceRoot:f.root,
  restore:restoreInput,
  team:ctx=>createTeamNativeWorkHost(ctx,{owner:f.owner,runtimeId:randomUUID(),service,inspect:async()=>({scopes:[scope],binding:'a'.repeat(64)}),outstanding:()=>false}),
 })
 let late:ReturnType<typeof restored.work.captureSubagentCompletion>|undefined
 restored.setToolAction(async exec=>{late=restored.work.captureSubagentCompletion(exec.agent!)})
 restored.adapter.scripts.push(toolAnswer,textAnswer)
 const {agent}=await restored.ctx.agents.resume({resumeSessionId:f.agent.id,agentOptions:{provider:'hot-test',model:'hot-model'}});await agent.whenIdle()
 const found=await rows(f.owner);assert.equal(found.length,1);assert.equal(found[0].message_id,message.id);assert.equal(found[0].state,'ended');assert.ok(late)
 const result=createUserMessage({source:{kind:'subagent-settled',form:'notice',summary:'迟到',senderSessionId:restored.other.id},content:[{type:'text',text:'迟到'}]})
 await assert.rejects(late({agent,message:result,childId:restored.other.id},()=>agent.followup(result)),{code:'teloa/conflict'})
 assert.equal(restored.adapter.requests.length,2)
})

test('手动续作保留原执行根并登记本次输入，结束后旧票据不能再派生新工作',{timeout:20000},async t=>{
 const f=await fixture(t);f.adapter.scripts.push(textAnswer)
 const original=await f.send('original-completed');await f.agent.whenIdle()
 const saved={header:f.agent.session.header,events:f.agent.session.snapshotEvents(),inheritedEventCount:f.agent.session.inheritedEventCount}
 const originalIdentity=nativeInputIdentity(original,'original-completed'),roots=[{sessionId:f.agent.id,...originalIdentity,nativeRequestId:originalIdentity.nativeRequestId??null}]
 f.ctx.provide('teloaResidentInputAdmission' as never,{acquire:async()=>null,continuation:async()=>({snapshot:saved,roots,lease:{assertCurrent(){}}})} as never)
 const continuation=createUserMessage({source:{kind:'plugin:teloa.session-continuation',continuationId:randomUUID(),form:'notice',summary:'本人继续原工作'},content:[{type:'text',text:'继续'}]})
 let late:ReturnType<typeof f.work.captureSubagentCompletion>|undefined
 f.setToolAction(async()=>{late=f.work.captureSubagentCompletion(f.agent)});f.adapter.scripts.push(toolAnswer,textAnswer)
 await f.work.withRunContinuation(f.agent,continuation,randomUUID(),new AbortController().signal);await f.agent.whenIdle()
 const found=await rows(f.owner);assert.equal(found.length,2);assert.deepEqual(found.map(row=>row.state),['ended','ended']);assert.equal(found[1].message_id,continuation.id);assert.ok(late)
 const result=createUserMessage({source:{kind:'subagent-settled',form:'notice',summary:'迟到',senderSessionId:f.other.id},content:[{type:'text',text:'迟到'}]})
 await assert.rejects(late({agent:f.agent,message:result,childId:f.other.id},()=>f.agent.followup(result)),{code:'teloa/conflict'})
})

test('销毁宿主不冒充用户完成，重启服务仍保留原受理登记',{timeout:20000},async t=>{
 const gate=hotGate();t.after(gate.release)
 const f=await fixture(t);f.adapter.prepareGate=gate;f.adapter.scripts.push(textAnswer)
 await f.send('host-disposed');await gate.entered
 f.agent.cancel({kind:'disposed'},{keepInbox:true});gate.release();await f.agent.whenIdle()
 assert.equal((await rows(f.owner))[0].state,'accepted')
 const restarted=new TeamNativeWorkService(pool,identity),row=(await rows(f.owner))[0]
 await assert.rejects(restarted.reserve(f.owner,{sessionId:row.session_id,messageId:row.message_id,nativeRequestId:row.native_request_id,payloadSha256:row.payload_sha256,runtimeId:randomUUID()},async()=>({scopes:[scope],binding:row.binding}),()=>{}),{code:'teloa/conflict'})
 assert.equal((await rows(f.owner))[0].state,'accepted')
})

test('明确取消且无待处理结果时，真实终态保存后可结束登记',{timeout:20000},async t=>{
 const gate=hotGate();t.after(gate.release)
 const f=await fixture(t);f.adapter.prepareGate=gate;f.adapter.scripts.push(textAnswer)
 await f.send('user-cancel');await gate.entered
 f.agent.cancel({kind:'user'},{keepInbox:true});gate.release();await f.agent.whenIdle()
 const [row]=await rows(f.owner);assert.equal(row.state,'ended');assert.ok(row.terminal_evidence)
 assert.equal(f.adapter.requests.length,0)
})

test('真实员工引用只归属本条输入的有效业务，普通/员工/任务/搭建身份分开核对',{timeout:20000},async t=>{
 const f=await patchedSessionFixture(t),owner=randomUUID(),space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 await BusinessScopeService.ensure(pool,owner,{scope,title:'原生工作',kind:'domain',spaceId:space.id})
 const role=await new RoleService(pool,identity).create(owner,{requestId:randomUUID(),fields:{name:'核对员',kind:'employee',scopes:[scope],duty:'核对',dataScope:'授权资料',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'reviewer'}}})
 let actor:ProjectRuntimeActor={sessionId:f.agent.id,title:'会话',scope:'general',submitted:false,running:false,kind:'ordinary'},business:string|undefined,state:string|undefined,excluded=false
 const inspect=createTeamNativeScopeInspector({owner,excluded:()=>excluded,inspect:async(_db,id)=>id===f.agent.id?actor:{...actor,sessionId:id,kind:'ordinary'},ordinaryScope:async()=>business,runState:async()=>state})
 const message=createUserMessage({source:{kind:'user'},content:[{type:'text',text:encodeEmployeeMention({roleId:role.id,roleVersion:role.version})}]})
 const db=await pool.connect()
 try{
  await db.query('begin')
  assert.deepEqual((await inspect(db,f.agent,message,'prompt'))?.scopes,['general',scope])
  assert.deepEqual((await inspect(db,f.agent,createUserMessage({source:{kind:'user'},content:[{type:'text',text:'继续普通会话'}]}),'prompt'))?.scopes,['general'],'不沿用上轮员工')
  business=scope;assert.deepEqual((await inspect(db,f.agent,message,'prompt'))?.scopes,[scope]);business=undefined
  actor={...actor,kind:'employee',scope,roleId:role.id,roleVersion:role.version};assert.deepEqual((await inspect(db,f.agent,message,'prompt'))?.scopes,[scope])
  actor={...actor,kind:'task',taskId:randomUUID()};state='active';assert.equal(await inspect(db,f.agent,message,'task-run'),null)
  state='ended';assert.deepEqual((await inspect(db,f.agent,message,'prompt'))?.scopes,[scope])
  actor={...actor,kind:'subagent',parentSessionId:f.other.id};assert.deepEqual((await inspect(db,f.agent,message,'prompt'))?.scopes,[scope])
  excluded=true;assert.equal(await inspect(db,f.agent,message,'prompt'),null)
  await db.query('rollback')
 }finally{db.release()}
})

test('真实协作群、项目会话和临时 Agent Team 按手动成员资格读取项目背景',{timeout:20000},async t=>{
 const f=await nativeHotSubagentFixture(t),owner=randomUUID()
 const team=await patchedNativePackage<{TeamService:typeof TeamService}>(t,{packageName:'@deepseek-ai/dsh-experimental-agent-team',compatBasename:'dsh-experimental-agent-team-0.2.1-rc.2-input-admission'})
 await f.ctx.plugin(team.namespace.TeamService,{maxMembers:4})
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 await BusinessScopeService.ensure(pool,owner,{scope,title:'调查业务',kind:'domain',spaceId:space.id})
 const roles=new RoleService(pool,identity)
 const employee=await roles.create(owner,{requestId:randomUUID(),fields:{name:'调查员',kind:'employee',scopes:[scope],duty:'核对证据',dataScope:'当前授权资料',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility}})
 const groups=new CollaborationService(pool,identity)
 const group=await groups.create(owner,{requestId:randomUUID(),expectedVersion:0,fields:{name:'调查协作',scope,announcement:'复核结果',rules:{historyVisibleToNewMembers:true,draftsVisibleInGroup:true,mentionAllAllowed:true},memberRoleIds:[employee.id]}})
 const project=await new ProjectService(pool,identity).create(owner,{requestId:randomUUID(),fields:{scope,title:'告警调查',goal:'内部调查项目目标',state:'planning',dueDate:null,links:[{kind:'group',id:group.id}],references:[]}})
 const directory=await mkdtemp(join(tmpdir(),'teloa-project-team-'));t.after(()=>rm(directory,{recursive:true,force:true}))
 const conversations=new ConversationService(new FileConversationRepository(join(directory,'conversations.json')),{
  create:async()=>assert.fail('验收沿用实际原生会话'),
  inspect:async sessionId=>assert.equal(sessionId,f.parent.id),
 },identity)
 await conversations.adopt(owner,{sessionId:f.parent.id,requestId:randomUUID(),title:'项目会话'})
 const inspect=(actor:string,sessionId:string)=>conversations.snapshotBySession(actor,sessionId)
 const links=new ObjectConversationService(pool,inspect,identity.now)
 const work=new ConversationWorkService(pool,identity.now,async(actor,id)=>({...await inspect(actor,id),submitted:false}))
 await work.setContext(owner,{requestId:randomUUID(),sessionId:f.parent.id,scopeId:scope,roleId:null,expectedVersion:0})
 const runs=new TaskRunService(pool,identity,inspect)
 const adapters=createProjectRuntimeAdapters(f.ctx,{owner,pool,conversations,links,runs:async()=>runs,
  resources:{readForIndexInTransaction:async()=>assert.fail('仅核对项目简报')},
  roleMemories:async()=>assert.fail('仅核对项目简报'),
 })
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:adapters.inspect,inspectInTransaction:adapters.inspectInTransaction})
 t.after(()=>runtime.dispose())
 const members=new ProjectEmployeeService(pool)
 const change=(expectedRevision:number,state:'active'|'removed')=>members.change(owner,{
  requestId:randomUUID(),projectId:project.id,expectedRevision,changes:[{roleId:employee.id,state}],
 })
 await runtime.bind(owner,{requestId:randomUUID(),sessionId:f.parent.id,projectId:project.id,expectedVersion:0,memoryMode:'off'})
 await links.change(owner,{requestId:randomUUID(),kind:'role',objectId:employee.id,expectedObjectVersion:employee.version,sessionId:f.parent.id,expectedLinkVersion:0,scopeId:scope,action:'link'})
 assert.deepEqual((await members.list(owner,{projectId:project.id})).rows,[])
 await assert.rejects(runtime.prepare(owner,{sessionId:f.parent.id,messageId:'before-add',query:'读取项目背景'}),{code:'teloa/forbidden'})
 await change(0,'active')

 let parentMessageId:string|undefined,teamSessionId:string|undefined,checked:Promise<string>|undefined
 f.setToolAction(async exec=>{
  const message=f.events().find(event=>event.type==='user/message'&&event.data.source.kind==='user')
  assert.ok(message?.type==='user/message'&&exec.agent)
  parentMessageId=message.data.id
  const prepared=await runtime.prepare(owner,{sessionId:f.parent.id,messageId:parentMessageId,query:'核对资料'})
  assert.ok(prepared)
  await runtime.recordUsed(owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
  const result=await f.ctx.agentTeams.spawnTeammate(exec.agent,{name:'helper',description:'临时复核',prompt:[{type:'text',text:'核对项目背景'}],context:'fresh',provider:'spawn',signal:exec.signal})
  teamSessionId=result.member.id
 })
 const toolName='probe_project_context',callId=ToolCallId('project-probe')
 f.adapter.childScripts.push([
  {type:'block-start',index:0,blockType:'tool-call'},
  {type:'tool-call-delta',index:0,id:callId,name:toolName,argumentsDelta:'{}'},
  {type:'block-end',index:0,block:{type:'tool-call',id:callId,name:toolName,arguments:'{}'}},
  {type:'finish',reason:{kind:'tool-calls'}},
 ])
 f.ctx.tools.register(defineTool({
  name:toolName,description:'核对临时协作的项目背景',parameters:{},
  output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
  async execute(_args,exec){
   checked=(async()=>{
    const child=exec.agent
    assert.ok(child&&parentMessageId)
    const actor=await adapters.inspect(owner,child.id)
    assert.equal(actor.kind,'subagent')
    assert.equal(actor.roleId,employee.id)
    assert.equal(actor.parentSessionId,f.parent.id)
    const input={sessionId:child.id,parentMessageId,messageId:'child-work',query:'核对项目背景'}
    const prepared=await runtime.prepare(owner,input)
    assert.ok(prepared)
    assert.equal(prepared.binding.projectId,project.id)
    assert.match(prepared.text,/内部调查项目目标/)
    await assert.rejects(runtime.bind(owner,{requestId:randomUUID(),sessionId:child.id,projectId:project.id,expectedVersion:prepared.binding.version,memoryMode:'off'}),{code:'teloa/forbidden'})
    const active=await members.list(owner,{projectId:project.id})
    assert.deepEqual(active.rows.map(row=>[row.roleId,row.state]),[[employee.id,'active']])
    await change(1,'removed')
    assert.throws(()=>runtime.assertPreparedCurrentSync(owner,prepared),{code:'teloa/version-conflict'})
    await assert.rejects(runtime.prepare(owner,{...input,messageId:'child-retry'}),{code:'teloa/forbidden'})
    return child.id
   })()
   await checked
   return '已核对'
  },
 }))
 await f.send('project-team-input')
 await until(()=>checked!==undefined)
 assert.equal(await checked,teamSessionId)
 assert.deepEqual((await roles.list(owner,{})).map(role=>role.id),[employee.id])
 assert.deepEqual((await groups.get(owner,{groupId:group.id})).members.flatMap(row=>row.roleId?[row.roleId]:[]),[employee.id])
 assert.deepEqual((await members.list(owner,{projectId:project.id})).rows.map(row=>[row.roleId,row.state]),[[employee.id,'removed']])
})

test('搭建会话从真实固定草案取范围，普通会话不能伪装搭建归属',{timeout:20000},async t=>{
 const owner=randomUUID(),root=await mkdtemp(join(tmpdir(),'native-team-binding-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const conversations=new ConversationService(new FileConversationRepository(join(root,'conversations.json')),{create:async id=>id,inspect:async()=>{}},identity)
 const drafts=new BusinessConfigurationDraftService(pool,identity),contexts=new ConversationWorkService(pool,identity.now,async(a,id)=>({...await conversations.bySession(a,id),submitted:false}))
 const bindings=new BusinessConversationBindingService(pool,identity,{drafts,contexts,conversations}),actor={ownerId:owner,scopeIds:[]}
 const input={requestId:randomUUID(),kind:'builder' as const,title:'搭建新团队'},binding=await bindings.reserve(actor,input)
 const native=await conversations.create(owner,{requestId:input.requestId,title:input.title});await bindings.bind(actor,{requestId:input.requestId,sessionId:native.sessionId})
 const ordinary=await conversations.create(owner,{requestId:randomUUID(),title:'普通会话'})
 const db=await pool.connect()
 try{await db.query('begin');const draft=(await db.query('select scope_id from teloa_business_configuration_drafts where owner_id=$1 and id=$2',[owner,binding.draftId])).rows[0];assert.equal(await bindings.nativeScopeInTransaction(db,owner,native),draft.scope_id);assert.equal(await bindings.nativeScopeInTransaction(db,owner,ordinary),undefined);await assert.rejects(bindings.nativeScopeInTransaction(db,randomUUID(),native),{code:'teloa/forbidden'});await db.query('rollback')}finally{db.release()}
})
