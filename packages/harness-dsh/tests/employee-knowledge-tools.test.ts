import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {Context} from '@deepseek-ai/cordis'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {LlmRuntime,ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {Pool} from '../../backend/tests/postgres-test-lifecycle.ts'
import {initializeResources,MarkdownKnowledgeService,MarkdownKnowledgeCatalog,KnowledgeResourceService,ResourceService,EmployeeKnowledgeService,RoleService,initializeRoles,initializeCollaboration,initializeTasks,initializeObjectConversations,initializeTaskRuns,TaskService,ObjectConversationService,TaskRunService,RetrievalIndexService,resolveEmployeeKnowledgeReferences,previewEmployeeKnowledgeImportResetInTransaction,confirmEmployeeKnowledgeImportResetInTransaction,retireEmployeeKnowledgeImportDocumentsInTransaction,replaceEmployeeKnowledgeImportBaselineInTransaction,type ResourceActor} from '@teloa/backend'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {readRoleConversationIdentity} from '../src/role-conversation-context.ts'
import {registerEmployeeKnowledgeTools} from '../src/employee-knowledge-tools.ts'
import {narrowEmployeeReferenceRules} from '../src/employee-reference-aliases.ts'
import {referenceReadTool,referenceServerName,mcpResourceListTools,referenceToolRules,taskRunToolRules,validateReferenceToolRules} from '../src/role-tool-grants.ts'
import {registerLibraryTools} from '../src/library-tools.ts'
import {KnowledgeTreeService} from '../../backend/src/capabilities/knowledge-tree.ts'
import {roleRetrievalAuthorization} from '../src/role-retrieval-authorization.ts'
import {registerLocalRetrieval,embeddingProviderId} from '../src/local-retrieval.ts'
import {registerTaskToolGuard,type TaskToolPolicy} from '../src/task-tool-guard.ts'
import {MarketContentStore,initializeMarketContents,IndustryLoadService,initializeIndustryLoads,createIndustryLoadSource,IndustryRoleService,initializeIndustryRoles,IndustryRoleSource,IndustryKnowledgeService,initializeIndustryKnowledge,IndustryReferenceCatalog,resolveRuntimeEmployeeKnowledge} from '@teloa/backend'

// 原生工具、权限守卫、知识服务与PostgreSQL完整接线；没有LLM/MCP/HTTP调用。
test('员工知识正式工具：独立副本、CAS、历史恢复、Run冻结与索引权限',{timeout:90_000},async t=>{
 useLocalContainerRuntime()
 const container=await new PostgreSqlContainer('postgres:17-alpine').start(),pool=new Pool({connectionString:container.getConnectionUri()}),root=await mkdtemp(join(tmpdir(),'teloa-employee-knowledge-runtime-')),ctx=new Context()
 t.after(async()=>{await ctx.fiber.dispose();await pool.end();await container.stop();await rm(root,{recursive:true,force:true})})
 await initializeResources(pool);await initializeRoles(pool);await initializeCollaboration(pool);await initializeTasks(pool);await initializeObjectConversations(pool);await initializeTaskRuns(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},human:ResourceActor={ownerId:owner,kind:'human',scopeIds:['SOC']},knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),resources=new ResourceService(pool,new MarkdownKnowledgeCatalog(knowledge),identity),employeeKnowledge=new EmployeeKnowledgeService(pool,knowledge,resources,identity),roles=new RoleService(pool,identity),retrieval=new RetrievalIndexService(pool,resources,identity),profileHash='b'.repeat(64)
 employeeKnowledge.setRetrievalProfileReader(()=>profileHash)
 const source=await knowledge.createPaste(human,{requestId:randomUUID(),title:'值班手册',category:'sop',topics:[],scopeIds:['SOC'],markdown:'# 原手册\n\n原始规则。'}),draft=await resources.create(human,{requestId:randomUUID(),title:source.item.title,sourceId:'knowledge_'+source.item.id,sourceVersion:source.version.contentHash,scopeIds:['SOC']}),origin=await resources.apply(human,{draftId:draft.id,expectedVersion:draft.version})
 const addRole=async(name:string)=>{const role=await roles.create(owner,{requestId:randomUUID(),fields:{name,kind:'employee',scopes:['SOC'],duty:'核查规则',dataScope:'只读',executionScope:'分析',runtimeConfig:{agentPresetId:'test'},skills:[],knowledge:[origin.id],responsibility:{triggers:[],autonomousActions:[],confirmationPoints:[],escalationRules:[],deliveryChecks:[]}}});await pool.query("update teloa_roles set state='active' where owner_id=$1 and id=$2",[owner,role.id]);return (await roles.get(owner,role.id))!}
 const role=await addRole('值班员'),other=await addRole('其他员工')
 let employeeKnowledgePort=employeeKnowledge
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId('employee-knowledge-'+randomUUID()),agentOptions:{provider:'test',model:'test'}})
 agent.session.append('turn/start',{turn:1});agent.session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:'编辑值班员的值班手册，保留其他员工。'}]}),{surfaceOp:'append'})
 let policy:TaskToolPolicy|null=null,boundRole:string|null=null,changes=0
 const conversation=async(sessionId:string)=>({ownerId:owner,sessionId,status:'ready' as const}),readTaskPolicy=async()=>policy
 registerEmployeeKnowledgeTools(ctx,{owner,conversation,readTaskPolicy,businessAuthorization:{owner,conversation,readTaskPolicy,isRoleConversation:async()=>boundRole!==null,isTaskConversation:async()=>false,binding:async()=>undefined,context:async sessionId=>({sessionId,scopeId:'SOC',roleId:null,version:1,locked:true}),scopes:async()=>[{scope:'SOC',title:'安全运营'}]},roleConversation:sessionId=>readRoleConversationIdentity({owner,conversation:async id=>({...await conversation(id),id:'conversation'}),requestedRoleId:async()=>boundRole,links:async()=>boundRole?[{kind:'role',objectId:boundRole,conversationId:'conversation',sessionId,scopeId:'SOC',active:true}]:[],role:id=>roles.get(owner,id)},sessionId),role:id=>roles.get(owner,id),humanActor:async()=>human,service:async()=>employeeKnowledgePort,changed:()=>{changes++}})
 registerLibraryTools(ctx,{owner,businessAuthorization:{owner,conversation,readTaskPolicy,isRoleConversation:async()=>boundRole!==null,isTaskConversation:async()=>false,binding:async()=>undefined,context:async sessionId=>({sessionId,scopeId:'SOC',roleId:null,version:1,locked:true}),scopes:async()=>[{scope:'SOC',title:'安全运营'}]},services:async()=>({resources,knowledge,knowledgeTree:new KnowledgeTreeService(pool,'default',identity),knowledgeResources:new KnowledgeResourceService(pool,knowledge,resources)})})
 registerTaskToolGuard(ctx,readTaskPolicy)
 const call=(suffix:string,args:Record<string,unknown>,id=randomUUID())=>ctx.tools.execute({agent,name:'teloa_employee_knowledge_'+suffix,arguments:args,callId:ToolCallId(id),signal:AbortSignal.timeout(15_000)})
 const value=(result:Awaited<ReturnType<typeof call>>)=>{const text=result.content.filter(item=>item.type==='text').map(item=>item.text).join('\n');assert.equal(result.isError,false,text);return JSON.parse(text).result}
 const initial=value(await call('list',{roleId:role.id}))[0];assert.equal(initial.editing,'fork-on-write')
 const current=value(await call('read',{roleId:role.id,resourceId:origin.id}));assert.equal(current.markdown,source.version.markdown)
 await retrieval.enroll(human,{sourceIds:[origin.sourceId]})
 const embedder={profileHash,embed:async(_kind:'query'|'passage',texts:string[])=>texts.map(()=>new Float32Array(1024).fill(1/32))}
 await retrieval.buildPending(human,embedder,AbortSignal.timeout(15_000))
 const edit={roleId:role.id,resourceId:origin.id,expectedBodyVersion:current.bodyVersion,expectedContentHash:current.contentHash,markdown:'# 员工规则\n\n仅此员工的修订。'},callId=randomUUID(),revision=value(await call('edit',edit,callId)),head=revision.document
 assert.equal(revision.forked,true);assert.notEqual(head.resource.id,origin.id);assert.equal(head.indexState,'pending');assert.equal(changes,1)
 assert.deepEqual(value(await call('edit',edit,callId)),revision)
 assert.equal(value(await call('status',{requestId:revision.requestId})).requestId,revision.requestId)
 assert.equal((await call('edit',{...edit,markdown:'旧版本误覆盖'})).isError,true)
 assert.equal((await roles.get(owner,role.id))!.version,role.version)
 assert.equal((await employeeKnowledge.read(human,{roleId:other.id,resourceId:origin.id})).markdown,source.version.markdown)
 const authorization=await roleRetrievalAuthorization(agent.session.id,{owner,requestedRoleId:async()=>role.id,role:id=>roles.get(owner,id),resolveKnowledge:role=>resolveEmployeeKnowledgeReferences(pool,owner,role.id,role.knowledge)})
 assert.deepEqual(authorization!.knowledgeIds,[head.resource.id])
 const pending=await retrieval.search(authorization!.actor,authorization!.targetScopes,{query:'规则'},embedder,AbortSignal.timeout(15_000),authorization!.knowledgeIds)
 assert.equal(pending.results.length,0);assert.equal(pending.coverage.pending.length,1)
 await retrieval.buildPending(human,embedder,AbortSignal.timeout(15_000))
 const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'核查',goal:'按当前手册核查',scope:'SOC'},assignee:{roleId:role.id,expectedVersion:role.version}}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,sessionId,ownerId:owner,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:1,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect),run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:1,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1},undefined,async(_target,role,db)=>await resources.executionKnowledgeInTransaction(db,{...human,kind:'agent'},['SOC'],role.knowledge))
 assert.equal(run.knowledge[0]!.id,head.resource.id);assert.equal(run.knowledge[0]!.sourceVersion,head.contentHash)
 const restored=value(await call('restore',{roleId:role.id,resourceId:origin.id,expectedBodyVersion:head.bodyVersion,expectedContentHash:head.contentHash,restoreVersion:1})).document
 assert.equal(restored.markdown,source.version.markdown);assert.equal(value(await call('versions',{roleId:role.id,resourceId:origin.id})).length,3)
 const claim=await runs.claim(owner,{runId:run.id});assert.deepEqual(claim.target!.knowledgeIds,[head.resource.id]);assert.equal(claim.run.inputText,run.inputText)
 const frozen=await retrieval.search(authorization!.actor,['SOC'],{query:'员工'},embedder,AbortSignal.timeout(15_000),claim.target!.knowledgeIds)
 assert.deepEqual(frozen.coverage.searched.map(row=>row.resourceId),[head.resource.id])
 const all=(await retrieval.status(human,profileHash)).items.map(row=>row.resourceId);assert.ok(all.includes(origin.id));assert.ok(all.includes(restored.resource.id));assert.ok(!all.includes(head.resource.id))
 policy={allowedTools:['teloa_knowledge_search','teloa_employee_knowledge_edit']};assert.equal((await call('edit',{...edit,expectedBodyVersion:restored.bodyVersion,expectedContentHash:restored.contentHash})).isError,true)
 policy=null;boundRole=role.id;assert.equal((await call('list',{roleId:other.id})).isError,true)
 assert.equal(value(await call('read',{roleId:role.id,resourceId:origin.id})).markdown,source.version.markdown)
 assert.equal((await call('edit',{...edit,expectedBodyVersion:restored.bodyVersion,expectedContentHash:restored.contentHash})).isError,true)
 assert.equal((await call('restore',{roleId:role.id,resourceId:origin.id,expectedBodyVersion:restored.bodyVersion,expectedContentHash:restored.contentHash,restoreVersion:1})).isError,true)
 assert.equal((await employeeKnowledge.versions(human,{roleId:role.id,resourceId:origin.id})).length,3)
 assert.equal((await call('list',{roleId:role.id,ownerId:'arbitrary'})).isError,true)
 await resources.withdraw(human,{resourceId:restored.resource.id,expectedVersion:restored.resource.version})
 await assert.rejects(runs.executionScope(owner,{runId:run.id}),{code:'teloa/resource-withdrawn'})
 const revoked=await retrieval.search(authorization!.actor,['SOC'],{query:'员工'},embedder,AbortSignal.timeout(15_000),[head.resource.id]);assert.equal(revoked.results.length,0)
 // 未提交知识沿同一正式工具链修订、历史恢复，不需要先造工作资料。
 const standalone=await knowledge.createPaste(human,{requestId:randomUUID(),title:'独立笔记',category:'reference',topics:[],scopeIds:['SOC'],markdown:'初稿'})
 assert.equal((await ctx.tools.execute({agent,name:'teloa_library_revise_standalone',arguments:{knowledgeId:standalone.item.id,expectedKnowledgeVersion:1,markdown:'员工不能改知识配置'},callId:ToolCallId(randomUUID()),signal:AbortSignal.timeout(15_000)})).isError,true)
 boundRole=null // 回到所选业务的本人平台会话，才能维护知识定义。
 const libraryCall=async(name:string,args:Record<string,unknown>)=>{const result=await ctx.tools.execute({agent,name:'teloa_library_'+name,arguments:args,callId:ToolCallId(randomUUID()),signal:AbortSignal.timeout(15_000)});const text=result.content.filter(item=>item.type==='text').map(item=>item.text).join('\n');assert.equal(result.isError,false,text);return JSON.parse(text)}
 const revised=await libraryCall('revise_standalone',{knowledgeId:standalone.item.id,expectedKnowledgeVersion:1,markdown:'修改稿'})
 assert.equal(revised.knowledge.item.currentVersion,2)
 const recovered=await libraryCall('restore_standalone',{knowledgeId:standalone.item.id,expectedKnowledgeVersion:2,restoreVersion:1});assert.equal(recovered.knowledge.item.currentVersion,3)
 // 员工/任务的旧正文读取仍仅接受真实 Run 固定能力；管理会话有独立的历史入口。
 const otherBefore=await employeeKnowledge.read(human,{roleId:other.id,resourceId:origin.id}),otherEdit=await employeeKnowledge.revise(human,{requestId:randomUUID(),roleId:other.id,resourceId:origin.id,expectedBodyVersion:otherBefore.bodyVersion,expectedContentHash:otherBefore.contentHash,markdown:'# 另一员工固定快照'})
 const fixedTask=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'保留原快照',goal:'核对原资料',scope:'SOC'},assignee:{roleId:other.id,expectedVersion:other.version}}),fixedSession=randomUUID(),fixedConversation=randomUUID(),fixedInspect=async()=>({id:fixedConversation,sessionId:fixedSession,ownerId:owner,status:'ready'})
 await new ObjectConversationService(pool,fixedInspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:fixedTask.id,expectedObjectVersion:1,sessionId:fixedSession,expectedLinkVersion:0,action:'link'})
 const fixedRuns=new TaskRunService(pool,identity,fixedInspect),fixedRun=await fixedRuns.prepare(owner,{requestId:randomUUID(),taskId:fixedTask.id,expectedTaskVersion:1,roleId:other.id,expectedRoleVersion:other.version,sessionId:fixedSession,expectedLinkVersion:1},undefined,async(_target,role,db)=>resources.executionKnowledgeInTransaction(db,{...human,kind:'agent'},['SOC'],role.knowledge))
 await fixedRuns.claim(owner,{runId:fixedRun.id})
 await retrieval.buildPending(human,embedder,AbortSignal.timeout(15_000))
 const resetDb=await pool.connect();try{await resetDb.query('begin');const scope={originResourceIds:[origin.id]},plan=await previewEmployeeKnowledgeImportResetInTransaction(resetDb,owner,scope);await confirmEmployeeKnowledgeImportResetInTransaction(resetDb,owner,{...scope,expectedDigest:plan.digest,resetId:randomUUID(),now:identity.now()});await resetDb.query('commit')}catch(error){await resetDb.query('rollback');throw error}finally{resetDb.release()}
 const historyTarget={roleId:other.id,resourceId:origin.id},history=value(await call('history',{...historyTarget,limit:1}))
 assert.equal(history.versions[0].archiveId,otherEdit.document.knowledgeId);assert.equal(history.versions[0].version,2);assert.ok(history.nextCursor)
 assert.equal(value(await call('history',{...historyTarget,cursor:history.nextCursor})).versions[0].version,1)
 const archivedInput={...historyTarget,archiveId:otherEdit.document.knowledgeId!,version:2}
 assert.equal(value(await call('read_archive',archivedInput)).document.markdown,otherEdit.document.markdown)
 boundRole=other.id
 for(const [suffix,args] of [['history',historyTarget],['read_archive',archivedInput]] as const)assert.equal((await call(suffix,args)).isError,true)
 boundRole=null;policy={allowedTools:['teloa_employee_knowledge_history','teloa_employee_knowledge_read_archive']}
 assert.equal((await call('history',historyTarget)).isError,true);assert.equal((await call('read_archive',archivedInput)).isError,true);policy=null
 const imported=value(await call('read',historyTarget)),archiveRestore={...historyTarget,archiveId:archivedInput.archiveId,restoreVersion:2,expectedBodyVersion:imported.bodyVersion,expectedContentHash:imported.contentHash},archiveRestoreId=randomUUID(),archiveRestored=value(await call('restore',archiveRestore,archiveRestoreId))
 assert.equal(archiveRestored.document.markdown,otherEdit.document.markdown);assert.equal(archiveRestored.document.bodyVersion,2);assert.notEqual(archiveRestored.document.knowledgeId,otherEdit.document.knowledgeId)
 assert.deepEqual(value(await call('restore',archiveRestore,archiveRestoreId)),archiveRestored)
 assert.equal((await roles.get(owner,other.id))!.version,other.version)
 const agentActor={...human,kind:'agent' as const},archiveId=otherEdit.document.resource.id,fixedScope=await fixedRuns.executionScope(owner,{runId:fixedRun.id})
 assert.ok(fixedScope.fixedKnowledgeRead)
 await assert.rejects(resources.executionKnowledge(agentActor,['SOC'],[archiveId]),{code:'teloa/not-found'})
 await assert.rejects(resources.executionKnowledge(agentActor,['SOC'],[archiveId],undefined,{runId:fixedRun.id} as never),{code:'teloa/not-found'})
 assert.deepEqual(await resources.executionKnowledge(agentActor,['SOC'],[archiveId],undefined,fixedScope.fixedKnowledgeRead),fixedRun.knowledge)
 const {agent:runAgent}=await ctx.agents.create({sessionId:SessionId(fixedSession),agentOptions:{provider:'test',model:'test'}})
 const retrievalHost=registerLocalRetrieval(ctx,{owner,recordFixedInput:(sessionId,contents,signal)=>resources.recordModelInput(agentActor,['SOC'],sessionId,contents,fixedScope.fixedKnowledgeRead,signal),conversation:async sessionId=>({...await conversation(sessionId),scopeIds:['SOC']}),readTaskPolicy,requestedRoleId:async()=>null,role:async()=>other,
  fixedTaskKnowledge:async sessionId=>{assert.equal(sessionId,fixedSession);return fixedRun.knowledge},taskAuthorization:async sessionId=>{assert.equal(sessionId,fixedSession);return {actor:agentActor,targetScopes:['SOC'],...(fixedScope.knowledgeIds===undefined?{}:{knowledgeIds:fixedScope.knowledgeIds}),...(fixedScope.fixedKnowledgeRead===undefined?{}:{fixedKnowledgeRead:fixedScope.fixedKnowledgeRead})}},humanActor:async()=>human,retrieval:async()=>retrieval,
  embedding:()=>({snapshot:()=>({providers:[{id:embeddingProviderId,location:'host-local',catalogId:'teloa.model.qwen3-embedding-0-6b',catalogVersion:'1.0.0',profileHash,variant:'fp32',totalMemoryBytes:16*1024**3,memoryRisk:false,preparation:{phase:'ready'}}]}),prepare:()=>{throw Error('不得准备或下载')},cancelPreparation:async()=>{},embed:async(_id,input)=>({profileHash,vectors:await embedder.embed(input.kind,input.texts)})}),admit:work=>work(),log:()=>{}})
 t.after(()=>retrievalHost.dispose())
 policy={allowedTools:['teloa_knowledge_search']}
 const searched=await ctx.tools.execute({agent:runAgent,name:'teloa_knowledge_search',arguments:{query:'固定快照'},callId:ToolCallId(randomUUID()),signal:AbortSignal.timeout(15_000)})
 assert.equal(searched.isError,false,JSON.stringify(searched));const searchResult=JSON.parse(searched.content.filter(row=>row.type==='text').map(row=>row.text).join('\n'));assert.deepEqual(searchResult.coverage.searched.map((row:{resourceId:string})=>row.resourceId),[archiveId]);assert.match(searchResult.results[0].excerpt,/另一员工固定快照/)
 policy=null

 await assert.rejects(resources.executionKnowledge(agentActor,['SOC'],[head.resource.id],undefined,fixedScope.fixedKnowledgeRead),{code:'teloa/not-found'})
 await assert.rejects(employeeKnowledge.status(human,{requestId:otherEdit.requestId}),{code:'teloa/not-found'})
 await assert.rejects(employeeKnowledge.revise(human,{requestId:otherEdit.requestId,roleId:other.id,resourceId:origin.id,expectedBodyVersion:otherBefore.bodyVersion,expectedContentHash:otherBefore.contentHash,markdown:'# 另一员工固定快照'}),{code:'teloa/not-found'})
 const retired=await pool.connect();try{await retired.query('begin');await retireEmployeeKnowledgeImportDocumentsInTransaction(retired,owner,{previousLoadId:randomUUID(),loadId:randomUUID(),resources:[{resourceId:origin.id,localId:'guide'}],now:identity.now()});await retired.query('commit')}finally{retired.release()}
 assert.deepEqual((await roleRetrievalAuthorization(fixedSession,{owner,requestedRoleId:async()=>other.id,role:id=>roles.get(owner,id),resolveKnowledge:role=>resolveEmployeeKnowledgeReferences(pool,owner,role.id,role.knowledge)}))!.knowledgeIds,[])
 assert.deepEqual(await employeeKnowledge.list(human,{roleId:other.id,requireReady:true}),[])
 assert.ok(!(await resources.list(human)).resources.some(row=>row.id===archiveRestored.document.resource.id))
 assert.equal((await call('history',historyTarget)).isError,true)
 const globalAfterRemoval=await retrieval.search(agentActor,['SOC'],{query:'原手册'},embedder,AbortSignal.timeout(15_000));assert.deepEqual(globalAfterRemoval.coverage.searched,[]);assert.deepEqual(globalAfterRemoval.coverage.pending,[])
 const retainedScope=await fixedRuns.executionScope(owner,{runId:fixedRun.id});assert.deepEqual(await resources.executionKnowledge(agentActor,['SOC'],[archiveId],undefined,retainedScope.fixedKnowledgeRead),fixedRun.knowledge)
 const futureTask=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'移除后的新任务',goal:'只看有效资料',scope:'SOC'},assignee:{roleId:other.id,expectedVersion:other.version}}),futureSession=randomUUID(),futureConversation=randomUUID(),futureInspect=async()=>({id:futureConversation,sessionId:futureSession,ownerId:owner,status:'ready'})
 await new ObjectConversationService(pool,futureInspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:futureTask.id,expectedObjectVersion:1,sessionId:futureSession,expectedLinkVersion:0,action:'link'})
 const futureRuns=new TaskRunService(pool,identity,futureInspect),futureRun=await futureRuns.prepare(owner,{requestId:randomUUID(),taskId:futureTask.id,expectedTaskVersion:1,roleId:other.id,expectedRoleVersion:other.version,sessionId:futureSession,expectedLinkVersion:1},undefined,async(_target,effective)=>{assert.deepEqual(effective.knowledge,[]);return []})
 assert.deepEqual(futureRun.knowledge,[]);assert.deepEqual((await roles.get(owner,other.id))!.knowledge,[origin.id])
 const futureClaim=await futureRuns.claim(owner,{runId:futureRun.id});assert.deepEqual(futureClaim.target!.knowledgeIds,[]);assert.deepEqual((await futureRuns.executionScope(owner,{runId:futureRun.id})).knowledgeIds,[])
 // 真实DB的移除标记只收窄对应公共读取参数，保留其余精确参数及原已授权检索。
 const removedPublic=randomUUID(),keptPublic=randomUUID(),publicHash='c'.repeat(64),keptHash='d'.repeat(64)
 for(const [id,sourceId,sourceVersion] of [[removedPublic,'workbench',publicHash],[keptPublic,'capabilities',keptHash]])await pool.query("insert into teloa_resources values($1,$2,1,'active',$3,$4,$4)",[id,owner,JSON.stringify({title:sourceId,sourceId,sourceVersion,scopeIds:['SOC']}),identity.now()])
 const publicRole=await roles.create(owner,{requestId:randomUUID(),fields:{name:'公共资料岗',kind:'employee',scopes:['SOC'],duty:'核查',dataScope:'只读',executionScope:'分析',skills:[],knowledge:[removedPublic,keptPublic],responsibility:{triggers:[],autonomousActions:[],confirmationPoints:[],escalationRules:[],deliveryChecks:[]}}})
 const retirePublic=async(ids:string[])=>{const db=await pool.connect();try{await db.query('begin');await retireEmployeeKnowledgeImportDocumentsInTransaction(db,owner,{previousLoadId:randomUUID(),loadId:randomUUID(),resources:ids.map((resourceId,index)=>({resourceId,localId:'public-'+index})),now:identity.now()});await db.query('commit')}finally{db.release()}}
 await retirePublic([removedPublic])
 const savedRules=[{name:referenceReadTool,allowed:[{id:'workbench',version:publicHash},{id:'capabilities',version:keptHash}]},...mcpResourceListTools.map(name=>({name,allowed:[{server:referenceServerName}]})),{name:'teloa_knowledge_search',anyArguments:true as const,allowed:[]}],keptContent={id:keptPublic,version:1,title:'剩余资料',sourceId:'capabilities',sourceVersion:keptHash,scopeIds:['SOC'],text:'保留的正文'}
 const narrowed=await narrowEmployeeReferenceRules(pool,owner,publicRole.id,publicRole.knowledge,savedRules,[keptContent]);assert.deepEqual(narrowed.find(rule=>rule.name===referenceReadTool)!.allowed,[{id:'capabilities',version:keptHash}]);validateReferenceToolRules(narrowed,taskRunToolRules(referenceToolRules([keptContent])));assert.equal(savedRules[0]!.allowed.length,2)
 await retirePublic([keptPublic]);assert.deepEqual(await narrowEmployeeReferenceRules(pool,owner,publicRole.id,publicRole.knowledge,savedRules,[]),[{name:'teloa_knowledge_search',anyArguments:true,allowed:[]}])

 // 从未编辑的包原版本沿同一原生工具链进入历史，恢复时不能切回旧授权或配置基线。
 policy=null;boundRole=null
 const addKnowledge=async(markdown:string)=>{const body=await knowledge.createPaste(human,{requestId:randomUUID(),title:'包原版本',category:'reference',topics:[],scopeIds:['SOC'],markdown}),draft=await resources.create(human,{requestId:randomUUID(),title:body.item.title,sourceId:'knowledge_'+body.item.id,sourceVersion:body.version.contentHash,scopeIds:['SOC']});return resources.apply(human,{draftId:draft.id,expectedVersion:draft.version})}
 const originalPackage=await addKnowledge('第一版包正文'),nextPackage=await addKnowledge('新版包正文')
 const baselineRole=await roles.create(owner,{requestId:randomUUID(),fields:{name:'包基线员工',kind:'employee',scopes:['SOC'],duty:'核查',dataScope:'只读',executionScope:'分析',skills:[],knowledge:[originalPackage.id],responsibility:{triggers:[],autonomousActions:[],confirmationPoints:[],escalationRules:[],deliveryChecks:[]}}})
 const baselineDb=await pool.connect();try{await baselineDb.query('begin');await replaceEmployeeKnowledgeImportBaselineInTransaction(baselineDb,owner,{previousResourceId:originalPackage.id,resourceId:nextPackage.id,now:identity.now()},async(db,id)=>(await resources.readFixedInTransaction(db,human,id)).text);await baselineDb.query('commit')}catch(error){await baselineDb.query('rollback');throw error}finally{baselineDb.release()}
 const baselineTarget={roleId:baselineRole.id,resourceId:originalPackage.id},originalHistory=value(await call('history',baselineTarget))
 assert.equal(originalHistory.versions.length,1);assert.equal(originalHistory.versions[0].archiveKind,'package-baseline')
 const originalInput={...baselineTarget,archiveKind:'package-baseline',archiveId:originalPackage.id,version:1}
 assert.equal(value(await call('read_archive',originalInput)).document.markdown,'第一版包正文')
 const baselineRestore={...baselineTarget,archiveKind:'package-baseline',archiveId:originalPackage.id,restoreVersion:1,expectedBodyVersion:1,expectedContentHash:nextPackage.sourceVersion},baselineCallId=randomUUID()
 const baselineRestored=value(await call('restore',baselineRestore,baselineCallId))
 assert.equal(baselineRestored.document.markdown,'第一版包正文');assert.equal(baselineRestored.document.bodyVersion,2);assert.equal(baselineRestored.document.origin.sourceVersion,nextPackage.sourceVersion)
 assert.deepEqual(value(await call('restore',baselineRestore,baselineCallId)),baselineRestored)
 assert.equal((await roles.get(owner,baselineRole.id))!.version,baselineRole.version)
 boundRole=baselineRole.id
 assert.equal((await call('read_archive',originalInput)).isError,true);assert.equal((await call('restore',baselineRestore)).isError,true)
 boundRole=null;policy={allowedTools:['teloa_employee_knowledge_read_archive','teloa_employee_knowledge_restore']}
 assert.equal((await call('read_archive',originalInput)).isError,true);assert.equal((await call('restore',baselineRestore)).isError,true)

 // 可选性来自真实包关系。员工工具和检索都跳过撤回项，管理入口仍保留原绑定供修复。
 policy=null;boundRole=null
 await initializeMarketContents(pool);await initializeIndustryLoads(pool);await initializeIndustryKnowledge(pool);await initializeIndustryRoles(pool)
 const market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),manifest={format:'teloa.business-package/v2',id:'optional-guides',title:'可选指南',version:'1.0.0',domain:'SOC',description:'资料边界',resources:[{id:'employee',kind:'role',title:'指南员工',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},{id:'guide',kind:'knowledge',title:'指南',version:'1.0.0',required:false,source:{kind:'local',path:'guide.md'}}],relations:[{kind:'role-knowledge',from:'employee',to:'guide'}],entrypoints:[]}
 const file=(path:string,text:string)=>({path,bytes:new TextEncoder().encode(text)}),content=(await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'可选指南'},manifestPath:'teloa.json',files:[file('teloa.json',JSON.stringify(manifest)),file('role.json',JSON.stringify({format:'teloa.role/v1',name:'指南员工',kind:'employee',duty:'核对资料',dataScope:'已绑定资料',executionScope:'仅分析',responsibility:{triggers:[],autonomousActions:[],confirmationPoints:[],escalationRules:[],deliveryChecks:[]}})),file('guide.md','# 可选指南')],references:[]})).content
 const load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'new',spaceId:randomUUID(),name:'可选指南'}}),catalog=new IndustryReferenceCatalog(pool,market,loads),packageResources=new ResourceService(pool,catalog,identity),packageKnowledge=new IndustryKnowledgeService(pool,identity,loads,catalog,packageResources)
 const guide=await packageKnowledge.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(row=>row.localId==='guide')!.instanceId})
 const employee=(await new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),packageKnowledge,roles).instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(row=>row.localId==='employee')!.instanceId})).role!
 employeeKnowledgePort=new EmployeeKnowledgeService(pool,knowledge,packageResources,identity);boundRole=employee.id
 assert.deepEqual(value(await call('list',{roleId:employee.id})).map((row:{resource:{id:string}})=>row.resource.id),[guide.resource!.id])
 await packageResources.withdraw(human,{resourceId:guide.resource!.id,expectedVersion:1})
 assert.deepEqual(value(await call('list',{roleId:employee.id})),[])
 const optionalAuthorization=await roleRetrievalAuthorization(agent.session.id,{owner,requestedRoleId:async()=>employee.id,role:id=>roles.get(owner,id),resolveKnowledge:async current=>(await resolveRuntimeEmployeeKnowledge(pool,owner,current)).ids})
 assert.deepEqual(optionalAuthorization?.knowledgeIds,[])
 assert.equal((await call('list',{roleId:employee.id,requireReady:false})).isError,true)
 boundRole=null;assert.equal((await call('list',{roleId:employee.id})).isError,true)
 assert.deepEqual((await roles.get(owner,employee.id))!.knowledge,[guide.resource!.id])
})
