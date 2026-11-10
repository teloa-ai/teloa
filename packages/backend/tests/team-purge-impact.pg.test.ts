import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {RoleService} from '../src/work/roles.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'
import {ProjectService} from '../src/work/projects.ts'
import {ProjectContextService} from '../src/work/project-context.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamPurgeImpactService} from '../src/work/team-purge-impact.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import type {TeamPurgeImpact} from '@teloa/contract'
import {ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {ApplicationAccessService} from '../src/work/application-access.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {RoleMemoryService} from '../src/work/role-memory.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog} from '../src/capabilities/markdown-knowledge-catalog.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {createTeamPurgeImpactHandler} from '../../harness-dsh/src/team-purge-impact.ts'
import {createTeamPurgeImpactApi} from '../../client/ui-workbench/src/client/team-purge-impact-api.ts'
import {inspectTeamPurgeNativeInventory} from '../../harness-dsh/src/team-purge-native-inventory.ts'
import {nativeInventoryStore} from '../../harness-dsh/tests/fixtures/native-inventory-store.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=> '2030-01-01T00:00:00.000Z'},file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
async function fixture(){
 const owner=randomUUID(),scope='team_clearance',actor={ownerId:owner,scopeIds:[scope]},market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 const content=(await market.import({...actor,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'清除盘点'},manifestPath:'teloa.json',files:[
  file('teloa.json',{format:'teloa.business-package/v5',purpose:'team',id:'clearance',identity:{namespace:'example.teams',name:'clearance'},title:'清除盘点',version:'1.0.0',domain:'general',scope,description:'区分团队记录和共享资源',resources:[{id:'analyst',identity:{namespace:'example.roles',name:'analyst'},kind:'role',title:'分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}}],relations:[],entrypoints:[]}),
  file('role.json',{format:'teloa.role/v1',kind:'employee',name:'分析员',duty:'核对',dataScope:'资料',executionScope:'只读'}),
 ]})).content,load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const roles=new RoleService(pool,identity),makeRole=(scopes:string[])=>roles.create(owner,{requestId:randomUUID(),fields:{name:'核对员',kind:'employee',scopes,duty:'核对',dataScope:'已授权资料',executionScope:'已授权能力',skills:[],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'reviewer'}}})
 const exclusive=await makeRole([scope]),shared=await makeRole([scope,'general']),tasks=new TaskService(pool,identity),task=await tasks.create(owner,{requestId:randomUUID(),fields:{title:'原工作',goal:'不可泄漏的任务目标',scope}})
 await new TaskTransitions(pool,identity).change(owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:task.version,action:'cancel'})
 const projects=new ProjectService(pool,identity),project=await projects.create(owner,{requestId:randomUUID(),fields:{scope,title:'原项目',goal:'不可泄漏的项目目标',dueDate:null,state:'planning',links:[],references:[]}}),outside=await projects.create(owner,{requestId:randomUUID(),fields:{scope:'general',title:'其他项目',goal:'保留',dueDate:null,state:'planning',links:[],references:[]}})
 const context=new ProjectContextService(pool,identity);await context.mutate(owner,{requestId:randomUUID(),projectId:project.id,expectedVersion:0,change:{kind:'save-entry',entryId:null,entryKind:'memory',topic:'项目经验',markdown:'不可泄漏的项目记忆'}})
 const entry=(await context.get(owner,{projectId:project.id})).entries[0]!;await context.mutate(owner,{requestId:randomUUID(),projectId:project.id,expectedVersion:1,change:{kind:'share',entryId:entry.id,entryVersion:1,targetProjectId:outside.id}})
 const archive=()=>loads.unload(owner,{requestId:randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash}),service=new TeamPurgeImpactService(pool),inspect=()=>service.inspect(actor,{scope})
 return {owner,scope,actor,market,loads,load,roles,exclusive,shared,tasks,task,projects,project,outside,context,entry,archive,service,inspect}
}
const affected=(r:TeamPurgeImpact,k:string)=>r.affected.find(row=>row.kind===k)!.count,retained=(r:TeamPurgeImpact,k:string)=>r.retained.find(row=>row.kind===k)!.count
test('真实数据库到原生目录、本人宿主与客户端：补齐上下文和项目会话，跨范围子链保留且正文不外发',async t=>{
 const f=await fixture(),native=await nativeInventoryStore(t),root=await native.seed('root'),child=await native.seed('child',{origin:'subagent',parentSession:root.id,delegationDepth:1})
 await native.seed('nested',{origin:'subagent',parentSession:child.id,delegationDepth:2});await native.seed('fork',{parentSession:root.id});await native.seed('project-only')
 await pool.query('insert into teloa_conversation_work_contexts(owner_id,session_id,scope_id,role_id,version,locked) values($1,\'root\',$2,null,1,true),($1,\'missing\',$2,null,1,true),($1,\'nested\',\'general\',null,1,true)',[f.owner,f.scope])
 await pool.query('insert into teloa_project_conversation_memberships(owner_id,session_id,project_id,version,memory_mode,generation,scope,title) values($1,\'project-only\',$2,1,\'enabled\',1,$3,\'项目会话\')',[f.owner,f.project.id,f.scope])
 // 他人相同会话名称不构成本人的共享关系。
 await pool.query('insert into teloa_conversation_work_contexts(owner_id,session_id,scope_id,role_id,version,locked) values($1,\'project-only\',\'general\',null,1,true)',[randomUUID()])
 await f.archive();let scans=0
 const single=new Pool({connectionString:container.getConnectionUri(),max:1});t.after(()=>single.end())
 const service=new TeamPurgeImpactService(single,async input=>{await single.query('select 1');return inspectTeamPurgeNativeInventory(input,{list:async signal=>{scans++;return native.store.list({signal})},retained:async()=>[],attached:()=>[root]},new AbortController().signal)}),seal={assertCurrent(){}},handler=createTeamPurgeImpactHandler(f.owner,async()=>[f.scope],async()=>service),api=createTeamPurgeImpactApi((_endpoint,payload)=>handler(payload,seal),f.owner)
 const impact=await api.inspect(f.scope);assert.equal(scans,1);assert.equal(affected(impact,'native-links'),3);assert.equal(impact.native.state,'observed');if(impact.native.state!=='observed')return
 assert.equal(impact.native.direct,3);assert.equal(impact.native.descendants,2);assert.equal(impact.native.shared,3);assert.equal(impact.native.missing,1);assert.equal(impact.native.attached,1);assert.equal(impact.native.stored,3);assert.equal(impact.native.independentForks,1)
 assert.ok(!JSON.stringify(impact).includes('不可泄漏')&&!JSON.stringify(impact).includes(native.root));assert.equal((await native.store.list()).length,5)
 // 同样计数、同样范围的关系修订也改变证据；不能只摘要会话 ID。
 await pool.query('update teloa_conversation_work_contexts set version=version+1 where owner_id=$1 and session_id=\'root\'',[f.owner])
 const revised=await api.inspect(f.scope);assert.deepEqual(revised.affected,impact.affected);assert.notEqual(revised.evidenceHash,impact.evidenceHash);assert.notEqual(revised.native.state==='observed'?revised.native.evidenceHash:null,impact.native.evidenceHash)
 await pool.query('update teloa_conversation_work_contexts set scope_id=$2,version=version+1 where owner_id=$1 and session_id=\'nested\'',[f.owner,f.scope])
 const changed=await api.inspect(f.scope);assert.notEqual(changed.impactHash,impact.impactHash);assert.equal(changed.native.state,'observed');if(changed.native.state==='observed'){assert.equal(changed.native.direct,4);assert.equal(changed.native.shared,0)}
})
test('仅员工关联、跨范围汇报及业务预约均进入直接盘点；解绑历史和未知原生存储不丢弃',async()=>{
 const f=await fixture(),request=randomUUID(),report={requestId:request,sessionId:'report-only',messageId:'message',messageSeq:0,kind:'report',scope:'general',title:'汇报',goal:'不可泄漏的汇报',allBusinesses:true,expectedReportTargets:[{roleId:f.exclusive.id,roleVersion:f.exclusive.version,name:f.exclusive.name,scope:f.scope,unavailable:'paused'}]}
 await pool.query('insert into teloa_object_conversations(owner_id,kind,object_id,object_version,conversation_id,session_id,version,active,updated_at,scope_id) values($1,\'role\',$2,$3,\'role-only\',\'role-only\',1,false,$4,null)',[f.owner,f.exclusive.id,f.exclusive.version,identity.now()])
 await pool.query('insert into teloa_conversation_work_requests(owner_id,request_id,session_id,request_spec,targets,created_at,stopped_at) values($1,$2,\'report-only\',$3,$4,$5,$5)',[f.owner,request,report,JSON.stringify(report.expectedReportTargets),identity.now()])
 await pool.query('insert into teloa_business_conversation_bindings(owner_id,request_id,kind,title,scope_id,session_id,created_at,updated_at) values($1,$2,\'daily\',\'预约\',$3,\'daily-only\',$4,$4)',[f.owner,randomUUID(),f.scope,identity.now()])
 await f.archive();let facts:unknown
 const service=new TeamPurgeImpactService(pool,async input=>{facts=input;return {state:'unavailable',reason:'read-failed'}}),result=await service.inspect(f.actor,{scope:f.scope})
 assert.equal(affected(result,'native-links'),3);assert.deepEqual(result.native,{state:'unavailable',reason:'read-failed'});const refs=(facts as {references:Array<{sessionId:string;scopes:string[]}>}).references
 assert.deepEqual(refs.find(r=>r.sessionId==='report-only')?.scopes,['general',f.scope]);assert.deepEqual(refs.find(r=>r.sessionId==='role-only')?.scopes,[f.scope]);assert.ok(!JSON.stringify(facts).includes('不可泄漏'))
 assert.equal((await pool.query('select active from teloa_object_conversations where owner_id=$1',[f.owner])).rows[0].active,false)
})
test('真实归档团队盘点区分独占员工与共享身份，列出项目分享及恢复点，重复读取不修改历史',async()=>{
 const f=await fixture();await assert.rejects(f.inspect(),{code:'teloa/conflict'});await f.archive()
 const revisions=new TeamConfigurationRevisionService(pool),before=await revisions.current(f.actor,{scope:f.scope}),first=await f.inspect(),again=await f.inspect()
 assert.deepEqual(again,first);assert.equal(affected(first,'loads'),1);assert.equal(affected(first,'employees'),1);assert.equal(retained(first,'shared-employees'),1);assert.equal(affected(first,'tasks'),1);assert.equal(affected(first,'projects'),1);assert.equal(affected(first,'project-context'),1);assert.equal(first.references.projectShares,1)
 assert.ok(first.recoveryPoints.total>=3);assert.equal(first.recoveryPoints.items[0]!.version,before.revision!.version);assert.deepEqual(await revisions.current(f.actor,{scope:f.scope}),before)
 assert.deepEqual(await f.roles.get(f.owner,f.shared.id),f.shared);assert.ok(!(JSON.stringify(first).includes('不可泄漏')));assert.deepEqual(first.externalChecks,['native-store','managed-files'])
})
test('盘点按本人和业务隔离，不允许通用范围或伪造许可，也不把待归档当作已归档',async()=>{
 const f=await fixture(),other=await fixture();await f.archive()
 await assert.rejects(f.service.inspect({...f.actor,scopeIds:[]},{scope:f.scope}),{code:'teloa/forbidden'})
 await assert.rejects(f.service.inspect({...f.actor,ownerId:other.owner},{scope:f.scope}),{code:'teloa/conflict'})
 await assert.rejects(f.service.inspect(f.actor,{scope:'general'}),{code:'teloa/invalid-input'})
 await assert.rejects(f.service.inspect(f.actor,{scope:f.scope,authorized:true}),{code:'teloa/invalid-input'})
 const pending=await other.tasks.create(other.owner,{requestId:randomUUID(),fields:{title:'在途工作',goal:'仍须处理',scope:other.scope}});await other.archive();await assert.rejects(other.inspect(),{code:'teloa/conflict'});assert.equal((await other.tasks.list(other.owner,{})).find(t=>t.id===pending.id)?.state,'ready')
 assert.equal(affected(await f.inspect(),'tasks'),1)
})
test('同样计数下的内容变化也改变证据摘要；跨团队历史依赖单独计数而不读取其正文',async()=>{
 const f=await fixture();await f.archive();const before=await f.inspect()
 await pool.query("update teloa_tasks set definition=jsonb_set(definition,'{goal}',to_jsonb('更新的目标'::text)) where owner_id=$1 and id=$2",[f.owner,f.task.id])
 const after=await f.inspect();assert.deepEqual(after.affected,before.affected);assert.notEqual(after.evidenceHash,before.evidenceHash);assert.notEqual(after.impactHash,before.impactHash)
 assert.ok(after.references.otherTeamRecoveryPoints>0,'共享员工曾产生通用范围的配置恢复引用')
})
test('真实发布副本、绑定的共享账号与凭据独立保留；本人宿主到客户端只读且不取密钥材料',async()=>{
 const f=await fixture(),library=new MarketLibraryService(pool,f.market,identity),materials=applicationMaterialStore(memoryCredentialPort()),app=new ApplicationAccessService(pool,f.market,materials,identity)
 const pack=applicationPackage({skill:false}),content=(await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'日志应用'},manifestPath:'teloa.json',files:pack.files})).content
 const entry=(await library.install(f.owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const connection=await app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'生产日志',environment:'核对',baseUrl:'https://logs.example.com',network:'public',state:'active'})
 const token='test-secret-'+randomUUID(),credential=await app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'共享账号',upstreamSubject:'read-account',action:'replace',accountConfirmed:true,material:{token}})
 for(const role of [f.exclusive,f.shared]){
  await new RoleLifecycleService(pool,identity).change(f.owner,{roleId:role.id,expectedVersion:role.version,action:'pause',reason:'配置共享账号'})
  await app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:connection.id,credentialId:credential.id,state:'active'})
 }
 const artifacts=new ArtifactService(pool,identity,async(_owner,source)=>({source,sessionIds:[source.id]})),publications=new ArtifactPublicationService(pool,identity)
 const original=await artifacts.create(f.owner,{requestId:randomUUID(),source:{kind:'session',id:'scope-origin',scope:f.scope,version:'fixed-v1',title:'原会话'},content:{title:'核对结果',sections:[{id:'body',title:'结论',text:'不可泄漏的成果正文'}],snapshotIds:[],note:'独立发布'}})
 const preview=await publications.preview(f.owner,{artifactId:original.artifactId,version:1}),copy=await publications.publish(f.owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:'general'}})
 const originalCopy=await artifacts.list(f.owner,{artifactId:copy.artifactId});await f.archive()
 materials.read=async()=>{throw Error('只读盘点不能取密钥')}
 const handler=createTeamPurgeImpactHandler(f.owner,async()=>[f.scope],async()=>f.service),api=createTeamPurgeImpactApi(async(endpoint,payload)=>{assert.equal(endpoint,'team-work/purge/impact');return handler(payload,{assertCurrent(){}})},f.owner),report=await api.inspect(f.scope)
 assert.equal(affected(report,'artifacts'),1);assert.equal(retained(report,'published-copies'),1);assert.equal(retained(report,'application-connections'),1);assert.equal(retained(report,'application-credentials'),1)
 assert.deepEqual(await artifacts.list(f.owner,{artifactId:copy.artifactId}),originalCopy);assert.deepEqual(await api.inspect(f.scope),report);assert.ok(!JSON.stringify(report).includes('不可泄漏'));assert.ok(!JSON.stringify(report).includes(token))
 assert.equal((await pool.query('select count(*)::int n from teloa_application_bindings where owner_id=$1',[f.owner])).rows[0].n,2)
})
test('独占和共享知识、员工记忆分别盘点，正文留在真实存储中',async t=>{
 const f=await fixture(),root=await mkdtemp(join(tmpdir(),'teloa-purge-impact-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const actor={ownerId:f.owner,kind:'human' as const,scopeIds:[f.scope,'general']},knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),resources=new ResourceService(pool,new MarkdownKnowledgeCatalog(knowledge),identity)
 for(const scopes of [[f.scope],[f.scope,'general']]){
  const saved=await knowledge.createPaste(actor,{requestId:randomUUID(),title:'盘点知识',category:'reference',topics:[],scopeIds:scopes,markdown:'不可泄漏的知识正文 '+scopes.join(',')})
  const draft=await resources.create(actor,{requestId:randomUUID(),title:saved.item.title,sourceId:'knowledge_'+saved.item.id,sourceVersion:saved.version.contentHash,scopeIds:scopes})
  await resources.apply(actor,{draftId:draft.id,expectedVersion:draft.version})
 }
 const memories=new RoleMemoryService(pool,identity)
 for(const [role,scopes] of [[f.exclusive,[f.scope]],[f.shared,[f.scope]],[f.shared,[f.scope,'general']]] as const)await memories.create({ownerId:f.owner,kind:'human'},{requestId:randomUUID(),roleId:role.id,expectedRoleVersion:role.version,title:'记忆 '+scopes.join(','),markdown:'不可泄漏的员工记忆',source:{kind:'self-feedback',id:randomUUID(),version:1},visibility:{kind:'role',scopeIds:[...scopes]}})
 await f.archive();const report=await f.inspect()
 assert.equal(affected(report,'knowledge'),1);assert.equal(affected(report,'knowledge-sources'),1);assert.equal(retained(report,'shared-knowledge'),1);assert.equal(retained(report,'shared-knowledge-sources'),1)
 assert.equal(affected(report,'employee-memories'),1);assert.equal(retained(report,'shared-memories'),2);assert.ok(!JSON.stringify(report).includes('不可泄漏'))
 assert.equal((await pool.query('select count(*)::int n from teloa_role_memory_versions where owner_id=$1',[f.owner])).rows[0].n,3)
})
