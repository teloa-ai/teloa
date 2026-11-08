import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Pool,stopTestContainer} from '../../backend/tests/postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {businessManagementFixture} from './business-management-fixture.ts'
import type {BusinessConversationAuthorizationPorts} from '../src/business-conversation-authorization.ts'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtemp,readdir,rm} from 'node:fs/promises'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Context} from '@deepseek-ai/cordis'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {LlmRuntime,ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {initializeResources} from '../../backend/src/capabilities/schema.ts'
import {ResourceService} from '../../backend/src/capabilities/resources.ts'
import {MarkdownKnowledgeService} from '../../backend/src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog,markdownKnowledgeReferenceId} from '../../backend/src/capabilities/markdown-knowledge-catalog.ts'
import {KnowledgeTreeService} from '../../backend/src/capabilities/knowledge-tree.ts'
import {KnowledgeResourceService} from '../../backend/src/capabilities/knowledge-resources.ts'
import {registerLibraryTools,libraryToolNames,type LibraryToolsPorts} from '../src/library-tools.ts'

let container:StartedPostgreSqlContainer,pool:ResourceService['pool'],root:string
before(async()=>{
 useLocalContainerRuntime()
 container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:6,connectionTimeoutMillis:3000});await initializeResources(pool)
 root=await mkdtemp(join(tmpdir(),'teloa-library-tools-'))
},{timeout:180_000})
after(async()=>{await pool?.end();await stopTestContainer(container);if(root)await rm(root,{recursive:true,force:true})})

async function setup(options:{instruction?:boolean;subagent?:boolean;ports?:Partial<LibraryToolsPorts>;authorization?:Partial<BusinessConversationAuthorizationPorts>}={}){
 const owner='test:'+randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},state={scope:'SOC',version:1,employee:false,task:false,requested:null as string|null,available:true,dbAuthorization:false,afterQuery:null as ((sql:string)=>void)|null}
 const servicePool=new Proxy(pool,{get(target,key){
  if(key==='connect')return async()=>{const client=await target.connect();return new Proxy(client,{get(db,property){
   if(property==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(db.query,db,args);state.afterQuery?.(String(args[0]));return result}
   const value=Reflect.get(db,property);return typeof value==='function'?value.bind(db):value
  }})}
  const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value
 }})
 const knowledge=new MarkdownKnowledgeService(servicePool,root,'default',identity),resources=new ResourceService(servicePool,new MarkdownKnowledgeCatalog(knowledge),identity),knowledgeTree=new KnowledgeTreeService(servicePool,'default',identity),knowledgeResources=new KnowledgeResourceService(servicePool,knowledge,resources)
 const actor={ownerId:owner,kind:'human' as const,scopeIds:['SOC']}
 const businessAuthorization=businessManagementFixture(owner,{isRoleConversation:async()=>state.employee,isTaskConversation:async()=>state.task,requestedRoleId:async()=>state.requested,context:async sessionId=>{if(state.dbAuthorization)await pool.query('select 1');return {sessionId,scopeId:state.scope,roleId:null,version:state.version,locked:true}},scopes:async()=>state.available?[{scope:'SOC',title:'安全运营'},{scope:'AppSec',title:'应用安全'}]:[],...options.authorization})
 const ctx=new Context();await ctx.plugin(LlmRuntime);await ctx.plugin(SystemPrompt);await ctx.plugin(ToolRuntime);await ctx.plugin(SessionStore);await ctx.plugin(SessionProjectionRegistry);await ctx.plugin(AgentRegistry);await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId('library-'+randomUUID()),...(options.subagent?{meta:{origin:'subagent' as const,delegationDepth:1}}:{}),agentOptions:{provider:'test',model:'test'}})
 const turn=()=>{agent.session.append('turn/start',{turn:0} as never);agent.session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:'按我的指令管理知识库和工作资料'}]}),{surfaceOp:'append'})}
 if(options.instruction!==false)turn()
 registerLibraryTools(ctx,{owner,businessAuthorization,services:async()=>({resources,knowledge,knowledgeTree,knowledgeResources}),...options.ports})
 let seq=0;const call=(suffix:string,args:Record<string,unknown>={},callId?:string)=>ctx.tools.execute({agent,name:suffix.startsWith('teloa_')?suffix:'teloa_library_'+suffix,arguments:args,callId:ToolCallId(callId??'library-'+ ++seq),signal:AbortSignal.timeout(10_000)})
 const save=async()=>knowledge.createPaste(actor,{requestId:randomUUID(),title:'排障手册',category:'sop',topics:[],scopeIds:['SOC'],markdown:'# 第一版\n'})
 const draft=async(saved:Awaited<ReturnType<typeof save>>)=>resources.create(actor,{requestId:randomUUID(),title:saved.item.title,sourceId:markdownKnowledgeReferenceId(saved.item.id),sourceVersion:saved.version.contentHash,scopeIds:['SOC']})
 return {ctx,agent,owner,actor,state,resources,knowledge,knowledgeTree,knowledgeResources,turn,call,save,draft}
}
const value=(result:Awaited<ReturnType<Awaited<ReturnType<typeof setup>>['call']>>)=>JSON.parse(result.content.filter(item=>item.type==='text').map(item=>item.text).join('\n'))
const files=async()=> (await readdir(root,{recursive:true})).filter(path=>path.endsWith('.md')).sort()
const databaseState=async(owner:string)=>{
 const tables=['teloa_knowledge_spaces','teloa_knowledge_nodes','teloa_knowledge_node_business_owners','teloa_knowledge_directory_operations','teloa_knowledge_sources','teloa_knowledge_items','teloa_knowledge_versions','teloa_knowledge_revision_requests','teloa_knowledge_resource_revisions','teloa_resource_drafts','teloa_resources']
 return Object.fromEntries(await Promise.all(tables.map(async table=>[table,(await pool.query('select to_jsonb(t) as value from '+table+' t where owner_id=$1 order by to_jsonb(t)::text',[owner])).rows.map(row=>row.value)])))
}

test('查询指令不能自行确认新版工作资料，原生确认缺席或未批准时无生效副作用',async t=>{
 for(const outcome of [undefined,'rejected','cancelled','unavailable'] as const){
  const f=await setup({instruction:false});t.after(()=>f.ctx.fiber.dispose())
  f.agent.session.append('turn/start',{turn:0} as never)
  f.agent.session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:'原文刚发生变化，但尚未确认新资料版本。请重新检索，没有有效证据就说明未知。'}]}),{surfaceOp:'append'})
  const saved=await f.save(),draft=await f.draft(saved);let approvals=0
  if(outcome)f.ctx.provide('approval',{request:async()=>{approvals++;return outcome}})
  const result=await f.call('apply',{draftId:draft.id,expectedVersion:1})
  assert.equal(result.isError,true,JSON.stringify({outcome,result}))
  assert.equal(approvals,outcome?1:0)
  const after=await f.resources.list(f.actor);assert.equal(after.resources.length,0);assert.equal(after.drafts.find(row=>row.id===draft.id)?.status,'draft')
 }
})

test('已生效资料的修订恢复撤回同样需要确认，目录读取不追加确认',async t=>{
 const f=await setup();t.after(()=>f.ctx.fiber.dispose());const saved=await f.save(),draft=await f.draft(saved),resource=await f.resources.apply(f.actor,{draftId:draft.id,expectedVersion:1})
 const base={knowledgeId:saved.item.id,expectedKnowledgeVersion:1,resourceId:resource.id,expectedResourceVersion:1};const before=await f.resources.list(f.actor)
 for(const [name,args] of [['revise',{...base,markdown:'# 不应保存'}],['restore',{...base,restoreVersion:1}],['withdraw',{resourceId:resource.id,expectedVersion:1}]] as const){
  assert.equal((await f.call(name,args)).isError,true,name);assert.deepEqual(await f.resources.list(f.actor),before);assert.equal((await f.knowledge.listVersions(f.actor,{knowledgeId:saved.item.id})).length,1)
 }
 assert.equal((await f.call('directory')).isError,false)
 assert.equal((await f.call('read_version',{knowledgeId:saved.item.id,version:1})).isError,false)
})

test('资料确认保留原生拒绝、never模式、Auto审核和等待期间指令身份',async t=>{
 for(const mode of ['deny','never','auto','changed'] as const){
  const f=await setup();t.after(()=>f.ctx.fiber.dispose());const saved=await f.save(),draft=await f.draft(saved);let approvals=0
  f.ctx.provide('approval',{config:{policy:mode==='never'||mode==='auto'?'never':'ask'},overrideOf:()=>undefined,request:async()=>{approvals++;if(mode==='changed')f.turn();return mode==='auto'?'rejected':'allowed-once'}})
  if(mode==='deny')f.ctx.on('tools/pre-execute',async()=>({kind:'deny',reason:'已有权限拒绝'}))
  if(mode==='auto')f.ctx.provide('permissionPresets',{current:()=> 'auto'})
  const result=await f.call('apply',{draftId:draft.id,expectedVersion:1})
  assert.equal(result.isError,true,JSON.stringify({mode,result}));assert.equal(approvals,mode==='auto'||mode==='changed'?1:0)
  assert.equal((await f.resources.list(f.actor)).resources.length,0)
 }
})

test('真实目录创建重命名移动同对象，版本拒绝与同call幂等',async t=>{
 const f=await setup();t.after(()=>f.ctx.fiber.dispose())
 const initial=value(await f.call('directory')),input={parentId:initial.tree.space.rootNodeId,title:'规范',expectedDirectoryRevision:initial.tree.space.directoryRevision}
 const created=await f.call('create_folder',input,'folder-1');assert.equal(created.isError,false,JSON.stringify(created))
 const folder=value(created).mutation;assert.deepEqual(value(await f.call('create_folder',input,'folder-1')),value(created))
 assert.deepEqual(['schema','ownerId','kind','id','title','version','state','sourceSession','sessionId'].map(key=>value(created)[key]),['teloa.library-result/v1',f.owner,'knowledge-node',folder.node.id,'规范',folder.space.directoryRevision,'active',f.agent.session.id,f.agent.session.id])
 assert.equal((await f.call('create_folder',{...input,title:'不同请求'},'folder-1')).isError,true)
 assert.equal((await f.call('rename',{nodeId:folder.node.id,title:'过期',expectedDirectoryRevision:input.expectedDirectoryRevision})).isError,true)
 const renamed=value(await f.call('rename',{nodeId:folder.node.id,title:'团队规范',expectedDirectoryRevision:folder.space.directoryRevision})).mutation
 const child=value(await f.call('create_folder',{parentId:initial.tree.space.rootNodeId,title:'子目录',expectedDirectoryRevision:renamed.space.directoryRevision},'folder-2')).mutation
 assert.notEqual(child.node.id,folder.node.id)
 const moved=value(await f.call('move',{nodeId:child.node.id,parentId:folder.node.id,expectedDirectoryRevision:child.space.directoryRevision})).mutation
 assert.equal(moved.node.parentId,folder.node.id);assert.equal(moved.node.id,child.node.id)
 assert.equal((await f.call('move',{nodeId:folder.node.id,parentId:child.node.id,expectedDirectoryRevision:moved.space.directoryRevision})).isError,true)
})

test('知识保存不产生工作资料；固定版本读取按原会话scope隔离',async t=>{
 const f=await setup();t.after(()=>f.ctx.fiber.dispose());const tree=value(await f.call('directory')).tree
 const input={title:'配置规则',category:'policy',topics:['规则'],scopeIds:['SOC'],markdown:'# 配置规则\n',parentId:tree.space.rootNodeId,expectedDirectoryRevision:tree.space.directoryRevision}
 const saved=await f.call('save',input,'save-1');assert.equal(saved.isError,false,JSON.stringify(saved));assert.deepEqual(value(await f.call('save',input,'save-1')),value(saved))
 const knowledge=value(saved).knowledge;assert.equal((await f.resources.list(f.actor)).resources.length,0)
 assert.equal(value(saved).id,knowledge.item.id);assert.equal(value(saved).state,'saved');assert.equal(value(saved).version,1)
 assert.equal(Object.hasOwn(knowledge.version,'markdown'),false)
 assert.equal(value(await f.call('versions',{knowledgeId:knowledge.item.id})).versions.length,1)
 assert.equal(value(await f.call('read_version',{knowledgeId:knowledge.item.id,version:1})).version.markdown,input.markdown)
 const secret=await f.knowledge.createPaste({...f.actor,scopeIds:['secret']},{requestId:randomUUID(),title:'私密资料',category:'policy',topics:[],scopeIds:['secret'],markdown:'private-body'})
 assert.equal((await f.call('read_version',{knowledgeId:secret.item.id,version:1})).isError,true)
 assert.ok(!JSON.stringify(value(await f.call('directory'))).includes('私密资料'))
 const large=await f.knowledge.createPaste(f.actor,{requestId:randomUUID(),title:'大资料',category:'reference',topics:[],scopeIds:['SOC'],markdown:'x'.repeat(256*1024+1)})
 const largeRead=await f.call('read_version',{knowledgeId:large.item.id,version:1});assert.equal(largeRead.isError,true);assert.ok(JSON.stringify(largeRead).includes('256 KiB'))
})

test('目录修改在真实事务中保护目标页面与文件夹子树范围，拒绝无副作用并保留CAS和本人UI行为',async t=>{
 const f=await setup();t.after(()=>f.ctx.fiber.dispose())
 let tree=await f.knowledgeTree.list(f.actor,{})
 const restricted=await f.knowledgeTree.createFolder(f.actor,{requestId:randomUUID(),parentId:tree.space.rootNodeId,title:'受限目录',expectedDirectoryRevision:tree.space.directoryRevision})
 const secret=await f.knowledge.createPaste({...f.actor,scopeIds:['secret']},{requestId:randomUUID(),title:'私密页',category:'policy',topics:[],scopeIds:['secret'],markdown:'secret',parentId:restricted.node.id,expectedDirectoryRevision:restricted.space.directoryRevision})
 tree=await f.knowledgeTree.list(f.actor,{})
 const secretPage=tree.nodes.find(node=>node.type==='page'&&node.knowledgeId===secret.item.id)!
 const count=async()=>Number((await pool.query('select count(*) from teloa_knowledge_directory_operations where owner_id=$1',[f.owner])).rows[0].count)
 const before=await count()
 for(const [name,args] of [
  ['rename',{nodeId:secretPage.id,title:'越界改名'}],
  ['rename',{nodeId:restricted.node.id,title:'越界目录名'}],
  ['move',{nodeId:restricted.node.id,parentId:tree.space.rootNodeId,position:0}]
 ] as const){
  const result=await f.call(name,{...args,expectedDirectoryRevision:tree.space.directoryRevision})
  assert.equal(result.isError,true,JSON.stringify(result));assert.ok(JSON.stringify(result).includes('无权执行'),JSON.stringify(result))
  assert.deepEqual(await f.knowledgeTree.list(f.actor,{}),tree);assert.equal(await count(),before)
 }
 const general=await f.save();tree=await f.knowledgeTree.list(f.actor,{})
 const generalPage=tree.nodes.find(node=>node.type==='page'&&node.knowledgeId===general.item.id)!
 const targetDenied=await f.call('move',{nodeId:generalPage.id,parentId:restricted.node.id,expectedDirectoryRevision:tree.space.directoryRevision})
 assert.equal(targetDenied.isError,true,JSON.stringify(targetDenied));assert.ok(JSON.stringify(targetDenied).includes('无权执行'),JSON.stringify(targetDenied))
 assert.deepEqual(await f.knowledgeTree.list(f.actor,{}),tree);assert.equal(await count(),before)
 const renamed=await f.call('rename',{nodeId:generalPage.id,title:'范围内改名',expectedDirectoryRevision:tree.space.directoryRevision},'scoped-rename')
 assert.equal(renamed.isError,false,JSON.stringify(renamed));assert.equal(value(renamed).mutation.node.id,generalPage.id)
 assert.equal((await f.call('rename',{nodeId:generalPage.id,title:'旧版本',expectedDirectoryRevision:tree.space.directoryRevision})).isError,true)
 tree=await f.knowledgeTree.list(f.actor,{})
 const clean=value(await f.call('create_folder',{parentId:tree.space.rootNodeId,title:'普通目录',expectedDirectoryRevision:tree.space.directoryRevision})).mutation
 const moved=await f.call('move',{nodeId:generalPage.id,parentId:clean.node.id,expectedDirectoryRevision:clean.space.directoryRevision})
 assert.equal(moved.isError,false,JSON.stringify(moved));assert.equal(value(moved).mutation.node.parentId,clean.node.id)
 tree=await f.knowledgeTree.list(f.actor,{})
 const uiRename=await f.knowledgeTree.renameNode(f.actor,{requestId:randomUUID(),nodeId:secretPage.id,title:'本人页面操作',expectedDirectoryRevision:tree.space.directoryRevision})
 assert.equal(uiRename.node.title,'本人页面操作')
 f.actor.scopeIds=['SOC','secret']
 const input={nodeId:restricted.node.id,parentId:clean.node.id,expectedDirectoryRevision:uiRename.space.directoryRevision}
 assert.equal((await f.call('move',input)).isError,true,'人工主体的其他范围不能扩大会话所选业务')
 const uiMove=await f.knowledgeTree.moveNode(f.actor,{...input,requestId:randomUUID()})
 assert.equal(uiMove.node.parentId,clean.node.id)
 f.actor.scopeIds=['SOC']
})

test('普通业务会话仅有SOC也能管理本人容器和SOC知识，不能读改general或secret页面',async t=>{
 const f=await setup();t.after(()=>f.ctx.fiber.dispose())
 const outside:Awaited<ReturnType<MarkdownKnowledgeService['createPaste']>>[]=[]
 for(const scope of ['general','secret'])outside.push(await f.knowledge.createPaste({...f.actor,scopeIds:[scope]},{requestId:randomUUID(),title:scope+' 页面',category:'policy',topics:[],scopeIds:[scope],markdown:scope+' 正文'}))
 f.actor.scopeIds=['SOC']
 const directory=await f.call('directory');assert.equal(directory.isError,false,JSON.stringify(directory))
 assert.deepEqual(value(directory).knowledge,[]);assert.equal(value(directory).tree.nodes.filter((node:{type:string})=>node.type==='page').length,0)
 const initial=value(directory).tree,folderResult=await f.call('create_folder',{parentId:initial.space.rootNodeId,title:'业务知识',expectedDirectoryRevision:initial.space.directoryRevision})
 assert.equal(folderResult.isError,false,JSON.stringify(folderResult));const folder=value(folderResult).mutation
 const saved=await f.call('save',{title:'SOC规范',category:'policy',topics:[],scopeIds:['SOC'],markdown:'# SOC规范\n',parentId:folder.node.id,expectedDirectoryRevision:folder.space.directoryRevision})
 assert.equal(saved.isError,false,JSON.stringify(saved));const knowledge=value(saved).knowledge
 assert.equal(value(await f.call('read_version',{knowledgeId:knowledge.item.id,version:1})).version.markdown,'# SOC规范\n')
 let tree=await f.knowledgeTree.list(f.actor,{})
 const page=tree.nodes.find(node=>node.type==='page'&&node.knowledgeId===knowledge.item.id)!
 const renamed=await f.call('rename',{nodeId:page.id,title:'SOC手册',expectedDirectoryRevision:tree.space.directoryRevision})
 assert.equal(renamed.isError,false,JSON.stringify(renamed));assert.equal(value(renamed).title,'SOC手册')
 tree=await f.knowledgeTree.list(f.actor,{})
 for(const savedOutside of outside){
  const node=tree.nodes.find(value=>value.type==='page'&&value.knowledgeId===savedOutside.item.id)!
  assert.equal((await f.call('read_version',{knowledgeId:savedOutside.item.id,version:1})).isError,true)
  assert.equal((await f.call('rename',{nodeId:node.id,title:'越界改名',expectedDirectoryRevision:tree.space.directoryRevision})).isError,true)
  assert.equal((await f.call('move',{nodeId:node.id,parentId:folder.node.id,expectedDirectoryRevision:tree.space.directoryRevision})).isError,true)
  assert.deepEqual(await f.knowledgeTree.list(f.actor,{}),tree)
 }
 const clean=value(await f.call('create_folder',{parentId:tree.space.rootNodeId,title:'另一个业务目录',expectedDirectoryRevision:tree.space.directoryRevision})).mutation
 const moved=await f.call('move',{nodeId:page.id,parentId:clean.node.id,expectedDirectoryRevision:clean.space.directoryRevision})
 assert.equal(moved.isError,false,JSON.stringify(moved));assert.equal(value(moved).mutation.node.parentId,clean.node.id)
 tree=await f.knowledgeTree.list(f.actor,{})
 const outsideIds=new Set(outside.map(item=>item.item.id)),outsideNodes=tree.nodes.filter(node=>node.type==='page'&&outsideIds.has(node.knowledgeId))
 const backToRoot=await f.call('move',{nodeId:page.id,parentId:tree.space.rootNodeId,expectedDirectoryRevision:tree.space.directoryRevision})
 assert.equal(backToRoot.isError,false,JSON.stringify(backToRoot));assert.equal(value(backToRoot).mutation.node.parentId,tree.space.rootNodeId)
 tree=await f.knowledgeTree.list(f.actor,{})
 assert.deepEqual(tree.nodes.filter(node=>node.type==='page'&&outsideIds.has(node.knowledgeId)),outsideNodes)
 const secretPage=tree.nodes.find(node=>node.type==='page'&&node.knowledgeId===outside[1]!.item.id)!
 const secretToRoot=await f.call('move',{nodeId:secretPage.id,parentId:tree.space.rootNodeId,position:0,expectedDirectoryRevision:tree.space.directoryRevision})
 assert.equal(secretToRoot.isError,true,JSON.stringify(secretToRoot));assert.ok(JSON.stringify(secretToRoot).includes('无权执行'),JSON.stringify(secretToRoot))
 assert.deepEqual(await f.knowledgeTree.list(f.actor,{}),tree)
 const visible=value(await f.call('directory'));assert.deepEqual(visible.knowledge.map((item:{id:string})=>item.id),[knowledge.item.id]);assert.deepEqual(visible.tree.nodes.filter((node:{type:string})=>node.type==='page').map((node:{id:string})=>node.id),[page.id])
})

test('真实提交撤回和知识双版本修订恢复复用原事务与幂等',async t=>{
 const f=await setup();t.after(()=>f.ctx.fiber.dispose());const saved=await f.save(),draft=await f.draft(saved)
 f.ctx.provide('approval',{request:async()=> 'allowed-once'})
 const apply={draftId:draft.id,expectedVersion:1},applied=await f.call('apply',apply);assert.equal(applied.isError,false,JSON.stringify(applied));assert.deepEqual(value(await f.call('apply',apply)),value(applied))
 const resource=value(applied).resource,input={knowledgeId:saved.item.id,expectedKnowledgeVersion:1,resourceId:resource.id,expectedResourceVersion:1,markdown:'# 第二版\n'}
 assert.equal((await f.call('revise',{...input,expectedResourceVersion:2})).isError,true)
 assert.equal((await f.knowledge.listVersions(f.actor,{knowledgeId:saved.item.id})).length,1)
 const revised=await f.call('revise',input,'revise-1');assert.equal(revised.isError,false);assert.deepEqual(value(await f.call('revise',input,'revise-1')),value(revised))
 assert.equal((await f.call('revise',{...input,markdown:'不同正文'},'revise-1')).isError,true)
 const revision=value(revised).revision,restored=await f.call('restore',{knowledgeId:saved.item.id,expectedKnowledgeVersion:2,resourceId:revision.resource.id,expectedResourceVersion:1,restoreVersion:1},'restore-1')
 assert.equal(value(revised).id,saved.item.id);assert.equal(value(revised).version,2);assert.equal(value(revised).sourceSession,f.agent.session.id)
 assert.equal(restored.isError,false);assert.equal(Object.hasOwn(value(restored).revision.knowledge.version,'markdown'),false)
 assert.equal((await f.knowledge.readVersion(f.actor,{knowledgeId:saved.item.id,version:3})).markdown,'# 第一版\n')
 const current=value(restored).revision.resource,withdraw={resourceId:current.id,expectedVersion:1}
 assert.equal(value(await f.call('withdraw',withdraw)).resource.status,'withdrawn');assert.equal(value(await f.call('withdraw',withdraw)).resource.version,2)
 assert.equal((await f.resources.list(f.actor)).resources.filter(row=>row.status==='active').length,0)
 const large=await f.knowledge.createPaste(f.actor,{requestId:randomUUID(),title:'大知识',category:'reference',topics:[],scopeIds:['SOC'],markdown:'long-private-body\n'.repeat(20_000)}),largeDraft=await f.draft(large),largeResource=await f.resources.apply(f.actor,{draftId:largeDraft.id,expectedVersion:1})
 const compact=value(await f.call('revise',{knowledgeId:large.item.id,expectedKnowledgeVersion:1,resourceId:largeResource.id,expectedResourceVersion:1,markdown:'# 简短修订\n'},'large-revise')).revision
 const restoredLarge=await f.call('restore',{knowledgeId:large.item.id,expectedKnowledgeVersion:2,resourceId:compact.resource.id,expectedResourceVersion:1,restoreVersion:1},'large-restore')
 assert.equal(restoredLarge.isError,false,JSON.stringify(restoredLarge));assert.ok(value(restoredLarge).revision.knowledge.version.bytes>256*1024);assert.ok(!JSON.stringify(restoredLarge).includes('long-private-body'))
})

test('owner伪造、无指令、任务、子agent、native拒绝和审批换轮均在写入前拒绝',async t=>{
 for(const options of [{instruction:false},{subagent:true},{authorization:{conversation:async sessionId=>({ownerId:'other',sessionId,status:'ready' as const})}},{authorization:{readTaskPolicy:async()=>({allowedTools:[],nativeRequestId:'task'})}}] satisfies Parameters<typeof setup>[0][]){
  const f=await setup(options);t.after(()=>f.ctx.fiber.dispose());assert.equal((await f.call('directory')).isError,options.instruction!==false)
  assert.equal((await f.call('teloa_resources_create',{title:'越界草案',sourceId:'knowledge_example',sourceVersion:'a'.repeat(64),scopeIds:['SOC']})).isError,true)
 }
 const f=await setup();t.after(()=>f.ctx.fiber.dispose());const tree=await f.knowledgeTree.list(f.actor,{})
 const input={parentId:tree.space.rootNodeId,title:'不能创建',expectedDirectoryRevision:tree.space.directoryRevision}
 assert.equal((await f.call('create_folder',{...input,ownerId:'other'})).isError,true)
 f.ctx.on('tools/pre-execute',async()=>({kind:'ask',reason:'原生审批'}));f.ctx.provide('approval',{request:async()=>{f.turn();return 'allowed-once'}})
 assert.equal((await f.call('create_folder',input)).isError,true);assert.equal((await f.knowledgeTree.list(f.actor,{})).nodes.length,1)
 const denied=await setup();t.after(()=>denied.ctx.fiber.dispose());denied.ctx.on('tools/pre-execute',async()=>({kind:'deny',reason:'拒绝'}));assert.equal((await denied.call('directory')).isError,true)
})

test('原有资料草案工具迁入同一指令守卫，真实create幂等与update版本冲突',async t=>{
 const f=await setup();t.after(()=>f.ctx.fiber.dispose());const saved=await f.save(),input={title:saved.item.title,sourceId:markdownKnowledgeReferenceId(saved.item.id),sourceVersion:saved.version.contentHash,scopeIds:['SOC']}
 let changeTurnOnApproval=false;f.ctx.provide('approval',{request:async()=>{if(changeTurnOnApproval)f.turn();return 'allowed-once'}})
 const first=await f.call('teloa_resources_create',input,'draft-1');assert.equal(first.isError,false,JSON.stringify(first));assert.deepEqual(value(await f.call('teloa_resources_create',input,'draft-1')),value(first))
 const receipt=value(first);assert.equal(receipt.kind,'work-resource-draft');assert.equal(receipt.id,receipt.draft.id)
 assert.notEqual(value(await f.call('teloa_resources_create',input,'draft-2')).id,receipt.id)
 assert.equal((await f.call('teloa_resources_create',{...input,ownerId:'other'})).isError,true)
 const edit={...input,draftId:receipt.id,expectedVersion:1,title:'编辑后的手册'}
 assert.equal(value(await f.call('teloa_resources_update',edit)).draft.version,2)
 assert.equal((await f.call('teloa_resources_update',edit)).isError,true)
 assert.equal((await f.call('apply',{draftId:receipt.id,expectedVersion:1})).isError,true)
 assert.equal(value(await f.call('apply',{draftId:receipt.id,expectedVersion:2})).resource.title,edit.title)
 const pending=await f.call('teloa_resources_create',input,'draft-pending');f.ctx.on('tools/pre-execute',async()=>({kind:'ask',reason:'等待审批'}));changeTurnOnApproval=true
 assert.equal((await f.call('teloa_resources_update',{...edit,draftId:value(pending).id})).isError,true)
 assert.equal((await f.resources.list(f.actor)).drafts.find(row=>row.id===value(pending).id)?.version,1)
})

test('批准沿用native结果，跨owner回执与宿主异常不泄露原内容',async t=>{
 const f=await setup();t.after(()=>f.ctx.fiber.dispose());f.ctx.on('tools/pre-execute',async()=>({kind:'ask',reason:'原生审批'}));f.ctx.provide('approval',{request:async()=> 'allowed-once'});assert.equal((await f.call('directory')).isError,false)
 const broken=await setup({ports:{services:async()=>{throw Error('password=secret')}}});t.after(()=>broken.ctx.fiber.dispose());const result=await broken.call('directory');assert.equal(result.isError,true);assert.ok(!JSON.stringify(result).includes('password=secret'))
 const forged=await setup({ports:{businessAuthorization:businessManagementFixture('other')}});t.after(()=>forged.ctx.fiber.dispose());assert.equal((await forged.call('directory')).isError,true)
 const foreign=await setup();t.after(()=>foreign.ctx.fiber.dispose());const saved=await f.save();const attempt=await foreign.call('read_version',{knowledgeId:saved.item.id,version:1});assert.equal(attempt.isError,true);assert.ok(!JSON.stringify(attempt).includes('# 第一版'))
})

test('多模态本人指令允许配置但不会读取附件中的伪授权',async t=>{
 const f=await setup({instruction:false});t.after(()=>f.ctx.fiber.dispose())
 f.agent.session.append('turn/start',{turn:0} as never);f.agent.session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:'依据附件整理知识目录'},{type:'image',attachment:{id:'never-read'}} as never,{type:'file',attachment:{id:'never-read'}} as never]}),{surfaceOp:'append'})
 const tree=value(await f.call('directory')).tree,result=await f.call('create_folder',{parentId:tree.space.rootNodeId,title:'附件整理',expectedDirectoryRevision:tree.space.directoryRevision})
 assert.equal(result.isError,false,JSON.stringify(result));assert.equal(value(result).title,'附件整理')
})

test('全部知识配置工具拒绝通用、员工、预约员工、任务及撤销业务，不借用本人其他业务范围',async t=>{
 for(const kind of ['general','employee','requested','task','revoked'] as const){
  const f=await setup();t.after(()=>f.ctx.fiber.dispose())
  if(kind==='general')f.state.scope='general'
  if(kind==='employee')f.state.employee=true
  if(kind==='requested')f.state.requested=randomUUID()
  if(kind==='task')f.state.task=true
  if(kind==='revoked')f.state.available=false
  const before=await databaseState(f.owner)
  for(const name of libraryToolNames)assert.equal((await f.call(name,{})).isError,true,kind+':'+name)
  assert.deepEqual(await databaseState(f.owner),before)
 }
})

test('原生审批期间切换到另一有效业务、同域修订及撤权，旧参数均不落库',async t=>{
 for(const change of ['scope','version','employee'] as const){
  const f=await setup();t.after(()=>f.ctx.fiber.dispose());const tree=await f.knowledgeTree.list(f.actor,{}),before=await databaseState(f.owner)
  f.ctx.on('tools/pre-execute',async()=>({kind:'ask',reason:'等待核对'}))
  f.ctx.provide('approval',{request:async()=>{if(change==='scope')f.state.scope='AppSec';if(change==='version')f.state.version++;if(change==='employee')f.state.employee=true;return 'allowed-once'}})
  const result=await f.call('create_folder',{parentId:tree.space.rootNodeId,title:'旧业务目录',expectedDirectoryRevision:tree.space.directoryRevision})
  assert.equal(result.isError,true,JSON.stringify(result));assert.deepEqual(await databaseState(f.owner),before)
 }
})

test('目录隐藏其他业务与无归属的空目录，新建目录及知识不能借父节点越界',async t=>{
 const f=await setup();t.after(()=>f.ctx.fiber.dispose());let tree=await f.knowledgeTree.list(f.actor,{})
 const legacy=await f.knowledgeTree.createFolder(f.actor,{requestId:randomUUID(),parentId:tree.space.rootNodeId,title:'未分配的旧目录',expectedDirectoryRevision:tree.space.directoryRevision})
 f.state.scope='AppSec';f.state.version++
 const foreign=value(await f.call('create_folder',{parentId:tree.space.rootNodeId,title:'另一业务空目录',expectedDirectoryRevision:legacy.space.directoryRevision})).mutation
 f.state.scope='SOC';f.state.version++
 const own=value(await f.call('create_folder',{parentId:tree.space.rootNodeId,title:'本业务空目录',expectedDirectoryRevision:foreign.space.directoryRevision})).mutation
 const visible=value(await f.call('directory'));assert.deepEqual(visible.tree.nodes.map((node:{id:string})=>node.id),[tree.space.rootNodeId,own.node.id])
 assert.equal(visible.tree.nodes[1].siblingOrder,own.node.siblingOrder,'不能重新编号伪造全目录')
 tree=await f.knowledgeTree.list(f.actor,{});const before=await databaseState(f.owner),beforeFiles=await files()
 for(const folder of [legacy,foreign]){
  assert.equal((await f.call('create_folder',{parentId:folder.node.id,title:'不应创建',expectedDirectoryRevision:tree.space.directoryRevision})).isError,true)
  assert.equal((await f.call('save',{parentId:folder.node.id,title:'不应保存',category:'sop',topics:[],scopeIds:['SOC'],markdown:'不应落盘',expectedDirectoryRevision:tree.space.directoryRevision})).isError,true)
 }
 assert.deepEqual(await databaseState(f.owner),before);assert.deepEqual(await files(),beforeFiles)
 // 手工放入本域知识后，历史目录成为可读祖先；不会将无关空目录一起带出。
 await f.knowledge.createPaste(f.actor,{requestId:randomUUID(),parentId:legacy.node.id,title:'已有本域知识',category:'sop',topics:[],scopeIds:['SOC'],markdown:'本域资料',expectedDirectoryRevision:tree.space.directoryRevision})
 const after=value(await f.call('directory'));assert.ok(after.tree.nodes.some((node:{id:string})=>node.id===legacy.node.id));assert.ok(!JSON.stringify(after).includes('另一业务空目录'))
})

test('目录原请求重放重新核对已创建对象，共用子树及其他业务的请求均不能沿用回执',async t=>{
 const f=await setup();t.after(()=>f.ctx.fiber.dispose());const tree=await f.knowledgeTree.list(f.actor,{})
 const input={parentId:tree.space.rootNodeId,title:'业务目录',expectedDirectoryRevision:tree.space.directoryRevision},created=await f.call('create_folder',input,'fixed-folder')
 assert.equal(created.isError,false,JSON.stringify(created));const folder=value(created).mutation
 f.state.scope='AppSec';f.state.version++;assert.equal((await f.call('create_folder',input,'fixed-folder')).isError,true)
 f.state.scope='SOC';f.state.version++
 await f.knowledge.createPaste({...f.actor,scopeIds:['secret']},{requestId:randomUUID(),parentId:folder.node.id,expectedDirectoryRevision:folder.space.directoryRevision,title:'后来加入的私密内容',category:'sop',topics:[],scopeIds:['secret'],markdown:'私密正文'})
 const before=await databaseState(f.owner);assert.equal((await f.call('create_folder',input,'fixed-folder')).isError,true);assert.deepEqual(await databaseState(f.owner),before)
})

for(const operation of ['folder','save','draft','update','apply','withdraw','revise_standalone','restore_standalone','revise','restore'] as const)test('真实 '+operation+' 事务已写入后会话失效，整笔回滚且原请求可重试',async t=>{
 const f=await setup();t.after(()=>f.ctx.fiber.dispose());f.ctx.provide('approval',{request:async()=> 'allowed-once'})
 const saved=await f.save(),draft=await f.draft(saved),tree=await f.knowledgeTree.list(f.actor,{})
 const resource=['withdraw','revise','restore'].includes(operation)?await f.resources.apply(f.actor,{draftId:draft.id,expectedVersion:1}):null
 const base={knowledgeId:saved.item.id,expectedKnowledgeVersion:1},source={title:'新资料草案',sourceId:markdownKnowledgeReferenceId(saved.item.id),sourceVersion:saved.version.contentHash,scopeIds:['SOC']}
 const specs={
  folder:{name:'create_folder',sql:'insert into teloa_knowledge_directory_operations',args:{parentId:tree.space.rootNodeId,title:'待提交目录',expectedDirectoryRevision:tree.space.directoryRevision}},
  save:{name:'save',sql:'insert into teloa_knowledge_versions',args:{parentId:tree.space.rootNodeId,title:'待提交知识',category:'sop',topics:[],scopeIds:['SOC'],markdown:'不应残留的知识正文',expectedDirectoryRevision:tree.space.directoryRevision}},
  draft:{name:'teloa_resources_create',sql:'insert into teloa_resource_drafts',args:source},
  update:{name:'teloa_resources_update',sql:'update teloa_resource_drafts set spec=',args:{...source,draftId:draft.id,expectedVersion:1}},
  apply:{name:'apply',sql:"update teloa_resource_drafts set status='applied'",args:{draftId:draft.id,expectedVersion:1}},
  withdraw:{name:'withdraw',sql:"update teloa_resources set status='withdrawn'",args:{resourceId:resource?.id,expectedVersion:1}},
  revise_standalone:{name:'revise_standalone',sql:'insert into teloa_knowledge_revision_requests',args:{...base,markdown:'不应残留的独立修订'}},
  restore_standalone:{name:'restore_standalone',sql:'insert into teloa_knowledge_revision_requests',args:{...base,restoreVersion:1}},
  revise:{name:'revise',sql:'insert into teloa_knowledge_resource_revisions',args:{...base,resourceId:resource?.id,expectedResourceVersion:1,markdown:'不应残留的同步修订'}},
  restore:{name:'restore',sql:'insert into teloa_knowledge_resource_revisions',args:{...base,resourceId:resource?.id,expectedResourceVersion:1,restoreVersion:1}},
 }[operation]
 const before=await databaseState(f.owner),beforeFiles=await files();let intercepted=false
 f.state.afterQuery=sql=>{if(sql.startsWith(specs.sql)){intercepted=true;f.state.afterQuery=null;f.state.version++}}
 const rejected=await f.call(specs.name,specs.args,'transaction-retry')
 assert.ok(intercepted,operation);assert.equal(rejected.isError,true,JSON.stringify(rejected));assert.deepEqual(await databaseState(f.owner),before);assert.deepEqual(await files(),beforeFiles)
 const retried=await f.call(specs.name,specs.args,'transaction-retry');assert.equal(retried.isError,false,JSON.stringify(retried))
})

test('目录及固定版本的迟到响应不进入模型，正文读取不持有连接等待权限复核',async t=>{
 for(const kind of ['directory','versions','body'] as const){
  const f=await setup();t.after(()=>f.ctx.fiber.dispose());const saved=await f.save()
  if(kind==='directory'){const original=f.knowledge.list.bind(f.knowledge);t.mock.method(f.knowledge,'list',async(...args:Parameters<typeof original>)=>{const result=await original(...args);f.state.version++;return result})}
  if(kind==='versions'){const original=f.knowledge.listVersions.bind(f.knowledge);t.mock.method(f.knowledge,'listVersions',async(...args:Parameters<typeof original>)=>{const result=await original(...args);f.state.version++;return result})}
  if(kind==='body'){const original=f.knowledge.readVersion.bind(f.knowledge);t.mock.method(f.knowledge,'readVersion',async(...args:Parameters<typeof original>)=>{const result=await original(...args);f.state.version++;return result})}
  const result=await f.call(kind==='directory'?'directory':'read_version',kind==='directory'?{}:{knowledgeId:saved.item.id,version:1})
  assert.equal(result.isError,true,JSON.stringify(result));assert.ok(!JSON.stringify(result).includes('# 第一版'))
 }
})

test('六连接池下八次并行同请求只写一次，八次目录和正文读取不耗尽连接',async t=>{
 const f=await setup();t.after(()=>f.ctx.fiber.dispose());f.state.dbAuthorization=true
 const tree=await f.knowledgeTree.list(f.actor,{}),args={parentId:tree.space.rootNodeId,title:'并行知识',category:'sop',topics:[],scopeIds:['SOC'],markdown:'并行正文',expectedDirectoryRevision:tree.space.directoryRevision}
 const results=await Promise.all(Array.from({length:8},()=>f.call('save',args,'parallel-save')))
 for(const result of results){assert.equal(result.isError,false,JSON.stringify(result));assert.deepEqual(value(result),value(results[0]!))}
 const saved=value(results[0]!).knowledge,read=()=>f.call('read_version',{knowledgeId:saved.item.id,version:1})
 const reads=await Promise.all(Array.from({length:8},read)),directories=await Promise.all(Array.from({length:8},()=>f.call('directory')))
 for(const result of [...reads,...directories])assert.equal(result.isError,false,JSON.stringify(result))
 assert.equal((await f.knowledge.list(f.actor,{})).length,1)
 assert.equal((await f.knowledge.listVersions(f.actor,{knowledgeId:saved.item.id})).length,1)
})
