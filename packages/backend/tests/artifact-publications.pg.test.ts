import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtemp,readFile,realpath,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import type {ArtifactPublicationTarget} from '@teloa/contract'
import {ArtifactService,initializeArtifacts} from '../src/work/artifacts.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {ArtifactPublicationRuleService} from '../src/work/artifact-publication-rules.ts'
import {artifactPublicationHash} from '../src/work/artifact-publication-storage.ts'
import {readRunGroupArtifactImageBytes} from '../src/work/task-run-group-context.ts'
import {ArtifactSnapshotStore,initializeArtifactSnapshots} from '../src/work/artifact-snapshots.ts'
import {ArtifactMessageStore} from '../src/work/artifact-messages.ts'
import {ArtifactAvailabilityService,assertArtifactAvailable} from '../src/work/artifact-availability.ts'
import {readArtifactProvenance,readDerivedSourceProvenance} from '../src/work/artifact-provenance.ts'
import {initializeBusinessSpaces} from '../src/work/business-spaces.ts'
import {initializeRoles,RoleService} from '../src/work/roles.ts'
import {initializeProjects,ProjectService} from '../src/work/projects.ts'
import {initializeProjectContext} from '../src/work/project-context.ts'
import {initializeProjectRuntime,ProjectRuntimeService,type ProjectRuntimeActor} from '../src/work/project-runtime.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import {registerProjectArtifactAccess} from '../src/work/project-artifact-access.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {initializeResources} from '../src/capabilities/schema.ts'
import {BusinessRecordSourceService} from '../src/work/business-record-provenance.ts'
import {initializeRoleMemory,RoleMemoryService} from '../src/work/role-memory.ts'
import {initializeTasks} from '../src/work/tasks.ts'
import {initializeTaskRuns} from '../src/work/task-runs.ts'
import {initializeObjectConversations} from '../src/work/object-conversations.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {createWorkOutputGuard,registerWorkOutputGuard} from '../../harness-dsh/src/work-output-guard.ts'
import {createArtifactFileReader} from '../../harness-dsh/src/artifact-files.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const identity={id:randomUUID,now:()=>new Date().toISOString()}
before(async()=>{
 useLocalContainerRuntime()
 container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeBusinessSpaces(pool);await initializeRoles(pool);await initializeResources(pool);await initializeProjects(pool);await initializeProjectContext(pool);await initializeProjectRuntime(pool);await initializeArtifactSnapshots(pool);await initializeArtifacts(pool);await initializeTasks(pool);await initializeObjectConversations(pool);await initializeTaskRuns(pool);await initializeRoleMemory(pool)
},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
async function fixture(t:{after:(fn:()=>unknown)=>void}){
 const owner=randomUUID(),roles=new RoleService(pool,identity),role=await roles.create(owner,{requestId:randomUUID(),fields:{name:'发布目标员工',kind:'employee',scopes:['SOC'],duty:'读取授权成果',dataScope:'已授权资料',executionScope:'已授权工具',skills:[],knowledge:[],responsibility:testRoleResponsibility}})
 const projects=new ProjectService(pool,identity),members=new ProjectEmployeeService(pool)
 const project=async(title:string)=>projects.create(owner,{requestId:randomUUID(),fields:{scope:'SOC',title,goal:'核对来源',state:'planning',dueDate:null,links:[],references:[]}})
 const origin=await project('原项目'),target=await project('发布目标项目')
 await members.change(owner,{requestId:randomUUID(),projectId:origin.id,expectedRevision:0,changes:[{roleId:role.id,state:'active'}]})
 await members.change(owner,{requestId:randomUUID(),projectId:target.id,expectedRevision:0,changes:[{roleId:role.id,state:'active'}]})
 const actors=new Map<string,ProjectRuntimeActor>(),actor=(id:string,employee=false,scope='SOC')=>{actors.set(id,{sessionId:id,title:id,scope,scopes:[scope],kind:employee?'employee':'ordinary',submitted:false,running:false,...(employee?{roleId:role.id,roleKind:'employee' as const,roleVersion:role.version}:{})})}
 actor('origin');actor('target');actor('team',true);actor('outside',true,'AppSec')
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async(_owner,id)=>{assert.equal(_owner,owner);const actor=actors.get(id);assert.ok(actor);return actor}})
 const resources=new ResourceService(pool,{list:async()=>({schema:'teloa.reference-list/v1',references:[]}),current:async()=>{throw Error('无资料引用')},read:async()=>{throw Error('无资料引用')}},identity)
 t.after(()=>runtime.dispose());t.after(registerProjectArtifactAccess(owner,runtime,resources))
 for(const [sessionId,p]of [['origin',origin],['target',target]] as const)await runtime.bind(owner,{requestId:randomUUID(),sessionId,projectId:p.id,expectedVersion:0,memoryMode:'off'})
 actor('target',true)
 const prepared=await runtime.prepare(owner,{sessionId:'origin',messageId:'message',query:'生成成果'});assert.ok(prepared)
 await runtime.recordUsed(owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
 const artifacts=new ArtifactService(pool,identity,async(_owner,source)=>({source,sessionIds:[source.id]})),publications=new ArtifactPublicationService(pool,identity),inputs=new ArtifactAvailabilityService(pool,identity.now)
 const source={kind:'session' as const,id:'origin',scope:'SOC',version:'fixed-origin',title:'来源项目会话'},bytes=Buffer.from('发布固定文件字节')
 const snapshot=await new ArtifactSnapshotStore(pool).save(owner,{schema:'teloa.file-snapshot/v1',sessionId:'origin',id:'b'.repeat(64),path:'report.txt',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),capturedAt:identity.now(),contentBase64:bytes.toString('base64')})
 const message=await new ArtifactMessageStore(pool).save(owner,{sessionId:'origin',messageId:randomUUID(),seq:1,role:'assistant',at:identity.now(),text:'原消息固定内容',interrupted:false,omittedBlocks:0,images:[]})
 const content={title:'成果',sections:[{id:'body',title:'结论',text:'原项目的固定结论'}],snapshotIds:[snapshot],messageSnapshotIds:[message],note:'第一版'}
 const original=await artifacts.create(owner,{requestId:randomUUID(),source,content}),ordinary=await artifacts.create(owner,{requestId:randomUUID(),source,content:{...content,note:'普通复制'}})
 const request=async(target:ArtifactPublicationTarget={kind:'team',scope:'SOC'},version=1)=>{const preview=await publications.preview(owner,{artifactId:original.artifactId,version});return {requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target}}
 const consume=async(id:string,sessionId='team')=>{const input=await inputs.admitInput(owner,{sessionId,references:[{artifactId:id,version:1}]});await input.release()}
 const withdraw=async(id:string)=>{const rows=await artifacts.list(owner,{artifactId:id}),last=rows.at(-1)!;return artifacts.withdraw(owner,{requestId:randomUUID(),artifactId:id,expectedVersion:last.number,source:last.source})}
 return {owner,role,roles,projects,members,origin,target,actors,runtime,artifacts,publications,inputs,source,content,snapshot,original,ordinary,request,consume,withdraw}
}
test('原生文件工具和网页保存拒绝扩大项目来源，审批后新读入的限制对子会话同样生效',async t=>{
 const f=await fixture(t),cwd=await realpath(await mkdtemp(join(tmpdir(),'teloa-project-output-'))),path='result.txt'
 t.after(()=>rm(cwd,{recursive:true,force:true}));await writeFile(join(cwd,path),'工作区原文件')
 const {createRuntime,official,ToolCallId,createUserMessage}=await import('../../../tests/native-auto-review-fixture.mjs')
 const {ctx,create}=await createRuntime(t)
 await ctx.plugin(await official('dsh-tool-fs'),{})
 const origin=await create('origin',{cwd}),target=await create('target',{cwd}),ordinary=await create('unrestricted',{cwd})
 const child=await create('child',{cwd,origin:'subagent',parentSession:origin.id,delegationDepth:1})
 for(const agent of [origin,target,ordinary,child]){
  agent.session.append('turn/start',{turn:0})
  agent.session.append('user/message',createUserMessage({source:{kind:'user'},content:[]}),{surfaceOp:'append'})
 }
 const assertOutput=createWorkOutputGuard(ctx,pool,f.owner)
 t.after(registerWorkOutputGuard(ctx,assertOutput,()=>undefined))
 let late=false
 ctx.on('tools/pre-execute',async(exec,next)=>exec.agent===target&&exec.name==='write'?{kind:'ask',reason:'复核写入'}:next())
 ctx.on('approval/request',async()=>{
  if(!late){
   const prepared=await f.runtime.prepare(f.owner,{sessionId:target.id,messageId:'approved-file-write',query:'读取项目资料'});assert.ok(prepared)
   await f.runtime.recordUsed(f.owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'});late=true
  }
  return 'allowed-once'
 })
 const signal=AbortSignal.timeout(10000),call=(agent:typeof origin,name:string,arguments_:unknown)=>ctx.tools.execute({agent,name,arguments:arguments_,callId:ToolCallId(randomUUID()),signal})
 assert.equal((await call(ordinary,'write',{file_path:'other.txt',content:'普通工作'})).isError,false)
 assert.equal(await readFile(join(cwd,'other.txt'),'utf8'),'普通工作')
 for(const agent of [origin,child,target]){
  const result=await call(agent,'write',{file_path:path,content:'受限内容'})
  assert.equal(result.isError,true);assert.match(JSON.stringify(result.content),/来源限制/)
 }
 assert.equal(late,true)
 assert.equal((await call(origin,'read',{file_path:path})).isError,false)
 const files=createArtifactFileReader(async sessionId=>{
  assert.equal(sessionId,origin.id)
  return {sessionId,cwd,fs:ctx.fs,writePolicy:()=>({mode:'workspace-write',workspaceRoot:cwd}),assertWritable:signal=>assertOutput(origin,signal),list:async()=>[]}
 },identity.now)
 const snapshot=await files('artifacts/files/read',{sessionId:origin.id,path},signal);assert.ok('sha256'in snapshot)
 await assert.rejects(files('artifacts/files/write',{sessionId:origin.id,path,text:'受限内容',expectedId:snapshot.id,expectedSha256:snapshot.sha256},signal),
  {code:'teloa/forbidden',details:{reason:'output-source-restricted'}})
 assert.equal(await readFile(join(cwd,path),'utf8'),'工作区原文件')
})
test('显式发布固定正文与文件；原件改版、撤回和源项目成员退出不改变发布版，普通副本仍受限',async t=>{
 const f=await fixture(t),input=await f.request(),published=await f.publications.publish(f.owner,input),copy=(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!
 assert.equal(copy.source.kind,'publication');assert.equal(copy.source.scope,'SOC');assert.deepEqual(copy.content,f.content)
 await f.consume(published.artifactId);await assert.rejects(f.consume(f.ordinary.artifactId),{code:'teloa/forbidden'})
 await f.artifacts.revise(f.owner,{artifactId:f.original.artifactId,expectedVersion:1,source:f.source,content:{...f.content,sections:[{id:'body',title:'结论',text:'新版结论'}]}})
 await f.withdraw(f.original.artifactId)
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.origin.id,expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
 await f.consume(published.artifactId)
 assert.deepEqual(await f.artifacts.list(f.owner,{artifactId:published.artifactId}),[copy])
 assert.equal((await new ArtifactSnapshotStore(pool).read(f.owner,f.snapshot)).contentBase64,Buffer.from('发布固定文件字节').toString('base64'))
 assert.equal((await new ArtifactMessageStore(pool).read(f.owner,copy.content.messageSnapshotIds![0]!)).text,'原消息固定内容')
 await assert.rejects(f.consume(f.ordinary.artifactId),{code:'teloa/source-unavailable'})
 assert.deepEqual(await f.publications.publish(f.owner,input),published,'原请求回执不重新发布或复活任何来源')
 const audit=(await pool.query('select original_snapshot,original_provenance from teloa_artifact_publications where owner_id=$1 and artifact_id=$2',[f.owner,published.artifactId])).rows[0]
 assert.equal(audit.original_snapshot.number,1);assert.equal(audit.original_provenance.projects[0].projectId,f.origin.id)
})
test('团队目标复核当前员工业务权限；项目目标复核目标成员，不能因发布自动加入或继承源成员资格',async t=>{
 const f=await fixture(t),team=await f.publications.publish(f.owner,await f.request()),project=await f.publications.publish(f.owner,await f.request({kind:'project',scope:'SOC',projectId:f.target.id}))
 await f.consume(team.artifactId);await f.consume(project.artifactId,'target')
 await assert.rejects(f.consume(team.artifactId,'outside'),{code:'teloa/forbidden'})
 await assert.rejects(f.consume(project.artifactId,'team'),{code:'teloa/forbidden'})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.target.id,expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
 await assert.rejects(f.consume(project.artifactId,'target'),{code:'teloa/forbidden'})
 await f.consume(team.artifactId)
 await pool.query("update teloa_roles set definition=jsonb_set(definition,'{scopes}','[\"AppSec\"]') where owner_id=$1 and id=$2",[f.owner,f.role.id])
 await assert.rejects(f.consume(team.artifactId),{code:'teloa/forbidden'})
 assert.equal((await f.members.list(f.owner,{projectId:f.target.id})).rows.filter(m=>m.state==='active').length,0)
})
test('独立撤回阻止发布版、普通摘要、业务记录来源及历史输入重放；原件和发布审计保留',async t=>{
 const f=await fixture(t),publication=await f.publications.publish(f.owner,await f.request())
 await f.consume(publication.artifactId)
 const summary=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:{...f.source,id:'team'},content:{...f.content,snapshotIds:[],messageSnapshotIds:[],note:'从已读取发布版生成的摘要'}})
 const provenance=await readArtifactProvenance(pool,f.owner,{artifactId:summary.artifactId,version:1})
 assert.deepEqual(provenance.parents,[{artifactId:publication.artifactId,version:1}]);assert.equal(provenance.projects.length,0)
 const records=new BusinessRecordSourceService(pool,identity.now),db=await pool.connect()
 try{
  await db.query('begin');await records.authorize(db,{ownerId:f.owner,sessionId:'team',scopeIds:['SOC']},{kind:'business-change',scope:'SOC',id:randomUUID()},provenance);await db.query('commit')
  await db.query('begin');assert.deepEqual(readDerivedSourceProvenance(await records.resolve(db,f.owner,provenance)),provenance,'持久化的是固定来源，不把一次目标授权结果保存成永久授权');await db.query('commit')
  await db.query('begin');await assert.rejects(records.authorize(db,{ownerId:f.owner,sessionId:'outside',scopeIds:['SOC']},{kind:'business-change',scope:'SOC',id:randomUUID()},provenance),{code:'teloa/forbidden'});await db.query('rollback')
  await f.withdraw(publication.artifactId)
  await assert.rejects(f.consume(summary.artifactId),{code:'teloa/source-unavailable'})
  await assert.rejects(f.inputs.admitInput(f.owner,{sessionId:'team',references:[]}),{code:'teloa/source-unavailable'})
  await db.query('begin');await assert.rejects(records.authorize(db,{ownerId:f.owner,sessionId:'team',scopeIds:['SOC']},{kind:'business-change',scope:'SOC',id:randomUUID()},provenance),{code:'teloa/source-unavailable'});await db.query('rollback')
  await db.query('begin');await assertArtifactAvailable(db,f.owner,f.original.artifactId,1);await db.query('commit')
 }finally{await db.query('rollback');db.release()}
 assert.equal((await f.publications.list(f.owner,{artifactId:f.original.artifactId})).length,1)
 assert.equal((await f.artifacts.list(f.owner,{artifactId:publication.artifactId}))[0]!.content.sections[0]!.text,f.content.sections[0]!.text)
})
test('源成果旧记忆保持原限制，发布版记忆在源撤回后可用、在单独撤回发布后失效',async t=>{
 const f=await fixture(t),publication=await f.publications.publish(f.owner,await f.request()),memories=new RoleMemoryService(pool,identity),human={ownerId:f.owner,kind:'human' as const}
 const remember=async(artifactId:string,title:string)=>{const candidate=await memories.create(human,{requestId:randomUUID(),roleId:f.role.id,expectedRoleVersion:f.role.version,title,markdown:'从固定版本提取的结论',source:{kind:'artifact',id:artifactId,version:1},visibility:{kind:'role',scopeIds:['SOC']}});return memories.confirm(human,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:1})}
 const old=await remember(f.original.artifactId,'原资料记忆'),published=await remember(publication.artifactId,'明确发布后的记忆')
 await f.withdraw(f.original.artifactId)
 assert.deepEqual(await memories.confirmedForExperience(pool,f.owner,'SOC',f.role),[],'受限记忆不能脱离真实工作上下文选取')
 const current=await memories.confirmedForExperience(pool,f.owner,'SOC',f.role,'team')
 assert.deepEqual(current.map(m=>m.id),[published.id]);assert.equal((await memories.readVersion(human,{roleId:f.role.id,memoryId:old.id,version:1})).source.id,f.original.artifactId)
 await f.consume(publication.artifactId)
 await f.withdraw(publication.artifactId)
 assert.deepEqual(await memories.confirmedForExperience(pool,f.owner,'SOC',f.role,'team'),[])
 await assert.rejects(f.inputs.admitInput(f.owner,{sessionId:'team',references:[]}),{code:'teloa/source-unavailable'})
})
test('发布撤回等待已准入的模型输入释放；撤回前的旧数据库快照不能继续沿用',async t=>{
 const f=await fixture(t),publication=await f.publications.publish(f.owner,await f.request()),lease=await f.inputs.admitInput(f.owner,{sessionId:'team',references:[{artifactId:publication.artifactId,version:1}]})
 const db=await pool.connect();let pending:Promise<unknown>|undefined
 try{
  await db.query('begin isolation level repeatable read');await db.query('select * from teloa_artifacts where owner_id=$1',[f.owner])
  let finished=false;pending=f.withdraw(publication.artifactId).then(value=>{finished=true;return value})
  const deadline=Date.now()+5000;let waiting=false
  while(Date.now()<deadline){const rows=await pool.query("select 1 from pg_stat_activity where datname=current_database() and query like 'select current_version from teloa_artifacts%for update' and cardinality(pg_blocking_pids(pid))>0");if(rows.rowCount){waiting=true;break}await new Promise(resolve=>setTimeout(resolve,15))}
  assert.equal(waiting,true,'实际观察到撤回在成果头锁等待');assert.equal(finished,false)
  await lease.release();await pending
  await assert.rejects(assertArtifactAvailable(db,f.owner,publication.artifactId,1),error=>typeof error==='object'&&error!==null&&['40001','teloa/source-unavailable'].includes(String(Reflect.get(error,'code'))))
 }finally{await lease.release();await pending;await db.query('rollback');db.release()}
})
test('同请求并发及回包丢失仅产生一份发布记录；请求不能换目标或版本，失败不留副本',async t=>{
 const f=await fixture(t),input=await f.request(),before=(await pool.query('select count(*)::int n from teloa_artifacts where owner_id=$1',[f.owner])).rows[0].n
 await assert.rejects(f.publications.publish(f.owner,{...input,contentHash:'0'.repeat(64)}),{code:'teloa/version-conflict'})
 await assert.rejects(f.publications.publish('foreign',input),{code:'teloa/forbidden'})
 const [a,b]=await Promise.all([f.publications.publish(f.owner,input),f.publications.publish(f.owner,input)]);assert.deepEqual(a,b)
 await assert.rejects(f.publications.publish(f.owner,{...input,target:{kind:'team',scope:'AppSec'}}),{code:'teloa/conflict'})
 assert.equal((await pool.query('select count(*)::int n from teloa_artifacts where owner_id=$1',[f.owner])).rows[0].n,before+1)
 const withdrawn=await f.withdraw(a.artifactId);assert.deepEqual(await f.publications.publish(f.owner,input),a)
 assert.equal((await f.artifacts.availability(f.owner,{artifactId:a.artifactId})).withdrawal?.requestId,withdrawn.requestId)
})
test('普通保存不能伪造发布；发布内容与审计不可原地修改，缺失或损坏发布凭据不能降级为普通成果',async t=>{
 const f=await fixture(t),published=await f.publications.publish(f.owner,await f.request()),copy=(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!
 await assert.rejects(f.artifacts.create(f.owner,{requestId:randomUUID(),source:copy.source,content:copy.content}),{code:'teloa/forbidden'})
 await assert.rejects(f.artifacts.revise(f.owner,{artifactId:copy.artifactId,expectedVersion:1,source:copy.source,content:{...copy.content,note:'偷偷修改'}}),{code:'teloa/conflict'})
 await assert.rejects(pool.query('update teloa_artifact_versions set content=$3 where owner_id=$1 and artifact_id=$2',[f.owner,copy.artifactId,JSON.stringify({...copy.content,note:'改写'})]),/immutable/)
 await assert.rejects(pool.query('delete from teloa_artifact_publications where owner_id=$1 and artifact_id=$2',[f.owner,copy.artifactId]),/immutable/)
 const db=await pool.connect()
 try{await db.query('begin');await db.query('alter table teloa_artifact_publications disable trigger teloa_artifact_publications_immutable');await db.query("update teloa_artifact_publications set original_snapshot=jsonb_set(original_snapshot,'{content,note}','\"损坏副本\"') where owner_id=$1 and artifact_id=$2",[f.owner,copy.artifactId]);await assert.rejects(assertArtifactAvailable(db,f.owner,copy.artifactId,1),{code:'teloa/storage-corrupt'})}finally{await db.query('rollback');db.release()}
})
test('尚未保存独立字节的原消息图片不能仅复制附件身份就标记为发布成功',async t=>{
 const f=await fixture(t),message=await new ArtifactMessageStore(pool).save(f.owner,{sessionId:'origin',messageId:randomUUID(),seq:2,role:'assistant',at:identity.now(),text:'带图报告',interrupted:false,omittedBlocks:0,images:[{blockIndex:0,attachment:{attachmentId:'source-image',mediaType:'image/png',bytes:10,width:1,height:1}}]})
 const source=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:f.source,content:{...f.content,messageSnapshotIds:[message]}})
 await assert.rejects(f.publications.preview(f.owner,{artifactId:source.artifactId,version:1}),{code:'teloa/dependency-unavailable',details:{reason:'publication-image-not-ready'}})
 await assert.rejects(f.publications.publish(f.owner,{requestId:randomUUID(),source:{artifactId:source.artifactId,version:1},contentHash:artifactPublicationHash(source),target:{kind:'team',scope:'SOC'}}),{code:'teloa/dependency-unavailable',details:{reason:'publication-image-not-ready'}})
 assert.deepEqual(await f.publications.list(f.owner,{artifactId:source.artifactId}),[])
 assert.equal((await f.artifacts.list(f.owner,{artifactId:source.artifactId}))[0]!.content.messageSnapshotIds?.[0],message)
})

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a1N8AAAAASUVORK5CYII=','base64')
async function imageSource(f:Awaited<ReturnType<typeof fixture>>,count=1,bytes=png.length){
 const images=Array.from({length:count},(_,blockIndex)=>({blockIndex,attachment:{attachmentId:'native-image-'+blockIndex,mediaType:'image/png' as const,bytes,width:1,height:1,name:'../../report.svg'}}))
 const message=await new ArtifactMessageStore(pool).save(f.owner,{sessionId:'origin',messageId:randomUUID(),seq:2,role:'assistant',at:identity.now(),text:'原消息中的证据图片',interrupted:false,omittedBlocks:0,images})
 return f.artifacts.create(f.owner,{requestId:randomUUID(),source:f.source,content:{...f.content,messageSnapshotIds:[message]}})
}
test('预览固化全部原消息图片，确认无需原附件；发布图可经实际运行读取并独立撤回',async t=>{
 const f=await fixture(t),source=await imageSource(f,12);let reads=0
 const service=new ArtifactPublicationService(pool,identity,async image=>{reads++;assert.ok(image.attachmentId.startsWith('native-image-'));return png})
 const preview=await service.preview(f.owner,{artifactId:source.artifactId,version:1})
 assert.equal(reads,12);assert.equal(preview.messageImages?.length,12)
 const input={requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,messageImages:preview.messageImages,target:{kind:'team',scope:'SOC'}}
 const publication=await f.publications.publish(f.owner,input),copy=(await f.artifacts.list(f.owner,{artifactId:publication.artifactId}))[0]!
 assert.equal(copy.content.snapshotIds.length,1,'原消息图片不挤占十个普通文件名额');assert.deepEqual(copy.content.messageImages,preview.messageImages)
 await f.withdraw(source.artifactId);await f.consume(publication.artifactId)
 const snapshots=new ArtifactSnapshotStore(pool)
 for(const image of preview.messageImages!){const file=await snapshots.read(f.owner,image.snapshotId);assert.equal(file.contentBase64,png.toString('base64'));assert.ok(file.path.endsWith('.png'));assert.equal(file.path.includes('../'),false)}
 const file=await snapshots.read(f.owner,preview.messageImages![0]!.snapshotId),reference={kind:'artifact' as const,id:publication.artifactId,version:1,sha256:file.sha256,mime:'image/png',bytes:file.bytes,name:file.path.split('/').at(-1)!}
 assert.deepEqual(await readRunGroupArtifactImageBytes(pool,f.owner,reference),png)
 assert.deepEqual(await f.publications.publish(f.owner,input),publication,'原请求恢复不读取原附件或复活原件')
 const repreview=await f.publications.preview(f.owner,{artifactId:publication.artifactId,version:1});assert.deepEqual(repreview.messageImages,preview.messageImages)
 await f.withdraw(publication.artifactId)
 await assert.rejects(f.consume(publication.artifactId),{code:'teloa/source-unavailable'})
 await assert.rejects(readRunGroupArtifactImageBytes(pool,f.owner,reference),{code:'teloa/source-unavailable'})
 assert.deepEqual((await f.artifacts.list(f.owner,{artifactId:publication.artifactId}))[0]!.content.messageImages,preview.messageImages,'本人历史副本仍可核对')
})
test('图片清单不能省略、换图、换消息块；失败不产生发布记录',async t=>{
 const f=await fixture(t),source=await imageSource(f,2),service=new ArtifactPublicationService(pool,identity,async()=>png),preview=await service.preview(f.owner,{artifactId:source.artifactId,version:1})
 const input={requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,messageImages:preview.messageImages,target:{kind:'team',scope:'SOC'}}
 await assert.rejects(service.publish(f.owner,{...input,messageImages:preview.messageImages!.slice(1)}),{code:'teloa/version-conflict'})
 const incomplete=preview.messageImages!.slice(1)
 await assert.rejects(service.publish(f.owner,{...input,messageImages:incomplete,contentHash:artifactPublicationHash(source,incomplete)}),{code:'teloa/dependency-unavailable'})
 const forged=preview.messageImages!.map(image=>({...image,snapshotId:f.snapshot}))
 await assert.rejects(service.publish(f.owner,{...input,messageImages:forged,contentHash:artifactPublicationHash(source,forged)}),{code:'teloa/storage-corrupt'})
 const switched=preview.messageImages!.map(image=>({...image,blockIndex:image.blockIndex+10}))
 await assert.rejects(service.publish(f.owner,{...input,messageImages:switched,contentHash:artifactPublicationHash(source,switched)}),{code:'teloa/storage-corrupt'})
 assert.deepEqual(await service.list(f.owner,{artifactId:source.artifactId}),[])
 const publication=await service.publish(f.owner,input)
 const db=await pool.connect()
 try{
  await db.query('begin');await db.query("update teloa_artifact_snapshots set content=jsonb_set(content,'{contentBase64}','\"dGFtcGVyZWQ=\"') where owner_id=$1 and snapshot_id=$2",[f.owner,preview.messageImages![0]!.snapshotId])
  await assert.rejects(f.artifacts.readVersion(db,f.owner,publication.artifactId,1),{code:'teloa/storage-corrupt'})
 }finally{await db.query('rollback');db.release()}
})
test('预览读图失败、取消或超限整体回滚，不留下半份可发布图片',async t=>{
 const f=await fixture(t),source=await imageSource(f,2),count=async()=>Number((await pool.query('select count(*) n from teloa_artifact_snapshots where owner_id=$1',[f.owner])).rows[0].n),before=await count()
 let reads=0
 await assert.rejects(new ArtifactPublicationService(pool,identity,async()=>{if(++reads===2)throw Error('原附件不可用');return png}).preview(f.owner,{artifactId:source.artifactId,version:1}),/原附件不可用/)
 assert.equal(reads,2);assert.equal(await count(),before)
 const controller=new AbortController()
 await assert.rejects(new ArtifactPublicationService(pool,identity,async()=>{controller.abort();return png}).preview(f.owner,{artifactId:source.artifactId,version:1},controller.signal),{name:'AbortError'})
 assert.equal(await count(),before)
 const oversized=await imageSource(f,1,8*1024*1024+1)
 await assert.rejects(new ArtifactPublicationService(pool,identity,async()=>{throw Error('不应读取已知超限图片')}).preview(f.owner,{artifactId:oversized.artifactId,version:1}),{code:'teloa/invalid-input',details:{reason:'publication-images-too-large'}})
 assert.equal(await count(),before)
})

test('实际读入发布版后普通复制文件和消息，继承发布来源而不重新附加原件限制',async t=>{
 const f=await fixture(t),source=await imageSource(f,2),publications=new ArtifactPublicationService(pool,identity,async()=>png),preview=await publications.preview(f.owner,{artifactId:source.artifactId,version:1})
 const published=await publications.publish(f.owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,messageImages:preview.messageImages,target:{kind:'team',scope:'SOC'}}),fixed=(await f.artifacts.list(f.owner,{artifactId:published.artifactId}))[0]!
 await f.consume(published.artifactId)
 await f.withdraw(source.artifactId);await f.withdraw(f.original.artifactId)
 const copySource={...f.source,id:'team',version:'copy-v1',title:'读入发布成果后的工作'},input={requestId:randomUUID(),source:copySource,content:{...fixed.content,note:'普通复制，不改变共享范围'}}
 const copy=await f.artifacts.create(f.owner,input),provenance=await readArtifactProvenance(pool,f.owner,{artifactId:copy.artifactId,version:1})
 assert.equal(copy.source.kind,'session');assert.deepEqual(provenance.parents,[{artifactId:published.artifactId,version:1}]);assert.deepEqual(provenance.projects,[])
 await f.consume(copy.artifactId);await assert.rejects(f.consume(copy.artifactId,'outside'),{code:'teloa/forbidden'})
 assert.deepEqual((await f.artifacts.list(f.owner,{artifactId:copy.artifactId}))[0]!.content,input.content)
 const revised=await f.artifacts.revise(f.owner,{artifactId:copy.artifactId,expectedVersion:1,source:copySource,content:{...input.content,note:'仅修改说明'}})
 assert.equal(revised.number,2);await f.consume(copy.artifactId)
 await f.withdraw(published.artifactId)
 await assert.rejects(f.consume(copy.artifactId),{code:'teloa/source-unavailable'})
 await assert.rejects(f.artifacts.create(f.owner,{...input,requestId:randomUUID()}),{code:'teloa/source-unavailable'})
 assert.deepEqual(await f.artifacts.create(f.owner,input),copy,'历史原请求只能恢复原回执，不能重新授权')
})

test('未读入的发布版、其他发布目标及自报复制元数据都不能授予复制权限',async t=>{
 const f=await fixture(t),publication=await f.publications.publish(f.owner,await f.request()),source={...f.source,id:'team',version:'copy-v1'},input={requestId:randomUUID(),source,content:f.content}
 await assert.rejects(f.artifacts.create(f.owner,input),{code:'teloa/forbidden'})
 await assert.rejects(f.artifacts.create(f.owner,{...input,inheritedSnapshots:{files:[f.snapshot],messages:f.content.messageSnapshotIds}}),{code:'teloa/invalid-input'})
 await f.consume(publication.artifactId)
 await pool.query("update teloa_roles set definition=jsonb_set(definition,'{scopes}','[\"AppSec\"]') where owner_id=$1 and id=$2",[f.owner,f.role.id])
 await assert.rejects(f.artifacts.create(f.owner,input),{code:'teloa/forbidden'})
 assert.equal((await pool.query('select 1 from teloa_artifacts where owner_id=$1 and request_id=$2',[f.owner,input.requestId])).rowCount,0)
})
test('实际读入的项目发布版撤回后，另一份同字节团队发布版不能替代原来源',async t=>{
 const f=await fixture(t),project=await f.publications.publish(f.owner,await f.request({kind:'project',scope:'SOC',projectId:f.target.id})),team=await f.publications.publish(f.owner,await f.request())
 await f.consume(project.artifactId,'target');await f.withdraw(project.artifactId)
 await assert.rejects(f.artifacts.create(f.owner,{requestId:randomUUID(),source:{...f.source,id:'target',version:'copy-v1'},content:f.content}),{code:'teloa/source-unavailable'})
 await f.consume(team.artifactId)
 await f.withdraw(f.original.artifactId);await assert.rejects(f.consume(f.ordinary.artifactId),{code:'teloa/source-unavailable'})
})
test('同时读过原件与发布版的工作仍继承原件限制，不挑宽松来源解除已有范围',async t=>{
 const f=await fixture(t),publication=await f.publications.publish(f.owner,await f.request()),actor={...f.actors.get('origin')!,sessionId:'both'};f.actors.set('both',actor)
 await f.runtime.bind(f.owner,{requestId:randomUUID(),sessionId:'both',projectId:f.origin.id,expectedVersion:0,memoryMode:'off'})
 await f.consume(f.original.artifactId,'both');await f.consume(publication.artifactId,'both')
 const copy=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:{...f.source,id:'both',version:'copy-v1'},content:f.content}),provenance=await readArtifactProvenance(pool,f.owner,{artifactId:copy.artifactId,version:1})
 assert.deepEqual(new Set(provenance.parents.map(ref=>ref.artifactId)),new Set([f.original.artifactId,publication.artifactId]))
 await assert.rejects(f.consume(copy.artifactId),{code:'teloa/forbidden'})
 await f.withdraw(f.original.artifactId);await assert.rejects(f.consume(copy.artifactId,'both'),{code:'teloa/source-unavailable'})
 await assert.rejects(f.artifacts.create(f.owner,{requestId:randomUUID(),source:{...f.source,id:'both',version:'copy-v2'},content:f.content}),{code:'teloa/source-unavailable'})
})
test('普通复制继续被下一轮复制时保存直接父版本；撤回中间副本不撤回发布版',async t=>{
 const f=await fixture(t),publication=await f.publications.publish(f.owner,await f.request());await f.consume(publication.artifactId);await f.withdraw(f.original.artifactId)
 const first=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:{...f.source,id:'team',version:'copy-v1'},content:f.content})
 f.actors.set('next',{...f.actors.get('team')!,sessionId:'next'});await f.consume(first.artifactId,'next')
 const second=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:{...f.source,id:'next',version:'copy-v1'},content:f.content})
 assert.deepEqual((await readArtifactProvenance(pool,f.owner,{artifactId:second.artifactId,version:1})).parents,[{artifactId:first.artifactId,version:1}])
 await f.consume(second.artifactId,'next');await f.withdraw(first.artifactId)
 await assert.rejects(f.consume(second.artifactId,'next'),{code:'teloa/source-unavailable'})
 f.actors.set('fresh',{...f.actors.get('team')!,sessionId:'fresh'});await f.consume(publication.artifactId,'fresh')
})
test('缺失历史谱系不能因后来读入发布版本而补成已解限副本',async t=>{
 const f=await fixture(t),publication=await f.publications.publish(f.owner,await f.request());await f.consume(publication.artifactId,'origin')
 await f.withdraw(f.original.artifactId)
 const db=await pool.connect()
 try{
  await db.query('begin')
  // 模拟登记机制引入前的旧版本，同时移除新代次标记；只删已登记快照属于存储损坏。
  await db.query('alter table teloa_artifact_source_snapshots disable trigger teloa_artifact_source_snapshots_immutable; alter table teloa_artifact_input_backfills disable trigger teloa_artifact_input_backfills_immutable')
  await db.query('delete from teloa_artifact_source_snapshots where owner_id=$1 and artifact_id=$2',[f.owner,f.ordinary.artifactId])
  await db.query('delete from teloa_artifact_input_backfills where owner_id=$1 and artifact_id=$2',[f.owner,f.ordinary.artifactId])
  await assert.rejects(assertArtifactAvailable(db,f.owner,f.ordinary.artifactId,1),{code:'teloa/source-unavailable'})
 }finally{await db.query('rollback');db.release()}
})
test('读入旧版本不包含后来追加的文件，读取新版后才可继续复制这些字节',async t=>{
 const f=await fixture(t),publication=await f.publications.publish(f.owner,await f.request());await f.consume(publication.artifactId)
 const source={...f.source,id:'team',version:'copy-v1'},first=await f.artifacts.create(f.owner,{requestId:randomUUID(),source,content:f.content}),bytes=Buffer.from('第二版追加文件')
 const extra=await new ArtifactSnapshotStore(pool).save(f.owner,{schema:'teloa.file-snapshot/v1',sessionId:'team',id:'c'.repeat(64),path:'additional.txt',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),capturedAt:identity.now(),contentBase64:bytes.toString('base64')})
 const revised=await f.artifacts.revise(f.owner,{artifactId:first.artifactId,expectedVersion:1,source,content:{...f.content,snapshotIds:[...f.content.snapshotIds,extra],note:'追加文件'}})
 f.actors.set('next',{...f.actors.get('team')!,sessionId:'next'});await f.consume(first.artifactId,'next')
 const request={requestId:randomUUID(),source:{...source,id:'next'},content:revised.content}
 await assert.rejects(f.artifacts.create(f.owner,request),{code:'teloa/forbidden'})
 const admission=await f.inputs.admitInput(f.owner,{sessionId:'next',references:[{artifactId:first.artifactId,version:2}]});await admission.release()
 const copy=await f.artifacts.create(f.owner,request);assert.deepEqual(copy.content.snapshotIds,[...f.content.snapshotIds,extra])
 await f.consume(copy.artifactId,'next')
})
test('多余的快照反向关联不等于发布版实际包含该文件，不能授予复制权限',async t=>{
 const f=await fixture(t),publication=await f.publications.publish(f.owner,await f.request());await f.consume(publication.artifactId)
 const bytes=Buffer.from('从未发布的另一份文件'),extra=await new ArtifactSnapshotStore(pool).save(f.owner,{schema:'teloa.file-snapshot/v1',sessionId:'unrelated',id:'d'.repeat(64),path:'private.txt',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),capturedAt:identity.now(),contentBase64:bytes.toString('base64')})
 const db=await pool.connect()
 try{
  await db.query('begin');await db.query('insert into teloa_artifact_files values($1,$2,1,$3)',[f.owner,publication.artifactId,extra])
  await assert.rejects(f.artifacts.createInTransaction(db,f.owner,{requestId:randomUUID(),source:{...f.source,id:'team',version:'copy-v1'},content:{...f.content,snapshotIds:[extra]}}),{code:'teloa/forbidden'})
 }finally{await db.query('rollback');db.release()}
})
test('复制事务持有实际发布来源的锁，撤回等待保存提交并阻止后续使用',async t=>{
 const f=await fixture(t),publication=await f.publications.publish(f.owner,await f.request());await f.consume(publication.artifactId)
 const db=await pool.connect();let pending:Promise<unknown>|undefined
 try{
  await db.query('begin');const copy=await f.artifacts.createInTransaction(db,f.owner,{requestId:randomUUID(),source:{...f.source,id:'team',version:'copy-v1'},content:f.content})
  let finished=false;pending=f.withdraw(publication.artifactId).then(()=>{finished=true})
  const deadline=Date.now()+5000;let waiting=false
  while(Date.now()<deadline){if((await pool.query("select 1 from pg_stat_activity where datname=current_database() and query like 'select current_version from teloa_artifacts%for update' and cardinality(pg_blocking_pids(pid))>0")).rowCount){waiting=true;break}await new Promise(resolve=>setTimeout(resolve,15))}
  assert.equal(waiting,true);assert.equal(finished,false);await db.query('commit');await pending
  await assert.rejects(f.consume(copy.artifactId),{code:'teloa/source-unavailable'})
 }finally{await db.query('rollback');db.release();await pending}
})

async function publicationRule(f:Awaited<ReturnType<typeof fixture>>,readImage?:()=>Promise<Uint8Array>){
 const rules=new ArtifactPublicationRuleService(pool,identity,readImage),request={requestId:randomUUID(),ruleId:randomUUID(),expectedVersion:0,definition:{name:'项目成果发布到团队',enabled:true,source:{projectId:f.origin.id,scope:'SOC'},target:{kind:'team' as const,scope:'SOC'}}}
 return {rules,request,rule:await rules.save(f.owner,request)}
}
test('预设规则只处理启用后新保存的固定版本，产生独立副本并保留历史规则与执行记录',async t=>{
 const f=await fixture(t),{rules,request,rule}=await publicationRule(f)
 assert.deepEqual(await rules.jobs(f.owner,{}),{items:[],nextCursor:null})
 const created=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:f.source,content:{...f.content,title:'自动发布的第一版'}})
 let jobs=await rules.jobs(f.owner,{artifactId:created.artifactId});assert.equal(jobs.items.length,1);assert.equal(jobs.items[0]!.state,'pending')
 await rules.pump(f.owner);jobs=await rules.jobs(f.owner,{ruleId:rule.id});const job=jobs.items[0]!
 assert.equal(job.state,'completed');assert.equal(job.attempts,1);assert.deepEqual(job.source,{artifactId:created.artifactId,version:1})
 const published=(await f.artifacts.list(f.owner,{artifactId:job.publicationId}))[0]!;assert.deepEqual(published.content,created.content)
 await rules.save(f.owner,{...request,requestId:randomUUID(),expectedVersion:1,definition:{...request.definition,enabled:false}})
 assert.deepEqual(await rules.save(f.owner,request),rule,'恢复原配置回执不覆盖后续停用')
 await f.withdraw(f.original.artifactId);await f.consume(job.publicationId!)
 await f.withdraw(job.publicationId!);await assert.rejects(f.consume(job.publicationId!),{code:'teloa/source-unavailable'})
 assert.equal((await rules.jobs(f.owner,{})).items[0]!.state,'completed','撤回发布副本不删除执行审计')
})
test('停用或修改规则取消旧待办，重新启用不自动恢复旧发布；新版本使用新修订',async t=>{
 const f=await fixture(t),{rules,request}=await publicationRule(f)
 const first=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:f.source,content:f.content})
 await rules.save(f.owner,{...request,requestId:randomUUID(),expectedVersion:1,definition:{...request.definition,enabled:false}})
 await rules.pump(f.owner);assert.equal((await rules.jobs(f.owner,{})).items[0]!.state,'cancelled');assert.equal((await f.publications.list(f.owner,{artifactId:first.artifactId})).length,0)
 await rules.save(f.owner,{...request,requestId:randomUUID(),expectedVersion:2})
 await initializeArtifacts(pool);await rules.pump(f.owner);assert.equal((await rules.jobs(f.owner,{})).items.length,1)
 await f.artifacts.revise(f.owner,{artifactId:first.artifactId,expectedVersion:1,source:f.source,content:{...f.content,note:'第二版，独立发布'}})
 await rules.pump(f.owner);const jobs=(await rules.jobs(f.owner,{})).items
 assert.equal(jobs.find(job=>job.source.version===2)?.ruleVersion,3);assert.equal(jobs.find(job=>job.source.version===2)?.state,'completed')
 assert.equal(jobs.find(job=>job.source.version===1)?.state,'cancelled')
})
test('规则保存与成果入队可恢复且原子；同目标重复规则、他人项目和陈旧修订被拒绝',async t=>{
 const f=await fixture(t),{rules,request,rule}=await publicationRule(f)
 await assert.rejects(rules.save(f.owner,{...request,requestId:randomUUID(),ruleId:randomUUID()}),{code:'teloa/conflict'})
 await assert.rejects(rules.save(f.owner,{...request,requestId:randomUUID(),expectedVersion:0,definition:{...request.definition,name:'不能覆盖'}}),{code:'teloa/version-conflict'})
 await assert.rejects(rules.save(randomUUID(),{...request,requestId:randomUUID(),ruleId:randomUUID()}))
 await assert.rejects(rules.save(f.owner,{...request,definition:{...request.definition,name:'不能换原请求'}}),{code:'teloa/conflict'})
 const db=await pool.connect()
 try{await db.query('begin');await f.artifacts.createInTransaction(db,f.owner,{requestId:randomUUID(),source:f.source,content:f.content});assert.equal((await db.query('select 1 from teloa_artifact_publication_jobs where owner_id=$1',[f.owner])).rowCount,1)}finally{await db.query('rollback');db.release()}
 assert.equal((await rules.jobs(f.owner,{})).items.length,0);assert.deepEqual(await rules.list(f.owner,{}),[rule])
 await assert.rejects(pool.query("update teloa_artifact_publication_rule_versions set snapshot=jsonb_set(snapshot,'{enabled}','false') where owner_id=$1",[f.owner]),/immutable/)
})
test('实际来源包含其他项目时规则拒绝解限，不能按当前保存位置发布混合资料',async t=>{
 const f=await fixture(t),{rules}=await publicationRule(f)
 const prepared=await f.runtime.prepare(f.owner,{sessionId:'target',messageId:randomUUID(),query:'目标项目资料'});assert.ok(prepared)
 await f.runtime.recordUsed(f.owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'d'.repeat(64),stage:'dispatched'})
 const target=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:{...f.source,id:'target',version:'target-source'},content:{...f.content,snapshotIds:[],messageSnapshotIds:[],title:'另一项目成果'}})
 await pool.query("update teloa_projects set definition=jsonb_set(definition,'{references}',$3::jsonb) where owner_id=$1 and id=$2",[f.owner,f.origin.id,JSON.stringify([{kind:'artifact',id:target.artifactId}])])
 await f.consume(target.artifactId,'origin')
 const mixed=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:f.source,content:{...f.content,title:'合并两个项目资料'}})
 await rules.pump(f.owner);const job=(await rules.jobs(f.owner,{artifactId:mixed.artifactId})).items[0]!
 assert.equal(job.state,'failed');assert.equal(job.error?.code,'teloa/forbidden');assert.equal((await f.publications.list(f.owner,{artifactId:mixed.artifactId})).length,0)
})
test('来源成员移出或目标项目归档后，已登记的规则待办不会继续发布或自动添加成员',async t=>{
 const f=await fixture(t),{rules,request}=await publicationRule(f)
 await rules.save(f.owner,{...request,requestId:randomUUID(),expectedVersion:1,definition:{...request.definition,target:{kind:'project',scope:'SOC',projectId:f.target.id}}})
 f.actors.set('origin',{...f.actors.get('team')!,sessionId:'origin'})
 const created=await f.artifacts.create(f.owner,{requestId:randomUUID(),source:f.source,content:f.content})
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.origin.id,expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
 await rules.pump(f.owner);let job=(await rules.jobs(f.owner,{artifactId:created.artifactId})).items[0]!;assert.equal(job.state,'failed')
 await f.members.change(f.owner,{requestId:randomUUID(),projectId:f.origin.id,expectedRevision:2,changes:[{roleId:f.role.id,state:'active'}]})
 await pool.query("update teloa_projects set definition=jsonb_set(definition,'{state}','\"archived\"') where owner_id=$1 and id=$2",[f.owner,f.target.id])
 await rules.retry(f.owner,{requestId:randomUUID(),jobId:job.id,expectedAttempts:1});await rules.pump(f.owner)
 job=(await rules.jobs(f.owner,{artifactId:created.artifactId})).items[0]!;assert.equal(job.state,'failed');assert.equal(job.attempts,2);assert.equal((await f.publications.list(f.owner,{artifactId:created.artifactId})).length,0)
})
test('图片读取失败保留待处理记录；重试与并发执行仅发布一次，发布审计不可改写',async t=>{
 const f=await fixture(t);let readable=false;const {rules}=await publicationRule(f,async()=>{if(!readable)throw Error('原附件暂不可用');return png}),created=await imageSource(f)
 const before=(await pool.query('select count(*)::int n from teloa_artifact_snapshots where owner_id=$1',[f.owner])).rows[0].n
 await rules.pump(f.owner);let job=(await rules.jobs(f.owner,{})).items[0]!;assert.equal(job.state,'failed');assert.equal(job.attempts,1)
 assert.equal((await pool.query('select count(*)::int n from teloa_artifact_snapshots where owner_id=$1',[f.owner])).rows[0].n,before)
 const retry={requestId:randomUUID(),jobId:job.id,expectedAttempts:1},receipt=await rules.retry(f.owner,retry);readable=true
 await Promise.all(Array.from({length:4},()=>rules.executeNext(f.owner)))
 job=(await rules.jobs(f.owner,{})).items[0]!;assert.equal(job.state,'completed');assert.equal(job.attempts,2)
 assert.deepEqual(await rules.retry(f.owner,retry),receipt,'重试回执不重新入队已完成任务')
 assert.equal((await f.publications.list(f.owner,{artifactId:created.artifactId})).length,1)
 await assert.rejects(pool.query("update teloa_artifact_publication_jobs set state='pending',publication_id=null where owner_id=$1 and id=$2",[f.owner,job.id]),/immutable/)
})
test('自动发布取消或进程中断不留下半份发布；同一待办可恢复且分页固定身份',async t=>{
 const f=await fixture(t),abort=new AbortController(),{rules}=await publicationRule(f,async()=>{abort.abort();return png});await imageSource(f)
 await assert.rejects(rules.executeNext(f.owner,abort.signal),error=>error instanceof Error&&error.name==='AbortError')
 assert.equal((await rules.jobs(f.owner,{})).items[0]!.state,'pending')
 const resumed=new ArtifactPublicationRuleService(pool,identity,async()=>png);await resumed.pump(f.owner)
 await f.artifacts.create(f.owner,{requestId:randomUUID(),source:f.source,content:f.content});await resumed.pump(f.owner)
 const first=await rules.jobs(f.owner,{limit:1});assert.equal(first.items.length,1);assert.ok(first.nextCursor)
 const second=await rules.jobs(f.owner,{limit:1,cursor:first.nextCursor});assert.equal(second.items.length,1);assert.notEqual(second.items[0]!.id,first.items[0]!.id);assert.equal(second.nextCursor,null)
})
test('离线原附件读取超过等待上限释放发布锁，迟到字节不形成副本或固化文件',async t=>{
 const f=await fixture(t),{rules,request}=await publicationRule(f);await imageSource(f)
 let release!:(value:Uint8Array)=>void;const bounded=new ArtifactPublicationRuleService(pool,identity,async()=>new Promise(resolve=>{release=resolve}),100)
 const before=(await pool.query('select count(*)::int n from teloa_artifact_snapshots where owner_id=$1',[f.owner])).rows[0].n
 await bounded.executeNext(f.owner);assert.equal((await rules.jobs(f.owner,{})).items[0]!.state,'failed')
 await rules.save(f.owner,{...request,requestId:randomUUID(),expectedVersion:1,definition:{...request.definition,enabled:false}})
 release(png);await new Promise(resolve=>setImmediate(resolve))
 assert.equal((await pool.query('select count(*)::int n from teloa_artifact_snapshots where owner_id=$1',[f.owner])).rows[0].n,before)
 assert.equal((await pool.query('select 1 from teloa_artifact_publications where owner_id=$1',[f.owner])).rowCount,0)
})
test('规则停用等待已准入发布结束，停用返回后不再自动发布新成果',async t=>{
 const f=await fixture(t);let reading!:()=>void,release!:(value:Uint8Array)=>void;const started=new Promise<void>(resolve=>{reading=resolve}),{rules,request}=await publicationRule(f,async()=>{reading();return new Promise(resolve=>{release=resolve})})
 await imageSource(f);const running=rules.executeNext(f.owner);await started
 let disabled=false;const stopping=rules.save(f.owner,{...request,requestId:randomUUID(),expectedVersion:1,definition:{...request.definition,enabled:false}}).then(value=>{disabled=true;return value})
 try{
  const deadline=Date.now()+5000;let waiting=false
  while(Date.now()<deadline){if((await pool.query("select 1 from pg_stat_activity where datname=current_database() and query like '%teloa_artifact_publication_rules%for update of h' and cardinality(pg_blocking_pids(pid))>0")).rowCount){waiting=true;break}await new Promise(resolve=>setTimeout(resolve,15))}
  assert.equal(waiting,true);assert.equal(disabled,false)
 }finally{release(png);await running;await stopping}
 assert.equal((await rules.jobs(f.owner,{})).items[0]!.state,'completed')
 await f.artifacts.create(f.owner,{requestId:randomUUID(),source:f.source,content:f.content});await rules.pump(f.owner);assert.equal((await rules.jobs(f.owner,{})).items.length,1)
})
