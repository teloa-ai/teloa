import test,{before,after,type TestContext} from 'node:test'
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
import {RetrievalIndexService,RoleService,resolveConversationEmployeeMention,runContextToolNames,registerProjectArtifactAccess} from '@teloa/backend'
import {encodeEmployeeMention,readRetrievalSearchResult} from '@teloa/contract'
import {identity} from '../../backend/tests/role-work-test-fixture.ts'
import {testRoleResponsibility} from '../../backend/tests/role-test-fixture.ts'
import {setupDerivedResourceTest,derivedResourceFixture} from '../../backend/tests/derived-resource-test-fixture.ts'
import {readDerivedResourceInputs} from '../../backend/src/work/derived-resource-sources.ts'
import {readArtifactProvenance} from '../../backend/src/work/artifact-provenance.ts'
import {readRoleMemorySources} from '../../backend/src/work/role-memory-sources.ts'
import {createTaskRunKnowledgeInput} from '../src/task-run-knowledge-input.ts'
import {registerTaskRunContextTools} from '../src/task-run-context-tools.ts'
import {registerLocalRetrieval,knowledgeSearchToolName,embeddingProviderId,type EmbeddingServiceLike} from '../src/local-retrieval.ts'
import {registerTaskToolGuard} from '../src/task-tool-guard.ts'
import {registerEmployeeMentionContext} from '../src/employee-mention-context.ts'
import {readEmployeeMentionKnowledge,createEmployeeMentionResourceTarget} from '../src/employee-mention-knowledge.ts'
import {taskKnowledgeAuthorization} from '../src/task-run-dsh.ts'
import {installArtifactInputGuard} from '../src/artifact-input-guard.ts'
import {readSessionEvents} from '../src/session-events.ts'

let environment:Awaited<ReturnType<typeof setupDerivedResourceTest>>
before(async()=>{environment=await setupDerivedResourceTest()},{timeout:180000})
after(async()=>{await environment?.close()})
const text=(result:{content:readonly {type:string;text?:string}[]})=>result.content.flatMap(item=>item.type==='text'?[item.text??'']:[]).join('\n')
async function runtime(t:TestContext,session:string,requestId='knowledge-input'){
 const ctx=new Context();t.after(()=>ctx.fiber.dispose())
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId(session),agentOptions:{provider:'knowledge-input',model:'fixture'}})
 agent.session.append('turn/start',{turn:0});agent.session.append('user/message',createUserMessage({source:{kind:'user',rpcId:requestId},content:[{type:'text',text:'核对固定资料'}]}),{surfaceOp:'append'})
 const requests:GenerateOptions[]=[]
 ctx.llm.registerAdapter(['knowledge-input'],new class extends LlmAdapter{
  override async resolveModel(provider:string,model:string){return {provider,id:model,name:model,inputModalities:['text'] as const}}
  async *stream(input:GenerateOptions):AsyncIterable<StreamChunk>{requests.push(input);yield {type:'text-delta',index:0,text:'已核对资料'};yield {type:'finish',reason:{kind:'stop'}}}
 }())
 const call=(name:string,args:Record<string,unknown>)=>ctx.tools.execute({agent,name,arguments:args,callId:ToolCallId(randomUUID()),signal:AbortSignal.timeout(10000)})
 const send=async()=>{for await(const _chunk of ctx.llm.stream({provider:'knowledge-input',model:'fixture',sessionId:agent.session.id,messages:[{role:'user',content:[{type:'text',text:'继续处理上次结论'}]}]})){} }
 return {ctx,agent,requests,call,send}
}

test('真实固定Run词法检索与分段读取只登记已返回资料，普通更新保留旧版本，撤回后停止无标记外发',async t=>{
 const f=await derivedResourceFixture(environment,t,{extraKnowledge:true,allowedTools:[knowledgeSearchToolName]}),r=await runtime(t,f.sessionId,f.run.nativeRequestId)
 const input=createTaskRunKnowledgeInput({owner:f.owner,runs:async()=>f.runs,resources:async()=>f.resources})
 registerTaskRunContextTools(r.ctx,input.read,input.record)
 registerTaskToolGuard(r.ctx,id=>f.runs.toolPolicy(f.owner,{sessionId:id}),runContextToolNames)
 const local=registerLocalRetrieval(r.ctx,{owner:f.owner,conversation:async sessionId=>({ownerId:f.owner,sessionId,status:'ready',scopeIds:['general']}),requestedRoleId:async()=>null,role:async()=>f.role,readTaskPolicy:id=>f.runs.toolPolicy(f.owner,{sessionId:id}),taskAuthorization:async()=>{const target=await f.runs.executionScope(f.owner,{runId:f.run.id});return taskKnowledgeAuthorization(f.owner,target,f.role.scopes)},fixedTaskKnowledge:async(sessionId,signal)=>(await input.read(sessionId,signal))?.knowledge??null,recordFixedInput:input.record,humanActor:async()=>f.human,retrieval:async()=>{throw Error('词法检索不应访问索引')},embedding:()=>undefined,admit:work=>work(),log:()=>{}})
 t.after(()=>local.dispose());installArtifactInputGuard(r.ctx,{owner:f.owner,pool:f.pool,resolveRun:async()=>null})
 assert.equal((await input.read(f.sessionId,new AbortController().signal))!.knowledge.length,2)
 assert.deepEqual(await readDerivedResourceInputs(f.pool,f.owner,[f.sessionId]),[],'准备按需目录不是正文输入')
 const empty=await r.call(knowledgeSearchToolName,{query:'完全不匹配的qwerty'});assert.equal(empty.isError,false,text(empty));assert.equal(readRetrievalSearchResult(JSON.parse(text(empty))).results.length,0)
 assert.deepEqual(await readDerivedResourceInputs(f.pool,f.owner,[f.sessionId]),[])
 const found=await r.call(knowledgeSearchToolName,{query:'退款',limit:1});assert.equal(found.isError,false,text(found))
 const result=readRetrievalSearchResult(JSON.parse(text(found)));assert.equal(result.coverage.searched.length,2);assert.equal(result.results.length,1)
 assert.deepEqual((await readDerivedResourceInputs(f.pool,f.owner,[f.sessionId])).map(ref=>ref.id),[f.copy.document.resource.id])
 const memory=await f.propose(),artifact=await f.save()
 assert.deepEqual((await readRoleMemorySources(f.pool,f.owner,memory.id)).resources?.map(ref=>ref.id),[f.copy.document.resource.id])
 await f.employee.revise(f.human,{requestId:randomUUID(),roleId:f.role.id,resourceId:f.original.id,expectedBodyVersion:2,expectedContentHash:f.copy.document.contentHash,markdown:'# 新规则\n退款窗口为 3 天。'})
 const old=await r.call(knowledgeSearchToolName,{query:'退款'});assert.equal(old.isError,false,text(old));assert.match(text(old),/7 天/);assert.doesNotMatch(text(old),/3 天/)
 const extra=f.run.knowledge.find(item=>item.id===f.extra!.id)!,args={resourceId:extra.id,resourceVersion:extra.version,sourceVersion:extra.sourceVersion}
 assert.equal((await r.call('teloa_knowledge_read',{...args,offset:extra.text.length})).isError,false)
 assert.equal((await readDerivedResourceInputs(f.pool,f.owner,[f.sessionId])).length,1,'空片段不产生来源')
 await assert.rejects(input.record(f.sessionId,[{...extra,version:extra.version+1}],new AbortController().signal),{code:'teloa/forbidden'})
 const segment=await r.call('teloa_knowledge_read',{...args,length:5});assert.equal(segment.isError,false,text(segment));assert.equal((await readDerivedResourceInputs(f.pool,f.owner,[f.sessionId])).length,2)
 assert.deepEqual((await readArtifactProvenance(f.pool,f.owner,{artifactId:artifact.artifactId,version:1})).resources?.map(ref=>ref.id),[f.copy.document.resource.id],'后读片段不反向加入旧成果')
 await r.send();assert.equal(r.requests.length,1)
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await assert.rejects(r.send());assert.equal(r.requests.length,1)
 assert.equal((await r.call(knowledgeSearchToolName,{query:'退款'})).isError,true)
})

test('真实向量检索只登记最终限额内的摘录，界面试搜和覆盖目录不成为会话输入',async t=>{
 const f=await derivedResourceFixture(environment,t,{extraKnowledge:true}),sessionId=f.session(false),r=await runtime(t,sessionId),index=new RetrievalIndexService(f.pool,f.resources,identity)
 const profileHash='a'.repeat(64),embed=async(_kind:'query'|'passage',texts:string[])=>texts.map(()=>new Float32Array(1024).fill(1/32)),embedder={profileHash,embed}
 await index.enroll(f.human,{sourceIds:[f.copy.document.resource.sourceId,f.extra!.sourceId]});await index.buildPending(f.human,embedder,new AbortController().signal)
 const embedding:EmbeddingServiceLike={snapshot:()=>({providers:[{id:embeddingProviderId,location:'host-local',catalogId:'teloa.model.qwen3-embedding-0-6b',catalogVersion:'1.0.0',profileHash,variant:'fp32',totalMemoryBytes:16*1024**3,memoryRisk:false,preparation:{phase:'ready'}}]}),prepare:()=>{throw Error('不能下载模型')},cancelPreparation:async()=>{},embed:async(_id,input)=>({profileHash,vectors:await embed(input.kind,input.texts)})}
 const local=registerLocalRetrieval(r.ctx,{owner:f.owner,conversation:async id=>({ownerId:f.owner,sessionId:id,status:'ready',scopeIds:['general']}),requestedRoleId:async()=>null,role:async()=>null,readTaskPolicy:async()=>null,taskAuthorization:async()=>{throw Error('不是任务')},recordFixedInput:async()=>{throw Error('不是固定检索')},humanActor:async()=>f.human,retrieval:async()=>index,embedding:()=>embedding,admit:work=>work(),log:()=>{}})
 t.after(()=>local.dispose());installArtifactInputGuard(r.ctx,{owner:f.owner,pool:f.pool,resolveRun:async()=>null})
 await local.handle('retrieval/search',{query:'核对资料',limit:1},new AbortController().signal)
 assert.deepEqual(await readDerivedResourceInputs(f.pool,f.owner,[sessionId]),[])
 const searched=await r.call(knowledgeSearchToolName,{query:'核对资料',limit:1});assert.equal(searched.isError,false,text(searched))
 const result=readRetrievalSearchResult(JSON.parse(text(searched)));assert.equal(result.coverage.searched.length,2);assert.equal(result.results.length,1)
 const hit=result.results[0]!,refs=await readDerivedResourceInputs(f.pool,f.owner,[sessionId]);assert.deepEqual(refs.map(ref=>ref.id),[hit.resourceId]);assert.equal(refs[0]!.sourceVersion,hit.sourceVersion)
 const saved=await f.save(sessionId);await r.send()
 await f.resources.withdraw(f.human,{resourceId:hit.resourceId,expectedVersion:hit.resourceVersion})
 await assert.rejects(r.send(),{code:'teloa/source-unavailable'});assert.equal(r.requests.length,1)
 await assert.rejects(f.consume(f.session(),saved.artifactId),{code:'teloa/source-unavailable'})
})

test('真实员工提及知识仅在组装上下文时登记，撤回后移除旧提及也不能重放派生答复',async t=>{
 const f=await derivedResourceFixture(environment,t),sessionId=f.session(false),r=await runtime(t,sessionId),roles=new RoleService(f.pool,identity)
 const human={...f.human,scopeIds:['general','sales']},business=await f.knowledge.createPaste(human,{requestId:randomUUID(),title:'销售规则',markdown:'# 销售规则\n合同签订前核验报价。',category:'sop',topics:[],scopeIds:['sales']})
 const draft=await f.resources.create(human,{requestId:randomUUID(),title:business.item.title,sourceId:'knowledge_'+business.item.id,sourceVersion:business.version.contentHash,scopeIds:['sales']}),resource=await f.resources.apply(human,{draftId:draft.id,expectedVersion:draft.version})
 const role=await roles.create(f.owner,{requestId:randomUUID(),fields:{name:'销售员工',kind:'employee',scopes:['sales'],duty:'核验报价',dataScope:'当前业务',executionScope:'只读',skills:[],knowledge:[f.copy.document.resource.id,resource.id],responsibility:testRoleResponsibility}})
 await f.pool.query("update teloa_roles set state='active' where owner_id=$1 and id=$2",[f.owner,role.id])
 const resolve=(id:string,userText:string)=>resolveConversationEmployeeMention({owner:f.owner,role:roleId=>roles.get(f.owner,roleId),context:async current=>({sessionId:current,scopeId:'general',availableScopes:['general','sales'],eligible:current===sessionId,fingerprint:sessionId})},id,userText)
 const marker=encodeEmployeeMention({roleId:role.id,roleVersion:role.version}),selection=await resolve(sessionId,marker);assert.ok(selection);assert.equal(selection.scopeId,'sales','通用父会话推导唯一员工业务')
 const database={pool:f.pool,service:f.resources}
 await readEmployeeMentionKnowledge(database,f.owner,selection,new AbortController().signal)
 assert.deepEqual(await readDerivedResourceInputs(f.pool,f.owner,[sessionId]),[],'只预检材料不生成模型输入')
 const bridge=registerEmployeeMentionContext(r.ctx,{applies:async id=>id===sessionId,resolve,material:async(selected,_query,signal)=>{
  const loaded=await readEmployeeMentionKnowledge(database,f.owner,selected,signal??new AbortController().signal)
  return {knowledge:JSON.stringify(loaded.contents),experience:'',allowedTools:[],argumentRules:[],assertCurrent:selected.assertCurrent,recordInput:loaded.recordInput}
 }})
 t.after(()=>bridge.dispose());t.after(registerProjectArtifactAccess(f.owner,f.runtime,f.resources,createEmployeeMentionResourceTarget(f.owner,bridge.current)))
 installArtifactInputGuard(r.ctx,{owner:f.owner,pool:f.pool,resolveRun:async()=>null})
 const send=async(message:string)=>{r.agent.followup(createUserMessage({source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text:message}]}));await r.agent.whenIdle()}
 await send(marker+' 解释员工规则')
 assert.equal(r.requests.length,1);assert.match(JSON.stringify(r.requests[0]!.messages),/7 天/)
 assert.deepEqual(new Set((await readDerivedResourceInputs(f.pool,f.owner,[sessionId])).map(ref=>ref.id)),new Set([f.copy.document.resource.id,resource.id]))
 const saved=await f.save(sessionId)
 await f.consume(f.session(false,'sales'),saved.artifactId)
 await assert.rejects(f.consume(f.session(false),saved.artifactId),{code:'teloa/forbidden'},'其它通用会话不能借历史提及取得业务资料')
 await f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1})
 await send('不再提及员工，继续先前的结论')
 assert.equal(r.requests.length,1,'旧runtime材料被替换，持久来源仍约束后续模型请求')
 assert.ok(readSessionEvents(r.agent.session).some(event=>JSON.stringify(event.data).includes('7 天')),'原审计内容仍保留')
 await assert.rejects(f.consume(f.session(),saved.artifactId),{code:'teloa/source-unavailable'})
})
