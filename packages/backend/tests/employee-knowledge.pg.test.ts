import {useLocalContainerRuntime} from './testcontainers-env.ts'
import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {mkdtemp,rm,readdir,readFile,writeFile} from 'node:fs/promises'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {initializeResources} from '../src/capabilities/schema.ts'
import {initializeRoles} from '../src/work/roles.ts'
import {MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog} from '../src/capabilities/markdown-knowledge-catalog.ts'
import {ResourceService,assertRoleKnowledgeReferences,type ResourceActor,type ResourceSourceCatalog} from '../src/capabilities/resources.ts'
import {EmployeeKnowledgeService,resolveEmployeeKnowledgeReferences,employeeKnowledgeReferenceOrigins,removedEmployeeKnowledgeReferences,previewEmployeeKnowledgeImportResetInTransaction,confirmEmployeeKnowledgeImportResetInTransaction,replaceEmployeeKnowledgeImportBaselineInTransaction,stageEmployeeKnowledgeImportBaselinesInTransaction,cancelEmployeeKnowledgeImportBaselinesInTransaction,retireEmployeeKnowledgeImportDocumentsInTransaction} from '../src/capabilities/employee-knowledge.ts'
import {WorkError,isEmployeeKnowledgeContent,isEmployeeKnowledgeRevision} from '@teloa/contract'
import {createFixedRunKnowledgeRead,type FixedRunKnowledgeRead} from '../src/capabilities/fixed-run-knowledge-read.ts'
import {TeamConfigurationRevisionService,beginTeamConfigurationChange,finishTeamConfigurationChange} from '../src/work/team-configuration-revisions.ts'
import {teamConfigurationHash,readTeamConfigurationCompositionInTransaction} from '../src/work/team-configuration-composition.ts'
import {lockBusinessConfiguration} from '../src/work/business-configuration-lock.ts'
import {createTeamConfigurationHandler} from '../../harness-dsh/src/team-configuration.ts'
import {createTeamConfigurationApi} from '../../client/ui-workbench/src/client/team-configuration-api.ts'
import type {TeamConfigurationRevision,TeamConfigurationComposition} from '@teloa/contract'

let container:StartedPostgreSqlContainer,pool:Pool,root:string
const identity={id:randomUUID,now:()=>new Date().toISOString()}
before(async()=>{
 useLocalContainerRuntime()
 container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeResources(pool);await initializeRoles(pool);root=await mkdtemp(join(tmpdir(),'teloa-employee-knowledge-'))
},{timeout:180_000})
after(async()=>{await pool?.end();await stopTestContainer(container);if(root)await rm(root,{recursive:true,force:true})})

async function fixture(){
 const actor:ResourceActor={ownerId:randomUUID(),kind:'human',scopeIds:['general']},knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),markdown=new MarkdownKnowledgeCatalog(knowledge)
 const body='# 市场原知识\n退款期限为 30 天。\n',sourceId='fixture_'+randomUUID(),sourceVersion=createHash('sha256').update(body).digest('hex')
 const source={id:sourceId,title:'退款规则',source:'fixture:market',version:sourceVersion,bytes:Buffer.byteLength(body)}
 const fixedSources=new Map([[sourceId,{...source,text:body}]])
 const sources:ResourceSourceCatalog={list:async context=>({schema:'teloa.reference-list/v1',references:[...fixedSources.values(),...(await markdown.list(context)).references]}),read:async(id,version,context)=>{if(id.startsWith('knowledge_'))return markdown.read(id,version,context);const fixed=fixedSources.get(id);if(!fixed||fixed.version!==version)throw new WorkError('teloa/source-unavailable','合成来源不存在');return {schema:'teloa.reference/v1',...fixed}}}
 const resources=new ResourceService(pool,sources,identity),service=new EmployeeKnowledgeService(pool,knowledge,resources,identity)
 const draft=await resources.create(actor,{requestId:randomUUID(),title:source.title,sourceId,sourceVersion,scopeIds:['general']}),resource=await resources.apply(actor,{draftId:draft.id,expectedVersion:draft.version})
 const createRole=async()=>{const id=randomUUID(),fields={name:'退款客服',kind:'employee',scopes:['general'],duty:'核对退款',dataScope:'已授权知识',executionScope:'代拟',skills:[],knowledge:[resource.id]},now=new Date();await pool.query("insert into teloa_roles values($1,$2,$3,$4,$4,1,'active',$5,$5)",[id,actor.ownerId,randomUUID(),JSON.stringify(fields),now]);return id}
 const roleId=await createRole(),otherRoleId=await createRole()
 const createResource=async(text:string,prefix='fixture_')=>{const id=prefix+randomUUID(),version=createHash('sha256').update(text).digest('hex'),source={id,title:'新包退款规则',source:'fixture:import',version,bytes:Buffer.byteLength(text),text};fixedSources.set(id,source);const draft=await resources.create(actor,{requestId:randomUUID(),title:source.title,sourceId:id,sourceVersion:version,scopeIds:['general']});return resources.apply(actor,{draftId:draft.id,expectedVersion:draft.version})}
 return {actor,knowledge,resources,service,resource,body,roleId,otherRoleId,sourceId,createResource,fixedSources}
}
const edit=(f:Awaited<ReturnType<typeof fixture>>,extra={})=>({requestId:randomUUID(),roleId:f.roleId,resourceId:f.resource.id,expectedBodyVersion:1,expectedContentHash:f.resource.sourceVersion,markdown:'# 员工校正\n退款期限为 7 天。\n',...extra})

test('跨业务员工的目录和正文按已关联会话业务读取',async()=>{
 const f=await fixture(),human={...f.actor,scopeIds:['general','security','sales']}
 async function publish(scope:string,body:string){
  const sourceId='fixture_'+randomUUID(),sourceVersion=createHash('sha256').update(body).digest('hex')
  f.fixedSources.set(sourceId,{id:sourceId,title:scope,source:'fixture:scope',version:sourceVersion,bytes:Buffer.byteLength(body),text:body})
  const draft=await f.resources.create(human,{requestId:randomUUID(),title:scope,sourceId,sourceVersion,scopeIds:[scope]})
  return f.resources.apply(human,{draftId:draft.id,expectedVersion:draft.version})
 }
 const security=await publish('security','security-contents'),sales=await publish('sales','sales-contents')
 await pool.query("update teloa_roles set definition=definition||jsonb_build_object('scopes',$2::jsonb,'knowledge',$3::jsonb),version=2 where id=$1",[f.roleId,JSON.stringify(['security','sales']),JSON.stringify([f.resource.id,security.id,sales.id])])
 const actor:ResourceActor={ownerId:human.ownerId,kind:'agent',scopeIds:['general','security']}
 const selection={roleId:f.roleId,roleVersion:2,scopeId:'security'}
 assert.deepEqual((await f.service.list(actor,{roleId:f.roleId},selection)).map(row=>row.resourceId),[f.resource.id,security.id])
 assert.equal((await f.service.read(actor,{roleId:f.roleId,resourceId:security.id},selection)).markdown,'security-contents')
 for(const operation of ['read','versions'] as const)await assert.rejects(f.service[operation](actor,{roleId:f.roleId,resourceId:sales.id},selection),{code:'teloa/forbidden'})
 await assert.rejects(f.service.list({...actor,scopeIds:human.scopeIds},{roleId:f.roleId},selection),{code:'teloa/forbidden'})
 await assert.rejects(f.service.list(actor,{roleId:f.roleId},{...selection,roleVersion:1}),{code:'teloa/forbidden'})
 assert.deepEqual((await f.service.list({...actor,scopeIds:['general']},{roleId:f.roleId},{...selection,scopeId:null})).map(row=>row.resourceId),[f.resource.id])
})

function teamKnowledge(revision:TeamConfigurationRevision){
 assert.equal(revision.snapshot.format,'teloa.team-configuration/v3')
 if(revision.snapshot.format!=='teloa.team-configuration/v3')throw Error('missing knowledge layer')
 return revision.snapshot.knowledge
}
test('团队历史固定员工实际采用、正文版本与摘要，首次副本、修订和恢复逐次记账且跨员工隔离',async()=>{
 const f=await fixture(),history=new TeamConfigurationRevisionService(pool),target={roleId:f.roleId,resourceId:f.resource.id},current=()=>history.current(f.actor,{scope:'general'})
 await pool.query("update teloa_roles set definition=jsonb_set(definition,'{knowledge}',definition->'knowledge'||'[\"早期文字声明\"]'::jsonb) where id=$1",[f.roleId])
 assert.equal((await current()).revision,null)
 const command=edit(f),first=await f.service.revise(f.actor,command),created=(await current()).revision!
 assert.equal(created.version,2);assert.equal(created.change.kind,'knowledge-edit');assert.equal(created.change.requestId,command.requestId)
 const original=await history.get(f.actor,{scope:'general',version:1})
 assert.equal(original.change.kind,'observed');assert.ok(teamKnowledge(original).employees.every(row=>row.copy===null&&row.resourceId===f.resource.id))
 assert.deepEqual(teamKnowledge(created).employees.find(row=>row.roleId===f.roleId),{roleId:f.roleId,originResourceId:f.resource.id,baselineResourceId:f.resource.id,resourceId:first.document.resource.id,copy:{knowledgeId:first.document.knowledgeId,version:2,bytes:first.document.bytes},removed:false})
 assert.equal(teamKnowledge(created).employees.find(row=>row.roleId===f.otherRoleId)?.resourceId,f.resource.id)
 const next=await f.service.revise(f.actor,edit(f,{expectedBodyVersion:2,expectedContentHash:first.document.contentHash,markdown:'# 再次修订'})),second=(await current()).revision!
 assert.equal(second.version,3);assert.equal(teamKnowledge(second).employees.find(row=>row.roleId===f.roleId)?.copy?.version,3)
 const restored=await f.service.restore(f.actor,{requestId:randomUUID(),...target,expectedBodyVersion:3,expectedContentHash:next.document.contentHash,restoreVersion:2}),latest=await current()
 assert.equal(latest.revision?.version,4);assert.equal(latest.revision?.change.kind,'knowledge-restore');assert.equal(latest.matchesCurrent,true)
 assert.equal(restored.document.bodyVersion,4);assert.equal(restored.document.markdown,command.markdown)
 for(const revision of [created,second,latest.revision!]){
  const layer=teamKnowledge(revision),selected=layer.employees.find(row=>row.roleId===f.roleId)!,spec=layer.resources.find(row=>row.resourceId===selected.resourceId)!.spec
  const content=await f.service.read(f.actor,{...target,version:selected.copy!.version})
  assert.equal(content.contentHash,spec.sourceVersion);assert.equal(content.bytes,selected.copy!.bytes)
 }
 await f.service.revise(f.actor,command);await f.service.read(f.actor,target);assert.deepEqual(await current(),latest)
 await f.resources.withdraw(f.actor,{resourceId:restored.document.resource.id,expectedVersion:restored.document.resource.version})
 assert.deepEqual(await current(),latest,'当前撤回不是历史配置，不能把它回写为旧授权')
 const api=createTeamConfigurationApi(createTeamConfigurationHandler(f.actor.ownerId,async()=>['general'],async()=>history),f.actor.ownerId)
 assert.deepEqual(await api.get('general',2),created);assert.equal((await api.history('general')).items[0]?.knowledgeAdoptions,2)
 await assert.rejects(history.get({...f.actor,ownerId:randomUUID()},{scope:'general',version:2}),{code:'teloa/not-found'})
 await assert.rejects(history.get({...f.actor,scopeIds:['SOC']},{scope:'general',version:2}),{code:'teloa/forbidden'})
})
test('团队记账失败回滚首次副本、正文文件、正式资料和原请求，重试可完整提交',async()=>{
 const f=await fixture(),history=new TeamConfigurationRevisionService(pool),request=edit(f),files=async()=>((await readdir(root,{recursive:true})).filter(path=>path.endsWith('.md'))).sort(),before=await files()
 await pool.query(`create sequence knowledge_journal_failure_reached;
  create function reject_knowledge_team_change() returns trigger language plpgsql as $$ begin if new.owner_id='${f.actor.ownerId}' and new.change->>'kind'='knowledge-edit' then perform nextval('knowledge_journal_failure_reached'); raise exception 'injected knowledge journal failure'; end if; return new; end $$;
  create trigger reject_knowledge_team_change before insert on teloa_team_configuration_revisions for each row execute function reject_knowledge_team_change()`)
 try{await assert.rejects(f.service.revise(f.actor,request),{code:'teloa/storage-unavailable'});assert.equal((await pool.query('select is_called from knowledge_journal_failure_reached')).rows[0].is_called,true)}finally{await pool.query('drop trigger reject_knowledge_team_change on teloa_team_configuration_revisions; drop function reject_knowledge_team_change(); drop sequence knowledge_journal_failure_reached')}
 for(const table of ['teloa_knowledge_items','teloa_knowledge_versions','teloa_employee_knowledge_bindings','teloa_employee_knowledge_versions','teloa_employee_knowledge_operations','teloa_team_configuration_revisions','teloa_team_configuration_heads','teloa_team_configuration_knowledge_refs'])assert.equal((await pool.query(`select count(*)::int n from ${table} where owner_id=$1`,[f.actor.ownerId])).rows[0].n,0,table)
 assert.equal((await pool.query('select count(*)::int n from teloa_resources where owner_id=$1',[f.actor.ownerId])).rows[0].n,1)
 assert.deepEqual(await files(),before);assert.equal((await history.current(f.actor,{scope:'general'})).revision,null)
 const saved=await f.service.revise(f.actor,request);assert.equal(saved.document.bodyVersion,2);assert.equal((await history.current(f.actor,{scope:'general'})).matchesCurrent,true)
 await assert.rejects(pool.query('update teloa_team_configuration_knowledge_refs set version=version where owner_id=$1',[f.actor.ownerId]),/immutable/)
 await pool.query('update teloa_knowledge_items set current_version=1 where owner_id=$1 and id=$2',[f.actor.ownerId,saved.document.knowledgeId])
 await assert.rejects(history.current(f.actor,{scope:'general'}),{code:'teloa/storage-corrupt'})
 assert.equal((await history.get(f.actor,{scope:'general',version:2})).version,2,'当前损坏不能重写历史')
})
test('两个员工的首次知识编辑先等待团队锁再创建副本，提交后的组合包含双方最新版本',async()=>{
 const f=await fixture(),history=new TeamConfigurationRevisionService(pool),blocker=await pool.connect();let pending:Promise<unknown>|undefined
 try{
  await blocker.query('begin');await lockBusinessConfiguration(blocker,f.actor.ownerId,'general')
  const pid=(await blocker.query('select pg_backend_pid() pid')).rows[0].pid
  pending=Promise.all([f.service.revise(f.actor,edit(f)),f.service.revise(f.actor,edit(f,{roleId:f.otherRoleId,markdown:'# 另一位员工'}))]);void pending.catch(()=>{})
  const deadline=Date.now()+10000;let waiting=0
  while(Date.now()<deadline){waiting=(await pool.query('select count(*)::int n from pg_stat_activity where $1=any(pg_blocking_pids(pid))',[pid])).rows[0].n;if(waiting>=2)break;await new Promise(resolve=>setTimeout(resolve,10))}
  assert.ok(waiting>=2,'两个编辑事务实际等待同一团队锁');assert.equal((await pool.query('select count(*)::int n from teloa_knowledge_items where owner_id=$1',[f.actor.ownerId])).rows[0].n,0)
  await blocker.query('commit');await pending
  const latest=await history.current(f.actor,{scope:'general'});assert.equal(latest.revision?.version,3);assert.equal(latest.matchesCurrent,true)
  const selected=teamKnowledge(latest.revision!).employees;assert.ok(selected.every(row=>row.copy?.version===2));assert.equal(new Set(selected.map(row=>row.copy?.knowledgeId)).size,2)
 }finally{await blocker.query('rollback');blocker.release();await pending?.catch(()=>{})}
})
test('旧v2历史保持原摘要，普通复读与无变化事务不补写；首次实际编辑才追加v3观察和配置',async()=>{
 const f=await fixture(),history=new TeamConfigurationRevisionService(pool),client=await pool.connect()
 let snapshot:TeamConfigurationComposition
 try{const latest=await readTeamConfigurationCompositionInTransaction(client,f.actor.ownerId,'general');assert.equal(latest.format,'teloa.team-configuration/v3');if(latest.format!=='teloa.team-configuration/v3')throw Error();const {knowledge:_,...fields}=latest;snapshot={...fields,format:'teloa.team-configuration/v2'}}finally{client.release()}
 const body={ownerId:f.actor.ownerId,scope:'general',version:1,parentHash:null,snapshot,snapshotHash:teamConfigurationHash(snapshot),change:{kind:'observed' as const,requestId:null},createdAt:identity.now()},hash=teamConfigurationHash(body)
 await pool.query('insert into teloa_team_configuration_revisions values($1,$2,1,null,$3,$4,$5,$6,$7)',[f.actor.ownerId,'general',JSON.stringify(snapshot),body.snapshotHash,JSON.stringify(body.change),hash,body.createdAt])
 await pool.query('insert into teloa_team_configuration_heads values($1,$2,1,$3)',[f.actor.ownerId,'general',hash])
 const db=await pool.connect();try{await db.query('begin');const start=await beginTeamConfigurationChange(db,f.actor.ownerId,['general']);await finishTeamConfigurationChange(db,start,{kind:'knowledge-adoption',requestId:randomUUID()},identity.now());await db.query('commit')}catch(error){await db.query('rollback');throw error}finally{db.release()}
 assert.equal((await history.current(f.actor,{scope:'general'})).revision?.version,1);assert.equal((await history.current(f.actor,{scope:'general'})).matchesCurrent,false)
 await f.service.revise(f.actor,edit(f));assert.equal((await history.current(f.actor,{scope:'general'})).revision?.version,3)
 assert.equal((await history.get(f.actor,{scope:'general',version:1})).hash,hash)
 const page=await history.history(f.actor,{scope:'general'});assert.deepEqual(page.items.map(item=>item.coverage.length),[5,5,4]);assert.ok(!Object.hasOwn(page.items[2]!,'knowledgeAdoptions'))
})

test('读取不建副本；首次写入COW仅改变当前员工，原包与另一员工不变，岗位版本保持不变',async()=>{
 const f=await fixture(),target={roleId:f.roleId,resourceId:f.resource.id},before=await f.service.read({...f.actor,kind:'agent'},target)
 assert.ok(isEmployeeKnowledgeContent(before));assert.equal(before.knowledgeId,null);assert.equal(before.editing,'fork-on-write')
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_bindings where owner_id=$1',[f.actor.ownerId])).rows[0].n,0)
 const input=edit(f),saved=await f.service.revise(f.actor,input)
 assert.ok(isEmployeeKnowledgeRevision(saved));assert.equal(saved.forked,true);assert.equal(saved.document.bodyVersion,2);assert.equal(saved.document.markdown,input.markdown)
 assert.equal(saved.document.documentId,before.documentId);assert.equal(saved.document.resourceId,f.resource.id);assert.notEqual(saved.document.resource.id,f.resource.id)
 assert.equal((await f.service.read(f.actor,{roleId:f.otherRoleId,resourceId:f.resource.id})).markdown,f.body)
 assert.equal((await f.resources.getResource(f.actor,{resourceId:f.resource.id})).status,'active')
 assert.equal((await pool.query('select version from teloa_roles where id=$1',[f.roleId])).rows[0].version,1)
 assert.deepEqual(await resolveEmployeeKnowledgeReferences(pool,f.actor.ownerId,f.roleId,[f.resource.id]),[saved.document.resource.id])
 assert.deepEqual(await employeeKnowledgeReferenceOrigins(pool,f.actor.ownerId,f.roleId,[saved.document.resource.id]),[f.resource.id])
 assert.equal((await f.service.read(f.actor,{...target,version:1})).markdown,f.body)
 assert.deepEqual((await f.service.versions(f.actor,target)).map(row=>row.version),[1,2])
 const other=await f.service.revise(f.actor,edit(f,{roleId:f.otherRoleId}))
 assert.notEqual(other.document.knowledgeId,saved.document.knowledgeId)
})

test('修订、恢复均追加不可变版本，重试回读原回执，global directory隐藏历史副本但固定读取仍有效',async()=>{
 const f=await fixture(),input=edit(f),first=await f.service.revise(f.actor,input)
 assert.deepEqual(await f.service.revise(f.actor,input),first);assert.deepEqual(await f.service.status(f.actor,{requestId:input.requestId}),first)
 const restored=await f.service.restore(f.actor,{requestId:randomUUID(),roleId:f.roleId,resourceId:f.resource.id,expectedBodyVersion:2,expectedContentHash:first.document.contentHash,restoreVersion:1})
 assert.equal(restored.forked,false);assert.equal(restored.document.bodyVersion,3);assert.equal(restored.document.markdown,f.body)
 assert.equal((await f.resources.getResource(f.actor,{resourceId:first.document.resource.id})).status,'active')
 assert.deepEqual(await employeeKnowledgeReferenceOrigins(pool,f.actor.ownerId,f.roleId,[first.document.resource.id]),[f.resource.id])
 const directory=await f.resources.list(f.actor)
 assert.ok(!directory.resources.some(row=>row.id===first.document.resource.id));assert.ok(directory.resources.some(row=>row.id===f.resource.id));assert.ok(directory.resources.some(row=>row.id===restored.document.resource.id))
 assert.equal((await f.service.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id,version:2})).markdown,input.markdown)
 assert.deepEqual(await f.service.revise(f.actor,input),first)
 await assert.rejects(pool.query('update teloa_employee_knowledge_versions set bytes=1 where owner_id=$1',[f.actor.ownerId]),/immutable/)
 await assert.rejects(pool.query('delete from teloa_employee_knowledge_operations where owner_id=$1',[f.actor.ownerId]),/immutable/)
})

test('并发相同请求恰好一个副本；不同请求CAS只接受一个，重用请求更改内容被拒绝',async()=>{
 const f=await fixture(),input=edit(f),results=await Promise.all([f.service.revise(f.actor,input),f.service.revise(f.actor,input)])
 assert.deepEqual(results[0],results[1]);assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_bindings where owner_id=$1',[f.actor.ownerId])).rows[0].n,1)
 await assert.rejects(f.service.revise(f.actor,{...input,markdown:'另一份修改'}),{code:'teloa/conflict'})
 await assert.rejects(f.service.revise(f.actor,{...input,requestId:randomUUID()}),{code:'teloa/version-conflict'})
 const g=await fixture(),outcomes=await Promise.allSettled([g.service.revise(g.actor,edit(g)),g.service.revise(g.actor,edit(g,{markdown:'并发另一份正文'}))])
 assert.equal(outcomes.filter(row=>row.status==='fulfilled').length,1);assert.equal((await pool.query('select count(*)::int n from teloa_knowledge_items where owner_id=$1',[g.actor.ownerId])).rows[0].n,1)
})

test('本人、员工原绑定及范围从服务端核验；模型不可写，伪造字段、跨员工、跨本人或跨范围读取拒绝',async()=>{
 const f=await fixture(),input=edit(f)
 await assert.rejects(f.service.revise({...f.actor,kind:'agent'},input),{code:'teloa/forbidden'})
 await assert.rejects(f.service.revise(f.actor,{...input,ownerId:'forged'}),{code:'teloa/invalid-input'})
 await assert.rejects(f.service.read({...f.actor,ownerId:randomUUID()},{roleId:f.roleId,resourceId:f.resource.id}),{code:'teloa/forbidden'})
 await assert.rejects(f.service.read({...f.actor,scopeIds:[]},{roleId:f.roleId,resourceId:f.resource.id}),{code:'teloa/forbidden'})
 await assert.rejects(f.service.read(f.actor,{roleId:randomUUID(),resourceId:f.resource.id}),{code:'teloa/forbidden'})
 const saved=await f.service.revise(f.actor,input)
 assert.equal(await f.service.status({...f.actor,ownerId:randomUUID()},{requestId:input.requestId}),null)
 await assert.rejects(f.service.read(f.actor,{roleId:f.otherRoleId,resourceId:saved.document.resource.id}),{code:'teloa/forbidden'})
 await pool.query("update teloa_roles set definition=jsonb_set(definition,'{knowledge}','[]') where id=$1",[f.roleId])
 await assert.rejects(f.service.status(f.actor,{requestId:input.requestId}),{code:'teloa/forbidden'})
})

test('投影失败回滚知识、绑定与回执；重试可正式发布，不留半成品',async()=>{
 const f=await fixture(),publish=f.resources.publishEmployeeKnowledgeInTransaction.bind(f.resources),input=edit(f)
 f.resources.publishEmployeeKnowledgeInTransaction=async(...args)=>{await publish(...args);throw new WorkError('teloa/storage-unavailable','合成事务失败')}
 await assert.rejects(f.service.revise(f.actor,input),{code:'teloa/storage-unavailable'})
 for(const table of ['teloa_knowledge_items','teloa_employee_knowledge_bindings','teloa_employee_knowledge_operations'])assert.equal((await pool.query(`select count(*)::int n from ${table} where owner_id=$1`,[f.actor.ownerId])).rows[0].n,0)
 f.resources.publishEmployeeKnowledgeInTransaction=publish
 assert.equal((await f.service.revise(f.actor,input)).document.bodyVersion,2)
})

test('持久化继承已加入检索的来源，新正文保存成功仍pending；真正撤回阻止新任务和在途旧版授权',async()=>{
 const f=await fixture();await pool.query('insert into teloa_retrieval_enrollments values($1,$2,$3)',[f.actor.ownerId,f.sourceId,new Date()])
 const saved=await f.service.revise(f.actor,edit(f))
 assert.equal(saved.document.indexState,'pending');assert.equal((await f.service.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id})).indexState,'pending')
 const restarted=new EmployeeKnowledgeService(pool,f.knowledge,f.resources,identity)
 assert.equal((await restarted.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id})).indexState,'pending')
 assert.ok((await pool.query('select 1 from teloa_retrieval_enrollments where owner_id=$1 and source_id=$2',[f.actor.ownerId,saved.document.resource.sourceId])).rowCount)
 await f.resources.withdraw(f.actor,{resourceId:saved.document.resource.id,expectedVersion:saved.document.resource.version})
 await assert.rejects(resolveEmployeeKnowledgeReferences(pool,f.actor.ownerId,f.roleId,[f.resource.id]),{code:'teloa/resource-withdrawn'})
 await assert.rejects(employeeKnowledgeReferenceOrigins(pool,f.actor.ownerId,f.roleId,[saved.document.resource.id]),{code:'teloa/resource-withdrawn'})
 await assert.rejects(restarted.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id}),{code:'teloa/resource-withdrawn'})
})

test('包导入确认固定本地版本与alias；重置后candidate成为v1，旧历史不通过当前链访问，包外知识保留',async()=>{
 const f=await fixture(),unrelated=await fixture(),input=edit(f),first=await f.service.revise(f.actor,input)
 const scope={roleIds:[f.roleId,f.otherRoleId],originResourceIds:[f.resource.id]},stale=await previewEmployeeKnowledgeImportResetInTransaction(pool,f.actor.ownerId,scope)
 const second=await f.service.revise(f.actor,edit(f,{expectedBodyVersion:2,expectedContentHash:first.document.contentHash,markdown:'最后一版本地修改'}))
 const candidate=await f.createResource('# 新包正文\n退款期限为 14 天。\n')
 const reset=async(expectedDigest:string)=>{const client=await pool.connect();try{await client.query('begin');await confirmEmployeeKnowledgeImportResetInTransaction(client,f.actor.ownerId,{...scope,expectedDigest,resetId:randomUUID(),now:identity.now()});await replaceEmployeeKnowledgeImportBaselineInTransaction(client,f.actor.ownerId,{previousResourceId:f.resource.id,resourceId:candidate.id,now:identity.now()},async(db,id)=>(await f.resources.readFixedInTransaction(db,f.actor,id)).text);await client.query('commit')}catch(error){await client.query('rollback');throw error}finally{client.release()}}
 await assert.rejects(reset(stale.digest),{code:'teloa/version-conflict'})
 assert.equal((await f.service.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id})).bodyVersion,3)
 const preview=await previewEmployeeKnowledgeImportResetInTransaction(pool,f.actor.ownerId,scope)
 assert.deepEqual(preview.documents.map(row=>row.knowledgeId),[first.document.knowledgeId]);await reset(preview.digest)
 const current=await f.service.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id})
 assert.equal(current.bodyVersion,1);assert.equal(current.knowledgeId,null);assert.equal(current.resource.id,candidate.id);assert.equal(current.markdown,'# 新包正文\n退款期限为 14 天。\n')
 assert.deepEqual((await f.service.versions(f.actor,{roleId:f.roleId,resourceId:f.resource.id})).map(row=>row.version),[1])
 await assert.rejects(f.knowledge.readVersion(f.actor,{knowledgeId:first.document.knowledgeId,version:2}),{code:'teloa/not-found'})
 await assert.rejects(f.knowledge.listVersions(f.actor,{knowledgeId:first.document.knowledgeId}),{code:'teloa/not-found'})
 await assert.rejects(f.service.status(f.actor,{requestId:input.requestId}),{code:'teloa/not-found'})
 await assert.rejects(f.service.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id,version:2}),{code:'teloa/not-found'})
 assert.ok(!(await f.knowledge.list(f.actor,{})).some(row=>row.id===first.document.knowledgeId))
 assert.ok(!(await f.resources.list(f.actor)).resources.some(row=>row.id===second.document.resource.id))
 assert.equal((await unrelated.service.read(unrelated.actor,{roleId:unrelated.roleId,resourceId:unrelated.resource.id})).markdown,unrelated.body)
 assert.deepEqual(await resolveEmployeeKnowledgeReferences(pool,f.actor.ownerId,f.roleId,[f.resource.id]),[candidate.id])
 assert.deepEqual(await employeeKnowledgeReferenceOrigins(pool,f.actor.ownerId,f.roleId,[second.document.resource.id]),[f.resource.id])
 assert.equal((await pool.query('select version from teloa_roles where id=$1',[f.roleId])).rows[0].version,1)
 assert.ok(!(await f.resources.list(f.actor)).resources.some(row=>row.id===f.resource.id),'已切换基线的旧包资料不重复展示')
 const outsideRoleId=randomUUID(),outsideFields={name:'包外员工',kind:'employee',scopes:['general'],duty:'读取独立旧资料',dataScope:'已有授权',executionScope:'代拟',skills:[],knowledge:[f.resource.id]},now=new Date()
 await pool.query("insert into teloa_roles values($1,$2,$3,$4,$4,1,'active',$5,$5)",[outsideRoleId,f.actor.ownerId,randomUUID(),JSON.stringify(outsideFields),now])
 assert.ok((await f.resources.list(f.actor)).resources.some(row=>row.id===f.resource.id),'其他员工仍直接使用旧原件时必须保持其可见')
 assert.equal((await f.service.read(f.actor,{roleId:outsideRoleId,resourceId:f.resource.id})).markdown,f.body)
 const revised=await f.service.revise(f.actor,edit(f,{expectedContentHash:current.contentHash,markdown:'新导入基线上的独立修订'}))
 assert.equal(revised.document.bodyVersion,2);assert.notEqual(revised.document.knowledgeId,first.document.knowledgeId)
 assert.equal((await f.service.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id,version:1})).markdown,current.markdown)
 // 后续导入仍用当前包resource识别原员工逻辑身份，digest覆盖alias当前版本。
 const nextScope={roleIds:scope.roleIds,originResourceIds:[candidate.id]},nextPreview=await previewEmployeeKnowledgeImportResetInTransaction(pool,f.actor.ownerId,nextScope)
 assert.equal(nextPreview.documents.length,1);assert.equal(nextPreview.documents[0]?.resourceId,f.resource.id)
})

async function reimport(f:Awaited<ReturnType<typeof fixture>>,previousResourceId=f.resource.id){
 const candidate=await f.createResource('# 新导入正文 '+randomUUID()),scope={roleIds:[f.roleId],originResourceIds:[previousResourceId]},preview=await previewEmployeeKnowledgeImportResetInTransaction(pool,f.actor.ownerId,scope),client=await pool.connect()
 try{await client.query('begin');await confirmEmployeeKnowledgeImportResetInTransaction(client,f.actor.ownerId,{...scope,expectedDigest:preview.digest,resetId:randomUUID(),now:identity.now()});await replaceEmployeeKnowledgeImportBaselineInTransaction(client,f.actor.ownerId,{previousResourceId,resourceId:candidate.id,now:identity.now()},async(db,id)=>(await f.resources.readFixedInTransaction(db,f.actor,id)).text);await client.query('commit')}
 catch(error){await client.query('rollback');throw error}finally{client.release()}
 return candidate
}

test('跨两次导入的历史按固定批次分页；恢复生成当前新版本，重试和重启不重复发布',async()=>{
 const f=await fixture(),target={roleId:f.roleId,resourceId:f.resource.id},first=await f.service.revise(f.actor,edit(f)),third=await f.service.revise(f.actor,edit(f,{expectedBodyVersion:2,expectedContentHash:first.document.contentHash,markdown:'# 最早批次的 v3'}))
 const firstImport=await reimport(f),middle=await f.service.revise(f.actor,edit(f,{expectedContentHash:firstImport.sourceVersion,markdown:'# 第二批次的 v2'})),latest=await reimport(f,firstImport.id)
 let cursor:string|undefined;const all:Array<{archiveId:string;version:number;archiveKind?:string}>=[]
 do{const page=await f.service.history(f.actor,{...target,limit:2,...(cursor?{cursor}:{})});assert.ok(page.versions.length<=2);assert.ok(page.versions.every(row=>!('markdown'in row)));all.push(...page.versions);cursor=page.nextCursor??undefined}while(cursor)
 assert.deepEqual(all.filter(row=>row.archiveKind==='employee-copy').map(row=>[row.archiveId,row.version]),[[middle.document.knowledgeId,2],[middle.document.knowledgeId,1],[first.document.knowledgeId,3],[first.document.knowledgeId,2],[first.document.knowledgeId,1]])
 assert.deepEqual(all.filter(row=>row.archiveKind==='package-baseline').map(row=>row.archiveId),[firstImport.id,f.resource.id])
 const archive={...target,archiveId:first.document.knowledgeId!,version:3},body=await f.service.readArchive(f.actor,archive)
 assert.equal(body.document.markdown,third.document.markdown);assert.equal(body.document.knowledgeId,archive.archiveId)
 const other=await f.service.readArchive(f.actor,{...target,archiveId:middle.document.knowledgeId!,version:2});assert.equal(other.document.markdown,middle.document.markdown)
 const current=await f.service.read(f.actor,target),input={...target,requestId:randomUUID(),expectedBodyVersion:current.bodyVersion,expectedContentHash:current.contentHash,archiveId:archive.archiveId,restoreVersion:3},result=await f.service.restore(f.actor,input)
 assert.equal(result.forked,true);assert.equal(result.document.bodyVersion,2);assert.equal(result.document.markdown,third.document.markdown);assert.equal(result.document.origin.sourceVersion,latest.sourceVersion);assert.notEqual(result.document.knowledgeId,archive.archiveId)
 assert.equal((await f.service.read(f.actor,{...target,version:1})).contentHash,latest.sourceVersion)
 assert.deepEqual(await f.service.restore(f.actor,input),result)
 const restarted=new EmployeeKnowledgeService(pool,f.knowledge,f.resources,identity);assert.deepEqual(await restarted.restore(f.actor,input),result)
 assert.deepEqual(await restarted.status(f.actor,{requestId:input.requestId}),result)
 await assert.rejects(f.service.restore(f.actor,{...input,archiveId:middle.document.knowledgeId!,restoreVersion:2}),{code:'teloa/conflict'})
 await assert.rejects(f.service.restore(f.actor,{...input,requestId:randomUUID()}),{code:'teloa/version-conflict'})
 assert.equal((await f.service.history(f.actor,{...target,limit:50})).versions.length,7)
 assert.equal((await pool.query('select version from teloa_roles where id=$1',[f.roleId])).rows[0].version,1)
 assert.deepEqual(await resolveEmployeeKnowledgeReferences(pool,f.actor.ownerId,f.roleId,[f.resource.id]),[result.document.resource.id])
 assert.equal((await f.service.read(f.actor,{roleId:f.otherRoleId,resourceId:f.resource.id})).contentHash,latest.sourceVersion)
 const audit=(await pool.query('select request_spec from teloa_employee_knowledge_operations where owner_id=$1 and request_id=$2',[f.actor.ownerId,input.requestId])).rows[0].request_spec
 assert.equal(audit.archiveId,archive.archiveId);assert.equal(audit.restoreVersion,3)
})

test('历史管理核对当前员工、范围与撤回；普通知识入口和员工身份不能绕过归档边界',async()=>{
 const f=await fixture(),target={roleId:f.roleId,resourceId:f.resource.id},saved=await f.service.revise(f.actor,edit(f));await reimport(f)
 const archive={...target,archiveId:saved.document.knowledgeId!,version:2}
 await assert.rejects(f.service.history({...f.actor,kind:'agent'},target),{code:'teloa/forbidden'})
 await assert.rejects(f.service.readArchive({...f.actor,kind:'agent'},archive),{code:'teloa/forbidden'})
 await assert.rejects(f.service.readArchive({...f.actor,ownerId:randomUUID()},archive),{code:'teloa/forbidden'})
 await assert.rejects(f.service.readArchive({...f.actor,scopeIds:[]},archive),{code:'teloa/forbidden'})
 assert.ok((await f.service.history(f.actor,{...target,roleId:f.otherRoleId})).versions.every(row=>row.archiveKind==='package-baseline'))
 await assert.rejects(f.service.readArchive(f.actor,{...archive,roleId:f.otherRoleId}),{code:'teloa/not-found'})
 await assert.rejects(f.knowledge.readVersion(f.actor,{knowledgeId:archive.archiveId,version:2}),{code:'teloa/not-found'})
 const client=await pool.connect();try{await assert.rejects(f.knowledge.readArchivedVersionInTransaction(client,f.actor,{} as never),{code:'teloa/forbidden'})}finally{client.release()}
 for(const input of [{...target,limit:51},{...target,limit:0},{...target,cursor:'bad'},{...target,cursor:randomUUID()+':2'},{...target,archiveId:archive.archiveId}])await assert.rejects(f.service.history(f.actor,input),{code:'teloa/invalid-input'})
 await f.resources.withdraw(f.actor,{resourceId:saved.document.resource.id,expectedVersion:saved.document.resource.version})
 assert.deepEqual((await f.service.history(f.actor,target)).versions.map(row=>row.version),[1,1])
 await assert.rejects(f.service.readArchive(f.actor,archive),{code:'teloa/resource-withdrawn'})
 const current=await f.service.read(f.actor,target)
 await assert.rejects(f.service.restore(f.actor,{...target,requestId:randomUUID(),expectedBodyVersion:1,expectedContentHash:current.contentHash,archiveId:archive.archiveId,restoreVersion:2}),{code:'teloa/resource-withdrawn'})
 await pool.query("update teloa_roles set definition=jsonb_set(definition,'{knowledge}','[]') where id=$1",[f.roleId])
 await assert.rejects(f.service.history(f.actor,target),{code:'teloa/forbidden'})
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_archives where owner_id=$1',[f.actor.ownerId])).rows[0].n,1)
})

test('历史恢复提交前重新校验来源，读取后撤回不能发布新副本；待接入仍阻止恢复',async()=>{
 const f=await fixture(),target={roleId:f.roleId,resourceId:f.resource.id},saved=await f.service.revise(f.actor,edit(f)),candidate=await reimport(f)
 const input={...target,requestId:randomUUID(),expectedBodyVersion:1,expectedContentHash:candidate.sourceVersion,archiveId:saved.document.knowledgeId!,restoreVersion:2}
 const read=f.service.readArchive.bind(f.service)
 f.service.readArchive=async(actor,args)=>{const result=await read(actor,args);await f.resources.withdraw(f.actor,{resourceId:saved.document.resource.id,expectedVersion:saved.document.resource.version});return result}
 await assert.rejects(f.service.restore(f.actor,input),{code:'teloa/resource-withdrawn'})
 assert.equal(await f.service.status(f.actor,{requestId:input.requestId}),null)
 assert.equal((await f.service.read(f.actor,target)).knowledgeId,null)
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_bindings where owner_id=$1',[f.actor.ownerId])).rows[0].n,0)
 const connection=await pool.connect();try{await connection.query('begin');await stageEmployeeKnowledgeImportBaselinesInTransaction(connection,f.actor.ownerId,{previousResourceIds:[candidate.id],loadId:randomUUID(),now:identity.now()});await connection.query('commit')}finally{connection.release()}
 f.service.readArchive=read
 await assert.rejects(f.service.restore(f.actor,{...input,requestId:randomUUID(),restoreVersion:1}),{code:'teloa/conflict'})
 assert.equal((await f.service.readArchive(f.actor,{...target,archiveId:input.archiveId,version:1})).document.markdown,f.body)
})

test('历史摘要不打开正文文件，真正读取仍校验归档文件摘要',async()=>{
 const f=await fixture(),saved=await f.service.revise(f.actor,edit(f)),target={roleId:f.roleId,resourceId:f.resource.id};await reimport(f)
 const path=join(root,'workspaces','default','knowledge',saved.document.knowledgeId!,'versions',saved.document.contentHash+'.md'),bytes=await readFile(path)
 try{
  await writeFile(path,'篡改后的历史文件')
  const page=await f.service.history(f.actor,target);assert.equal(page.versions.length,3)
  await assert.rejects(f.service.readArchive(f.actor,{...target,archiveId:saved.document.knowledgeId,version:2}),{code:'teloa/storage-corrupt'})
 }finally{await writeFile(path,bytes)}
 assert.equal((await f.service.readArchive(f.actor,{...target,archiveId:saved.document.knowledgeId,version:2})).document.markdown,saved.document.markdown)
})

test('未编辑的包基线连续切换后独立保留正文，原来源不可用也可恢复，当前权限与撤回继续生效',async()=>{
 const f=await fixture(),target={roleId:f.roleId,resourceId:f.resource.id},second=await reimport(f),third=await reimport(f,second.id)
 assert.equal((await f.service.read(f.actor,target)).knowledgeId,null)
 const firstPage=await f.service.history(f.actor,{...target,limit:1}),secondPage=await f.service.history(f.actor,{...target,limit:1,cursor:firstPage.nextCursor})
 assert.equal(firstPage.versions[0]?.archiveKind,'package-baseline');assert.equal(firstPage.versions[0]?.archiveId,second.id);assert.equal(secondPage.versions[0]?.archiveId,f.resource.id);assert.equal(secondPage.nextCursor,null)
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_baseline_contents where owner_id=$1',[f.actor.ownerId])).rows[0].n,2,'同一包原资源在多个员工之间共享固定正文')
 f.fixedSources.delete(f.resource.sourceId);f.fixedSources.delete(second.sourceId)
 const archive={...target,archiveKind:'package-baseline',archiveId:second.id,version:1},body=await f.service.readArchive(f.actor,archive)
 assert.equal(body.document.contentHash,second.sourceVersion);assert.equal(body.document.knowledgeId,null)
 await assert.rejects(f.service.readArchive(f.actor,{...archive,archiveKind:'employee-copy'}),{code:'teloa/not-found'})
 await assert.rejects(f.service.readArchive(f.actor,{...archive,version:2}),{code:'teloa/not-found'})
 await assert.rejects(f.service.readArchive({...f.actor,kind:'agent'},archive),{code:'teloa/forbidden'})
 await assert.rejects(f.service.readArchive({...f.actor,scopeIds:[]},archive),{code:'teloa/forbidden'})
 const request={...target,archiveKind:'package-baseline',archiveId:second.id,restoreVersion:1,requestId:randomUUID(),expectedBodyVersion:1,expectedContentHash:third.sourceVersion},restored=await f.service.restore(f.actor,request)
 assert.equal(restored.document.markdown,body.document.markdown);assert.equal(restored.document.bodyVersion,2);assert.equal(restored.document.origin.sourceVersion,third.sourceVersion)
 assert.deepEqual(await f.service.restore(f.actor,request),restored)
 assert.equal((await f.service.read(f.actor,{roleId:f.otherRoleId,resourceId:f.resource.id})).contentHash,third.sourceVersion)
 await assert.rejects(pool.query('delete from teloa_employee_knowledge_baseline_contents where owner_id=$1',[f.actor.ownerId]),/immutable/)
 await f.resources.withdraw(f.actor,{resourceId:second.id,expectedVersion:second.version})
 await assert.rejects(f.service.readArchive(f.actor,archive),{code:'teloa/resource-withdrawn'})
 assert.equal((await f.service.history(f.actor,target)).versions.some(row=>row.archiveId===second.id),false)
 assert.equal((await f.service.status(f.actor,{requestId:request.requestId}))?.document.contentHash,restored.document.contentHash,'已恢复正文独立存在，原来源撤回后仍可核对原保存回执')
 await assert.rejects(f.service.restore(f.actor,{...request,requestId:randomUUID(),expectedBodyVersion:2,expectedContentHash:restored.document.contentHash}),{code:'teloa/resource-withdrawn'})
})

test('包原版本读完后撤回不能恢复，失败不留下副本、回执或正文文件',async()=>{
 const f=await fixture(),target={roleId:f.roleId,resourceId:f.resource.id},second=await reimport(f),third=await reimport(f,second.id)
 const request={...target,requestId:randomUUID(),archiveKind:'package-baseline',archiveId:second.id,restoreVersion:1,expectedBodyVersion:1,expectedContentHash:third.sourceVersion}
 const files=(await readdir(root,{recursive:true})).filter(path=>path.endsWith('.md')).sort(),read=f.service.readArchive.bind(f.service)
 f.service.readArchive=async(actor,input)=>{const result=await read(actor,input);await f.resources.withdraw(f.actor,{resourceId:second.id,expectedVersion:second.version});return result}
 await assert.rejects(f.service.restore(f.actor,request),{code:'teloa/resource-withdrawn'})
 assert.equal(await f.service.status(f.actor,{requestId:request.requestId}),null)
 assert.equal((await f.service.read(f.actor,target)).knowledgeId,null)
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_bindings where owner_id=$1',[f.actor.ownerId])).rows[0].n,0)
 assert.deepEqual((await readdir(root,{recursive:true})).filter(path=>path.endsWith('.md')).sort(),files)
})

test('旧基线快照保存失败与正文摘要变化均阻止切换；事务回滚不遗留快照',async()=>{
 const f=await fixture(),target={roleId:f.roleId,resourceId:f.resource.id},candidate=await f.createResource('下一版正文')
 const attempt=async(read:(db:import('pg').PoolClient,id:string)=>Promise<string>,fail=false)=>{const client=await pool.connect();try{await client.query('begin');await replaceEmployeeKnowledgeImportBaselineInTransaction(client,f.actor.ownerId,{previousResourceId:f.resource.id,resourceId:candidate.id,now:identity.now()},read);if(fail)throw new WorkError('teloa/storage-unavailable','提交失败');await client.query('commit')}catch(error){await client.query('rollback');throw error}finally{client.release()}}
 await assert.rejects(attempt(async()=>{throw new WorkError('teloa/source-unavailable','旧源不可读取')}),{code:'teloa/source-unavailable'})
 await assert.rejects(attempt(async()=>'被替换的正文'),{code:'teloa/storage-corrupt'})
 await assert.rejects(attempt(async()=>f.body,true),{code:'teloa/storage-unavailable'})
 assert.equal((await f.service.read(f.actor,target)).contentHash,f.resource.sourceVersion)
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_baseline_contents where owner_id=$1',[f.actor.ownerId])).rows[0].n,0)
 let reads=0;await attempt(async()=>{reads++;return f.body});await attempt(async()=>{throw Error('重复接入不得重读旧正文')})
 assert.equal(reads,1);assert.equal((await f.service.read(f.actor,target)).contentHash,candidate.sourceVersion)
})

test('导入后旧正文不再能通过普通知识来源回读；只有真实执行引用可读取归档固定版本',async()=>{
 const f=await fixture(),first=await f.service.revise(f.actor,edit(f)),scope={roleIds:[f.roleId],originResourceIds:[f.resource.id]},preview=await previewEmployeeKnowledgeImportResetInTransaction(pool,f.actor.ownerId,scope)
 const client=await pool.connect();try{await client.query('begin');await confirmEmployeeKnowledgeImportResetInTransaction(client,f.actor.ownerId,{...scope,expectedDigest:preview.digest,resetId:randomUUID(),now:identity.now()});await client.query('commit')}finally{client.release()}
 const agent={...f.actor,kind:'agent' as const}
 await assert.rejects(f.resources.executionKnowledge(agent,['general'],[first.document.resource.id]),{code:'teloa/not-found'})
 await assert.rejects(assertRoleKnowledgeReferences(pool,f.actor.ownerId,[first.document.resource.id]),{code:'teloa/invalid-input'})
 const runId=randomUUID(),references=[{id:first.document.resource.id,sourceId:first.document.resource.sourceId,sourceVersion:first.document.contentHash,text:first.document.markdown}]
 await pool.query('create table if not exists teloa_task_runs(id uuid primary key,owner_id text not null,role_knowledge jsonb not null)')
 await pool.query('insert into teloa_task_runs values($1,$2,$3)',[runId,f.actor.ownerId,JSON.stringify(references)])
 await assert.rejects(f.resources.executionKnowledge(agent,['general'],[first.document.resource.id]),{code:'teloa/not-found'})
 await assert.rejects(f.resources.executionKnowledge(agent,['general'],[first.document.resource.id],undefined,{runId} as unknown as FixedRunKnowledgeRead),{code:'teloa/not-found'})
 const capability=createFixedRunKnowledgeRead(f.actor.ownerId,runId,references)
 assert.equal((await f.resources.executionKnowledge(agent,['general'],[first.document.resource.id],undefined,capability))[0]?.text,first.document.markdown)
 const fixedClient=await pool.connect()
 try{
  const expected={resourceId:first.document.resource.id,resourceVersion:first.document.resource.version,sourceVersion:first.document.contentHash}
  await assert.rejects(f.resources.isRetrievalSourceCurrentInTransaction(fixedClient,agent,expected),{code:'teloa/not-found'})
  assert.equal(await f.resources.isRetrievalSourceCurrentInTransaction(fixedClient,agent,expected,capability),true,'最终命中新鲜度复核复用同Run固定正文资格')
  await assert.rejects(f.resources.isRetrievalSourceCurrentInTransaction(fixedClient,agent,expected,{runId} as unknown as FixedRunKnowledgeRead),{code:'teloa/not-found'})
 }finally{fixedClient.release()}
 await assert.rejects(f.resources.executionKnowledge(agent,['general'],[first.document.resource.id],undefined,createFixedRunKnowledgeRead(f.actor.ownerId,randomUUID(),references)),{code:'teloa/not-found'})
 await assert.rejects(f.resources.executionKnowledge(f.actor,['general'],[first.document.resource.id]),{code:'teloa/not-found'})
})

test('带BOM/CRLF的导入正文首次fork后，首版本正文、摘要与固定资源保持一致',async()=>{
 const f=await fixture(),source=await f.createResource('\ufeff# 新原文\r\n规则正文\r\n')
 await pool.query("update teloa_roles set definition=jsonb_set(definition,'{knowledge}',$2::jsonb) where id=$1",[f.roleId,JSON.stringify([source.id])])
 const before=await f.service.read(f.actor,{roleId:f.roleId,resourceId:source.id}),saved=await f.service.revise(f.actor,{requestId:randomUUID(),roleId:f.roleId,resourceId:source.id,expectedBodyVersion:1,expectedContentHash:before.contentHash,markdown:'# 编辑后\n'})
 const first=await f.service.read(f.actor,{roleId:f.roleId,resourceId:source.id,version:1})
 assert.ok(isEmployeeKnowledgeContent(first));assert.equal(first.markdown,'# 新原文\n规则正文\n');assert.equal(first.contentHash,first.resource.sourceVersion)
 assert.equal(saved.document.bodyVersion,2)
})

test('导入接入窗口持久pending阻止写旧版和新任务，旧正文仍可查看，失败重试完成或卸载解除',async()=>{
 const f=await fixture(),loadId=randomUUID(),client=await pool.connect()
 try{await client.query('begin');await stageEmployeeKnowledgeImportBaselinesInTransaction(client,f.actor.ownerId,{previousResourceIds:[f.resource.id],loadId,now:identity.now()});await client.query('commit')}finally{client.release()}
 assert.equal((await f.service.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id})).markdown,f.body)
 assert.equal((await f.service.list(f.actor,{roleId:f.roleId})).length,1)
 await assert.rejects(f.service.list(f.actor,{roleId:f.roleId,requireReady:true}),error=>error instanceof WorkError&&error.details?.reason==='employee-knowledge-import-pending')
 await assert.rejects(f.service.list(f.actor,{roleId:f.roleId,requireReady:false}),{code:'teloa/invalid-input'})
 await assert.rejects(f.service.revise(f.actor,edit(f)),error=>error instanceof WorkError&&error.details?.reason==='employee-knowledge-import-pending')
 await assert.rejects(resolveEmployeeKnowledgeReferences(pool,f.actor.ownerId,f.roleId,[f.resource.id]),error=>error instanceof WorkError&&error.details?.reason==='employee-knowledge-import-pending')
 const candidate=await f.createResource('导入新版权威正文'),failed=await pool.connect()
 try{await failed.query('begin');await replaceEmployeeKnowledgeImportBaselineInTransaction(failed,f.actor.ownerId,{previousResourceId:f.resource.id,resourceId:candidate.id,now:identity.now()},async(db,id)=>(await f.resources.readFixedInTransaction(db,f.actor,id)).text);await failed.query('rollback')}finally{failed.release()}
 await assert.rejects(f.service.revise(f.actor,edit(f)),{code:'teloa/conflict'})
 const retry=await pool.connect();try{await retry.query('begin');await replaceEmployeeKnowledgeImportBaselineInTransaction(retry,f.actor.ownerId,{previousResourceId:f.resource.id,resourceId:candidate.id,now:identity.now()},async(db,id)=>(await f.resources.readFixedInTransaction(db,f.actor,id)).text);await retry.query('commit')}finally{retry.release()}
 const current=await f.service.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id});assert.equal(current.bodyVersion,1);assert.equal(current.markdown,'导入新版权威正文')
 assert.equal((await f.service.list(f.actor,{roleId:f.roleId,requireReady:true}))[0]?.resource.id,candidate.id)
 assert.equal((await f.service.revise(f.actor,edit(f,{expectedContentHash:current.contentHash}))).document.bodyVersion,2)
 const nextLoad=randomUUID(),unload=await pool.connect();try{await unload.query('begin');await stageEmployeeKnowledgeImportBaselinesInTransaction(unload,f.actor.ownerId,{previousResourceIds:[candidate.id],loadId:nextLoad,now:identity.now()});await cancelEmployeeKnowledgeImportBaselinesInTransaction(unload,f.actor.ownerId,nextLoad,identity.now());await unload.query('commit')}finally{unload.release()}
 assert.ok((await resolveEmployeeKnowledgeReferences(pool,f.actor.ownerId,f.roleId,[f.resource.id]))[0])
})

test('真正撤回历史版本后，回执与历史正文均不得绕过撤回；当前新版本继续可用',async()=>{
 const f=await fixture(),input=edit(f),first=await f.service.revise(f.actor,input),next=await f.service.revise(f.actor,edit(f,{expectedBodyVersion:2,expectedContentHash:first.document.contentHash,markdown:'当前有效新版'}))
 await f.resources.withdraw(f.actor,{resourceId:first.document.resource.id,expectedVersion:first.document.resource.version})
 await assert.rejects(f.service.status(f.actor,{requestId:input.requestId}),{code:'teloa/resource-withdrawn'})
 await assert.rejects(f.service.revise(f.actor,input),{code:'teloa/resource-withdrawn'})
 await assert.rejects(f.service.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id,version:2}),{code:'teloa/resource-withdrawn'})
 assert.equal((await f.service.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id})).contentHash,next.document.contentHash)
})

test('candidate移除资料后仅冻结Run可读旧源，list/未来解析/公共目录/新role拒旧源，包外adopted副本保留',async()=>{
 const f=await fixture(),adopted=await f.createResource(f.body,'adopted_'),client=await pool.connect()
 try{await client.query('begin');await retireEmployeeKnowledgeImportDocumentsInTransaction(client,f.actor.ownerId,{previousLoadId:randomUUID(),loadId:randomUUID(),resources:[{resourceId:f.resource.id,localId:'guide'}],now:identity.now()});await client.query('commit')}finally{client.release()}
 assert.deepEqual(await f.service.list(f.actor,{roleId:f.roleId,requireReady:true}),[])
 await assert.rejects(f.service.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id}),{code:'teloa/not-found'})
 assert.deepEqual(await resolveEmployeeKnowledgeReferences(pool,f.actor.ownerId,f.roleId,[f.resource.id]),[])
 assert.deepEqual(await employeeKnowledgeReferenceOrigins(pool,f.actor.ownerId,f.roleId,[f.resource.id]),[f.resource.id])
 assert.deepEqual(await removedEmployeeKnowledgeReferences(pool,f.actor.ownerId,f.roleId,[f.resource.id,adopted.id]),[f.resource.id])
 await assert.rejects(assertRoleKnowledgeReferences(pool,f.actor.ownerId,[f.resource.id]),{code:'teloa/invalid-input'})
 await assertRoleKnowledgeReferences(pool,f.actor.ownerId,[adopted.id])
 const directory=await f.resources.list(f.actor);assert.ok(!directory.resources.some(row=>row.id===f.resource.id));assert.ok(directory.resources.some(row=>row.id===adopted.id))
 const sources=await f.resources.sourceDirectory(f.actor);assert.ok(!sources.some(row=>row.id===f.resource.sourceId));assert.ok(sources.some(row=>row.id===adopted.sourceId))
 const agent={...f.actor,kind:'agent' as const};await assert.rejects(f.resources.executionKnowledge(agent,['general'],[f.resource.id]),{code:'teloa/not-found'})
 const runId=randomUUID(),references=[{id:f.resource.id,sourceId:f.resource.sourceId,sourceVersion:f.resource.sourceVersion,text:f.body}]
 await pool.query('create table if not exists teloa_task_runs(id uuid primary key,owner_id text not null,role_knowledge jsonb not null)');await pool.query('insert into teloa_task_runs values($1,$2,$3)',[runId,f.actor.ownerId,JSON.stringify(references)])
 assert.equal((await f.resources.executionKnowledge(agent,['general'],[f.resource.id],undefined,createFixedRunKnowledgeRead(f.actor.ownerId,runId,references)))[0]?.text,f.body)
 const reintroduced=await f.createResource('重新引入的权威正文'),restore=await pool.connect();try{await restore.query('begin');await replaceEmployeeKnowledgeImportBaselineInTransaction(restore,f.actor.ownerId,{previousResourceId:f.resource.id,resourceId:reintroduced.id,now:identity.now()},async(db,id)=>(await f.resources.readFixedInTransaction(db,f.actor,id)).text);await restore.query('commit')}finally{restore.release()}
 assert.equal((await f.service.list(f.actor,{roleId:f.roleId,requireReady:true}))[0]?.resource.id,reintroduced.id)
 assert.equal((await f.service.read(f.actor,{roleId:f.roleId,resourceId:f.resource.id})).bodyVersion,1)
 await assertRoleKnowledgeReferences(pool,f.actor.ownerId,await resolveEmployeeKnowledgeReferences(pool,f.actor.ownerId,f.roleId,[f.resource.id]))
 await assert.rejects(assertRoleKnowledgeReferences(pool,f.actor.ownerId,[f.resource.id]),{code:'teloa/invalid-input'},'新员工不能以旧来源身份绕过当前导入基线')
 await assert.rejects(f.resources.executionKnowledge(agent,['general'],[f.resource.id]),{code:'teloa/not-found'},'重新引入新版本不能重新开放旧来源')
})

test('事务提交前撤销写入上下文，首次副本、后续编辑和恢复全部回滚且清理新正文',async()=>{
 const f=await fixture(),target={roleId:f.roleId,resourceId:f.resource.id}
 const snapshot=async()=>({
  tables:await Promise.all(['teloa_knowledge_items','teloa_knowledge_versions','teloa_knowledge_revision_requests','teloa_resources','teloa_employee_knowledge_bindings','teloa_employee_knowledge_versions','teloa_employee_knowledge_operations'].map(async table=>[table,(await pool.query(`select count(*)::int n from ${table} where owner_id=$1`,[f.actor.ownerId])).rows[0].n])),
  files:(await readdir(root,{recursive:true})).filter(path=>path.endsWith('.md')).sort(),
  document:await f.service.read(f.actor,target),
 })
 const denyAtCommit=()=>{let calls=0;return async()=>{if(++calls===2)throw new WorkError('teloa/version-conflict','本次会话的业务修订已经变化。')}}
 const first=edit(f),baseline=await snapshot()
 await assert.rejects(f.service.revise(f.actor,first,denyAtCommit()),{code:'teloa/version-conflict'})
 assert.deepEqual(await snapshot(),baseline)
 const saved=await f.service.revise(f.actor,first),after=await snapshot()
 const next=edit(f,{expectedBodyVersion:2,expectedContentHash:saved.document.contentHash,markdown:'不得留下新版本'})
 await assert.rejects(f.service.revise(f.actor,next,denyAtCommit()),{code:'teloa/version-conflict'})
 assert.deepEqual(await snapshot(),after)
 await assert.rejects(f.service.restore(f.actor,{...target,requestId:randomUUID(),expectedBodyVersion:2,expectedContentHash:saved.document.contentHash,restoreVersion:1},denyAtCommit()),{code:'teloa/version-conflict'})
 assert.deepEqual(await snapshot(),after)
 // 返回已有请求回执也要复核当前上下文，不能利用幂等入口绕过。
 await assert.rejects(f.service.revise(f.actor,first,denyAtCommit()),{code:'teloa/version-conflict'})
 assert.deepEqual(await snapshot(),after)
 assert.equal((await f.service.revise(f.actor,next)).document.bodyVersion,3)
})
