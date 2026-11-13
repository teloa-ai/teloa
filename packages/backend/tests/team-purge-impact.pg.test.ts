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
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {BusinessScopeService} from '../src/work/business-scopes.ts'
import {BusinessConversationBindingService} from '../src/work/business-conversation-bindings.ts'
import {CollaborationService} from '../src/work/collaboration.ts'
import {GroupRoutingDecisionService} from '../src/work/group-routing-decisions.ts'
import {GroupAttachmentService} from '../src/work/group-attachments.ts'
import {BusinessConfigurationDraftService} from '../src/work/business-configuration-drafts.ts'
import {PageCreateDraftService} from '../src/work/page-create-drafts.ts'
import {MethodReuseService} from '../src/work/method-reuse.ts'
import {ConversationService,FileConversationRepository} from '../src/work/conversations.ts'
import {ConversationWorkService} from '../src/work/conversation-work.ts'
import {TeamNativeWorkService} from '../src/work/team-native-work.ts'
import {RoleService} from '../src/work/roles.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskTransitions} from '../src/work/task-transitions.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {ProjectService} from '../src/work/projects.ts'
import {ProjectContextService} from '../src/work/project-context.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import {ProjectRuntimeService} from '../src/work/project-runtime.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamPurgeImpactService} from '../src/work/team-purge-impact.ts'
import {TeamPurgeService} from '../src/work/team-purge.ts'
import {readTeamPurgeNativePreparationSource} from '../src/work/team-purge-native-source.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {methodReuseReference,readPageCreateAtomicSkillDraft,type TeamPurgeImpact} from '@teloa/contract'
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
import {MarketKnowledgeCatalog} from '../src/capabilities/market-knowledge.ts'
import {createTeamPurgeHandler,createTeamPurgeImpactHandler} from '../../harness-dsh/src/team-purge-impact.ts'
import {createTeamPurgeImpactApi} from '../../client/ui-workbench/src/client/team-purge-impact-api.ts'
import {inspectTeamPurgeNativeInventory,readTeamPurgeRetainedSessions,type TeamPurgeNativeObservationPorts} from '../../harness-dsh/src/team-purge-native-inventory.ts'
import {ConversationDirectoryChanges} from '../../harness-dsh/src/conversation-directory.ts'
import {createTeamPurgeNativeOperations,type NativeQuiescence} from '../../harness-dsh/src/team-purge-native-preparation.ts'
import {nativeInventoryStore} from '../../harness-dsh/tests/fixtures/native-inventory-store.ts'
import {recordPublicationFixture,recordReference} from './record-publication-fixture.ts'
import {WorkEventService} from '../src/work/work-events.ts'
import {dashboardBody} from './fixtures/business-dashboard.ts'
import {attachmentPorts,uploadFile} from './group-attachment-test-fixture.ts'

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

test('市场员工执行任务后归档，本人确认清除员工、运行和恢复点，断线后核对原回执',async t=>{
 const owner=randomUUID(),scope='purge_confirmation',actor={ownerId:owner,scopeIds:[scope]},signal=new AbortController().signal,seal={assertCurrent(){signal.throwIfAborted()}}
 const market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 const {content}=await market.import({...actor,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'清除验收'},manifestPath:'teloa.json',files:[
  file('teloa.json',{format:'teloa.business-package/v5',purpose:'team',id:'purge-check',identity:{namespace:'example.teams',name:'purge-check'},title:'清除验收',version:'1.0.0',domain:'general',scope,description:'验证确认、清除与核对',resources:[
   {id:'analyst',identity:{namespace:'example.roles',name:'analyst'},kind:'role',title:'分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},
   {id:'guide',identity:{namespace:'example.knowledge',name:'guide'},kind:'knowledge',title:'值班资料',version:'1.0.0',required:true,source:{kind:'local',path:'guide.md'}},
  ],relations:[],entrypoints:[]}),
  file('role.json',{format:'teloa.role/v1',kind:'employee',name:'分析员',duty:'核对',dataScope:'资料',executionScope:'只读',runtimeConfig:{agentPresetId:'reviewer'}}),
  {path:'guide.md',bytes:Buffer.from('# 实际交付给会话的值班资料')},
 ]})
 const load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const roles=new RoleService(pool,identity),industryRoles=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>assert.fail('员工模板无需资料')},roles)
 const employee=await industryRoles.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items[0]!.instanceId})
 const role=employee.role!
 const groups=new CollaborationService(pool,identity),decisions=new GroupRoutingDecisionService(pool,identity)
 const fields={name:'团队交接群',scope,announcement:'',rules:{historyVisibleToNewMembers:true,draftsVisibleInGroup:true,mentionAllAllowed:true},memberRoleIds:[role.id]}
 const group=await groups.create(owner,{requestId:randomUUID(),expectedVersion:0,fields}),personalGroup=await groups.create(owner,{requestId:randomUUID(),expectedVersion:0,fields:{...fields,name:'独立群',scope:'general',memberRoleIds:[]}})
 const attachments=new GroupAttachmentService(pool,identity,attachmentPorts()),attachment=await uploadFile(attachments,owner,group.id,group.version,'独立附件原件')
 const groupResource=await groups.saveResource(owner,{requestId:randomUUID(),groupId:group.id,resourceId:randomUUID(),expectedVersion:0,title:'交接说明',markdown:'归档群的资料正文'})
 const attachmentReference={kind:'attachment',id:attachment.attachmentId,version:1}
 const first=await groups.send(owner,{requestId:randomUUID(),groupId:group.id,expectedVersion:group.version,text:'交接记录',references:[attachmentReference]}),reply=await groups.send(owner,{requestId:randomUUID(),groupId:group.id,expectedVersion:group.version,rootId:first.id,replyToMessageId:first.id,text:'收到'})
 const personalMessage=await groups.send(owner,{requestId:randomUUID(),groupId:personalGroup.id,expectedVersion:personalGroup.version,text:'个人会话仍引用附件',references:[attachmentReference]})
 for(const message of [first,reply])await decisions.withTopicLock(owner,group.id,message.id,db=>decisions.record(db,owner,{groupId:group.id,messageId:message.id,
  decision:{kind:'no-candidate',respond:[],reactions:[],hops:0,candidateIds:[],truncatedCandidates:false,stopMessageId:null,at:identity.now()}}))
 const memory=await new RoleMemoryService(pool,identity).create({ownerId:owner,kind:'human'},{requestId:randomUUID(),roleId:role.id,expectedRoleVersion:role.version,title:'已保存的员工记忆',markdown:'员工记忆正文',source:{kind:'self-feedback',id:randomUUID(),version:1},visibility:{kind:'role',scopeIds:[scope]}})
 const library=new MarketLibraryService(pool,market,identity),pack=applicationPackage({skill:false}),application=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'共享应用'},manifestPath:'teloa.json',files:pack.files})
 const entry=(await library.install(owner,{requestId:randomUUID(),contentId:application.content.id,contentHash:application.content.hash,resourceIds:['app']})).resources[0]!.entry
 const materials=applicationMaterialStore(memoryCredentialPort()),access=new ApplicationAccessService(pool,market,materials,identity)
 const connection=await access.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'日志连接',environment:'核对',baseUrl:'https://logs.example.com',network:'public',state:'active'})
 const credential=await access.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'共享账号',upstreamSubject:'shared-reader',action:'replace',accountConfirmed:true,material:{token:'test-key'}})
 const binding=await access.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:connection.id,credentialId:credential.id,state:'active'})
 const self=await access.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:connection.id,credentialId:credential.id,state:'active'})
 const active=(await new RoleLifecycleService(pool,identity).change(owner,{roleId:role.id,expectedVersion:role.version,action:'resume',reason:'本人核对后启用'})).role
 const tasks=new TaskService(pool,identity),task=await tasks.create(owner,{requestId:randomUUID(),fields:{scope,title:'已结束的工作',goal:'保存在任务中的正文'},assignee:{roleId:active.id,expectedVersion:active.version}})
 const projects=new ProjectService(pool,identity),project=await projects.create(owner,{requestId:randomUUID(),fields:{scope,title:'项目',goal:'项目目标',dueDate:null,state:'planning',links:[{kind:'task',id:task.id}],references:[]}})
 const independent=await projects.create(owner,{requestId:randomUUID(),fields:{scope:'general',title:'独立项目',goal:'保留',dueDate:null,state:'planning',links:[],references:[]}})
 await new ProjectEmployeeService(pool,identity.now).change(owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:active.id,state:'active'}]})
 const context=new ProjectContextService(pool,identity)
 await context.mutate(owner,{requestId:randomUUID(),projectId:project.id,expectedVersion:0,change:{kind:'save-entry',entryId:null,entryKind:'memory',topic:'项目记忆',markdown:'需要清除的项目记忆正文'}})
 const projectEntry=(await context.get(owner,{projectId:project.id})).entries[0]!
 const native=await nativeInventoryStore(t,'none',true),neighbor=await native.seed('shared-conversation'),conversation=await native.seed('team-conversation')
 const directory=new ConversationDirectoryChanges();t.after(()=>directory.dispose())
 const repository=new FileConversationRepository(join(native.root,'conversations.json'))
 const host={create:async(id:string)=>{await native.seed(id);return id},inspect:async(id:string)=>{assert.ok((await native.store.list()).some(row=>row.header.id===id))}}
 const conversations=new ConversationService(directory.trackWrites(repository),host,identity,async()=>active)
 const work=new ConversationWorkService(pool,identity.now,async(ownerId,sessionId)=>({...await conversations.bySession(ownerId,sessionId),submitted:false}))
 const businessChats=new BusinessConversationBindingService(pool,identity,{drafts:new BusinessConfigurationDraftService(pool,identity),conversations,contexts:work})
 const daily={requestId:randomUUID(),title:'团队日常对话'},ordinary={requestId:randomUUID(),title:'个人普通会话'}
 await businessChats.reserve(actor,{kind:'daily',...daily,scope})
 const dailySession=await conversations.create(owner,daily),ordinarySession=await conversations.create(owner,ordinary)
 await work.setContext(owner,{requestId:randomUUID(),sessionId:dailySession.sessionId,scopeId:scope,roleId:null,expectedVersion:0})
 await businessChats.bind(actor,{requestId:daily.requestId,sessionId:dailySession.sessionId})
 const installedKnowledge=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['guide']})).resources[0]!.entry
 const knowledge=(await library.prepareKnowledge(owner,{scope,requestId:randomUUID(),entryIds:[installedKnowledge.id]},seal.assertCurrent)).items[0]!
 const resources=new ResourceService(pool,new MarketKnowledgeCatalog(pool),identity)
 const input={messageId:'knowledge-input',references:[{id:knowledge.resourceId,version:1}]},knowledgeActor={...actor,kind:'human' as const}
 const provided=await resources.resolve(knowledgeActor,{sessionId:dailySession.sessionId,scopeIds:[scope]},input)
 assert.equal(provided.contents[0]?.text,'# 实际交付给会话的值班资料')
 const employeeSession=await conversations.create(owner,{requestId:randomUUID(),title:'员工专属对话',roleId:active.id})
 const employeeChat=new ObjectConversationService(pool,conversations.bySession.bind(conversations),identity.now)
 await employeeChat.change(owner,{requestId:randomUUID(),kind:'role',objectId:active.id,expectedObjectVersion:active.version,sessionId:employeeSession.sessionId,expectedLinkVersion:0,action:'link',scopeId:scope})
 const nativeWork=new TeamNativeWorkService(pool,identity),inputRoot={sessionId:dailySession.sessionId,messageId:'daily-message',nativeRequestId:null,payloadSha256:'a'.repeat(64)}
 const reservation=await nativeWork.reserve(owner,{...inputRoot,runtimeId:randomUUID()},async()=>({scopes:[scope],binding:'b'.repeat(64)}),seal.assertCurrent)
 assert.ok(reservation)
 await nativeWork.published(reservation,{seq:1,sha256:'c'.repeat(64)})
 await nativeWork.checkpoint(owner,[inputRoot],{terminal:{seq:2,sha256:'d'.repeat(64)},required:true},seal.assertCurrent)
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async(_owner,sessionId)=>({sessionId,title:'团队项目会话',scope,submitted:false,running:false,kind:'ordinary'})})
 t.after(()=>runtime.dispose())
 await runtime.bind(owner,{requestId:randomUUID(),sessionId:conversation.id,projectId:project.id,expectedVersion:0,memoryMode:'enabled'})
 const conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId:conversation.id,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId:conversation.id,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect),run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:active.id,expectedRoleVersion:active.version,sessionId:conversation.id,expectedLinkVersion:1})
 assert.equal((await runs.claim(owner,{runId:run.id})).dispatch,true)
 const fixedRun={runId:run.id,sessionId:conversation.id,nativeRequestId:run.nativeRequestId}
 await runs.record(owner,{...fixedRun,evidence:{state:'accepted'}})
 await runs.record(owner,{...fixedRun,evidence:{state:'active',turn:0,messageSeq:1}})
 await runs.record(owner,{...fixedRun,evidence:{state:'ended',turn:0,messageSeq:1,endSeq:2,reason:'completed'}})
 const finished=(await tasks.list(owner,{})).find(item=>item.id===task.id)!
 await new TaskTransitions(pool,identity).change(owner,{requestId:randomUUID(),taskId:task.id,expectedVersion:finished.version,action:'cancel'})
 await pool.query('insert into teloa_conversation_work_contexts(owner_id,session_id,scope_id,role_id,version,locked) values($1,$2,$4,null,1,true),($1,$3,$4,null,1,true)',[owner,conversation.id,neighbor.id,scope])
 const artifacts=new ArtifactService(pool,identity,async(_owner,source)=>({source,sessionIds:[source.id]})),publications=new ArtifactPublicationService(pool,identity)
 const artifact=await artifacts.create(owner,{requestId:randomUUID(),source:{kind:'session',id:conversation.id,scope,version:'fixed',title:'原会话'},content:{title:'待清除成果',sections:[{id:'body',title:'结论',text:'发布内容'}],snapshotIds:[],note:'独立副本'}})
 const preview=await publications.preview(owner,{artifactId:artifact.artifactId,version:1}),copy=await publications.publish(owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:'general'}})
 const savedCopy=await artifacts.list(owner,{artifactId:copy.artifactId})
 const acceptedSource={sessionId:dailySession.sessionId,messageId:'daily-message',messageSeq:1,requestId:randomUUID()}
 const methodDrafts=new PageCreateDraftService(pool,identity,{skill:readPageCreateAtomicSkillDraft})
 const methodReuse=new MethodReuseService(pool,identity,{artifacts,drafts:methodDrafts,assertSourceCurrent:async()=>{},
  readAcceptedMessage:async()=>({...acceptedSource,ownerId:owner,source:{kind:'user',rpcId:acceptedSource.requestId},text:`请将这份成果保存为方法。\n${methodReuseReference({artifactId:artifact.artifactId,version:1})}`}),
  prepareBody:async()=>({id:'clearance-method',title:'团队核对方法',version:'1.0.0',categories:[],
   files:[{path:'SKILL.md',base64:Buffer.from('---\nname: clearance-method\ndescription: Check the supplied evidence.\n---\n核对输入，记录结果。').toString('base64')}]}),
 })
 const management={scope,assertCurrent:async()=>seal.assertCurrent()}
 const methodSource=(await methodReuse.readSource(owner,{artifactId:artifact.artifactId},signal,management)).source
 const methodDraft=await methodReuse.prepareMethodReuse(owner,{requestId:randomUUID(),source:methodSource,acceptedSource,target:'skill'},signal,management)
 const archiveRequestId=randomUUID()
 await loads.unload(owner,{requestId:archiveRequestId,loadId:load.id,expectedMappingHash:load.mappingHash})
 let currentRetained=[neighbor.id]
 const observation:TeamPurgeNativeObservationPorts={list:signal=>native.store.list({signal}),attached:()=>[],retained:async input=>[
  ...currentRetained,...await readTeamPurgeRetainedSessions(owner,conversations.repository,input),
 ]}
 const impacts=new TeamPurgeImpactService(pool,input=>inspectTeamPurgeNativeInventory(input,observation,signal))
 const loop=native.ctx.get('agentLoop') as unknown as {withSessionQuiescence:NativeQuiescence}
 const nativeOps=createTeamPurgeNativeOperations(observation,native.store,loop.withSessionQuiescence.bind(loop),conversations)
 let drop=false,interruptNative=true,swapNativeOwnership=false
 const purge=async(...args:Parameters<typeof nativeOps.purge>)=>{
  if(swapNativeOwnership){
   currentRetained=[conversation.id]
   try{await nativeOps.purge(...args)}finally{currentRetained=[neighbor.id];swapNativeOwnership=false}
   return
  }
  await nativeOps.purge(...args)
  if(interruptNative){interruptNative=false;throw Error('原生日志已删除，数据库回执未保存')}
 }
 const makeService=()=>new TeamPurgeService(pool,identity,impacts,{prepare:(actor,input,lease,signal,evidence)=>nativeOps.prepare({ownerId:actor.ownerId,...input},
  ()=>readTeamPurgeNativePreparationSource(pool,actor,input),lease,signal,evidence),purge})
 const scopes=async()=>(await new BusinessScopeService(pool).list(owner)).map(team=>team.scope)
 const impactHandler=createTeamPurgeImpactHandler(owner,scopes,async()=>impacts),purgeHandler=createTeamPurgeHandler(owner,scopes,async()=>makeService())
 const client=createTeamPurgeImpactApi(async(endpoint,payload)=>{
  if(endpoint.endsWith('/impact'))return impactHandler(payload,seal)
  const result=await purgeHandler(endpoint,payload,seal,signal)
  if(drop&&endpoint.endsWith('/confirm')){drop=false;throw Error('回包丢失')}
  return result
 },owner)
 const impact=await client.inspect(scope)
 assert.ok(impact.recoveryPoints.total>0);assert.equal(affected(impact,'tasks'),1)
 assert.equal(affected(impact,'projects'),1);assert.equal(affected(impact,'project-context'),1)
 assert.equal(affected(impact,'task-runs'),1)
 assert.equal(affected(impact,'employees'),1);assert.equal(affected(impact,'employee-memories'),1)
 assert.equal(affected(impact,'groups'),1)
 assert.equal(affected(impact,'method-drafts'),1)
 assert.equal(retained(impact,'method-references'),0)
 assert.equal(retained(impact,'published-copies'),1)
 assert.equal(impact.native.state==='observed'&&impact.native.shared,1)
 const request={requestId:randomUUID(),scope,archiveRequestId,impactHash:impact.impactHash}
 await assert.rejects(client.confirm({...request,impactHash:'f'.repeat(64)}),{code:'teloa/version-conflict'})
 assert.equal(await client.status(scope),null)
 swapNativeOwnership=true
 await assert.rejects(client.confirm(request),{code:'teloa/version-conflict'})
 assert.ok(await native.store.stat(conversation.id));assert.ok(await native.store.stat(neighbor.id))
 assert.equal((await client.status(scope))?.state,'started')
 await assert.rejects(client.confirm(request),/原生日志已删除/)
 assert.equal((await client.status(scope))?.state,'started')
 assert.ok((await tasks.list(owner,{})).some(item=>item.id===task.id))
 assert.equal(await native.store.stat(conversation.id),undefined)
 drop=true
 await assert.rejects(client.confirm(request),/回包丢失/)
 const receipt=await client.status(scope)
 assert.equal(receipt?.state,'completed');assert.equal(receipt?.requestId,request.requestId)
 assert.deepEqual(await client.confirm(request),receipt)
 assert.equal((await scopes()).includes(scope),false)
 assert.equal((await pool.query('select 1 from teloa_tasks where id=$1',[task.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_task_runs where id=$1',[run.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_object_conversations where owner_id=$1 and object_id=$2',[owner,task.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_projects where id=$1',[project.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_project_context_revisions where entry_id=$1',[projectEntry.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_project_employees where project_id=$1',[project.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_projects where id=$1',[independent.id])).rowCount,1)
 assert.equal((await pool.query('select 1 from teloa_team_configuration_revisions where owner_id=$1 and scope=$2',[owner,scope])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_industry_loads where id=$1',[load.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_roles where id=$1',[role.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_industry_role_instances where id=$1',[employee.id])).rowCount,0)
 for(const table of ['teloa_group_members','teloa_group_messages','teloa_group_routing_decisions','teloa_group_resource_versions']){
  assert.equal((await pool.query(`select 1 from ${table} where group_id=$1`,[group.id])).rowCount,0,table)
 }
 assert.equal((await pool.query('select 1 from teloa_group_resources where id=$1',[groupResource.id])).rowCount,0)
 assert.deepEqual((await pool.query('select id from teloa_groups where owner_id=$1',[owner])).rows,[{id:personalGroup.id}])
 assert.equal((await pool.query('select 1 from teloa_group_messages where owner_id=$1 and id=$2',[owner,personalMessage.id])).rowCount,1)
 assert.equal((await pool.query('select uploaded_in_group_id from teloa_attachments where owner_id=$1 and attachment_id=$2',[owner,attachment.attachmentId])).rows[0].uploaded_in_group_id,null)
 assert.equal(Buffer.from((await attachments.read(owner,{attachmentId:attachment.attachmentId})).dataBase64,'base64').toString(),'独立附件原件')
 assert.equal((await pool.query('select 1 from teloa_role_memory_versions where owner_id=$1 and memory_id=$2',[owner,memory.id])).rowCount,0)
 assert.deepEqual((await pool.query('select id from teloa_application_bindings where owner_id=$1 and id=any($2::uuid[])',[owner,[binding.id,self.id]])).rows,[{id:self.id}])
 assert.equal((await pool.query('select 1 from teloa_application_credentials where owner_id=$1 and id=$2',[owner,credential.id])).rowCount,1)
 assert.equal((await pool.query('select 1 from teloa_artifacts where id=$1',[artifact.artifactId])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_method_reuse_requests where owner_id=$1 and draft_id=$2',[owner,methodDraft.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_page_create_drafts where owner_id=$1 and id=$2',[owner,methodDraft.id])).rowCount,0)
 assert.deepEqual(await artifacts.list(owner,{artifactId:copy.artifactId}),savedCopy)
 assert.equal((await market.get({...actor,kind:'human'},{contentId:content.id})).hash,content.hash)
 assert.deepEqual((await native.store.list()).map(item=>item.header.id).sort(),[neighbor.id,ordinarySession.sessionId].sort())
 assert.equal(await businessChats.byRequest(actor,{requestId:daily.requestId}),undefined)
 assert.equal((await pool.query('select 1 from teloa_team_native_work where id=$1',[reservation.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_resource_reads where snapshot_id=$1',[provided.snapshot.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_message_snapshots where id=$1',[provided.snapshot.id])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_derived_resource_inputs where owner_id=$1 and resource_id=$2',[owner,knowledge.resourceId])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_resources where id=$1',[knowledge.resourceId])).rowCount,0)
 assert.equal((await pool.query("select 1 from teloa_object_conversations where owner_id=$1 and kind='role' and object_id=$2",[owner,role.id])).rowCount,0)
 const reopened=new ConversationService(new FileConversationRepository(repository.path),host,identity)
 assert.deepEqual((await reopened.list(owner,{})).map(row=>row.sessionId),[ordinarySession.sessionId])
 await assert.rejects(reopened.create(owner,daily),{code:'teloa/not-found'})
 const other=createTeamPurgeHandler(randomUUID(),async()=>[scope],async()=>makeService())
 assert.equal(await other('team-work/purge/status',{scope},seal,signal),null)
 await assert.rejects(loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:load.space.version}}),{code:'teloa/conflict'})
})
test('真实业务配置与多版本记录随归档团队清除，独立发布与另一业务的数据仍可访问',async t=>{
 const f=await recordPublicationFixture(pool,t),outside=await recordPublicationFixture(pool,t,f.owner),{actor,owner,scope}=f
 actor.scopeIds.push(outside.scope)
 const market=new MarketContentStore(pool,f.identity),loads=new IndustryLoadService(pool,f.identity,createIndustryLoadSource(market))
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'有业务记录的团队'},manifestPath:'teloa.json',files:[
  file('teloa.json',{format:'teloa.business-package/v5',purpose:'team',id:'record-team',identity:{namespace:'example.teams',name:'record-team'},title:'工单团队',version:'1.0.0',domain:'general',scope,description:'核对实际配置与记录',resources:[{id:'soc-overview',identity:{namespace:'example.teams',name:'soc-overview'},kind:'business-configuration',title:'业务配置',version:'1.0.0',required:true,source:{kind:'local',path:'configuration.json'}}],relations:[],entrypoints:[]}),
  file('configuration.json',dashboardBody(scope)),
 ]})
 const space=(await pool.query('select s.id,s.version from teloa_business_scopes c join teloa_business_spaces s on s.id=c.space_id where c.owner_id=$1 and c.scope=$2',[owner,scope])).rows[0]
 const load=await loads.createForConfiguration(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}},{scope,version:f.current.version,hash:f.current.hash})
 const first=await f.records.create(actor,{requestId:randomUUID(),scope,type:'ticket',title:'归档前录入',summary:'记录历史正文',fields:[{name:'status',value:'新建'}]})
 const events=new WorkEventService(pool,f.identity,{business:(db,who,source,version)=>{
  if(source.kind!=='business-object')return assert.fail('只写记录事件')
  return f.records.workEventSourceInTransaction(db,who,source,version)
 },material:async()=>assert.fail('无资料事件')})
 const edit={scope,type:first.type,id:first.id,expectedVersion:first.version,requestId:randomUUID(),fields:[{name:'status',value:'已确认'}]}
 const latest=await f.records.edit(actor,edit)
 const db=await pool.connect()
 try{
  await db.query('begin')
  await events.appendBusinessSource(db,owner,{kind:'business-object',scope,type:latest.type,id:latest.id},String(latest.version))
  await db.query('commit')
 }finally{db.release()}
 const preview=await f.publications.previewRecord(owner,{reference:recordReference(first)})
 const publication=await f.publications.publish(owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:outside.scope}})
 const saved=await f.artifacts.list(owner,{artifactId:publication.artifactId})
 const archiveRequestId=randomUUID();await loads.unload(owner,{requestId:archiveRequestId,loadId:load.id,expectedMappingHash:load.mappingHash})
 const signal=new AbortController().signal,seal={assertCurrent(){signal.throwIfAborted()}}
 const native=await nativeInventoryStore(t,'none',true)
 for(const session of [f.originSession,f.targetSession,outside.originSession,outside.targetSession])await native.seed(session)
 const observation={list:(signal:AbortSignal)=>native.store.list({signal}),attached:()=>[],retained:async()=>[]}
 const impacts=new TeamPurgeImpactService(pool,input=>inspectTeamPurgeNativeInventory(input,observation,signal))
 const loop=native.ctx.get('agentLoop') as unknown as {withSessionQuiescence:NativeQuiescence}
 const nativeOps=createTeamPurgeNativeOperations(observation,native.store,loop.withSessionQuiescence.bind(loop))
 const service=new TeamPurgeService(pool,f.identity,impacts,{prepare:(actor,input,lease,signal,evidence)=>nativeOps.prepare({ownerId:actor.ownerId,...input},
  ()=>readTeamPurgeNativePreparationSource(pool,actor,input),lease,signal,evidence),purge:nativeOps.purge})
 const scopes=async()=>(await new BusinessScopeService(pool).list(owner)).map(team=>team.scope)
 const handler=createTeamPurgeHandler(owner,scopes,async()=>service),inspect=createTeamPurgeImpactHandler(owner,scopes,async()=>impacts)
 const client=createTeamPurgeImpactApi((endpoint,payload)=>endpoint.endsWith('/impact')?inspect(payload,seal):handler(endpoint,payload,seal,signal),owner)
 const impact=await client.inspect(scope)
 assert.equal(affected(impact,'business-records'),2)
 assert.equal(retained(impact,'published-copies'),1)
 assert.ok(impact.recoveryPoints.total>0)
 const request={scope,requestId:randomUUID(),archiveRequestId,impactHash:impact.impactHash}
 const result=await client.confirm(request)
 assert.equal(result.state,'completed');assert.deepEqual(await client.status(scope),result)
 for(const table of ['teloa_business_configuration_drafts','teloa_business_configuration_versions','teloa_business_local_definitions','teloa_business_record_heads','teloa_business_object_snapshots','teloa_business_record_input_backfills','teloa_business_snapshot_references']){
  assert.equal((await pool.query(`select 1 from ${table} where owner_id=$1 and scope_id=$2 limit 1`,[owner,scope])).rowCount,0,table)
  assert.equal((await pool.query(`select 1 from ${table} where owner_id=$1 and scope_id=$2 limit 1`,[owner,outside.scope])).rowCount,1,table)
 }
 assert.equal((await pool.query("select 1 from teloa_work_events where owner_id=$1 and event#>>'{sourceRef,scope}'=$2",[owner,scope])).rowCount,0)
 assert.equal(await f.records.receipt(actor,{requestId:edit.requestId}),undefined)
 assert.deepEqual(await f.artifacts.list(owner,{artifactId:publication.artifactId}),saved)
 assert.deepEqual(await outside.records.get(outside.actor,{scope:outside.scope,type:outside.record.type,id:outside.record.id,version:outside.record.version}),outside.record)
 assert.deepEqual((await native.store.list()).map(item=>item.header.id).sort(),[outside.originSession,outside.targetSession].sort())
 await assert.rejects(pool.query('insert into teloa_business_data_changes(owner_id,scope_id,revision) values($1,$2,1)',[owner,scope]),/team purge freezes/)
})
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
 const purge=new TeamPurgeService(pool,identity,f.service,{prepare:async()=>assert.fail('未完整核对范围时不得关闭会话'),purge:async()=>assert.fail('未完整核对范围时不得执行清除')})
 const seal={assertCurrent(){}},input={scope:f.scope,requestId:randomUUID(),archiveRequestId:first.archiveRequestId,impactHash:first.impactHash}
 await assert.rejects(purge.execute(f.actor,input,seal,new AbortController().signal),error=>{
  const failure=error as {code:string;details:{areas:string[]}}
  assert.equal(failure.code,'teloa/dependency-unavailable')
  assert.ok(failure.details.areas.includes('shared-references'))
  return true
 })
 assert.equal(await purge.status(f.owner,{scope:f.scope},seal),null)
 assert.deepEqual(await f.inspect(),first)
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
