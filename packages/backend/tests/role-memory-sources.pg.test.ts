import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {initializeBusinessSpaces} from '../src/work/business-spaces.ts'
import {initializeRoles,RoleService} from '../src/work/roles.ts'
import {initializeTasks,TaskService} from '../src/work/tasks.ts'
import {initializeTaskRuns} from '../src/work/task-runs.ts'
import {initializeObjectConversations,ObjectConversationService} from '../src/work/object-conversations.ts'
import {initializeProjects,ProjectService} from '../src/work/projects.ts'
import {initializeProjectContext,ProjectContextService} from '../src/work/project-context.ts'
import {initializeProjectRuntime,ProjectRuntimeService,type ProjectRuntimeActor} from '../src/work/project-runtime.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import {initializeArtifactSnapshots} from '../src/work/artifact-snapshots.ts'
import {initializeArtifacts,ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactAvailabilityService} from '../src/work/artifact-availability.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {registerProjectArtifactAccess} from '../src/work/project-artifact-access.ts'
import {initializeRoleMemory,RoleMemoryService} from '../src/work/role-memory.ts'
import {initializeRoleMemorySources,readRoleMemorySources} from '../src/work/role-memory-sources.ts'
import {RoleExperienceService} from '../src/work/role-experience.ts'
import {initializeRoleDailyLogs,RoleDailyLogService} from '../src/work/role-daily-logs.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {initializeMarkdownKnowledge,MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog} from '../src/capabilities/markdown-knowledge-catalog.ts'
import {initializeResources} from '../src/capabilities/schema.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'

let pool:Pool,container:StartedPostgreSqlContainer
before(async()=>{
 container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:6,statement_timeout:5000})
 await initializeResources(pool);await initializeBusinessSpaces(pool);await initializeRoles(pool);await initializeTasks(pool);await initializeObjectConversations(pool);await initializeTaskRuns(pool)
 await initializeProjects(pool);await initializeProjectContext(pool);await initializeProjectRuntime(pool);await initializeArtifactSnapshots(pool);await initializeArtifacts(pool);await initializeMarkdownKnowledge(pool);await initializeRoleMemory(pool);await initializeRoleDailyLogs(pool)
})
after(async()=>{await pool?.end();await stopTestContainer(container)})
async function fixture(t:{after:(callback:()=>unknown)=>void},kind:'task'|'run'='run',publish=false,inputMode:'artifact'|'project'='artifact'){
 const owner=randomUUID();let tick=Date.now();const identity={id:randomUUID,now:()=>new Date(tick+=10).toISOString()}
 const role=await new RoleService(pool,identity).create(owner,{requestId:randomUUID(),fields:{name:'来源核验员工',kind:'employee',scopes:['general'],duty:'核对固定依据',dataScope:'获准项目资料',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility}})
 // 夹具提供有效员工状态和已落盘的运行来源，不据此宣称执行过一次原生模型任务。
 await pool.query("update teloa_roles set state='active' where owner_id=$1 and id=$2",[owner,role.id])
 const projects=new ProjectService(pool,identity),members=new ProjectEmployeeService(pool),create=(title:string)=>projects.create(owner,{requestId:randomUUID(),fields:{scope:'general',title,goal:'核对来源继承',dueDate:null,state:'planning',links:[],references:[]}})
 const origin=await create('原资料项目'),target=publish?await create('发布目标项目'):origin,actors=new Map<string,ProjectRuntimeActor>()
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async(actor,id)=>{assert.equal(actor,owner);const value=actors.get(id);assert.ok(value);return value}})
 const resources=new ResourceService(pool,{list:async()=>({schema:'teloa.reference-list/v1',references:[]}),current:async()=>{throw Error('无资源目录')},read:async()=>{throw Error('无资源目录')}},identity)
 t.after(()=>runtime.dispose());t.after(registerProjectArtifactAccess(owner,runtime,resources))
 await members.change(owner,{requestId:randomUUID(),projectId:target.id,expectedRevision:0,changes:[{roleId:role.id,state:'active'}]})
 const session=async(projectId:string|null,employee=true)=>{
  const id='memory-'+randomUUID();actors.set(id,{sessionId:id,title:'记忆来源',scope:'general',kind:'ordinary',running:false,submitted:false})
  if(projectId)await runtime.bind(owner,{requestId:randomUUID(),sessionId:id,projectId,expectedVersion:0,memoryMode:'enabled'})
  if(employee)actors.set(id,{...actors.get(id)!,kind:'employee',roleId:role.id,roleKind:'employee',roleVersion:role.version})
  return id
 }
 const originalSession=await session(origin.id,false),context=new ProjectContextService(pool,identity)
 await context.mutate(owner,{requestId:randomUUID(),projectId:origin.id,expectedVersion:0,change:{kind:'save-brief',brief:'固定项目资料依据'}})
 const prepared=await runtime.prepare(owner,{sessionId:originalSession,messageId:randomUUID(),query:'核对资料'});assert.ok(prepared)
 await runtime.recordUsed(owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
 const artifacts=new ArtifactService(pool,identity,async(_actor,source)=>({source,sessionIds:source.kind==='session'?[source.id]:[]})),availability=new ArtifactAvailabilityService(pool,identity.now)
 const original=await artifacts.create(owner,{requestId:randomUUID(),source:{kind:'session',id:originalSession,scope:'general',version:'fixed',title:'原项目资料'},content:{title:'固定依据',sections:[{id:'body',title:'依据',text:'需要保留来源的结论'}],snapshotIds:[],note:'原件'}})
 let sourceArtifact=original.artifactId
 if(publish){const publications=new ArtifactPublicationService(pool,identity),preview=await publications.preview(owner,{artifactId:sourceArtifact,version:1});sourceArtifact=(await publications.publish(owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'project',scope:'general',projectId:target.id}})).artifactId}
 const producer=await session(target.id)
 if(inputMode==='artifact'){const lease=await availability.admitInput(owner,{sessionId:producer,references:[{artifactId:sourceArtifact,version:1}]});await lease.release()}
 else{const input=await runtime.prepare(owner,{sessionId:producer,messageId:randomUUID(),query:'核对项目简报'});assert.ok(input);await runtime.recordUsed(owner,{manifestId:input.manifestId,generation:input.binding.generation,promptHash:'b'.repeat(64),stage:'dispatched'})}
 const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'核对原依据',goal:'总结有来源的经验',scope:'general'},assignee:{roleId:role.id,expectedVersion:role.version}}),runId=randomUUID()
 await pool.query("insert into teloa_task_runs(id,owner_id,request_id,request_spec,task_id,role_id,task_version,role_version,link_version,session_id,native_request_id,state,input_text,created_at) values($1,$2,$3,'{}',$4,$5,1,$6,1,$7,$8,'ended',$9,$10)",[runId,owner,randomUUID(),task.id,role.id,role.version,producer,randomUUID(),JSON.stringify({task:{id:task.id,version:1,title:task.title,scope:'general'}}),identity.now()])
 const memories=new RoleMemoryService(pool,identity),human={ownerId:owner,kind:'human' as const},candidate=await memories.create(human,{requestId:randomUUID(),roleId:role.id,expectedRoleVersion:role.version,title:'有来源的经验',markdown:'先核对原始依据，再记录结论。',source:{kind,id:kind==='task'?task.id:runId,version:1},visibility:{kind:'role',scopeIds:['general']}})
 const memory=await memories.confirm(human,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:1})
 const ref=(value=memory)=>({memoryId:value.id,version:value.content.version,contentHash:value.content.contentHash})
 const consume=async(sessionId:string,value=memory)=>{const input=await availability.admitInput(owner,{sessionId,references:[],memoryReferences:[ref(value)]});await input.release()}
 const withdraw=async(artifactId:string)=>{const fixed=(await artifacts.list(owner,{artifactId})).at(-1)!;return artifacts.withdraw(owner,{requestId:randomUUID(),artifactId,expectedVersion:fixed.number,source:fixed.source})}
 return {owner,role,identity,human,origin,target,actors,runtime,members,context,session,producer,task,runId,artifacts,availability,original,sourceArtifact,memories,memory,consume,withdraw,ref}
}
for(const kind of ['task','run'] as const)test(kind+'记忆保留实际输入来源，编辑及新成果复制不能解除范围，撤回后历史重放拒绝',async t=>{
 const f=await fixture(t,kind),inside=await f.session(f.target.id),outside=await f.session(null)
 const sources=await readRoleMemorySources(pool,f.owner,f.memory.id);assert.deepEqual(sources.parents,[{artifactId:f.sourceArtifact,version:1}])
 assert.deepEqual(await f.memories.confirmedForExperience(pool,f.owner,'general',f.role,outside),[],'不相关工作排除受限记忆，其他工作仍能继续')
 assert.deepEqual((await f.memories.confirmedForExperience(pool,f.owner,'general',f.role,inside)).map(row=>row.id),[f.memory.id])
 const links=new ObjectConversationService(pool,async(actor,id)=>({id:'conversation-'+id,ownerId:actor,sessionId:id,status:'ready'}),f.identity.now)
 for(const id of [inside,outside])await links.change(f.owner,{requestId:randomUUID(),kind:'task',objectId:f.task.id,expectedObjectVersion:1,sessionId:id,expectedLinkVersion:0,action:'link'})
 assert.deepEqual((await f.memories.confirmedForRun(pool,f.owner,{scope:'general',sessionId:inside,taskId:f.task.id},f.role)).map(row=>row.id),[f.memory.id],'Run尚未创建时，沿真实任务及会话关联选择获准项目经验')
 assert.deepEqual(await f.memories.confirmedForRun(pool,f.owner,{scope:'general',sessionId:outside,taskId:f.task.id},f.role),[])
 const sourceOnly=await f.session(f.target.id)
 await links.change(f.owner,{requestId:randomUUID(),kind:'task',objectId:f.task.id,expectedObjectVersion:1,sessionId:sourceOnly,expectedLinkVersion:0,action:'link',sourceOnly:true})
 assert.deepEqual(await f.memories.confirmedForRun(pool,f.owner,{scope:'general',sessionId:sourceOnly,taskId:f.task.id},f.role),[],'创建任务的来源会话不能冒充任务执行上下文')
 await assert.rejects(f.consume(outside),{code:'teloa/forbidden'});await f.consume(inside)
 const copy=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:{kind:'session',id:inside,scope:'general',version:'copy',title:'从经验总结'},content:{title:'普通总结',sections:[{id:'body',title:'结论',text:'经验的普通总结'}],snapshotIds:[],note:'仍继承来源'}})
 const edited=await f.memories.edit(f.human,{requestId:randomUUID(),roleId:f.role.id,memoryId:f.memory.id,expectedContentVersion:1,expectedContentHash:f.memory.content.contentHash,expectedStateVersion:f.memory.stateVersion,title:'编辑过的经验',markdown:'补充步骤，仍保留原始依据。'})
 assert.deepEqual(await readRoleMemorySources(pool,f.owner,f.memory.id),sources)
 await f.consume(await f.session(f.target.id),edited)
 await f.withdraw(f.sourceArtifact)
 assert.deepEqual(await f.memories.confirmedForExperience(pool,f.owner,'general',f.role),[])
 await assert.rejects(f.availability.admitInput(f.owner,{sessionId:inside,references:[]}),{code:'teloa/source-unavailable'})
 await assert.rejects(f.availability.admitInput(f.owner,{sessionId:await f.session(f.target.id),references:[{artifactId:copy.artifactId,version:1}]}),{code:'teloa/source-unavailable'})
 assert.equal((await f.memories.list(f.human,{roleId:f.role.id}))[0]!.sourceAvailable,false)
 assert.equal((await f.memories.readVersion(f.human,{roleId:f.role.id,memoryId:f.memory.id,version:2})).content.markdown,edited.content.markdown)
})
test('直接读取项目简报形成的Run经验保留项目范围，移出成员或清除简报后阻止选取及历史重放',async t=>{
 const f=await fixture(t,'run',false,'project'),inside=await f.session(f.target.id),outside=await f.session(null)
 const sources=await readRoleMemorySources(pool,f.owner,f.memory.id)
 assert.deepEqual(sources.parents,[]);assert.equal(sources.projects.length,1);assert.equal(sources.projects[0]!.projectId,f.target.id)
 assert.ok(sources.projects[0]!.sources.some(source=>source.kind==='brief'))
 assert.deepEqual(await f.memories.confirmedForExperience(pool,f.owner,'general',f.role,outside),[])
 await f.consume(inside)
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.target.id,expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
 assert.deepEqual(await f.memories.confirmedForExperience(pool,f.owner,'general',f.role,inside),[])
 await assert.rejects(f.availability.admitInput(f.owner,{sessionId:inside,references:[]}),{code:'teloa/forbidden'})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.target.id,expectedRevision:2,changes:[{roleId:f.role.id,state:'active'}]})
 await f.context.mutate(f.owner,{requestId:randomUUID(),projectId:f.origin.id,expectedVersion:1,change:{kind:'save-brief',brief:''}})
 assert.deepEqual(await f.memories.confirmedForExperience(pool,f.owner,'general',f.role,inside),[])
 await assert.rejects(f.availability.admitInput(f.owner,{sessionId:inside,references:[]}),{code:'teloa/source-unavailable'})
 assert.equal((await f.memories.readVersion(f.human,{roleId:f.role.id,memoryId:f.memory.id,version:1})).content.markdown,f.memory.content.markdown)
})
test('发布版作为Run经验来源独立于原件，仍检查目标成员和自身撤回；外部经验服务不发送失效正文',async t=>{
 const f=await fixture(t,'run',true),inside=await f.session(f.target.id),outside=await f.session(null)
 await f.withdraw(f.original.artifactId);await f.consume(inside)
 const selected=await f.memories.confirmedForExperience(pool,f.owner,'general',f.role,inside);assert.equal(selected.length,1)
 let calls=0
 const provider={retain:async()=>{calls++},operation:async()=> 'completed' as const,recall:async()=>{calls++;return []}}
 const service=new RoleExperienceService(pool,provider,{providerKey:'isolated-source-test'}),input={ownerId:f.owner,roleId:f.role.id,roleVersion:f.role.version,scope:'general',sessionId:outside,query:'核对经验',load:async()=>selected}
 await assert.rejects(service.read(input),{code:'teloa/forbidden'});assert.equal(calls,0)
 await service.read({...input,sessionId:inside});assert.equal(calls,1)
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.target.id,expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
 await assert.rejects(f.consume(inside),{code:'teloa/forbidden'})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.target.id,expectedRevision:2,changes:[{roleId:f.role.id,state:'active'}]})
 await f.withdraw(f.sourceArtifact)
 await assert.rejects(service.read({...input,sessionId:inside}),{code:'teloa/source-unavailable'});assert.equal(calls,1)
 assert.equal((await f.memories.readVersion(f.human,{roleId:f.role.id,memoryId:f.memory.id,version:1})).content.markdown,f.memory.content.markdown)
})
test('旧候选按形成时间迁入来源；未来输入不会污染已固定或迁入的记忆，来源记录不可删改',async t=>{
 const f=await fixture(t),legacy=randomUUID(),requestId=randomUUID()
 await pool.query('insert into teloa_role_memories(id,owner_id,role_id,role_version,request_id,request_spec,title,current_version,state,state_version,source_snapshot,visibility,proposed_by,candidate_at,confirmed_at,withdrawn_at,source_recorded) select $3,owner_id,role_id,role_version,$4,request_spec,title,current_version,state,state_version,source_snapshot,visibility,proposed_by,candidate_at,confirmed_at,withdrawn_at,false from teloa_role_memories where owner_id=$1 and id=$2',[f.owner,f.memory.id,legacy,requestId])
 await pool.query('insert into teloa_role_memory_versions select owner_id,$3,number,content_hash,bytes,markdown,created_at from teloa_role_memory_versions where owner_id=$1 and memory_id=$2',[f.owner,f.memory.id,legacy])
 await assert.rejects(readRoleMemorySources(pool,f.owner,legacy),{code:'teloa/storage-corrupt'},'缺少固定来源不能当作无来源记忆读取')
 const future=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:{kind:'session',id:'later-'+randomUUID(),scope:'general',title:'后来才读取',version:'later'},content:{title:'新资料',sections:[{id:'body',title:'正文',text:'后来输入'}],snapshotIds:[],note:'晚于记忆'}})
 const input=await f.availability.admitInput(f.owner,{sessionId:f.producer,references:[{artifactId:future.artifactId,version:1}]});await input.release()
 await initializeRoleMemorySources(pool);await initializeRoleMemorySources(pool)
 assert.deepEqual(await readRoleMemorySources(pool,f.owner,legacy),await readRoleMemorySources(pool,f.owner,f.memory.id))
 await f.withdraw(future.artifactId)
 assert.equal((await f.memories.list(f.human,{roleId:f.role.id})).filter(row=>row.sourceAvailable).length,2)
 await assert.rejects(pool.query('delete from teloa_role_memory_source_snapshots where owner_id=$1 and memory_id=$2',[f.owner,legacy]),/immutable/)
 await assert.rejects(pool.query('update teloa_role_memories set source_recorded=false where owner_id=$1 and id=$2',[f.owner,legacy]),/cannot be erased/)
 await f.withdraw(f.sourceArtifact)
 assert.equal((await f.memories.list(f.human,{roleId:f.role.id})).filter(row=>row.sourceAvailable).length,0)
})
test('Run经验外发期间持有真实来源锁，撤回等在途调用结束，之后不再召回旧索引',{timeout:15000},async t=>{
 const f=await fixture(t),inside=await f.session(f.target.id)
 let enter!:()=>void,release!:()=>void,calls=0
 const entered=new Promise<void>(done=>{enter=done}),gate=new Promise<void>(done=>{release=done});t.after(release)
 const service=new RoleExperienceService(pool,{retain:async()=>{calls++;enter();await gate},operation:async()=> 'completed' as const,recall:async()=>{calls++;return []}},{providerKey:'isolated-lock-test',timeoutMs:10000})
 const input={ownerId:f.owner,roleId:f.role.id,roleVersion:f.role.version,scope:'general',sessionId:inside,query:'核对经验',load:()=>f.memories.confirmedForExperience(pool,f.owner,'general',f.role,inside)}
 const reading=service.read(input)
 await Promise.race([entered,reading.then(()=>{throw Error('尚未进入外发就已返回')})])
 let finished=false;const withdrawing=f.withdraw(f.sourceArtifact).then(()=>{finished=true})
 try{
  let waiting=0;const deadline=Date.now()+2500
  while(Date.now()<deadline){waiting=(await pool.query("select count(*)::int n from pg_stat_activity where wait_event_type='Lock' and query like 'select current_version from teloa_artifacts%for update' and cardinality(pg_blocking_pids(pid))>0")).rows[0].n;if(waiting)break;await new Promise<void>(done=>setImmediate(done))}
  assert.equal(waiting,1,'观察真实PostgreSQL等待，不能仅凭固定延迟推断撤回受阻');assert.equal(finished,false)
 }finally{release();await reading;await withdrawing}
 assert.equal((await service.read(input)).text,'');assert.equal(calls,1)
})

async function savedLog(f:Awaited<ReturnType<typeof fixture>>,kind:'daily-digest'|'habit-digest'){
 const id=randomUUID(),at=f.identity.now(),evidence=[{kind:'run',id:f.runId,version:1,title:'已保存的运行依据'},{kind:'artifact',id:f.sourceArtifact,version:1,title:'固定成果依据'}]
 // 固定日志存储夹具；真实日结提交和习惯观察流程另由各自服务回归验证。
 await pool.query(`insert into teloa_role_daily_logs(id,owner_id,role_id,role_version,kind,day,state,run_id,title,markdown,scope_ids,evidence,prune_hints,request_id,request_spec,created_at,discarded_at)
  values($1,$2,$3,$4,$5,$6::date,'kept',$7,'日志依据','已固定的日志正文',$8,$9,'[]',$10,'{}',$11,null)`,[id,f.owner,f.role.id,f.role.version,kind,at.slice(0,10),kind==='daily-digest'?f.runId:null,JSON.stringify(['general']),JSON.stringify(evidence),randomUUID(),at])
 const remember=()=>f.memories.remember(f.human,{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title:'日志派生经验',markdown:'从当时固定依据形成的经验。',source:{kind,id,version:1},visibility:{kind:'role',scopeIds:['general']}})
 return {id,at,remember}
}
for(const kind of ['daily-digest','habit-digest'] as const)test(kind+'经验冻结日志形成时来源，普通编辑和历史重放不能绕过项目或撤回',async t=>{
 const f=await fixture(t),log=await savedLog(f,kind)
 const later=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:{kind:'session',id:'after-log-'+randomUUID(),scope:'general',title:'日志后才读取',version:'later'},content:{title:'后来的资料',sections:[{id:'body',title:'正文',text:'不属于旧日志'}],snapshotIds:[],note:'后来输入'}})
 const input=await f.availability.admitInput(f.owner,{sessionId:f.producer,references:[{artifactId:later.artifactId,version:1}]});await input.release()
 const memory=await log.remember(),inside=await f.session(f.target.id),outside=await f.session(null)
 assert.deepEqual((await readRoleMemorySources(pool,f.owner,memory.id)).parents,[{artifactId:f.sourceArtifact,version:1}])
 await f.withdraw(later.artifactId)
 assert.equal((await f.memories.list(f.human,{roleId:f.role.id})).find(row=>row.id===memory.id)?.sourceAvailable,true)
 await assert.rejects(f.consume(outside,memory),{code:'teloa/forbidden'});await f.consume(inside,memory)
 const edited=await f.memories.edit(f.human,{requestId:randomUUID(),roleId:f.role.id,memoryId:memory.id,expectedContentVersion:1,expectedContentHash:memory.content.contentHash,expectedStateVersion:memory.stateVersion,title:'修订日志经验',markdown:'补充说明但保留原日志依据。'})
 const fresh=await f.session(f.target.id);await f.consume(fresh,edited)
 await f.withdraw(f.sourceArtifact)
 assert.equal((await f.memories.list(f.human,{roleId:f.role.id})).find(row=>row.id===memory.id)?.sourceAvailable,false)
 await assert.rejects(f.availability.admitInput(f.owner,{sessionId:fresh,references:[]}),{code:'teloa/source-unavailable'})
 assert.equal((await f.memories.readVersion(f.human,{roleId:f.role.id,memoryId:memory.id,version:2})).content.markdown,edited.content.markdown)
})
test('日志经验沿明确发布版本独立于原件，外发复核当前发布目标与撤回',async t=>{
 const f=await fixture(t,'run',true),log=await savedLog(f,'daily-digest'),memory=await log.remember(),inside=await f.session(f.target.id)
 await f.withdraw(f.original.artifactId)
 let calls=0
 const experience=new RoleExperienceService(pool,{retain:async()=>{calls++},operation:async()=> 'completed' as const,recall:async()=>{calls++;return []}},{providerKey:'log-source-test'})
 const input={ownerId:f.owner,roleId:f.role.id,roleVersion:f.role.version,scope:'general',sessionId:inside,query:'核对日志经验',load:async()=>[{id:memory.id,version:1,title:memory.title,contentHash:memory.content.contentHash,markdown:memory.content.markdown,source:memory.source,visibility:memory.visibility}]}
 await experience.read(input);assert.equal(calls,1)
 await f.withdraw(f.sourceArtifact)
 await assert.rejects(experience.read(input),{code:'teloa/source-unavailable'});assert.equal(calls,1)
})
test('已登记基础快照的旧日志记忆可补迁来源，缺失日志保持不可用且不阻断其他记录',async t=>{
 const f=await fixture(t),log=await savedLog(f,'habit-digest'),memory=await log.remember(),old=randomUUID(),missing=randomUUID()
 for(const [id,source]of [[old,memory.source],[missing,{...memory.source,id:randomUUID()}]] as const){
  await pool.query(`insert into teloa_role_memories(id,owner_id,role_id,role_version,request_id,request_spec,title,current_version,state,state_version,source_snapshot,visibility,proposed_by,candidate_at,confirmed_at,withdrawn_at,source_recorded)
   select $3,owner_id,role_id,role_version,$4,jsonb_set(request_spec,'{source}',$5),title,current_version,state,state_version,jsonb_set(source_snapshot,'{source}',$5),visibility,proposed_by,candidate_at,confirmed_at,withdrawn_at,true from teloa_role_memories where owner_id=$1 and id=$2`,[f.owner,memory.id,id,randomUUID(),JSON.stringify(source)])
  await pool.query('insert into teloa_role_memory_versions select owner_id,$3,number,content_hash,bytes,markdown,created_at from teloa_role_memory_versions where owner_id=$1 and memory_id=$2',[f.owner,memory.id,id])
  await pool.query('insert into teloa_role_memory_source_snapshots values($1,$2,$3)',[f.owner,id,JSON.stringify({projects:[],parents:[]})])
 }
 await assert.rejects(readRoleMemorySources(pool,f.owner,old),{code:'teloa/storage-corrupt'})
 await initializeRoleMemorySources(pool);await initializeRoleMemorySources(pool)
 assert.deepEqual(await readRoleMemorySources(pool,f.owner,old),await readRoleMemorySources(pool,f.owner,memory.id))
 await assert.rejects(readRoleMemorySources(pool,f.owner,missing),{code:'teloa/source-unavailable'})
 assert.equal((await f.memories.list(f.human,{roleId:f.role.id})).find(row=>row.id===missing)?.sourceAvailable,false)
 await assert.rejects(pool.query('delete from teloa_role_memory_log_sources where owner_id=$1 and memory_id=$2',[f.owner,old]),/immutable/)
 await f.withdraw(f.sourceArtifact)
 assert.equal((await f.memories.list(f.human,{roleId:f.role.id})).find(row=>row.id===old)?.sourceAvailable,false)
})
test('日志丢弃等待已准入的经验外发，随后旧索引不再可用且正文历史仍保留',{timeout:15000},async t=>{
 const f=await fixture(t),log=await savedLog(f,'daily-digest'),memory=await log.remember(),inside=await f.session(f.target.id)
 let enter!:()=>void,release!:()=>void,calls=0
 const entered=new Promise<void>(done=>{enter=done}),gate=new Promise<void>(done=>{release=done});t.after(release)
 const service=new RoleExperienceService(pool,{retain:async()=>{calls++;enter();await gate},operation:async()=> 'completed' as const,recall:async()=>{calls++;return []}},{providerKey:'log-discard-lock',timeoutMs:10000})
 const input={ownerId:f.owner,roleId:f.role.id,roleVersion:f.role.version,scope:'general',sessionId:inside,query:'核对经验',load:async()=>[{id:memory.id,version:1,title:memory.title,contentHash:memory.content.contentHash,markdown:memory.content.markdown,source:memory.source,visibility:memory.visibility}]}
 const reading=service.read(input)
 await Promise.race([entered,reading.then(()=>{throw Error('尚未进入外发就已返回')})])
 let discarded=false
 const discarding=new RoleDailyLogService(pool,f.identity,f.memories).discard(f.human,{requestId:randomUUID(),logId:log.id,expectedState:'kept'}).then(()=>{discarded=true})
 try{
  let waiting=0;const deadline=Date.now()+2500
  while(Date.now()<deadline){waiting=(await pool.query("select count(*)::int n from pg_stat_activity where wait_event_type='Lock' and query like '%teloa_role_daily_logs%for update%' and cardinality(pg_blocking_pids(pid))>0")).rows[0].n;if(waiting)break;await new Promise<void>(done=>setImmediate(done))}
  assert.equal(waiting,1);assert.equal(discarded,false)
 }finally{release();await reading;await discarding}
 await assert.rejects(service.read(input),{code:'teloa/source-unavailable'});assert.equal(calls,1)
 assert.equal((await f.memories.readVersion(f.human,{roleId:f.role.id,memoryId:memory.id,version:1})).content.markdown,memory.content.markdown)
})

for(const kind of ['artifact','knowledge'] as const)test('显式'+kind+'候选仍继承实际生成运行；来源不同不合并，同一请求可恢复',async t=>{
 const f=await fixture(t),producer={runId:f.runId,sessionId:f.producer},who={ownerId:f.owner,kind:'agent' as const,roleId:f.role.id}
 // 已保存运行夹具切换为当前提议状态；原生状态流转由宿主 ToolRuntime 用例单独验证。
 await pool.query("update teloa_task_runs set state='active' where owner_id=$1 and id=$2",[f.owner,f.runId])
 let source:{kind:'artifact'|'knowledge';id:string;version:number}
 if(kind==='artifact'){
  const fixed=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:{kind:'session',id:'independent-'+randomUUID(),scope:'general',title:'独立公开依据',version:'1'},content:{title:'独立公开依据',sections:[{id:'body',title:'正文',text:'显式引用不代替本轮实际来源'}],snapshotIds:[],note:'独立来源'}})
  source={kind,id:fixed.artifactId,version:1}
 }else{
  const root=await mkdtemp(join(tmpdir(),'teloa-memory-source-'));t.after(()=>rm(root,{recursive:true,force:true}))
  const knowledge=new MarkdownKnowledgeService(pool,root,'default',f.identity),resources=new ResourceService(pool,new MarkdownKnowledgeCatalog(knowledge),f.identity),actor={...f.human,scopeIds:['general']}
  const pasted=await knowledge.createPaste(actor,{requestId:randomUUID(),title:'独立手册',markdown:'显式引用不能解除实际工作来源。',category:'sop',topics:[],scopeIds:['general']})
  const draft=await resources.create(actor,{requestId:randomUUID(),title:pasted.item.title,sourceId:'knowledge_'+pasted.item.id,sourceVersion:pasted.version.contentHash,scopeIds:['general']}),resource=await resources.apply(actor,{draftId:draft.id,expectedVersion:draft.version})
  // 此用例的运行主体是存储夹具；真实知识文件与当前绑定仍需通过实际来源检查。
  await pool.query("update teloa_roles set definition=jsonb_set(definition,'{knowledge}',$3::jsonb) where owner_id=$1 and id=$2",[f.owner,f.role.id,JSON.stringify([resource.id])])
  source={kind,id:pasted.item.id,version:pasted.version.version}
 }
 const input={requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title:'显式引用的经验',markdown:'结论仍来自本次读取的全部依据。',source,visibility:{kind:'role' as const,scopeIds:['general']}}
 await assert.rejects(f.memories.create(who,{...input,producer}),{code:'teloa/invalid-input'})
 for(const invalid of [{...producer,runId:randomUUID()},{...producer,sessionId:'wrong-session'}])await assert.rejects(f.memories.createForRun(who,{...input,requestId:randomUUID()},invalid),{code:'teloa/forbidden'})
 await assert.rejects(f.memories.createForRun(f.human,input,producer),{code:'teloa/forbidden'})
 await pool.query("update teloa_roles set state='paused' where owner_id=$1 and id=$2",[f.owner,f.role.id])
 await assert.rejects(f.memories.createForRun(who,{...input,requestId:randomUUID()},producer),{code:'teloa/forbidden'})
 await pool.query("update teloa_roles set state='active' where owner_id=$1 and id=$2",[f.owner,f.role.id])
 const candidate=await f.memories.createForRun(who,input,producer),sources=await readRoleMemorySources(pool,f.owner,candidate.id)
 assert.ok(sources.parents.some(ref=>ref.artifactId===f.sourceArtifact&&ref.version===1))
 if(kind==='artifact')assert.ok(sources.parents.some(ref=>ref.artifactId===source.id))
 assert.equal((await f.memories.createForRun(who,input,producer)).id,candidate.id)
 assert.equal((await f.memories.createForRun(who,{...input,requestId:randomUUID()},producer)).id,candidate.id,'相同实际来源仍复用原候选')
 const later=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:{kind:'session',id:'later-source-'+randomUUID(),scope:'general',title:'之后读取',version:'1'},content:{title:'之后读取',sections:[{id:'body',title:'正文',text:'新的实际输入'}],snapshotIds:[],note:'新的实际输入'}})
 const lease=await f.availability.admitInput(f.owner,{sessionId:f.producer,references:[{artifactId:later.artifactId,version:1}]});await lease.release()
 const next=await f.memories.createForRun(who,{...input,requestId:randomUUID()},producer)
 assert.notEqual(next.id,candidate.id,'相同正文不能借去重丢掉后来实际读取的来源')
 assert.ok((await readRoleMemorySources(pool,f.owner,next.id)).parents.some(ref=>ref.artifactId===later.artifactId))
 assert.deepEqual(await readRoleMemorySources(pool,f.owner,candidate.id),sources)
 const memory=await f.memories.confirm(f.human,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:1})
 await f.consume(await f.session(f.target.id),memory);await assert.rejects(f.consume(await f.session(null),memory),{code:'teloa/forbidden'})
 await f.withdraw(f.sourceArtifact)
 assert.equal((await f.memories.list(f.human,{roleId:f.role.id})).find(row=>row.id===memory.id)?.sourceAvailable,false)
 assert.equal((await f.memories.readVersion(f.human,{roleId:f.role.id,memoryId:memory.id,version:1})).content.markdown,memory.content.markdown)
})
