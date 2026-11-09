import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Context} from '@deepseek-ai/cordis'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {LlmRuntime,LlmAdapter,ToolCallId,createUserMessage,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {setupRoleWork,roleFixture,identity} from '../../backend/tests/role-work-test-fixture.ts'
import {initializeTeloaDatabase} from '../../backend/src/work/initialize-database.ts'
import {TaskRunService} from '../../backend/src/work/task-runs.ts'
import {WorkLineageService} from '../../backend/src/work/work-lineage.ts'
import {ObjectConversationService} from '../../backend/src/work/object-conversations.ts'
import {RoleMemoryService} from '../../backend/src/work/role-memory.ts'
import {TaskService} from '../../backend/src/work/tasks.ts'
import {ArtifactService} from '../../backend/src/work/artifacts.ts'
import {ArtifactAvailabilityService} from '../../backend/src/work/artifact-availability.ts'
import {installArtifactInputGuard} from '../src/artifact-input-guard.ts'
import {registerRoleMemoryTools,roleMemoryProposalToolName} from '../src/role-memory.ts'
import {registerTaskToolGuard} from '../src/task-tool-guard.ts'

for(const sourceKind of ['run','daily-digest','habit-digest','artifact','knowledge','self-feedback'] as const)test('真实PG与ToolRuntime：'+sourceKind+'经验经实际Run准备与模型守卫确认固定来源和撤回',{timeout:60000},async t=>{
 const f=await setupRoleWork(),ctx=new Context();t.after(async()=>{await ctx.fiber.dispose();await f.close()})
 await initializeTeloaDatabase(f.pool)
 const {owner,role,taskId}=await roleFixture(f.pool,'employee'),sessionId=SessionId('memory-source-'+randomUUID())
 await f.pool.query("update teloa_roles set state='active' where id=$1",[role.id])
 const db=await f.pool.connect()
 try{await db.query('begin');await new WorkLineageService(f.pool,identity).bindTask(db,owner,{taskId,source:{kind:'owner-task',taskId}});await db.query('commit')}finally{db.release()}
 const conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId,status:'ready'})
 const links=new ObjectConversationService(f.pool,inspect,identity.now),link=await links.change(owner,{requestId:randomUUID(),kind:'task',objectId:taskId,expectedObjectVersion:1,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(f.pool,identity,inspect),memory=new RoleMemoryService(f.pool,identity)
 const run=await runs.prepare(owner,{requestId:randomUUID(),taskId,expectedTaskVersion:1,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:link.version},undefined,undefined,undefined,async()=> 'ptc')
 const artifacts=new ArtifactService(f.pool,identity,async(_owner,source)=>({source,sessionIds:[]})),source={kind:'session' as const,id:'evidence-'+randomUUID(),scope:'general',title:'本轮原依据',version:'fixed'}
 const artifact=await artifacts.create(owner,{requestId:randomUUID(),source,content:{title:'固定原依据',sections:[{id:'body',title:'依据',text:'按订单修订核算退款'}],snapshotIds:[],note:'记忆来源'}})
 const input=await new ArtifactAvailabilityService(f.pool,identity.now).admitInput(owner,{sessionId,references:[{artifactId:artifact.artifactId,version:1}]});await input.release()
 assert.equal((await runs.claim(owner,{runId:run.id})).dispatch,true)
 await runs.record(owner,{runId:run.id,sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'active',turn:0,messageSeq:1}})
 assert.equal((await f.pool.query('select version from teloa_tasks where id=$1',[taskId])).rows[0].version,2)
 assert.equal(JSON.parse(run.inputText).task.version,1,'固定执行输入不随任务状态改写')
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId,agentOptions:{provider:'fixture',model:'fixture'}})
 agent.session.append('turn/start',{turn:0});agent.session.append('user/message',createUserMessage({source:{kind:'user',rpcId:run.nativeRequestId},content:[]}),{surfaceOp:'append'})
 registerRoleMemoryTools(ctx,{owner,run:async id=>{
  if(id!==sessionId)return null
  const current=await runs.get(owner,{runId:run.id});assert.ok(current.roleId);assert.ok(current.roleVersion)
  return {...current,roleId:current.roleId,roleVersion:current.roleVersion}
 },scope:id=>runs.executionScope(owner,{runId:id}),create:(actor,input,producer)=>memory.createForRun(actor,input,producer)})
 registerTaskToolGuard(ctx,id=>runs.toolPolicy(owner,{sessionId:id}),[roleMemoryProposalToolName])
 const args={title:'保留修订和退款规则',markdown:'按订单号取最新修订，退款从销售额扣减。'}
 let explicit:undefined|{kind:'artifact'|'knowledge';id:string;version:number}
 if(sourceKind==='artifact'){
  const fixed=await artifacts.create(owner,{requestId:randomUUID(),source:{...source,id:'explicit-'+randomUUID(),title:'显式独立依据'},content:{title:'显式独立依据',sections:[{id:'body',title:'正文',text:'这份引用没有本轮原资料限制'}],snapshotIds:[],note:'独立来源'}})
  explicit={kind:'artifact',id:fixed.artifactId,version:1}
 }else if(sourceKind==='knowledge'){
  const id=randomUUID(),sourceId=randomUUID(),at=identity.now()
  await f.pool.query("insert into teloa_knowledge_sources values($1,$2,'paste',$3)",[sourceId,owner,at])
  await f.pool.query("insert into teloa_knowledge_items(id,owner_id,request_id,request_spec,source_id,workspace_id,title,category,topics,scope_ids,current_version,status,created_at,updated_at) values($1,$2,$3,'{}',$4,'default','独立知识依据','sop','[]','[\"general\"]',1,'active',$5,$5)",[id,owner,randomUUID(),sourceId,at])
  await f.pool.query('insert into teloa_knowledge_versions(owner_id,knowledge_id,source_id,number,content_hash,bytes,markdown_path,created_at) values($1,$2,$3,1,$4,4,$5,$6)',[owner,id,sourceId,'a'.repeat(64),'fixture/manual/0001.md',at])
  explicit={kind:'knowledge',id,version:1}
 }
 const call=(callId:string,source?:unknown)=>ctx.tools.execute({agent,name:roleMemoryProposalToolName,arguments:{...args,...(source===undefined?{}:{source})},callId:ToolCallId(callId),signal:AbortSignal.timeout(5000)})
 const stale=await call('stale-task-source',{kind:'task',id:taskId,version:run.taskVersion})
 assert.equal(stale.isError,true);assert.match(JSON.stringify(stale.content),/任务来源版本已变化/)
 const human={ownerId:owner,kind:'human' as const};assert.deepEqual(await memory.list(human,{roleId:role.id}),[])
 const result=await call('current-run-source',explicit)
 assert.equal(result.isError,false,JSON.stringify(result.content))
 let candidate=(await memory.list(human,{roleId:role.id}))[0]!
 assert.equal(candidate.state,'candidate');assert.deepEqual(candidate.source,explicit??{kind:'run',id:run.id,version:1})
 assert.deepEqual(await memory.confirmedForRun(f.pool,owner,'general',role),[],'候选不注入下一任务')
 const replay=await call('current-run-source',explicit);assert.equal(replay.isError,false,JSON.stringify(replay.content));assert.equal((await memory.list(human,{roleId:role.id})).length,1,'同一真实工具调用回执幂等')
 await runs.record(owner,{runId:run.id,sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'ended',turn:0,messageSeq:1,endSeq:2,reason:'completed'}})
 assert.equal((await f.pool.query('select version from teloa_tasks where id=$1',[taskId])).rows[0].version,3)
 assert.equal((await call('after-run-ended')).isError,true,'结束运行不得再写候选')
 let confirmed=await memory.confirm(human,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:candidate.stateVersion})
 const cold=new RoleMemoryService(f.pool,identity)
 if(sourceKind==='daily-digest'||sourceKind==='habit-digest'){
  const logId=randomUUID(),at=identity.now()
  // 日志写入是存储夹具；此处验证真实下一Run及SDK发送仅靠日志记忆仍受来源约束。
  await f.pool.query(`insert into teloa_role_daily_logs(id,owner_id,role_id,role_version,kind,day,state,run_id,title,markdown,scope_ids,evidence,prune_hints,request_id,request_spec,created_at,discarded_at)
   values($1,$2,$3,$4,$5,$6::date,'kept',$7,'固定日志','已保存日志正文','["general"]',$8,'[]',$9,'{}',$10,null)`,[logId,owner,role.id,role.version,sourceKind,at.slice(0,10),sourceKind==='daily-digest'?run.id:null,JSON.stringify([{kind:'run',id:run.id,version:1,title:'原运行'}]),randomUUID(),at])
  const derived=await cold.remember(human,{requestId:randomUUID(),roleId:role.id,expectedRoleVersion:role.version,title:'日志派生经验',markdown:args.markdown,source:{kind:sourceKind,id:logId,version:1},visibility:{kind:'role',scopeIds:['general']}})
  await cold.withdraw(human,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:confirmed.stateVersion})
  candidate=derived;confirmed=derived
 }
 if(sourceKind==='self-feedback'){
  await cold.withdraw(human,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:confirmed.stateVersion})
  candidate=await cold.create(human,{requestId:randomUUID(),roleId:role.id,expectedRoleVersion:role.version,...args,source:{kind:'self-feedback',id:randomUUID(),version:1},visibility:{kind:'role',scopeIds:['general']}})
  confirmed=await cold.confirm(human,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:candidate.stateVersion})
 }
 assert.equal((await cold.list(human,{roleId:role.id}))[0]!.sourceAvailable,true)
 assert.deepEqual((await cold.confirmedForRun(f.pool,owner,'general',role)).map(x=>x.id),[candidate.id])
 assert.deepEqual(await cold.confirmedForRun(f.pool,owner,'research',role),[],'同一员工获准的另一业务范围不能读取本条经验')
 await assert.rejects(cold.confirmedForRun(f.pool,owner,'SOC',role),{code:'teloa/forbidden'},'未授予员工的业务范围直接拒绝')
 // 第二个真正准备的 Run 固定选中这条经验；发送只带普通消息，由守卫读取持久 Run 输入。
 const next=await new TaskService(f.pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'使用已确认经验',goal:'核对结论',scope:'general'},assignee:{roleId:role.id,expectedVersion:role.version}})
 const nextDb=await f.pool.connect();try{await nextDb.query('begin');await new WorkLineageService(f.pool,identity).bindTask(nextDb,owner,{taskId:next.id,source:{kind:'owner-task',taskId:next.id}});await nextDb.query('commit')}finally{nextDb.release()}
 const nextSession=SessionId('memory-consumer-'+randomUUID()),nextInspect=async(actor:string,id:string)=>({id:'conversation-'+id,ownerId:actor,sessionId:id,status:'ready'})
 const nextLink=await new ObjectConversationService(f.pool,nextInspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:next.id,expectedObjectVersion:1,sessionId:nextSession,expectedLinkVersion:0,action:'link'})
 const consuming=new TaskRunService(f.pool,identity,nextInspect,{allowedTools:[],roleMemory:(db,actor,target,selectedRole)=>cold.confirmedForRun(db,actor,target,selectedRole)})
 const fixed=await consuming.prepare(owner,{requestId:randomUUID(),taskId:next.id,expectedTaskVersion:1,roleId:role.id,expectedRoleVersion:role.version,sessionId:nextSession,expectedLinkVersion:nextLink.version},undefined,undefined,undefined,async()=> 'ptc')
 assert.deepEqual(fixed.memory.map(row=>row.id),[candidate.id])
 let providerCalls=0
 const provider=new class extends LlmAdapter{
  override async resolveModel(provider:string,model:string){return {provider,id:model,name:model,inputModalities:['text'] as const}}
  async *stream(_request:GenerateOptions):AsyncIterable<StreamChunk>{providerCalls++;yield {type:'text-delta',index:0,text:'合成核对'};yield {type:'finish',reason:{kind:'stop'}}}
 }()
 ctx.llm.registerAdapter(['memory-source-fixture'],provider)
 let coldReplay=false
 installArtifactInputGuard(ctx,{owner,pool:f.pool,resolveRun:async id=>coldReplay?null:consuming.sessionRun(owner,{sessionId:id})})
 const send=async()=>{for await(const _chunk of ctx.llm.stream({provider:'memory-source-fixture',model:'synthetic',sessionId:nextSession,messages:[{role:'user',content:[{type:'text',text:'继续核对'}]}]})){} }
 await send();assert.equal(providerCalls,1)
 if(sourceKind==='self-feedback')await cold.withdraw(human,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:confirmed.stateVersion})
 else await artifacts.withdraw(owner,{requestId:randomUUID(),artifactId:artifact.artifactId,expectedVersion:1,source})
 await assert.rejects(send(),{code:'teloa/source-unavailable'});assert.equal(providerCalls,1)
 coldReplay=true;await assert.rejects(send(),{code:'teloa/source-unavailable'});assert.equal(providerCalls,1,'没有当前Run和来源标记时，已登记记忆输入仍阻止压缩后的重放')
 const current=(await cold.list(human,{roleId:role.id})).find(row=>row.id===candidate.id)!
 if(sourceKind==='self-feedback')assert.equal(current.state,'withdrawn');else assert.equal(current.sourceAvailable,false)
 assert.equal((await cold.readVersion(human,{roleId:role.id,memoryId:candidate.id,version:1})).content.markdown,args.markdown)
 if(sourceKind!=='self-feedback')await cold.withdraw(human,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:confirmed.stateVersion})
 assert.deepEqual(await new RoleMemoryService(f.pool,identity).confirmedForRun(f.pool,owner,'general',role),[])
 assert.equal((await f.pool.query('select count(*) from teloa_role_memories where owner_id=$1',[owner])).rows[0].count,sourceKind==='daily-digest'||sourceKind==='habit-digest'||sourceKind==='self-feedback'?'2':'1')
})
