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
import {initializeProjectContext,ProjectContextService} from '../src/work/project-context.ts'
import {initializeProjectRuntime,ProjectRuntimeService,type ProjectRuntimeActor,type ProjectRuntimePrepared} from '../src/work/project-runtime.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import {ProjectKnowledgeService,projectKnowledgeCurrent} from '../src/work/project-knowledge.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {initializeResources} from '../src/capabilities/schema.ts'
import {MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog,markdownKnowledgeReferenceId} from '../src/capabilities/markdown-knowledge-catalog.ts'
import {KnowledgeResourceService} from '../src/capabilities/knowledge-resources.ts'
import {ArtifactService,initializeArtifacts} from '../src/work/artifacts.ts'
import {ArtifactSnapshotStore,initializeArtifactSnapshots} from '../src/work/artifact-snapshots.ts'
import {ArtifactAvailabilityService} from '../src/work/artifact-availability.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {registerProjectArtifactAccess} from '../src/work/project-artifact-access.ts'
import {captureWorkSourceProvenance,readArtifactProvenance} from '../src/work/artifact-provenance.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {TaskService} from '../src/work/tasks.ts'
import {HandoffService} from '../src/work/handoffs.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {taskArtifactSource} from '../src/work/artifact-task-source.ts'
import {projectMemoryContextSourceStatus} from '../../harness-dsh/src/project-memory-host.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const identity={id:randomUUID,now:()=>new Date().toISOString()},sha=(text:string)=>createHash('sha256').update(text).digest('hex')
before(async()=>{container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeBusinessSpaces(pool);await initializeRoles(pool);await initializeResources(pool);await initializeProjects(pool);await initializeProjectContext(pool);await initializeProjectRuntime(pool);await initializeArtifactSnapshots(pool);await initializeArtifacts(pool)},{timeout:120000})
after(async()=>{await pool?.end();await container?.stop()})
const reference=(row:ProjectKnowledgeEntry)=>({projectResourceId:row.projectResourceId,resourceId:row.resourceId,resourceVersion:row.resourceVersion,sourceVersion:row.sourceVersion})
async function fixture(agentPresetId?:string){
 const owner=randomUUID(),sources=new Map<string,{title:string;text:string;active:boolean}>(),stats={reads:0,lists:0,current:0}
 const info=(id:string)=>{const value=sources.get(id);if(!value?.active)throw new WorkError('teloa/source-unavailable','已撤回来源');return {id,title:value.title,source:id,version:sha(value.text),bytes:Buffer.byteLength(value.text)}}
 const resources=new ResourceService(pool,{list:async()=>{stats.lists++;return {schema:'teloa.reference-list/v1',references:[...sources.keys()].map(info)}},current:async id=>{stats.current++;return info(id)},read:async(id,version)=>{stats.reads++;const item=info(id);if(item.version!==version)throw new WorkError('teloa/version-conflict','来源改版');return {...item,schema:'teloa.reference/v1',text:sources.get(id)!.text}}},identity)
 const actor={ownerId:owner,kind:'human' as const,scopeIds:['general','SOC']}
 const add=async(title:string,text:string,scopes=['general'])=>{const id='source_'+randomUUID();sources.set(id,{title,text,active:true});const draft=await resources.create(actor,{requestId:randomUUID(),title,sourceId:id,sourceVersion:sha(text),scopeIds:scopes});return resources.apply(actor,{draftId:draft.id,expectedVersion:draft.version})}
 const first=await add('调查资料','首段事实\n第二段证据\n末尾说明'),second=await add('后续线索','仅在后续线索中出现的文字')
 const roles=new RoleService(pool,identity),employee=await roles.create(owner,{requestId:randomUUID(),fields:{name:'项目调查员',kind:'employee',scopes:['general'],duty:'调查项目',dataScope:'项目资料',executionScope:'已授权工具',skills:[],knowledge:[],responsibility:{triggers:['收到任务'],autonomousActions:['读取'],confirmationPoints:['外发'],escalationRules:['权限不足'],deliveryChecks:['引用来源']},...agentPresetId?{runtimeConfig:{agentPresetId}}:{}}})
 const projects=new ProjectService(pool,identity),project=await projects.create(owner,{requestId:randomUUID(),fields:{scope:'general',title:'调查项目',goal:'核对来源',state:'planning',dueDate:null,links:[{kind:'resource',id:first.id}],references:[]}})
 const members=new ProjectEmployeeService(pool)
 await members.change(owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:employee.id,state:'active'}]})
 const actors=new Map<string,ProjectRuntimeActor>()
 const inspect=async(_owner:string,sessionId:string):Promise<ProjectRuntimeActor>=>actors.get(sessionId)??{sessionId,title:'项目工作',scope:'general',scopes:['general'],submitted:false,running:false,kind:sessionId==='parent'?'ordinary':'task',...(sessionId==='parent'?{}:{roleId:employee.id,roleKind:'employee',roleVersion:employee.version,parentSessionId:'parent',parentMessageId:'message'})}
 const runtime=new ProjectRuntimeService(pool,identity,{inspect,knowledgeCurrent:(db,actor,input)=>projectKnowledgeCurrent(db,actor,input,resources,pool),resource:async(db,actor,id,scopes)=>{const loaded=await resources.readForIndexInTransaction(db,{ownerId:actor,kind:'human',scopeIds:scopes},id);return {id,version:loaded.resource.version,title:loaded.resource.title,scopeIds:loaded.resource.scopeIds,markdown:loaded.text,hash:sha(loaded.text)}}})
 const service=new ProjectKnowledgeService(runtime,resources)
 const started=async(sessionId:string,messageId='work')=>{const prepared=await runtime.prepare(owner,{sessionId,messageId,query:'调查资料'});assert.ok(prepared);await runtime.recordUsed(owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'});return prepared}
 await runtime.bind(owner,{requestId:randomUUID(),sessionId:'parent',projectId:project.id,expectedVersion:0,memoryMode:'off'})
 const parent=await started('parent','message'),prepared=await started('worker')
 const edit=async(resources:WorkResource[],references:WorkResource[]=[])=>{const current=(await pool.query('select version,definition from teloa_projects where owner_id=$1 and id=$2',[owner,project.id])).rows[0];await projects.edit(owner,{projectId:project.id,expectedVersion:current.version,fields:{...current.definition,links:resources.map(row=>({kind:'resource',id:row.id})),references:references.map(row=>({kind:'resource',id:row.id,scope:row.scopeIds[0]}))}})}
 stats.reads=stats.current=stats.lists=0
 return {owner,actor,resources,sources,stats,add,first,second,employee,projects,project,members,actors,runtime,service,started,parent,prepared,edit}
}
async function artifactFixture(t:{after:(fn:()=>unknown)=>void}){
 const f=await fixture();t.after(()=>f.runtime.dispose());t.after(registerProjectArtifactAccess(f.owner,f.runtime,f.resources))
 const artifacts=new ArtifactService(pool,identity,async(owner,source)=>{assert.equal(owner,f.owner);return {source,sessionIds:[source.id]}}),inputs=new ArtifactAvailabilityService(pool,identity.now)
 const source={kind:'session' as const,id:'parent',scope:'general',title:'项目原会话',version:'fixed-source-v1'},content={title:'调查报告',sections:[{id:'body',title:'结论',text:'基于项目证据的摘要'}],snapshotIds:[],note:'普通成果'}
 const create=(sessionId='parent')=>artifacts.create(f.owner,{requestId:randomUUID(),source:{...source,id:sessionId},content})
 const consume=async(artifactId:string,version=1,sessionId='worker')=>{const admission=await inputs.admitInput(f.owner,{sessionId,references:[{artifactId,version}]});await admission.release()}
 return {...f,artifacts,inputs,source,content,create,consume}
}
test('真实 PG：成果固定当时来源，普通更新保持旧版；原会话后来读入的资料不追溯约束旧成果',async t=>{
 const f=await artifactFixture(t),ref=reference((await f.service.list(f.owner,f.parent,{})).rows[0]!)
 await f.service.read(f.owner,f.parent,ref)
 const first=await f.create(),saved=await readArtifactProvenance(pool,f.owner,{artifactId:first.artifactId,version:1})
 assert.equal(saved.projects.length,1);assert.deepEqual(saved.projects[0]!.resources.map(pin=>pin.resource.id),[f.first.id])
 await f.consume(first.artifactId)
 await f.edit([f.first,f.second]);const next=reference((await f.service.list(f.owner,f.parent,{query:'后续'})).rows[0]!)
 await f.service.read(f.owner,f.parent,next)
 await f.artifacts.revise(f.owner,{artifactId:first.artifactId,expectedVersion:1,source:f.source,content:{...f.content,note:'读取第二份资料后的修订'}})
 await f.edit([f.first])
 await f.consume(first.artifactId,1)
 await assert.rejects(f.consume(first.artifactId,2),{code:'teloa/source-unavailable'})
 const replay=await f.inputs.admitInput(f.owner,{sessionId:'worker',references:[]});await replay.release()
 assert.deepEqual((await pool.query('select version from teloa_artifact_input_versions where owner_id=$1 and session_id=$2 order by version',[f.owner,'worker'])).rows.map(row=>row.version),[1],'失败的新版准入不污染旧版绑定')
 f.sources.get(f.first.sourceId)!.text='普通内容升级'
 await pool.query('update teloa_resources set spec=jsonb_set(spec,\'{sourceVersion}\',to_jsonb($3::text)),revision=revision+1 where owner_id=$1 and id=$2',[f.owner,f.first.id,sha('普通内容升级')])
 await f.consume(first.artifactId,1)
 assert.deepEqual(await readArtifactProvenance(pool,f.owner,{artifactId:first.artifactId,version:1}),saved)
 f.sources.get(f.first.sourceId)!.active=false
 await assert.rejects(f.consume(first.artifactId,1),{code:'teloa/source-unavailable'})
 assert.equal((await f.artifacts.list(f.owner,{artifactId:first.artifactId})).length,2,'本人仍能读取历史与原件')
 await assert.rejects(pool.query('update teloa_artifact_source_snapshots set provenance=$3 where owner_id=$1 and artifact_id=$2',[f.owner,first.artifactId,JSON.stringify({projects:[],parents:[]})]),/immutable/)
})
test('真实 PG：普通成果不能仅凭目标项目成员读取；跨项目显式引用还要核对全部来源成员',async t=>{
 const f=await artifactFixture(t)
 await f.service.read(f.owner,f.parent,reference((await f.service.list(f.owner,f.parent,{})).rows[0]!))
 const first=await f.create(),target=await f.projects.create(f.owner,{requestId:randomUUID(),fields:{scope:'general',title:'另一个项目',goal:'接收调查报告',state:'planning',dueDate:null,links:[],references:[]}})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:target.id,expectedRevision:0,changes:[{roleId:f.employee.id,state:'active'}]})
 f.actors.set('target',{sessionId:'target',title:'目标项目会话',scope:'general',scopes:['general'],kind:'ordinary',submitted:false,running:false})
 await f.runtime.bind(f.owner,{requestId:randomUUID(),sessionId:'target',projectId:target.id,expectedVersion:0,memoryMode:'off'})
 f.actors.set('target',{...f.actors.get('target')!,kind:'employee',roleId:f.employee.id,roleKind:'employee',roleVersion:f.employee.version})
 await f.started('target')
 await assert.rejects(f.consume(first.artifactId,1,'target'),{code:'teloa/forbidden'})
 const row=(await pool.query('select definition,version from teloa_projects where owner_id=$1 and id=$2',[f.owner,target.id])).rows[0]
 await f.projects.edit(f.owner,{projectId:target.id,expectedVersion:row.version,fields:{...row.definition,links:[{kind:'artifact',id:first.artifactId}]}})
 await f.consume(first.artifactId,1,'target')
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:1,changes:[{roleId:f.employee.id,state:'removed'}]})
 await assert.rejects(f.consume(first.artifactId,1,'target'),{code:'teloa/forbidden'})
 await assert.rejects(f.consume(first.artifactId,1),{code:'teloa/forbidden'})
 await assert.rejects(f.inputs.admitInput(f.owner,{references:[{artifactId:first.artifactId,version:1}]}),{code:'teloa/forbidden'})
})
test('真实 PG：读取成果后保存普通摘要继续继承源项目，副本和既有输入均不能绕过撤回',async t=>{
 const f=await artifactFixture(t)
 await f.service.read(f.owner,f.parent,reference((await f.service.list(f.owner,f.parent,{})).rows[0]!))
 const first=await f.create();await f.consume(first.artifactId)
 const copy=await f.create('worker'),provenance=await readArtifactProvenance(pool,f.owner,{artifactId:copy.artifactId,version:1})
 assert.ok(provenance.parents.some(ref=>ref.artifactId===first.artifactId&&ref.version===1))
 await f.consume(copy.artifactId)
 await f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:first.artifactId,expectedVersion:1,source:f.source})
 await assert.rejects(f.consume(copy.artifactId),{code:'teloa/source-unavailable'})
 await assert.rejects(f.inputs.admitInput(f.owner,{sessionId:'worker',references:[]}),{code:'teloa/source-unavailable'})
 assert.deepEqual(await f.artifacts.list(f.owner,{artifactId:copy.artifactId}),[copy])
})
test('真实 PG：最终成果准入持有项目与成员锁，移出提交后下一次输入立即拒绝',async t=>{
 const f=await artifactFixture(t),saved=await f.create()
 const admission=await f.inputs.admitInput(f.owner,{sessionId:'worker',references:[{artifactId:saved.artifactId,version:1}]})
 const removal=f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:1,changes:[{roleId:f.employee.id,state:'removed'}]})
 try{
  let waiting=false
  for(let retry=0;retry<100&&!waiting;retry++){
   waiting=Boolean((await pool.query("select 1 from pg_stat_activity where datname=current_database() and wait_event_type='Lock' and query like '%teloa_projects%' and query like '%for update%'")).rowCount)
   if(!waiting)await new Promise(resolve=>setTimeout(resolve,10))
  }
  assert.ok(waiting,'移出不能在已准入的模型输入仍持有来源锁时抢先提交')
 }finally{await admission.release()}
 await removal
 await assert.rejects(f.inputs.admitInput(f.owner,{sessionId:'worker',references:[]}),{code:'teloa/forbidden'})
})
test('真实 PG：迁移前没有来源快照的旧成果仍沿保存时的真实项目核验，不当成公开副本',async t=>{
 const f=await artifactFixture(t)
 await f.service.read(f.owner,f.parent,reference((await f.service.list(f.owner,f.parent,{})).rows[0]!))
 const id=randomUUID(),requestId=randomUUID()
 await pool.query('insert into teloa_artifacts values($1,$2,$3,$4,$5,1)',[id,f.owner,requestId,JSON.stringify({source:f.source,content:f.content}),JSON.stringify([f.source.kind,f.source.id,f.source.scope,''])])
 await pool.query('insert into teloa_artifact_versions values($1,$2,1,$3,$4,clock_timestamp())',[f.owner,id,JSON.stringify(f.source),JSON.stringify(f.content)])
 assert.equal((await pool.query('select 1 from teloa_artifact_source_snapshots where owner_id=$1 and artifact_id=$2',[f.owner,id])).rowCount,0)
 await f.consume(id)
 f.sources.get(f.first.sourceId)!.active=false
 await assert.rejects(f.consume(id),{code:'teloa/source-unavailable'})
 assert.equal((await f.artifacts.list(f.owner,{artifactId:id}))[0]!.content.sections[0]!.text,f.content.sections[0]!.text)
})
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
test('项目成员统一查阅文档、成果及附件，固定实际读取版本并在移除关联后切换上下文',async t=>{
 const f=await artifactFixture(t),snapshots=new ArtifactSnapshotStore(pool)
 const saveFile=(path:string,bytes:Buffer)=>snapshots.save(f.owner,{schema:'teloa.file-snapshot/v1',sessionId:'parent',path,id:sha(path),
  sha256:createHash('sha256').update(bytes).digest('hex'),
  bytes:bytes.length,capturedAt:identity.now(),contentBase64:bytes.toString('base64'),
 })
 const textId=await saveFile('原始证据.txt',Buffer.from('固定附件\r\n第二段证据')),
  raw=Buffer.from([0,255,37,19,240,70]),binaryId=await saveFile('trace.bin',raw)
 const content={...f.content,title:'安全核对成果',snapshotIds:[textId,binaryId]}
 const saved=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:f.source,content})
 const decoy=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:f.source,content:{...f.content,title:'未关联成果',sections:[{id:'decoy',title:'未关联',text:'第二段证据'}]}})
 const link=async(attached:boolean)=>{
  const {id,ownerId,version,createdAt,updatedAt,...fields}=(await f.projects.list(f.owner,{scope:'general'})).find(row=>row.id===f.project.id)!
  const links=fields.links.filter(row=>row.kind!=='artifact')
  if(attached)links.push({kind:'artifact',id:saved.artifactId})
  await f.projects.edit(f.owner,{projectId:id,expectedVersion:version,fields:{...fields,links}})
 }
 await link(true)
 const first=await f.service.list(f.owner,f.prepared,{limit:1})
 assert.deepEqual(first.rows.map(row=>row.resourceId),[f.first.id]);assert.ok(first.nextCursor)
 const second=await f.service.list(f.owner,f.prepared,{cursor:first.nextCursor,limit:1})
 assert.equal(second.nextCursor,null)
 assert.deepEqual(second.artifacts.map(row=>[row.artifactId,row.version,row.pinned]),[[saved.artifactId,1,false]])
 assert.deepEqual(second.artifacts[0]!.attachments.map(file=>file.snapshotId).sort(),[textId,binaryId].sort())
 assert.equal(f.stats.reads,0)
 assert.ok(!(await f.runtime.messageSnapshot(f.owner,'worker','work'))!.sources.some(source=>source.kind==='artifact'))
 const before=(await pool.query('select created_at from teloa_project_context_uses where id=$1',[f.prepared.manifestId])).rows[0].created_at as Date
 const reference={artifactId:saved.artifactId,version:1}
 await assert.rejects(f.service.readArtifact(f.owner,f.prepared,{artifactId:decoy.artifactId,version:999}),{code:'teloa/source-unavailable'})
 await assert.rejects(f.service.readArtifact(f.owner,structuredClone(f.prepared),reference),{code:'teloa/version-conflict'})
 await assert.rejects(f.service.readArtifact(f.owner,f.prepared,{...reference,snapshotId:sha('unrelated')}),{code:'teloa/source-unavailable'})
 const blocked=await f.started('blocked-reader')
 await assert.rejects(f.service.readArtifact(f.owner,blocked,reference,undefined,()=>{throw new WorkError('teloa/forbidden','输出被拒绝')}),{code:'teloa/forbidden'})
 assert.ok(!(await f.runtime.messageSnapshot(f.owner,'blocked-reader','work'))!.sources.some(source=>source.kind==='artifact'))
 const metadataOnly=await f.service.search(f.owner,f.prepared,{query:'TRACE.BIN'})
 assert.deepEqual(metadataOnly.matches,[{kind:'artifact',title:'trace.bin',reference:{...reference,snapshotId:binaryId},offset:0,excerpt:''}])
 assert.ok(!(await f.runtime.messageSnapshot(f.owner,'worker','work'))!.sources.some(source=>source.kind==='artifact'))
 const docs=await f.service.search(f.owner,f.prepared,{query:'第二段证据',limit:1})
 assert.equal(docs.matches[0]?.kind,'document');assert.ok(docs.nextCursor)
 const matches=await f.service.search(f.owner,f.prepared,{query:'第二段证据',cursor:docs.nextCursor,limit:1})
 assert.deepEqual(matches.matches,[{kind:'artifact',title:'原始证据.txt',reference:{...reference,snapshotId:textId},offset:0,excerpt:'固定附件\n第二段证据'}])
 const bytes1=await f.service.readArtifact(f.owner,f.prepared,{...reference,snapshotId:binaryId,length:3}),
  bytes2=await f.service.readArtifact(f.owner,f.prepared,{...reference,snapshotId:binaryId,offset:bytes1.nextOffset})
 assert.equal(bytes1.nextOffset,3);assert.equal(bytes1.encoding,'base64');assert.equal(bytes2.encoding,'base64')
 assert.deepEqual(Buffer.concat([Buffer.from(bytes1.contentBase64,'base64'),Buffer.from(bytes2.contentBase64,'base64')]),raw)
 const use=(await f.runtime.messageSnapshot(f.owner,'worker','work'))!.sources.find(source=>source.kind==='artifact')!
 assert.equal(use.id,saved.artifactId);assert.ok(Date.parse(use.usedAt!)>before.valueOf())
 assert.deepEqual((await captureWorkSourceProvenance(pool,f.owner,{...f.source,id:'worker'},['worker'],before)).parents,[])
 const derived=await f.create('worker')
 assert.deepEqual((await readArtifactProvenance(pool,f.owner,{artifactId:derived.artifactId,version:1})).parents,[reference])
 await f.consume(derived.artifactId)

 await f.artifacts.revise(f.owner,{artifactId:saved.artifactId,expectedVersion:1,source:f.source,content:{...content,title:'新版成果',sections:[{id:'body',title:'版本',text:'新的报告正文'}]}})
 assert.equal((await f.service.list(f.owner,f.prepared,{})).artifacts[0]!.version,1)
 f.actors.set('child-reader',{sessionId:'child-reader',title:'派生任务',scope:'general',scopes:['general'],submitted:false,running:false,
  kind:'subagent',roleId:f.employee.id,roleKind:'employee',roleVersion:f.employee.version,parentSessionId:'worker',parentMessageId:'work'})
 const child=await f.started('child-reader'),fresh=await f.started('fresh-reader')
 assert.equal((await f.service.list(f.owner,child,{})).artifacts[0]!.version,1)
 assert.equal((await f.service.list(f.owner,fresh,{})).artifacts[0]!.version,2)
 assert.equal((await f.service.readArtifact(f.owner,child,{...reference,snapshotId:textId})).version,1)
 await link(false)
 await assert.rejects(f.service.readArtifact(f.owner,f.prepared,reference),{code:'teloa/version-conflict'})
 await assert.rejects(f.service.search(f.owner,child,{query:'第二段证据'}),{code:'teloa/version-conflict'})
 const renewed=await f.started('worker','after-unlink')
 assert.ok(renewed.binding.generation>f.prepared.binding.generation)
 assert.deepEqual((await f.service.list(f.owner,renewed,{})).artifacts,[])
 await assert.rejects(f.consume(derived.artifactId),{code:'teloa/source-unavailable'})
 assert.equal((await f.artifacts.list(f.owner,{artifactId:saved.artifactId})).length,2,'原成果和固定版本仍保留')
})
test('项目发布副本自动进入目标目录，普通成果与派生记忆仍核对来源成员和撤回',async t=>{
 const f=await artifactFixture(t),original=await f.create()
 const target=await f.projects.create(f.owner,{requestId:randomUUID(),fields:{scope:'general',title:'接收项目',goal:'核对公开交付',state:'planning',
  dueDate:null,links:[{kind:'artifact',id:original.artifactId}],references:[],
 }})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:target.id,expectedRevision:0,changes:[{roleId:f.employee.id,state:'active'}]})
 const publications=new ArtifactPublicationService(pool,identity),preview=await publications.preview(f.owner,{artifactId:original.artifactId,version:1})
 const published=await publications.publish(f.owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'project',scope:'general',projectId:target.id}})
 const targetContext=async(sessionId:string,employee:boolean,projectId=target.id)=>{
  const actor:ProjectRuntimeActor={sessionId,title:'目标项目工作',scope:'general',scopes:['general'],kind:'ordinary',submitted:false,running:false}
  f.actors.set(sessionId,actor)
  await f.runtime.bind(f.owner,{requestId:randomUUID(),sessionId,projectId,expectedVersion:0,memoryMode:'enabled'})
  if(employee)f.actors.set(sessionId,{...actor,kind:'employee',roleId:f.employee.id,roleKind:'employee',roleVersion:f.employee.version})
  return f.started(sessionId)
 }
 const employee=await targetContext('target-reader',true),author=await targetContext('target-author',false)
 const originalRef={artifactId:original.artifactId,version:1},publishedRef={artifactId:published.artifactId,version:1}
 assert.deepEqual(new Set((await f.service.list(f.owner,employee,{})).artifacts.map(row=>row.artifactId)),new Set([original.artifactId,published.artifactId]))
 await f.service.readArtifact(f.owner,author,originalRef)
 const read=await f.service.readArtifact(f.owner,employee,publishedRef)
 assert.equal(read.encoding,'text');assert.match(read.excerpt,/基于项目证据的摘要/)
 const use=(await f.runtime.messageSnapshot(f.owner,'target-author','work'))!.sources.find(source=>source.kind==='artifact')!
 const event={eventId:randomUUID(),projectId:target.id,sessionId:'target-author',messageId:'work',sourceId:'test-source',derivedSourceIds:[],
  bindingVersion:author.binding.version,policyVersion:author.binding.settingsVersion+1,evidence:[]}
 const status=async(consumer?:string)=>{
  const db=await pool.connect()
  try{
   await db.query('begin')
   return await projectMemoryContextSourceStatus({owner:f.owner,pool,identity,runtime:f.runtime,context:new ProjectContextService(pool,identity),
    loadMessage:async()=>null,generateAuthorized:async()=>[]},db,{...use,kind:'artifact'},event,consumer)
  }finally{await db.query('rollback');db.release()}
 }
 assert.equal(await status('target-reader'),'available')
 const shared=await f.projects.create(f.owner,{requestId:randomUUID(),fields:{scope:'general',title:'接收共享记忆',goal:'核对原项目资料限制',
  state:'planning',dueDate:null,links:[],references:[],
 }})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:shared.id,expectedRevision:0,changes:[{roleId:f.employee.id,state:'active'}]})
 const sharedContext=await targetContext('shared-reader',true,shared.id)
 assert.deepEqual((await f.service.list(f.owner,sharedContext,{})).artifacts,[])
 assert.equal(await status('shared-reader'),'available')
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:1,changes:[{roleId:f.employee.id,state:'removed'}]})
 assert.equal(await status(),'available')
 assert.equal(await status('target-reader'),'unavailable')
 assert.equal(await status('shared-reader'),'unavailable')
 assert.deepEqual((await f.service.list(f.owner,employee,{})).artifacts.map(row=>row.artifactId),[published.artifactId])
 await assert.rejects(f.service.readArtifact(f.owner,employee,originalRef),{code:'teloa/forbidden'})
 await f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:original.artifactId,expectedVersion:1,source:original.source})
 assert.equal(await status(),'unavailable')
 assert.deepEqual(await f.service.readArtifact(f.owner,employee,publishedRef),read)
 const fixed=(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!
 await f.artifacts.withdraw(f.owner,{requestId:randomUUID(),artifactId:published.artifactId,expectedVersion:1,source:fixed.source})
 await assert.rejects(f.service.readArtifact(f.owner,employee,publishedRef),{code:'teloa/version-conflict'})
 const renewed=await f.started('target-reader','after-withdrawal')
 assert.deepEqual((await f.service.list(f.owner,renewed,{})).artifacts,[])
})
test('项目成员完成一项员工任务后仍可在新任务读取资料，手动移出立即撤回访问',async t=>{
 await initializeTeloaDatabase(pool)
 const f=await fixture('teloa-standard');t.after(()=>f.runtime.dispose())
 t.after(registerProjectArtifactAccess(f.owner,f.runtime,f.resources))
 const tasks=new TaskService(pool,identity),handoffs=new HandoffService(pool,identity),transitions=new TaskTransitions(pool,identity)
 const createTask=async(title:string)=>{
  const task=await tasks.create(f.owner,{requestId:randomUUID(),fields:{title,goal:'核对项目资料',scope:'general'}})
  const {id,ownerId,version,createdAt,updatedAt,...fields}=(await f.projects.list(f.owner,{scope:'general'})).find(row=>row.id===f.project.id)!
  await f.projects.edit(f.owner,{projectId:id,expectedVersion:version,fields:{...fields,links:[...fields.links,{kind:'task',id:task.id}]}})
  return (await handoffs.change(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,
   target:{kind:'role',roleId:f.employee.id,expectedRoleVersion:f.employee.version},note:'交办给已在项目名单中的员工',
  })).task
 }
 const actorFor=(taskId:string,sessionId:string)=>{
  f.actors.set(sessionId,{sessionId,title:'项目任务',scope:'general',scopes:['general'],submitted:false,running:false,
   kind:'task',taskId,roleId:f.employee.id,roleKind:'employee',roleVersion:f.employee.version})
 }
 const first=await createTask('首次调查'),sessionId=randomUUID(),conversationId=randomUUID()
 actorFor(first.id,sessionId)
 const inspect=async()=>({id:conversationId,sessionId,ownerId:f.owner,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:first.id,
  expectedObjectVersion:first.version,sessionId,expectedLinkVersion:0,action:'link',
 })
 const runs=new TaskRunService(pool,identity,inspect)
 const run=await runs.prepare(f.owner,{requestId:randomUUID(),taskId:first.id,expectedTaskVersion:first.version,sessionId,
  expectedLinkVersion:1,roleId:f.employee.id,expectedRoleVersion:f.employee.version,
 })
 await runs.claim(f.owner,{runId:run.id})
 const prepared=await f.started(sessionId),ref=reference((await f.service.list(f.owner,prepared,{})).rows[0]!)
 assert.match((await f.service.read(f.owner,prepared,ref)).excerpt,/第二段证据/)
 await runs.record(f.owner,{runId:run.id,sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'ended',turn:1,messageSeq:2,endSeq:3,reason:'completed'}})
 const artifacts=new ArtifactService(pool,identity,async(owner,source,db)=>({source:await taskArtifactSource(db,owner,source.id,true),sessionIds:[sessionId]}))
 const artifact=await artifacts.create(f.owner,{requestId:randomUUID(),source:await taskArtifactSource(pool,f.owner,first.id,false),
  content:{title:'调查报告',sections:[{id:'summary',title:'结论',text:'已核对项目证据'}],snapshotIds:[],note:'本人保存'},
 })
 const waiting=(await tasks.list(f.owner,{})).find(row=>row.id===first.id)!
 const complete=await transitions.change(f.owner,{requestId:randomUUID(),taskId:first.id,expectedVersion:waiting.version,
  action:'complete',artifact:{id:artifact.artifactId,version:artifact.number},note:'本人验收',
 })
 assert.equal(complete.state,'completed')
 const after=await f.members.list(f.owner,{projectId:f.project.id})
 assert.equal(after.revision,1)
 assert.deepEqual(after.rows.map(row=>[row.roleId,row.state]),[[f.employee.id,'active']])

 const next=await createTask('后续调查'),nextSession=randomUUID()
 actorFor(next.id,nextSession)
 const fresh=await f.started(nextSession),materials=await f.service.list(f.owner,fresh,{}),freshRef=reference(materials.rows[0]!)
 assert.deepEqual(materials.artifacts.map(row=>row.artifactId),[artifact.artifactId])
 assert.match((await f.service.read(f.owner,fresh,freshRef)).excerpt,/第二段证据/)
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.project.id,expectedRevision:after.revision,changes:[{roleId:f.employee.id,state:'removed'}]})
 await assert.rejects(f.service.read(f.owner,fresh,freshRef),{code:'teloa/version-conflict'})
 await assert.rejects(f.runtime.prepare(f.owner,{sessionId:nextSession,messageId:'after-removal',query:'读取调查资料'}),{code:'teloa/forbidden'})
 assert.equal((await f.service.list(f.owner,f.parent,{})).rows[0]!.resourceId,f.first.id)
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
 f.runtime.ports.knowledgeCurrent=(db,owner,input)=>projectKnowledgeCurrent(db,owner,input,resources,pool)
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
