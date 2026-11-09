import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Context} from '@deepseek-ai/cordis'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {createMcpToolDefinition} from '@deepseek-ai/dsh-mcp-client'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {LlmRuntime,LlmAdapter,ToolCallId,createUserMessage,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {setupDerivedResourceTest,derivedResourceFixture} from '../../backend/tests/derived-resource-test-fixture.ts'
import {taskReferenceReadTool} from '../../backend/src/work/task-run-reference.ts'
import {readDerivedResourceInputs} from '../../backend/src/work/derived-resource-sources.ts'
import {initializeArtifactProvenance} from '../../backend/src/work/artifact-provenance.ts'
import {initializeRoleMemorySources} from '../../backend/src/work/role-memory-sources.ts'
import {legacyRoleMemoryInputs} from '../../backend/tests/role-memory-input-test-fixture.ts'
import {localInputRecords,legacyBusinessRecordInputs} from '../../backend/tests/business-record-input-test-fixture.ts'
import {initializeBusinessRecords} from '../../backend/src/work/business-records.ts'
import {BusinessChangeSetService,initializeBusinessChangeSets} from '../../backend/src/work/business-change-sets.ts'
import {legacyBusinessChangeInputs} from '../../backend/tests/business-change-input-test-fixture.ts'
import {installArtifactInputGuard} from '../src/artifact-input-guard.ts'
import {registerTaskReferenceReader} from '../src/task-reference-reader.ts'
import {registerTaskToolGuard} from '../src/task-tool-guard.ts'
import {registerRoleMemoryTools,roleMemoryProposalToolName} from '../src/role-memory.ts'

for(const kind of ['read','explicit','legacy','legacy-memory','legacy-record','legacy-change'] as const)test('真实PG、TaskRun与ToolRuntime '+kind+'知识来源，SDK发送和无标记冷重放受同一撤回准入约束',{timeout:60000},async t=>{
 const environment=await setupDerivedResourceTest(),ctx=new Context();t.after(async()=>{await ctx.fiber.dispose();await environment.close()})
 const f=await derivedResourceFixture(environment,t,{allowedTools:[roleMemoryProposalToolName]})
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const sessionId=SessionId(f.sessionId),{agent}=await ctx.agents.create({sessionId,agentOptions:{provider:'resource-fixture',model:'fixture'}})
 agent.session.append('turn/start',{turn:0});agent.session.append('user/message',createUserMessage({source:{kind:'user',rpcId:f.run.nativeRequestId},content:[]}),{surfaceOp:'append'})
 ctx.tools.register(createMcpToolDefinition(ctx,{name:taskReferenceReadTool,rawName:'read_reference',description:'资料读取',inputSchema:{type:'object',properties:{id:{type:'string'},version:{type:'string'}},required:['id','version'],additionalProperties:false},call:async()=>{throw Error('私有资料不能退回公共目录')}}))
 registerTaskToolGuard(ctx,id=>f.runs.toolPolicy(f.owner,{sessionId:id}),[roleMemoryProposalToolName])
 t.after(registerTaskReferenceReader(ctx,f.readReference))
 let memory:Awaited<ReturnType<typeof f.propose>>
 if(kind!=='explicit'){
  const result=await ctx.tools.execute({agent,name:taskReferenceReadTool,arguments:{id:f.copy.document.resource.sourceId,version:f.copy.document.contentHash},callId:ToolCallId('read-fixed-knowledge'),signal:AbortSignal.timeout(5000)})
  assert.equal(result.isError,false,JSON.stringify(result));assert.equal((await readDerivedResourceInputs(f.pool,f.owner,[f.sessionId])).length,1)
  memory=await f.propose()
 }else{
  registerRoleMemoryTools(ctx,{owner:f.owner,run:async id=>{if(id!==sessionId)return null;const run=await f.runs.get(f.owner,{runId:f.run.id});assert.ok(run.roleId);assert.ok(run.roleVersion);return {...run,roleId:run.roleId,roleVersion:run.roleVersion}},scope:id=>f.runs.executionScope(f.owner,{runId:id}),create:(actor,input,producer)=>f.memories.createForRun(actor,input,producer)})
  const result=await ctx.tools.execute({agent,name:roleMemoryProposalToolName,arguments:{title:'显式知识经验',markdown:'核对原订单和七天退款窗口。',source:{kind:'knowledge',id:f.copy.document.knowledgeId,version:f.copy.document.bodyVersion}},callId:ToolCallId('propose-explicit-knowledge'),signal:AbortSignal.timeout(5000)})
  assert.equal(result.isError,false,JSON.stringify(result.content));const candidate=(await f.memories.list(f.human,{roleId:f.role.id}))[0]!
  memory=await f.memories.confirm(f.human,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:candidate.stateVersion})
  assert.deepEqual(await readDerivedResourceInputs(f.pool,f.owner,[f.sessionId]),[])
 }
 await f.consume(f.sessionId,undefined,memory)
 const next=SessionId(f.session())
 if(kind==='legacy-memory'){
  await f.consume(next,undefined,memory)
  await legacyRoleMemoryInputs(f.pool,f.owner,[memory.id])
  await initializeRoleMemorySources(f.pool)
 }
 if(kind==='legacy-record'){
  const r=await localInputRecords(f),origin=f.session(false,r.scope);await f.consume(origin,undefined,memory)
  const record=(await r.records.batch({...r.actor,sessionId:origin},{requestId:randomUUID(),scope:r.scope,operations:[{operation:'create',type:'ticket',title:'旧资料工单',summary:'固定资料来源',fields:[{name:'status',value:'核对中'}]}]},{sessionId:origin,messageId:randomUUID(),seq:1})).items[0]!
  await r.records.get({...r.actor,sessionId:next},{scope:r.scope,type:'ticket',id:record.id})
  await legacyBusinessRecordInputs(f.pool,f.owner,[record.id]);await initializeBusinessRecords(f.pool)
 }
 if(kind==='legacy-change'){
  const r=await localInputRecords(f),origin=f.session(false,r.scope);await f.consume(origin,undefined,memory)
  const changes=new BusinessChangeSetService(f.pool,{id:randomUUID,now:()=>new Date().toISOString()},r.records)
  const draft=await changes.prepare({...r.actor,sessionId:origin},{requestId:randomUUID(),scope:r.scope,operations:[{operation:'create',type:'ticket',title:'旧资料草稿',summary:'固定资料来源',fields:[{name:'status',value:'待核对'}]}]},{sessionId:origin,messageId:randomUUID(),seq:1,fingerprint:randomUUID()})
  await changes.get({...r.actor,sessionId:next},{changeSetId:draft.id})
  await legacyBusinessChangeInputs(f.pool,f.owner,[draft.id]);await initializeBusinessChangeSets(f.pool)
 }
 const artifact=await f.save()
 if(kind==='legacy'){
  // 保留真实工具读取和保存回执，仅回退到升级前缺少资料来源的冻结快照。
  await f.pool.query('alter table teloa_artifact_source_snapshots disable trigger teloa_artifact_source_snapshots_immutable; alter table teloa_artifact_input_backfills disable trigger teloa_artifact_input_backfills_immutable')
  try{
   await f.pool.query("update teloa_artifact_source_snapshots set provenance=provenance-'resources' where owner_id=$1 and artifact_id=$2",[f.owner,artifact.artifactId])
   await f.pool.query('delete from teloa_artifact_input_backfills where owner_id=$1 and artifact_id=$2',[f.owner,artifact.artifactId])
  }finally{await f.pool.query('alter table teloa_artifact_source_snapshots enable trigger teloa_artifact_source_snapshots_immutable; alter table teloa_artifact_input_backfills enable trigger teloa_artifact_input_backfills_immutable')}
  await initializeArtifactProvenance(f.pool)
 }
 // 旧成果场景只向后续会话输入成果，不能借另行绑定的记忆掩盖成果来源缺口。
 if(kind!=='legacy-memory'&&kind!=='legacy-record'&&kind!=='legacy-change')await f.consume(next,artifact.artifactId,kind==='legacy'?undefined:memory)
 let calls=0,block=false,enter!:()=>void,release!:()=>void
 const entered=new Promise<void>(done=>{enter=done}),gate=new Promise<void>(done=>{release=done});t.after(release)
 ctx.llm.registerAdapter(['resource-fixture'],new class extends LlmAdapter{
  override async resolveModel(provider:string,model:string){return {provider,id:model,name:model,inputModalities:['text'] as const}}
  async *stream(_request:GenerateOptions):AsyncIterable<StreamChunk>{calls++;if(block){enter();await gate}yield {type:'text-delta',index:0,text:'固定资料核验'};yield {type:'finish',reason:{kind:'stop'}}}
 }())
 // 生成适配器是合成的；准入、工具、数据库与持久来源使用真实实现，不声称外部模型完整执行。
 installArtifactInputGuard(ctx,{owner:f.owner,pool:f.pool,resolveRun:async()=>null})
 let currentSession=next
 const send=async()=>{for await(const _chunk of ctx.llm.stream({provider:'resource-fixture',model:'fixture',sessionId:currentSession,messages:[{role:'user',content:[{type:'text',text:'继续处理此前读取的结论'}]}]})){} }
 await send();assert.equal(calls,1)
 if(kind==='explicit'){
  await f.employee.revise(f.human,{requestId:randomUUID(),roleId:f.role.id,resourceId:f.original.id,expectedBodyVersion:f.copy.document.bodyVersion,expectedContentHash:f.copy.document.contentHash,markdown:'更新为三天退款窗口。'})
  await assert.rejects(send(),{code:'teloa/forbidden'});assert.equal(calls,1)
  currentSession=sessionId;await send();assert.equal(calls,2,'原Run保留旧知识经验的固定来源')
 }
 const admitted=calls
 block=true;const pending=send();await Promise.race([entered,pending.then(()=>{throw Error('未进入provider')})])
 let withdrawn=false;const withdrawal=f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1}).then(()=>{withdrawn=true})
 try{
  let waiting=0;const deadline=Date.now()+3000
  while(Date.now()<deadline){waiting=(await f.pool.query("select count(*)::int n from pg_stat_activity where wait_event_type='Lock' and query like '%from teloa_resources%for update%' and cardinality(pg_blocking_pids(pid))>0")).rows[0].n;if(waiting)break;await new Promise<void>(done=>setImmediate(done))}
  assert.equal(waiting,1,'观察实际数据库锁等待');assert.equal(withdrawn,false)
 }finally{release();await pending;await withdrawal}
 assert.equal(calls,admitted+1)
 await assert.rejects(send(),error=>!!error&&typeof error==='object'&&'code'in error&&['teloa/source-unavailable','teloa/forbidden','teloa/resource-withdrawn'].includes(String(error.code)));assert.equal(calls,admitted+1,'压缩后没有标记和当前Run，也不能重新发送旧知识派生内容')
 assert.equal((await f.memories.readVersion(f.human,{roleId:f.role.id,memoryId:memory.id,version:1})).content.markdown,memory.content.markdown)
})
