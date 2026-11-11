import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Context} from '@deepseek-ai/cordis'
import {ToolRuntime,defineTool} from '@deepseek-ai/dsh-tools'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {LlmRuntime,ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {WorkError,projectKnowledgeToolNames,projectKnowledgeListInput,projectKnowledgeReadInput,projectArtifactReadInput,projectKnowledgeSearchInput,applicationCallToolName} from '@teloa/contract'
import type {ProjectKnowledgeService,ProjectRuntimePrepared} from '@teloa/backend'
import {registerProjectKnowledgeTools} from '../src/project-knowledge-tools.ts'
import {registerTaskToolGuard} from '../src/task-tool-guard.ts'
import {installSessionToolLoading,toolLoaderName} from '../src/tool-loading.ts'

test('真实原生工具链：只能使用宿主当前项目；自授权读取不放开任意参数、外部工具、停止或文本任务',async t=>{
 const ctx=new Context();t.after(()=>ctx.fiber.dispose())
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId('project-reader'),agentOptions:{provider:'test',model:'test'}})
 agent.session.append('turn/start',{turn:1});agent.session.append('user/message',createUserMessage({source:{kind:'user',rpcId:'request'},content:[{type:'text',text:'读当前项目资料'}]}),{surfaceOp:'append'})
 let available=true,bound=true,stopped=false,textOnly=false,checks=0,reads=0,otherCalls=0
 const prepared:ProjectRuntimePrepared={binding:{sessionId:agent.id,projectId:randomUUID(),version:1,generation:1,memoryMode:'off',title:'项目工作',contextVersion:0,settingsVersion:0},manifestId:randomUUID(),text:'项目背景',sources:[],reset:false,providerSessionId:'project-provider'}
 const service={
  runtime:{assertPreparedCurrentSync:()=>{checks++;if(!available)throw new WorkError('teloa/forbidden','项目成员已移出')}},
  list:async()=>({rows:[],artifacts:[],nextCursor:null}),
  read:async(...args:Parameters<ProjectKnowledgeService['read']>)=>{reads++;args[4]?.('分段事实');return {excerpt:'分段事实'}},
  readArtifact:async(...args:Parameters<ProjectKnowledgeService['readArtifact']>)=>{args[4]?.('附件事实');return {excerpt:'附件事实'}},
  search:async(...args:Parameters<ProjectKnowledgeService['search']>)=>{args[4]?.('命中事实');return {matches:[{excerpt:'命中事实'}]}},
 } as unknown as ProjectKnowledgeService
 const outside=[applicationCallToolName,'teloa_business_records_write','teloa_create_apply','teloa_get_skill_secret']
 for(const name of outside)ctx.tools.register(defineTool({name,description:name,parameters:{},output:{schema:{type:'string'},render:(_args,text)=>[{type:'text',text}]},execute:async()=>{otherCalls++;return '额外权限'}}))
 const checked:string[]=[]
 registerProjectKnowledgeTools(ctx,async sessionId=>bound&&sessionId===agent.id?{owner:'owner',service,prepared}:null,text=>checked.push(text))
 t.after(installSessionToolLoading(ctx))
 registerTaskToolGuard(ctx,async()=>({allowedTools:[],nativeRequestId:'request',stopRequested:stopped,textOnly}),projectKnowledgeToolNames)
 const call=(name:string,args:Record<string,unknown>)=>ctx.tools.execute({agent,name,arguments:args,callId:ToolCallId(randomUUID()),signal:AbortSignal.timeout(5000)})
 const args={projectResourceId:randomUUID(),resourceId:randomUUID(),resourceVersion:1,sourceVersion:'a'.repeat(64)},artifact={artifactId:randomUUID(),version:1},search={query:'事实'}
 const requests=[{},args,artifact,search]
 assert.equal((await call(projectKnowledgeToolNames[0],requests[0]!)).isError,false)
 assert.ok((await ctx.systemPrompt.assemble({agent,scope:agent})).tools.some(tool=>tool.name===projectKnowledgeToolNames[0]))
 bound=false
 assert.equal((await ctx.systemPrompt.assemble({agent,scope:agent})).tools.some(tool=>(projectKnowledgeToolNames as readonly string[]).includes(tool.name)),false,'非项目会话不广告项目读取能力')
 const loader=await call(toolLoaderName,{names:[projectKnowledgeToolNames[0]]});assert.equal(loader.isError,true,'加载器也不能从旧目录加载项目能力')
 for(const [index,name] of projectKnowledgeToolNames.entries())assert.equal((await call(name,requests[index]!)).isError,true)
 bound=true
 assert.equal((await call(projectKnowledgeToolNames[1],args)).isError,false);assert.equal(reads,1);assert.deepEqual(checked,['分段事实']);assert.ok(checks>=2)
 for(const extra of [{projectId:randomUUID()},{owner:'other'},{scope:'other'},{sessionId:'another'}])assert.equal((await call(projectKnowledgeToolNames[1],{...args,...extra})).isError,true)
 assert.equal((await call(projectKnowledgeToolNames[2],artifact)).isError,false)
 assert.equal((await call(projectKnowledgeToolNames[3],search)).isError,false)
 assert.deepEqual(checked,['分段事实','附件事实','命中事实'])
 for(const name of outside)assert.equal((await call(name,{})).isError,true,name)
 assert.equal(otherCalls,0)
 assert.equal((await call(projectKnowledgeToolNames[2],{...artifact,projectId:randomUUID()})).isError,true)
 assert.equal((await call(projectKnowledgeToolNames[3],{...search,scope:'general'})).isError,true)
 available=false;assert.equal((await call(projectKnowledgeToolNames[1],args)).isError,true);assert.equal(reads,1);available=true
 prepared.binding.sessionId='other';assert.equal((await call(projectKnowledgeToolNames[0],{})).isError,true);prepared.binding.sessionId=agent.id
 stopped=true;for(const [index,name] of projectKnowledgeToolNames.entries())assert.equal((await call(name,requests[index]!)).isError,true)
 stopped=false;textOnly=true
 for(const [index,name] of projectKnowledgeToolNames.entries())assert.equal((await call(name,requests[index]!)).isError,true)
 assert.equal(reads,1)
})
test('项目资料严格参数边界与分页上限',()=>{
 assert.deepEqual(projectKnowledgeListInput({}),{cursor:null,limit:30,query:''})
 for(const args of [{limit:0},{limit:101},{cursor:'project'},{query:'a'.repeat(201)},{projectId:randomUUID()}])assert.throws(()=>projectKnowledgeListInput(args),{code:'teloa/invalid-input'})
 const args={projectResourceId:randomUUID(),resourceId:randomUUID(),resourceVersion:1,sourceVersion:'a'.repeat(64)}
 assert.equal(projectKnowledgeReadInput(args).length,2000)
 for(const changed of [{offset:-1},{length:4001},{resourceVersion:0},{sourceVersion:'unknown'},{scope:'general'}])assert.throws(()=>projectKnowledgeReadInput({...args,...changed}),{code:'teloa/invalid-input'})
 const artifactId=randomUUID(),cursor='artifact:'+artifactId
 assert.equal(projectKnowledgeListInput({cursor}).cursor,cursor)
 assert.deepEqual(projectKnowledgeSearchInput({cursor,query:'证据'}),{cursor,query:'证据',limit:5})
 assert.deepEqual(projectArtifactReadInput({artifactId,version:1}),{artifactId,version:1,offset:0,length:2000})
 for(const bad of [{snapshotId:'outside'},{length:4001},{projectId:randomUUID()}])assert.throws(()=>projectArtifactReadInput({artifactId,version:1,...bad}),{code:'teloa/invalid-input'})
 for(const bad of [{query:''},{query:'证据',limit:11},{query:'证据',projectId:randomUUID()}])assert.throws(()=>projectKnowledgeSearchInput(bad),{code:'teloa/invalid-input'})
})
