import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {WorkError,type WorkResource,type ProjectKnowledgeEntry} from '@teloa/contract'
import {initializeBusinessSpaces} from '../src/work/business-spaces.ts'
import {initializeRoles,RoleService} from '../src/work/roles.ts'
import {initializeProjects,ProjectService} from '../src/work/projects.ts'
import {initializeProjectContext} from '../src/work/project-context.ts'
import {initializeProjectRuntime,ProjectRuntimeService,type ProjectRuntimeActor,type ProjectRuntimePrepared} from '../src/work/project-runtime.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import {ProjectKnowledgeService,projectKnowledgeCurrent} from '../src/work/project-knowledge.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {initializeResources} from '../src/capabilities/schema.ts'
import {MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog,markdownKnowledgeReferenceId} from '../src/capabilities/markdown-knowledge-catalog.ts'
import {KnowledgeResourceService} from '../src/capabilities/knowledge-resources.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const identity={id:randomUUID,now:()=>new Date().toISOString()},sha=(text:string)=>createHash('sha256').update(text).digest('hex')
before(async()=>{container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeBusinessSpaces(pool);await initializeRoles(pool);await initializeResources(pool);await initializeProjects(pool);await initializeProjectContext(pool);await initializeProjectRuntime(pool)},{timeout:120000})
after(async()=>{await pool?.end();await container?.stop()})
const reference=(row:ProjectKnowledgeEntry)=>({projectResourceId:row.projectResourceId,resourceId:row.resourceId,resourceVersion:row.resourceVersion,sourceVersion:row.sourceVersion})
async function fixture(){
 const owner=randomUUID(),sources=new Map<string,{title:string;text:string;active:boolean}>(),stats={reads:0,lists:0,current:0}
 const info=(id:string)=>{const value=sources.get(id);if(!value?.active)throw new WorkError('teloa/source-unavailable','已撤回来源');return {id,title:value.title,source:id,version:sha(value.text),bytes:Buffer.byteLength(value.text)}}
 const resources=new ResourceService(pool,{list:async()=>{stats.lists++;return {schema:'teloa.reference-list/v1',references:[...sources.keys()].map(info)}},current:async id=>{stats.current++;return info(id)},read:async(id,version)=>{stats.reads++;const item=info(id);if(item.version!==version)throw new WorkError('teloa/version-conflict','来源改版');return {...item,schema:'teloa.reference/v1',text:sources.get(id)!.text}}},identity)
 const actor={ownerId:owner,kind:'human' as const,scopeIds:['general','SOC']}
 const add=async(title:string,text:string,scopes=['general'])=>{const id='source_'+randomUUID();sources.set(id,{title,text,active:true});const draft=await resources.create(actor,{requestId:randomUUID(),title,sourceId:id,sourceVersion:sha(text),scopeIds:scopes});return resources.apply(actor,{draftId:draft.id,expectedVersion:draft.version})}
 const first=await add('调查资料','首段事实\n第二段证据\n末尾说明'),second=await add('后续线索','仅在后续线索中出现的文字')
 const roles=new RoleService(pool,identity),employee=await roles.create(owner,{requestId:randomUUID(),fields:{name:'项目调查员',kind:'employee',scopes:['general'],duty:'调查项目',dataScope:'项目资料',executionScope:'已授权工具',skills:[],knowledge:[],responsibility:{triggers:['收到任务'],autonomousActions:['读取'],confirmationPoints:['外发'],escalationRules:['权限不足'],deliveryChecks:['引用来源']}}})
 const projects=new ProjectService(pool,identity),project=await projects.create(owner,{requestId:randomUUID(),fields:{scope:'general',title:'调查项目',goal:'核对来源',state:'planning',dueDate:null,links:[{kind:'resource',id:first.id}],references:[]}})
 const members=new ProjectEmployeeService(pool)
 await members.change(owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:employee.id,state:'active'}]})
 const actors=new Map<string,ProjectRuntimeActor>()
 const inspect=async(_owner:string,sessionId:string):Promise<ProjectRuntimeActor>=>actors.get(sessionId)??{sessionId,title:'项目工作',scope:'general',scopes:['general'],submitted:false,running:false,kind:sessionId==='parent'?'ordinary':'task',...(sessionId==='parent'?{}:{roleId:employee.id,roleKind:'employee',roleVersion:employee.version,parentSessionId:'parent',parentMessageId:'message'})}
 const runtime=new ProjectRuntimeService(pool,identity,{inspect,knowledgeCurrent:(db,actor,input)=>projectKnowledgeCurrent(db,actor,input,resources),resource:async(db,actor,id,scopes)=>{const loaded=await resources.readForIndexInTransaction(db,{ownerId:actor,kind:'human',scopeIds:scopes},id);return {id,version:loaded.resource.version,title:loaded.resource.title,scopeIds:loaded.resource.scopeIds,markdown:loaded.text,hash:sha(loaded.text)}}})
 const service=new ProjectKnowledgeService(runtime,resources)
 const started=async(sessionId:string,messageId='work')=>{const prepared=await runtime.prepare(owner,{sessionId,messageId,query:'调查资料'});assert.ok(prepared);await runtime.recordUsed(owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'});return prepared}
 await runtime.bind(owner,{requestId:randomUUID(),sessionId:'parent',projectId:project.id,expectedVersion:0,memoryMode:'off'})
 const parent=await started('parent','message'),prepared=await started('worker')
 const edit=async(resources:WorkResource[],references:WorkResource[]=[])=>{const current=(await pool.query('select version,definition from teloa_projects where owner_id=$1 and id=$2',[owner,project.id])).rows[0];await projects.edit(owner,{projectId:project.id,expectedVersion:current.version,fields:{...current.definition,links:resources.map(row=>({kind:'resource',id:row.id})),references:references.map(row=>({kind:'resource',id:row.id,scope:row.scopeIds[0]}))}})}
 stats.reads=stats.current=stats.lists=0
 return {owner,actor,resources,sources,stats,add,first,second,employee,projects,project,members,actors,runtime,service,started,parent,prepared,edit}
}
test('真实 PG：成员无长期知识绑定也可按需读项目资料；目录不读正文，新资料与跨域单份引用可见',async t=>{
 const f=await fixture();t.after(()=>f.runtime.dispose())
 const page=await f.service.list(f.owner,f.prepared,{limit:1});assert.equal(page.rows.length,1);assert.equal(page.nextCursor,null)
 assert.equal(f.stats.reads,0);assert.equal(f.stats.lists,0);assert.doesNotMatch(f.prepared.text,/首段事实|第二段证据/)
 assert.equal(f.employee.knowledge.length,0)
 const first=await f.service.read(f.owner,f.prepared,{...reference(page.rows[0]!),length:5});assert.equal(first.excerpt,'首段事实\n');assert.ok(first.nextOffset)
 const rest=await f.service.read(f.owner,f.prepared,{...reference(page.rows[0]!),offset:first.nextOffset});assert.match(rest.excerpt,/第二段证据/);assert.equal(f.stats.reads,1,'固定正文只在首次实际读取时取得')
 await f.edit([f.first,f.second]);const all=await f.service.list(f.owner,f.prepared,{limit:1});assert.ok(all.nextCursor)
 const next=await f.service.list(f.owner,f.prepared,{cursor:all.nextCursor,limit:1});assert.equal(next.nextCursor,null);assert.notEqual(next.rows[0]!.resourceId,all.rows[0]!.resourceId)
 const filtered=await f.service.list(f.owner,f.prepared,{query:'后续'});assert.equal(filtered.rows[0]!.resourceId,f.second.id);assert.equal(f.stats.reads,1)
 const cross=await f.add('跨域明确资料','只授权这一份',['SOC']),other=await f.add('同域未关联资料','不能按整个来源域开放',['SOC'])
 await f.edit([f.first,f.second],[cross])
 const crossPage=await f.service.list(f.owner,f.prepared,{query:'跨域'});assert.equal(crossPage.rows[0]!.resourceId,cross.id)
 assert.equal((await f.service.read(f.owner,f.prepared,reference(crossPage.rows[0]!))).excerpt,'只授权这一份')
 await assert.rejects(f.service.read(f.owner,f.prepared,{projectResourceId:other.id,resourceId:other.id,resourceVersion:other.version,sourceVersion:other.sourceVersion}),{code:'teloa/resource-withdrawn'})
 assert.equal(f.stats.lists,0,'不枚举或读取来源域的整个知识库')
})
test('真实 PG：普通内容更新保留已读版本，派生工作继承固定版本；新运行读新版',async t=>{
 const f=await fixture();t.after(()=>f.runtime.dispose())
 const ref=reference((await f.service.list(f.owner,f.parent,{})).rows[0]!)
 await f.service.read(f.owner,f.parent,ref)
 f.sources.get(f.first.sourceId)!.text='正常改版后的新正文'
 await pool.query('update teloa_resources set spec=jsonb_set(spec,\'{sourceVersion}\',to_jsonb($3::text)),revision=revision+1 where owner_id=$1 and id=$2',[f.owner,f.first.id,sha('正常改版后的新正文')])
 assert.match((await f.service.read(f.owner,f.parent,ref)).excerpt,/首段事实/)
 const child=await f.started('new-child');const inherited=(await f.service.list(f.owner,child,{})).rows[0]!;assert.equal(inherited.pinned,true);assert.equal(inherited.sourceVersion,f.first.sourceVersion)
 assert.match((await f.service.read(f.owner,child,reference(inherited))).excerpt,/首段事实/)
 const originalWorker=(await f.service.list(f.owner,f.prepared,{})).rows[0]!;assert.equal(originalWorker.pinned,false);assert.equal(originalWorker.resourceVersion,2)
 assert.equal((await f.service.read(f.owner,f.prepared,reference(originalWorker))).excerpt,'正常改版后的新正文')
 const fixed=(await f.service.list(f.owner,f.parent,{})).rows[0]!;assert.equal(fixed.pinned,true);assert.equal(fixed.resourceVersion,1)
 await assert.rejects(f.service.read(f.owner,f.parent,{...ref,resourceVersion:2,sourceVersion:sha('正常改版后的新正文')}),{code:'teloa/version-conflict'})
})
test('真实 PG：伪造上下文、项目参数、换会话与移出成员均不能读取；重新加入不恢复旧令牌',async t=>{
 const f=await fixture();t.after(()=>f.runtime.dispose())
 const ref=reference((await f.service.list(f.owner,f.prepared,{})).rows[0]!);await f.service.read(f.owner,f.prepared,ref)
 await assert.rejects(f.service.list(f.owner,JSON.parse(JSON.stringify(f.prepared)) as ProjectRuntimePrepared,{}),{code:'teloa/version-conflict'})
 await assert.rejects(f.service.list(f.owner,f.prepared,{projectId:randomUUID()}),{code:'teloa/invalid-input'})
 await assert.rejects(f.service.read(f.owner,f.prepared,{...ref,ownerId:f.owner}),{code:'teloa/invalid-input'})
 await assert.rejects(f.service.list(randomUUID(),f.prepared,{}),{code:'teloa/version-conflict'})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:1,changes:[{roleId:f.employee.id,state:'removed'}]})
 await assert.rejects(f.service.read(f.owner,f.prepared,ref),{code:'teloa/version-conflict'})
 assert.equal((await f.service.list(f.owner,f.parent,{})).rows.length,1,'本人项目访问不借用员工资格')
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:2,changes:[{roleId:f.employee.id,state:'active'}]})
 await assert.rejects(f.service.read(f.owner,f.prepared,ref),{code:'teloa/version-conflict'})
 const fresh=await f.started('worker','after-rejoin');assert.ok(fresh.binding.generation>f.prepared.binding.generation)
 assert.equal((await f.service.list(f.owner,fresh,{})).rows[0]!.pinned,false)
})
test('真实 PG：资料解绑或源撤回使已用上下文换代，旧缓存和派生会话不能继续消费',async t=>{
 const f=await fixture();t.after(()=>f.runtime.dispose())
 const ref=reference((await f.service.list(f.owner,f.parent,{})).rows[0]!);await f.service.read(f.owner,f.parent,ref)
 const child=await f.started('dependent-child');assert.equal((await f.service.list(f.owner,child,{})).rows[0]!.pinned,true)
 f.sources.get(f.first.sourceId)!.active=false
 await assert.rejects(f.service.read(f.owner,f.parent,ref),{code:'teloa/version-conflict'})
 await assert.rejects(f.service.read(f.owner,child,ref),{code:'teloa/version-conflict'})
 const renewed=await f.started('parent','fresh');assert.notEqual(renewed.providerSessionId,f.parent.providerSessionId);assert.doesNotMatch(renewed.text,/首段事实/)
 f.sources.get(f.first.sourceId)!.active=true
 const row=(await f.service.list(f.owner,renewed,{})).rows[0]!;await f.service.read(f.owner,renewed,reference(row))
 await f.edit([f.second]);await assert.rejects(f.service.read(f.owner,renewed,reference(row)),{code:'teloa/version-conflict'})
 const next=await f.started('parent','after-detach');assert.deepEqual((await f.service.list(f.owner,next,{})).rows.map(row=>row.resourceId),[f.second.id])
})
test('真实 PG：旧必读设置进入按需目录，不再注入整份正文；失败不留下已读快照',async t=>{
 const f=await fixture();t.after(()=>f.runtime.dispose())
 await f.runtime.configure(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedVersion:0,automatic:'paused',readPersonal:false,resources:[{resourceId:f.second.id,required:true}]})
 f.stats.reads=0
 const prepared=await f.started('parent','configured');assert.doesNotMatch(prepared.text,/仅在后续线索/);assert.equal(f.stats.reads,0)
 const page=await f.service.list(f.owner,prepared,{query:'后续'});assert.equal(page.rows[0]!.resourceId,f.second.id)
 await assert.rejects(f.service.read(f.owner,prepared,{...reference(page.rows[0]!),offset:999999}),{code:'teloa/invalid-input'})
 assert.equal((await pool.query('select count(*)::int n from teloa_project_knowledge_reads where owner_id=$1',[f.owner])).rows[0].n,0)
 const cancelled=new AbortController();cancelled.abort()
 await assert.rejects(f.service.read(f.owner,prepared,reference(page.rows[0]!),cancelled.signal),{name:'AbortError'})
 assert.equal((await pool.query('select count(*)::int n from teloa_project_knowledge_reads where owner_id=$1',[f.owner])).rows[0].n,0)
})
test('预检查后项目资料被移除，实际读取事务仍复核关系，不使用旧许可返回缓存',async t=>{
 const f=await fixture();t.after(()=>f.runtime.dispose())
 const ref=reference((await f.service.list(f.owner,f.prepared,{})).rows[0]!)
 await f.service.read(f.owner,f.prepared,ref)
 const original=f.runtime.assertCurrent.bind(f.runtime);let removed=false
 t.mock.method(f.runtime,'assertCurrent',async(...args:Parameters<typeof original>)=>{await original(...args);if(!removed){removed=true;await f.edit([f.second])}})
 await assert.rejects(f.service.read(f.owner,f.prepared,ref),{code:'teloa/version-conflict'})
 assert.equal(f.stats.reads,1)
})
test('真实知识发布账本：目录跟随知识改版，已读旧正文保留，明确撤回新版后旧快照也失效',async t=>{
 const f=await fixture(),root=await mkdtemp(join(tmpdir(),'teloa-project-knowledge-'));t.after(async()=>{f.runtime.dispose();await rm(root,{recursive:true,force:true})})
 const knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),resources=new ResourceService(pool,new MarkdownKnowledgeCatalog(knowledge),identity),revisions=new KnowledgeResourceService(pool,knowledge,resources)
 const saved=await knowledge.createPaste(f.actor,{requestId:randomUUID(),title:'正式项目文档',category:'reference',topics:[],scopeIds:['general'],markdown:'# 已使用的正式第一版\n'})
 const draft=await resources.create(f.actor,{requestId:randomUUID(),title:saved.item.title,scopeIds:saved.item.scopeIds,sourceId:markdownKnowledgeReferenceId(saved.item.id),sourceVersion:saved.version.contentHash}),resource=await resources.apply(f.actor,{draftId:draft.id,expectedVersion:draft.version})
 await f.edit([resource])
 f.runtime.ports.knowledgeCurrent=(db,owner,input)=>projectKnowledgeCurrent(db,owner,input,resources)
 const service=new ProjectKnowledgeService(f.runtime,resources),parent=await f.started('parent','published')
 const entry=(await service.list(f.owner,parent,{})).rows[0]!,ref=reference(entry)
 assert.equal((await service.read(f.owner,parent,ref)).excerpt,saved.version.markdown)
 const changed=await revisions.revise(f.actor,{requestId:randomUUID(),knowledgeId:saved.item.id,expectedKnowledgeVersion:1,resourceId:resource.id,expectedResourceVersion:1,markdown:'# 正式第二版\n'})
 assert.notEqual(changed.resource.id,resource.id)
 assert.equal((await service.list(f.owner,parent,{})).rows[0]!.resourceId,resource.id,'已读目录继续使用固定身份')
 assert.equal((await service.read(f.owner,parent,ref)).excerpt,saved.version.markdown)
 const untouched=(await service.list(f.owner,f.prepared,{})).rows[0]!
 assert.equal(untouched.projectResourceId,resource.id);assert.equal(untouched.resourceId,changed.resource.id)
 assert.equal((await service.read(f.owner,f.prepared,reference(untouched))).excerpt,'# 正式第二版\n')
 await f.edit([resource,changed.resource])
 const duplicates=await service.list(f.owner,parent,{})
 assert.equal(duplicates.rows.length,1,'旧关联与新投影同时出现时只展示一次')
 assert.equal(duplicates.rows[0]!.resourceId,resource.id,'改版后的重复引用仍使用本次已经读过的版本')
 assert.equal((await service.read(f.owner,parent,reference(duplicates.rows[0]!))).excerpt,saved.version.markdown)
 await resources.withdraw(f.actor,{resourceId:changed.resource.id,expectedVersion:changed.resource.version})
 await assert.rejects(service.read(f.owner,parent,ref),{code:'teloa/version-conflict'})
 await assert.rejects(service.read(f.owner,f.prepared,reference(untouched)),{code:'teloa/version-conflict'})
})
