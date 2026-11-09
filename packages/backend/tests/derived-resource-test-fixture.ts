import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {setupRoleWork,identity} from './role-work-test-fixture.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog} from '../src/capabilities/markdown-knowledge-catalog.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {EmployeeKnowledgeService} from '../src/capabilities/employee-knowledge.ts'
import {RoleService} from '../src/work/roles.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {WorkLineageService} from '../src/work/work-lineage.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {ProjectRuntimeService,type ProjectRuntimeActor} from '../src/work/project-runtime.ts'
import {registerProjectArtifactAccess} from '../src/work/project-artifact-access.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactAvailabilityService} from '../src/work/artifact-availability.ts'
import {RoleMemoryService} from '../src/work/role-memory.ts'
import {readTaskRunReference,taskReferenceReadTool} from '../src/work/task-run-reference.ts'

export async function setupDerivedResourceTest(){
 const environment=await setupRoleWork()
 try{
  await initializeTeloaDatabase(environment.pool)
  const root=await mkdtemp(join(tmpdir(),'teloa-derived-knowledge-'))
  return {pool:environment.pool,root,close:async()=>{await environment.close();await rm(root,{recursive:true,force:true})}}
 }catch(error){await environment.close();throw error}
}
export async function derivedResourceFixture(environment:Awaited<ReturnType<typeof setupDerivedResourceTest>>,t:{after:(cb:()=>unknown)=>void},options:{extraKnowledge?:boolean;allowedTools?:string[]}={}){
 const {pool,root}=environment,owner=randomUUID(),human={ownerId:owner,kind:'human' as const,scopeIds:['general']}
 const knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),resources=new ResourceService(pool,new MarkdownKnowledgeCatalog(knowledge),identity)
 const pasted=await knowledge.createPaste(human,{requestId:randomUUID(),title:'固定知识',markdown:'# 原始规则\n退款窗口为 30 天。',category:'sop',topics:[],scopeIds:['general']})
 const draft=await resources.create(human,{requestId:randomUUID(),title:pasted.item.title,sourceId:'knowledge_'+pasted.item.id,sourceVersion:pasted.version.contentHash,scopeIds:['general']})
 const original=await resources.apply(human,{draftId:draft.id,expectedVersion:draft.version})
 let extra:typeof original|undefined
 if(options.extraKnowledge){
  const document=await knowledge.createPaste(human,{requestId:randomUUID(),title:'值班时间',markdown:'# 值班时间\n周二上午值班。',category:'sop',topics:[],scopeIds:['general']})
  const draft=await resources.create(human,{requestId:randomUUID(),title:document.item.title,sourceId:'knowledge_'+document.item.id,sourceVersion:document.version.contentHash,scopeIds:['general']})
  extra=await resources.apply(human,{draftId:draft.id,expectedVersion:draft.version})
 }
 const roles=new RoleService(pool,identity),role=await roles.create(owner,{requestId:randomUUID(),fields:{name:'资料核验员工',kind:'employee',scopes:['general'],duty:'核对版本',dataScope:'已绑定资料',executionScope:'只读',skills:[],knowledge:[original.id,...extra?[extra.id]:[]],responsibility:testRoleResponsibility}})
 await pool.query("update teloa_roles set state='active' where owner_id=$1 and id=$2",[owner,role.id])
 const employee=new EmployeeKnowledgeService(pool,knowledge,resources,identity),copy=await employee.revise(human,{requestId:randomUUID(),roleId:role.id,resourceId:original.id,expectedBodyVersion:1,expectedContentHash:original.sourceVersion,markdown:'# 员工规则\n退款窗口为 7 天。'})
 const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'按固定规则核对',goal:'总结证据',scope:'general'},assignee:{roleId:role.id,expectedVersion:role.version}})
 const db=await pool.connect();try{await db.query('begin');await new WorkLineageService(pool,identity).bindTask(db,owner,{taskId:task.id,source:{kind:'owner-task',taskId:task.id}});await db.query('commit')}finally{db.release()}
 const sessionId='knowledge-'+randomUUID(),inspect=async(actor:string,id:string)=>({id:'conversation-'+id,ownerId:actor,sessionId:id,status:'ready'})
 const link=await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:1,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[taskReferenceReadTool,...options.allowedTools??[]],argumentRules:[{name:taskReferenceReadTool,allowed:[{id:copy.document.resource.sourceId,version:copy.document.contentHash}]},...(options.allowedTools??[]).map(name=>({name,anyArguments:true as const,allowed:[]}))]})
 const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:1,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:link.version},undefined,async(target,current,db)=>resources.executionKnowledgeInTransaction(db,{ownerId:owner,kind:'agent',scopeIds:current.scopes},[target.scope],current.knowledge,undefined,target.fixedKnowledgeRead),undefined,async()=> 'fixture')
 assert.equal((await runs.claim(owner,{runId:run.id})).dispatch,true)
 await runs.record(owner,{runId:run.id,sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'active',turn:0,messageSeq:1}})
 const actors=new Map<string,ProjectRuntimeActor>([[sessionId,{sessionId,title:'原固定工作',scope:'general',kind:'task',taskId:task.id,roleId:role.id,roleKind:'employee',roleVersion:role.version,submitted:true,running:true}]])
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async(actor,id)=>{assert.equal(actor,owner);const value=actors.get(id);assert.ok(value);return value}})
 t.after(()=>runtime.dispose());t.after(registerProjectArtifactAccess(owner,runtime,resources,async(db,actor)=>{
  if(actor.sessionId!==sessionId)return undefined
  const target=await runs.executionScopeInTransaction(db,owner,{runId:run.id})
  return {scope:target.scope,ids:target.knowledgeIds??[],...(target.fixedKnowledgeRead?{fixedKnowledgeRead:target.fixedKnowledgeRead}:{})}
 }))
 const session=(employee=true,scope='general')=>{const id='consume-'+randomUUID();actors.set(id,{sessionId:id,title:'后续工作',scope,kind:employee?'employee':'ordinary',submitted:true,running:false,...(employee?{roleId:role.id,roleKind:'employee' as const,roleVersion:role.version}:{})});return id}
 const readReference=(id:string,args:unknown,signal:AbortSignal)=>readTaskRunReference({pool,runs,read:(db,fixed,target,refs)=>resources.readRunKnowledgeInTransaction(db,{ownerId:owner,kind:'agent',scopeIds:[target.scope]},target.scope,fixed.knowledge.filter(item=>refs.some(ref=>ref.id===item.id&&ref.version===item.version)),target.fixedKnowledgeRead)},owner,id,args,signal)
 const read=()=>readReference(sessionId,{id:copy.document.resource.sourceId,version:copy.document.contentHash},new AbortController().signal)
 const availability=new ArtifactAvailabilityService(pool,identity.now),artifacts=new ArtifactService(pool,identity,async(_actor,source)=>({source,sessionIds:source.kind==='session'?[source.id]:[]})),memories=new RoleMemoryService(pool,identity)
 const save=async(id=sessionId,title='普通总结')=>artifacts.create(owner,{requestId:randomUUID(),source:{kind:'session',id,scope:'general',version:randomUUID(),title},content:{title,sections:[{id:'body',title:'结论',text:'按员工规则核对退款'}],snapshotIds:[],note:'普通保存'}})
 const propose=async()=>{const candidate=await memories.createForRun({ownerId:owner,kind:'agent',roleId:role.id},{requestId:randomUUID(),roleId:role.id,expectedRoleVersion:role.version,title:'固定知识经验',markdown:'先核对订单与退款窗口。',source:{kind:'run',id:run.id,version:1},visibility:{kind:'role',scopeIds:['general']}},{runId:run.id,sessionId});return memories.confirm(human,{requestId:randomUUID(),memoryId:candidate.id,expectedStateVersion:candidate.stateVersion})}
 const consume=async(id:string,artifactId?:string,memory?:Awaited<ReturnType<typeof propose>>)=>{const lease=await availability.admitInput(owner,{sessionId:id,references:artifactId?[{artifactId,version:1}]:[],...(memory?{memoryReferences:[{memoryId:memory.id,version:memory.content.version,contentHash:memory.content.contentHash}]}:{})});await lease.release()}
 return {pool,owner,human,knowledge,resources,original,extra,role,employee,copy,run,runs,sessionId,session,read,readReference,save,memories,propose,consume,artifacts,availability,runtime}
}
