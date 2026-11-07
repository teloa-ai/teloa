import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {Context} from '@deepseek-ai/cordis'
import {LlmRuntime,LlmAdapter,ToolCallId,createAssistantMessage,createToolResultMessage,createUserMessage,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm'
import {SessionId} from '@deepseek-ai/dsh-session'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from '../../backend/tests/postgres-test-lifecycle.ts'
import {ArtifactService,initializeArtifacts} from '../../backend/src/work/artifacts.ts'
import {initializeArtifactSnapshots} from '../../backend/src/work/artifact-snapshots.ts'
import {CollaborationService,initializeCollaboration} from '../../backend/src/work/collaboration.ts'
import {initializeRoles,RoleService} from '../../backend/src/work/roles.ts'
import {initializeBusinessSpaces} from '../../backend/src/work/business-spaces.ts'
import {initializeProjects,ProjectService} from '../../backend/src/work/projects.ts'
import {initializeProjectContext} from '../../backend/src/work/project-context.ts'
import {initializeProjectRuntime,ProjectRuntimeService,type ProjectRuntimeActor} from '../../backend/src/work/project-runtime.ts'
import {ProjectEmployeeService} from '../../backend/src/work/project-employees.ts'
import {registerProjectArtifactAccess} from '../../backend/src/work/project-artifact-access.ts'
import {ResourceService} from '../../backend/src/capabilities/resources.ts'
import {testRoleResponsibility} from '../../backend/tests/role-test-fixture.ts'
import {ArtifactFeedbackService,initializeArtifactFeedback} from '../../backend/src/work/artifact-feedback.ts'
import {ArtifactRevisionRequestService} from '../../backend/src/work/artifact-revision-requests.ts'
import {artifactInputReferences,installArtifactInputGuard,bindArtifactInputSources} from '../src/artifact-input-guard.ts'

let container:StartedPostgreSqlContainer,pool:Pool
before(async()=>{process.env.DOCKER_HOST='unix://'+join(homedir(),'.orbstack/run/docker.sock');process.env.TESTCONTAINERS_DOCKER_SOCKET_OVERRIDE='/var/run/docker.sock';container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeArtifactSnapshots(pool);await initializeArtifacts(pool);await initializeRoles(pool);await initializeCollaboration(pool);await initializeArtifactFeedback(pool)})
after(async()=>{await pool?.end();await stopTestContainer(container)})
class Adapter extends LlmAdapter{
 calls:GenerateOptions[]=[];fail=false
 override async resolveModel(provider:string,model:string){return {provider,id:model,name:model,inputModalities:['text'] as const}}
 async *stream(request:GenerateOptions):AsyncIterable<StreamChunk>{this.calls.push(request);if(this.fail)throw Error('synthetic provider receipt lost');yield {type:'text-delta',index:0,text:'synthetic'};yield {type:'finish',reason:{kind:'stop'}}}
}
async function fixture(t:{after:(fn:()=>unknown)=>void},history:unknown[]=[],beforeGuard?:(ctx:Context)=>void){
 const owner=randomUUID(),source={kind:'session' as const,id:randomUUID(),scope:'general',version:'fixture-v1',title:'本轮合成来源'},artifacts=new ArtifactService(pool,{id:randomUUID,now:()=>new Date().toISOString()},async()=>({source,sessionIds:[source.id]}))
 const saved=await artifacts.create(owner,{requestId:randomUUID(),source,content:{title:'合成成果',sections:[{id:'body',title:'正文',text:'合成原稿'}],snapshotIds:[],note:'本轮'}})
 const ctx=new Context();t.after(()=>ctx.fiber.dispose());await ctx.plugin(LlmRuntime);const adapter=new Adapter();ctx.llm.registerAdapter(['artifact-fixture'],adapter)
 beforeGuard?.(ctx)
 installArtifactInputGuard(ctx,{owner,pool,resolveRun:async()=>null,history:()=>history})
 const consume=async(text:string,sessionId:string|null=randomUUID())=>{const output=[];for await(const chunk of ctx.llm.stream({provider:'artifact-fixture',model:'synthetic',messages:[{role:'user',content:[{type:'text',text}]}],...(sessionId?{sessionId:SessionId(sessionId)}:{})}))output.push(chunk);return output}
 return {owner,source,artifacts,saved,ctx,adapter,consume,withdraw:()=>artifacts.withdraw(owner,{requestId:randomUUID(),artifactId:saved.artifactId,expectedVersion:1,source})}
}
test('识别正式固定引用/legacy Reader JSON/Run group+memory+revision，裸UUID不授予来源',()=>{
 const id=randomUUID(),other=randomUUID(),value=['[teloa-method-source:'+id+':v1]\n'+JSON.stringify({artifactId:id,version:2,source:{kind:'session',id:randomUUID()}}),JSON.stringify({groupContext:{files:[{kind:'artifact',id:other,version:3}]},memory:[{source:{kind:'artifact',id,version:1}}],artifactRevision:{artifactId:other,baseVersion:4}})]
 assert.deepEqual(artifactInputReferences(value),[{artifactId:id,version:1},{artifactId:id,version:2},{artifactId:other,version:3},{artifactId:other,version:4}].sort((a,b)=>a.artifactId.localeCompare(b.artifactId)||a.version-b.version))
 assert.deepEqual(artifactInputReferences({text:'仅提到 '+id}),[])
})
test('真实SDK llm/stream在owner输入已准备后撤回时拒绝provider，辅助无session也不能绕过',async t=>{
 const f=await fixture(t),prepared='[teloa-artifact-source:'+f.saved.artifactId+':v1]'
 await f.withdraw()
 await assert.rejects(f.consume(prepared),error=>typeof error==='object'&&error!==null&&Reflect.get(error,'code')==='teloa/source-unavailable')
 await assert.rejects(f.consume(prepared,null),error=>typeof error==='object'&&error!==null&&Reflect.get(error,'code')==='teloa/source-unavailable')
 assert.equal(f.adapter.calls.length,0)
})
test('真实SDK输入来源绑定保留，后续不带marker也拒绝；provider未知失败释放锁且不丢来源',async t=>{
 const f=await fixture(t),sessionId=randomUUID(),reference='[teloa-artifact-source:'+f.saved.artifactId+':v1]'
 f.adapter.fail=true;const failed=await f.consume(reference,sessionId),terminal=failed.at(-1)
 assert.equal(terminal?.type,'finish');assert.equal(terminal?.type==='finish'?terminal.reason.kind:undefined,'error')
 assert.equal(f.adapter.calls.length,1)
 await f.withdraw();f.adapter.fail=false
 await assert.rejects(f.consume('继续刚才的工作',sessionId),error=>typeof error==='object'&&error!==null&&Reflect.get(error,'code')==='teloa/source-unavailable')
 assert.equal(f.adapter.calls.length,1)
 assert.deepEqual(await f.artifacts.list(f.owner,{artifactId:f.saved.artifactId}),[f.saved])
})
test('真实SDK：项目成果在工具及最终模型输入处执行源成员限制，普通会话和无session辅助请求不能绕过',async t=>{
 const f=await fixture(t),identity={id:randomUUID,now:()=>new Date().toISOString()}
 await initializeBusinessSpaces(pool);await initializeProjects(pool);await initializeProjectContext(pool);await initializeProjectRuntime(pool)
 const role=await new RoleService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{name:'来源验收员工',kind:'employee',scopes:['general'],duty:'核对报告',dataScope:'项目资料',executionScope:'已授权工具',knowledge:[],skills:[],responsibility:testRoleResponsibility}})
 const project=await new ProjectService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{scope:'general',title:'来源项目',goal:'保留报告来源',state:'planning',dueDate:null,links:[],references:[]}})
 const members=new ProjectEmployeeService(pool);await members.change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:role.id,state:'active'}]})
 const worker=randomUUID(),actors=new Map<string,ProjectRuntimeActor>()
 const ordinary=(sessionId:string):ProjectRuntimeActor=>({sessionId,title:'真实宿主上下文',scope:'general',scopes:['general'],kind:'ordinary',submitted:false,running:false})
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async(owner,sessionId)=>{assert.equal(owner,f.owner);return actors.get(sessionId)??ordinary(sessionId)}});t.after(()=>runtime.dispose())
 for(const sessionId of [f.source.id,worker])await runtime.bind(f.owner,{requestId:randomUUID(),sessionId,projectId:project.id,expectedVersion:0,memoryMode:'off'})
 const prepared=await runtime.prepare(f.owner,{sessionId:f.source.id,messageId:randomUUID(),query:'生成报告'});assert.ok(prepared)
 await runtime.recordUsed(f.owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
 actors.set(worker,{...ordinary(worker),kind:'employee',roleId:role.id,roleKind:'employee',roleVersion:role.version})
 const resources=new ResourceService(pool,{list:async()=>({schema:'teloa.reference-list/v1',references:[]}),read:async()=>{throw Error('no resource bodies are needed')}},identity)
 t.after(registerProjectArtifactAccess(f.owner,runtime,resources))
 const saved=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:f.source,content:{...f.saved.content,note:'带固定项目来源的新成果'}}),marker='[teloa-artifact-source:'+saved.artifactId+':v1]'
 await assert.rejects(f.consume(marker),{code:'teloa/forbidden'})
 await assert.rejects(f.consume(marker,null),{code:'teloa/forbidden'})
 assert.equal(f.adapter.calls.length,0)
 await bindArtifactInputSources(f.owner,pool,worker,{artifactId:saved.artifactId,version:1})
 await f.consume(marker,worker);assert.equal(f.adapter.calls.length,1)
 await members.change(f.owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:1,changes:[{roleId:role.id,state:'removed'}]})
 await assert.rejects(bindArtifactInputSources(f.owner,pool,worker,{artifactId:saved.artifactId,version:1}),{code:'teloa/forbidden'})
 await assert.rejects(f.consume('继续归纳报告',worker),{code:'teloa/forbidden'})
 assert.equal(f.adapter.calls.length,1,'撤权后的摘要和历史重放均在 provider 前拒绝')
 assert.deepEqual(await f.artifacts.list(f.owner,{artifactId:saved.artifactId}),[saved])
})

test('群话题只剩messageId和裁剪正文时，真实SDK仍回溯原引用拒绝撤回来源',async t=>{
 const f=await fixture(t),groups=new CollaborationService(pool,{id:randomUUID,now:()=>new Date().toISOString()})
 const group=await groups.create(f.owner,{requestId:randomUUID(),expectedVersion:0,fields:{name:'本轮合成群',scope:'general',announcement:'合成引用',rules:{historyVisibleToNewMembers:true,draftsVisibleInGroup:true,mentionAllAllowed:true},memberRoleIds:[]}})
 const message=await groups.send(f.owner,{requestId:randomUUID(),groupId:group.id,expectedVersion:group.version,text:'本条话题含固定成果引用',references:[{kind:'artifact',id:f.saved.artifactId,version:1}]})
 await f.withdraw()
 await assert.rejects(f.consume(JSON.stringify({schema:'teloa.group-routing-input/v1',trigger:{messageId:message.id},topic:[{messageId:message.id,text:message.text}]})),error=>typeof error==='object'&&error!==null&&Reflect.get(error,'code')==='teloa/source-unavailable')
 assert.equal(f.adapter.calls.length,0)
})
test('反馈续改只剩原请求marker时，真实SDK不把已撤回来源送进意图路由',async t=>{
 const f=await fixture(t),feedback=await new ArtifactFeedbackService(pool,{id:randomUUID,now:()=>new Date().toISOString()}).add(f.owner,{requestId:randomUUID(),artifactId:f.saved.artifactId,version:1,source:f.source,sectionId:'body',text:'合成改动要求'})
 const request=await new ArtifactRevisionRequestService(pool,()=>new Date().toISOString()).request(f.owner,{requestId:randomUUID(),artifactId:f.saved.artifactId,baseVersion:1,feedbackId:feedback.id,sessionId:randomUUID()})
 await f.withdraw()
 await assert.rejects(f.consume('[teloa-revision:'+request.id+']'),error=>typeof error==='object'&&error!==null&&Reflect.get(error,'code')==='teloa/source-unavailable')
 assert.equal(f.adapter.calls.length,0)
})

test('工具结果和技能系统说明中自报的历史origin不冒称正式成果绑定，普通副本来源由服务端保存',async t=>{
 const f=await fixture(t);await f.withdraw()
 const copied=JSON.stringify({format:'synthetic-independent-copy/v1',origin:{artifactId:f.saved.artifactId,version:1},body:'独立副本自己的正文'}),callId=ToolCallId('read-owned-copy')
 const messages=[createAssistantMessage({source:{provider:'artifact-fixture',model:'synthetic'},content:[{type:'tool-call',id:callId,name:'read_public_copy',arguments:'{}'}]}),createToolResultMessage({callId,content:[{type:'text',text:copied}],isError:false})]
 const chunks=[];for await(const chunk of f.ctx.llm.stream({provider:'artifact-fixture',model:'synthetic',sessionId:SessionId(randomUUID()),system:'独立技能说明 '+copied,messages}))chunks.push(chunk)
 assert.equal(f.adapter.calls.length,1);assert.equal(chunks.at(-1)?.type,'finish')
})

test('旧会话压缩后丢失当前引用时，保留的原生方法tool-call元数据仍约束对象而不伪造版本',async t=>{
 const history:unknown[]=[],f=await fixture(t,history),sessionId=randomUUID(),callId=ToolCallId('legacy-source-read')
 const original=createAssistantMessage({source:{provider:'artifact-fixture',model:'synthetic'},content:[{type:'tool-call',id:callId,name:'teloa_method_source',arguments:JSON.stringify({artifactId:f.saved.artifactId})}]})
 history.push({type:'assistant/message',seq:1,data:{turn:1,message:original}})
 const frozen=JSON.stringify(history)
 await f.consume('旧上下文已压缩，此处没有artifactId',sessionId)
 assert.equal(f.adapter.calls.length,1)
 await f.withdraw()
 await assert.rejects(f.consume('继续当前上下文',sessionId),error=>typeof error==='object'&&error!==null&&Reflect.get(error,'code')==='teloa/source-unavailable')
 assert.equal(f.adapter.calls.length,1);assert.equal(JSON.stringify(history),frozen)
})

test('实际上下文stream监听刚读出的来源也必须在最内层provider准入前重新核对',async t=>{
 let f:Awaited<ReturnType<typeof fixture>>
 f=await fixture(t,[],ctx=>{ctx.on('llm/stream',async function*(request,next){
  await bindArtifactInputSources(f.owner,pool,String(request.sessionId),{artifactId:f.saved.artifactId,version:1})
  await f.withdraw()
  yield* next()
 },{global:true})})
 await assert.rejects(f.consume('本次上下文由真实宿主读取'),error=>typeof error==='object'&&error!==null&&Reflect.get(error,'code')==='teloa/source-unavailable')
 assert.equal(f.adapter.calls.length,0)
})

test('本人普通目标中的JSON示例不冒称受管成果引用，正式单行标记仍受守卫',async t=>{
 const f=await fixture(t);await f.withdraw()
 const text=JSON.stringify({artifactId:f.saved.artifactId,version:1,example:'只是格式说明，不是正式来源'})
 const messages=[createUserMessage({source:{kind:'user'},content:[{type:'text',text}]})]
 for await(const _ of f.ctx.llm.stream({provider:'artifact-fixture',model:'synthetic',sessionId:SessionId(randomUUID()),messages})){}
 assert.equal(f.adapter.calls.length,1)
 await assert.rejects(f.consume('[teloa-artifact-source:'+f.saved.artifactId+':v1]'),error=>typeof error==='object'&&error!==null&&Reflect.get(error,'code')==='teloa/source-unavailable')
 assert.equal(f.adapter.calls.length,1)
})
