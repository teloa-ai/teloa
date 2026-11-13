import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtemp,rm,readdir,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog} from '../src/capabilities/markdown-knowledge-catalog.ts'
import {ResourceService,type ResourceActor,type ResourceSourceCatalog} from '../src/capabilities/resources.ts'
import {EmployeeKnowledgeService,resolveRuntimeEmployeeKnowledge,previewEmployeeKnowledgeImportResetInTransaction,confirmEmployeeKnowledgeImportResetInTransaction,replaceEmployeeKnowledgeImportBaselineInTransaction} from '../src/capabilities/employee-knowledge.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {TeamKnowledgeConfigurationRestore} from '../src/work/team-configuration-knowledge-restore.ts'
import {TeamConfigurationRevisionService,beginTeamConfigurationChange,finishTeamConfigurationChange} from '../src/work/team-configuration-revisions.ts'
import {compareTeamConfiguration,type EmployeeKnowledgeContent,WorkError} from '@teloa/contract'
import {createEmployeeKnowledgeApi} from '../../client/ui-workbench/src/client/employee-knowledge-api.ts'
import {createEmployeeKnowledgeHandler} from '../../harness-dsh/src/employee-knowledge.ts'
import {createTeamConfigurationRestoreApi} from '../../client/ui-workbench/src/client/team-configuration-restore-api.ts'
import {createTeamConfigurationRestoreHandler} from '../../harness-dsh/src/team-configuration-restore.ts'
import {RetrievalIndexService} from '../src/capabilities/retrieval-index.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},hash=(v:string)=>createHash('sha256').update(v).digest('hex')
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
const cas=(doc:EmployeeKnowledgeContent)=>({roleId:doc.roleId,resourceId:doc.resourceId,expectedBodyVersion:doc.bodyVersion,expectedContentHash:doc.contentHash,...doc.selectionRevision?{expectedSelectionRevision:doc.selectionRevision,expectedEditVersion:doc.editVersion}:{}})
async function fixture(t:TestContext){
 const root=await mkdtemp(join(tmpdir(),'teloa-team-knowledge-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const actor:ResourceActor={ownerId:randomUUID(),kind:'human',scopeIds:['general']},knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),catalog=new MarkdownKnowledgeCatalog(knowledge)
 const texts=new Map<string,string>(),sources:ResourceSourceCatalog={list:async()=>({schema:'teloa.reference-list/v1',references:[]}),read:async(id,version,ctx)=>{if(id.startsWith('knowledge_'))return catalog.read(id,version,ctx);const text=texts.get(id);if(text===undefined||hash(text)!==version)throw new WorkError('teloa/source-unavailable','测试固定来源不存在');return {schema:'teloa.reference/v1',id,title:'知识',source:'test:'+id,version,bytes:Buffer.byteLength(text),text}}}
 const resources=new ResourceService(pool,sources,identity),employee=new EmployeeKnowledgeService(pool,knowledge,resources,identity),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),history=new TeamConfigurationRevisionService(pool)
 const createResource=async(text:string)=>{const sourceId='fixture_'+randomUUID();texts.set(sourceId,text);const draft=await resources.create(actor,{requestId:randomUUID(),title:'规则',sourceId,sourceVersion:hash(text),scopeIds:actor.scopeIds});return resources.apply(actor,{draftId:draft.id,expectedVersion:draft.version})}
 const resource=await createResource('# 包原始正文'),roleId=randomUUID(),fields={name:'分析员',kind:'employee',scopes:['general'],duty:'分析',dataScope:'知识',executionScope:'代拟',skills:[],knowledge:[resource.id],responsibility:testRoleResponsibility}
 await pool.query("insert into teloa_roles values($1,$2,$3,$4,$4,1,'paused',$5,$5)",[roleId,actor.ownerId,randomUUID(),JSON.stringify(fields),identity.now()])
 const target={roleId,resourceId:resource.id},seal={assertCurrent:()=>{}},adapter=new TeamKnowledgeConfigurationRestore(employee,identity),service=new TeamConfigurationRestoreService(pool,identity,roles,lifecycle,{authorize:async()=>seal},undefined,undefined,adapter),read=()=>employee.read(actor,target),current=()=>history.current(actor,{scope:'general'})
 const edit=async(markdown:string)=>(await employee.revise(actor,{requestId:randomUUID(),...cas(await read()),markdown})).document
 const first=await edit('# 员工第一稿'),firstTeam=(await current()).revision!,latest=await edit('# 员工第二稿')
 const preview=(version=firstTeam.version)=>service.preview(actor,{scope:'general',version}),restore=async(version=firstTeam.version)=>{const p=await preview(version);assert.deepEqual(p.blockers,[]);return service.confirm(actor,{scope:'general',version,requestId:randomUUID(),previewHash:p.previewHash})}
 const reset=async(next:string)=>{const candidate=await createResource(next),scope={roleIds:[roleId],originResourceIds:[resource.id]},p=await previewEmployeeKnowledgeImportResetInTransaction(pool,actor.ownerId,scope),db=await pool.connect();try{await db.query('begin');const outer=await beginTeamConfigurationChange(db,actor.ownerId,['general']);await confirmEmployeeKnowledgeImportResetInTransaction(db,actor.ownerId,{...scope,expectedDigest:p.digest,resetId:randomUUID(),now:identity.now()},outer);await replaceEmployeeKnowledgeImportBaselineInTransaction(db,actor.ownerId,{previousResourceId:resource.id,resourceId:candidate.id,roleIds:[roleId],now:identity.now()},async(client,id)=>(await resources.readFixedInTransaction(client,actor,id)).text,outer);await finishTeamConfigurationChange(db,outer,{kind:'knowledge-adoption',requestId:randomUUID()},identity.now());await db.query('commit')}catch(e){await db.query('rollback');throw e}finally{db.release()}return candidate}
 return {root,actor,knowledge,catalog,texts,resources,employee,roles,lifecycle,history,resource,createResource,roleId,fields,target,seal,adapter,service,read,current,edit,first,firstTeam,latest,preview,restore,reset}
}

test('团队历史往返恢复员工知识绑定，保留后来的编辑和同团队其他使用方',async t=>{
 const f=await fixture(t),owner=f.actor.ownerId
 const colleague=await f.roles.create(owner,{requestId:randomUUID(),fields:{...f.fields,name:'其他员工'}},{state:'paused'})
 const original=(await f.current()).revision!,last=await f.edit('# 保留后来编辑'),replacement=await f.createResource('# 另一份资料')
 await f.roles.edit(owner,{roleId:f.roleId,expectedVersion:1,fields:{...f.fields,knowledge:[replacement.id]}})
 const replaced=(await f.current()).revision!,preview=await f.preview(original.version)
 assert.deepEqual(preview.blockers,[])
 assert.deepEqual(preview.knowledgeSelections?.map(row=>[row.originResourceId,row.resourceId,row.available]).sort(),[[f.resource.id,f.latest.resource.id,true],[replacement.id,replacement.id,false]].sort())
 await assert.rejects(f.read(),{code:'teloa/forbidden'})

 const command={scope:'general',version:original.version,requestId:randomUUID(),previewHash:preview.previewHash}
 const editRole=f.roles.editInTransaction.bind(f.roles),assertCurrent=f.seal.assertCurrent
 let edited=false
 f.roles.editInTransaction=async(...args)=>{const result=await editRole(...args);edited=true;return result}
 f.seal.assertCurrent=()=>{if(edited)throw Error('authorization ended after role edit')}
 try{await assert.rejects(f.service.confirm(f.actor,command),/authorization ended after role edit/)}
 finally{f.roles.editInTransaction=editRole;f.seal.assertCurrent=assertCurrent}
 assert.equal(edited,true)
 assert.deepEqual((await f.current()).revision,replaced)
 assert.deepEqual((await f.roles.get(owner,f.roleId))?.knowledge,[replacement.id])
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_selections where owner_id=$1',[owner])).rows[0].n,0)

 const restored=await f.service.confirm(f.actor,command)
 assert.deepEqual(compareTeamConfiguration(restored.result.snapshot,original.snapshot).differences,[])
 assert.equal(restored.result.version,replaced.version+1)
 assert.equal((await f.read()).markdown,f.latest.markdown)
 assert.equal((await f.employee.read(f.actor,{...f.target,version:last.bodyVersion})).markdown,last.markdown)
 assert.deepEqual(await f.roles.get(owner,colleague.id),colleague)
 assert.equal((await f.employee.read(f.actor,{roleId:colleague.id,resourceId:f.resource.id})).markdown,'# 包原始正文')
 await assert.rejects(f.employee.read(f.actor,{roleId:f.roleId,resourceId:replacement.id}),{code:'teloa/forbidden'})
 const reversed=await f.restore(replaced.version)
 assert.deepEqual(compareTeamConfiguration(reversed.result.snapshot,replaced.snapshot).differences,[])
 assert.deepEqual(await f.service.confirm(f.actor,command),restored)
 assert.deepEqual((await f.current()).revision,reversed.result)

 await f.restore(original.version)
 const role=(await f.roles.get(owner,f.roleId))!
 const active=(await f.lifecycle.change(owner,{roleId:role.id,expectedVersion:role.version,action:'resume',reason:'资料已核对'})).role
 const {runs,run}=await prepareKnowledgeRun(f,active.version)
 assert.deepEqual(run.knowledge.map(row=>[row.id,row.text]),[[f.latest.resource.id,f.latest.markdown]])
 assert.ok((await f.preview(replaced.version)).blockers.some(row=>row.code==='employee-work-outstanding'))
 assert.equal((await runs.claim(owner,{runId:run.id})).dispatch,true)
})

test('重新加入已撤回的历史绑定只恢复配置，预览后撤回使确认失效',async t=>{
 const f=await fixture(t),original=(await f.current()).revision!
 await f.roles.edit(f.actor.ownerId,{roleId:f.roleId,expectedVersion:1,fields:{...f.fields,knowledge:[]}})
 const preview=await f.preview(original.version)
 assert.equal(preview.knowledgeSelections?.[0]?.available,true)
 await f.resources.withdraw(f.actor,{resourceId:f.latest.resource.id,expectedVersion:1})
 await assert.rejects(f.service.confirm(f.actor,{scope:'general',version:original.version,requestId:randomUUID(),previewHash:preview.previewHash}),{code:'teloa/version-conflict'})
 assert.equal((await f.preview(original.version)).knowledgeSelections?.[0]?.available,false)
 const restored=await f.restore(original.version)
 assert.deepEqual(compareTeamConfiguration(restored.result.snapshot,original.snapshot).differences,[])
 await assert.rejects(f.read(),{code:'teloa/resource-withdrawn'})
 await assert.rejects(resolveRuntimeEmployeeKnowledge(pool,f.actor.ownerId,{id:f.roleId,knowledge:[f.resource.id],scopes:['general']}),{code:'teloa/resource-withdrawn'})
})

test('员工退出并再次采用时保留固定知识正文，当前撤回仍阻止读取',async t=>{
 const f=await fixture(t),owner=f.actor.ownerId,before=(await f.current()).revision!
 const role=await f.roles.create(owner,{requestId:randomUUID(),fields:{...f.fields,name:'后续加入的分析员'}},{state:'paused'})
 const target={roleId:role.id,resourceId:f.resource.id},original=await f.employee.read(f.actor,target)
 const {document}=await f.employee.revise(f.actor,{requestId:randomUUID(),...cas(original),markdown:'# 后续员工的独立正文'})
 const withEmployee=(await f.current()).revision!
 const detached=await f.restore(before.version)
 assert.deepEqual(detached.employeeMembership,{attached:[],detached:[role.id]})
 await assert.rejects(f.employee.read(f.actor,target),{code:'teloa/forbidden'})
 const restored=await f.restore(withEmployee.version)
 assert.deepEqual(restored.employeeMembership,{attached:[role.id],detached:[]})
 assert.equal((await f.employee.read(f.actor,target)).markdown,document.markdown)
 assert.deepEqual(compareTeamConfiguration(restored.result.snapshot,withEmployee.snapshot).differences,[])
 await f.restore(before.version)
 await f.resources.withdraw(f.actor,{resourceId:document.resource.id,expectedVersion:document.resource.version})
 const preview=await f.preview(withEmployee.version)
 assert.deepEqual(preview.blockers,[])
 assert.equal(preview.knowledgeSelections?.find(row=>row.roleId===role.id)?.available,false)
 await f.restore(withEmployee.version)
 await assert.rejects(f.employee.read(f.actor,target),{code:'teloa/resource-withdrawn'})
})

test('采用旧正文保持后续编辑链，真实客户端与宿主继续编辑追加到链尾，团队配置精确匹配历史',async t=>{
 const f=await fixture(t),before=(await f.current()).revision!,preview=await f.preview();assert.equal(preview.knowledgeSelections?.[0]?.available,true);assert.equal((await f.current()).revision!.version,before.version)
 const result=await f.restore();assert.deepEqual(compareTeamConfiguration(result.result.snapshot,f.firstTeam.snapshot).differences,[]);assert.equal(result.result.version,before.version+1)
 const read=await f.read();assert.equal(read.resource.id,f.first.resource.id);assert.equal(read.markdown,f.first.markdown);assert.equal(read.bodyVersion,2);assert.equal(read.editVersion,3);assert.equal(read.selectionRevision,1)
 assert.deepEqual((await f.employee.versions(f.actor,f.target)).map(v=>v.version),[1,2,3]);assert.equal((await f.employee.read(f.actor,{...f.target,version:3})).markdown,f.latest.markdown)
 const api=createEmployeeKnowledgeApi(createEmployeeKnowledgeHandler({actor:async()=>f.actor,service:async()=>f.employee})),saved=await api.revise({requestId:randomUUID(),...cas(read),markdown:'# 恢复后继续编辑'})
 assert.equal(saved.document.bodyVersion,4);assert.equal(saved.document.selectionRevision,2);assert.equal(saved.document.editVersion,4);assert.equal((await f.read()).resource.id,saved.document.resource.id)
 assert.equal((await pool.query('select current_version from teloa_knowledge_items where owner_id=$1 and id=$2',[f.actor.ownerId,f.first.knowledgeId])).rows[0].current_version,4)
 await assert.rejects(pool.query('delete from teloa_employee_knowledge_selection_history where owner_id=$1',[f.actor.ownerId]),/immutable/)
})
test('可采用未编辑的包原件，保留员工后来所有正文；再次编辑沿原编辑链追加',async t=>{
 const f=await fixture(t);await f.restore(1);const doc=await f.read();assert.equal(doc.knowledgeId,null);assert.equal(doc.bodyVersion,1);assert.equal(doc.editVersion,3);assert.equal(doc.resource.id,f.resource.id)
 const history=await f.employee.history(f.actor,{...f.target,limit:1});assert.equal(history.versions[0]!.archiveId,f.latest.knowledgeId);assert.equal(history.versions[0]!.version,3);assert.ok(history.nextCursor)
 const later=await f.employee.readArchive(f.actor,{...f.target,archiveId:f.latest.knowledgeId,version:3});assert.equal(later.document.markdown,f.latest.markdown)
 assert.equal((await f.employee.history(f.actor,{...f.target,cursor:history.nextCursor,limit:1})).versions[0]!.version,2)
 const next=await f.edit('# 重新编写');assert.equal(next.bodyVersion,4);assert.equal(next.knowledgeId,f.first.knowledgeId);assert.equal((await f.employee.versions(f.actor,f.target)).length,4)
})
test('跨包重新导入后可采用归档副本，普通归档来源仍不可读，员工实际读取与后续编辑有效',async t=>{
 const f=await fixture(t),candidate=await f.reset('# 包新正文');const newer=await f.edit('# 新包上的修改');assert.notEqual(newer.knowledgeId,f.first.knowledgeId)
 await f.restore();const doc=await f.read();assert.equal(doc.knowledgeId,f.first.knowledgeId);assert.equal(doc.markdown,f.first.markdown);assert.equal(doc.editVersion,2)
 const resolved=await resolveRuntimeEmployeeKnowledge(pool,f.actor.ownerId,{id:f.roleId,knowledge:[f.resource.id],scopes:['general']});assert.deepEqual(resolved.ids,[f.first.resource.id]);assert.ok(resolved.fixedKnowledgeRead)
 const actual=await f.resources.executionKnowledge({...f.actor,kind:'agent'},['general'],resolved.ids,undefined,resolved.fixedKnowledgeRead);assert.equal(actual[0]!.text,f.first.markdown)
 await assert.rejects(f.catalog.read(f.first.resource.sourceId,f.first.contentHash,{actor:f.actor,scopeIds:['general']}),{code:'teloa/not-found'})
 const next=await f.edit('# 从旧资料继续');assert.equal(next.knowledgeId,newer.knowledgeId);assert.equal(next.bodyVersion,3)
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_archives where owner_id=$1',[f.actor.ownerId])).rows[0].n,1)
 assert.equal((await f.resources.getResource(f.actor,{resourceId:candidate.id})).status,'active')
 await assert.rejects(f.resources.executionKnowledge({...f.actor,kind:'agent'},['general'],resolved.ids,undefined,resolved.fixedKnowledgeRead),{code:'teloa/not-found'})
})
test('撤回的历史版本只恢复配置，不复活使用权；预览后撤回使旧确认失效',async t=>{
 const f=await fixture(t),p=await f.preview();await f.resources.withdraw(f.actor,{resourceId:f.first.resource.id,expectedVersion:1})
 await assert.rejects(f.service.confirm(f.actor,{scope:'general',version:f.firstTeam.version,requestId:randomUUID(),previewHash:p.previewHash}),{code:'teloa/version-conflict'})
 assert.equal((await f.preview()).knowledgeSelections?.[0]?.available,false);await f.restore();await assert.rejects(f.read(),{code:'teloa/resource-withdrawn'})
 await assert.rejects(resolveRuntimeEmployeeKnowledge(pool,f.actor.ownerId,{id:f.roleId,knowledge:[f.resource.id],scopes:['general']}),{code:'teloa/resource-withdrawn'})
})
test('A→B→A 后旧编辑与旧确认都失效，已提交原请求重放只回读旧回执',async t=>{
 const f=await fixture(t),later=(await f.current()).revision!,p=await f.preview(),command={scope:'general',version:f.firstTeam.version,requestId:randomUUID(),previewHash:p.previewHash},receipt=await f.service.confirm(f.actor,command),a=await f.read()
 await f.restore(later.version);await f.restore();const before=await f.current()
 await assert.rejects(f.employee.revise(f.actor,{requestId:randomUUID(),...cas(a),markdown:'# 旧页面'}),{code:'teloa/version-conflict'})
 await assert.rejects(f.employee.revise(f.actor,{requestId:randomUUID(),...f.target,expectedBodyVersion:a.bodyVersion,expectedContentHash:a.contentHash,markdown:'# 缺少采用序号'}),{code:'teloa/version-conflict'})
 assert.deepEqual(await f.service.confirm(f.actor,command),receipt);assert.deepEqual(await f.current(),before)
})
test('真实正文损坏阻止恢复；最终授权失效回滚采用、历史和团队修订',async t=>{
 const f=await fixture(t),p=await f.preview(),before=await f.current(),original=f.seal.assertCurrent,apply=f.adapter.applyInTransaction.bind(f.adapter);let applied=false;f.adapter.applyInTransaction=async(...args)=>{await apply(...args);applied=true};f.seal.assertCurrent=()=>{if(applied)throw Error('final authorization revoked')}
 await assert.rejects(f.service.confirm(f.actor,{scope:'general',version:f.firstTeam.version,requestId:randomUUID(),previewHash:p.previewHash}),/final authorization revoked/);f.seal.assertCurrent=original;assert.equal(applied,true)
 assert.deepEqual(await f.current(),before);assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_selections where owner_id=$1',[f.actor.ownerId])).rows[0].n,0)
 const file=(await readdir(f.root,{recursive:true})).find(p=>p.includes(f.first.contentHash)&&p.endsWith('.md'));assert.ok(file);await writeFile(join(f.root,file),'tampered')
 await assert.rejects(f.preview(),{code:'teloa/storage-corrupt'});assert.deepEqual(await f.current(),before)
})
test('整包恢复的真实 API 在回包丢失后沿原请求恢复，不再次切换后来采用',async t=>{
 const f=await fixture(t),handler=createTeamConfigurationRestoreHandler(f.actor.ownerId,async()=>['general'],async()=>f.service),store=new Map<string,string>(),storage={getItem:(k:string)=>store.get(k)??null,setItem:(k:string,v:string)=>{store.set(k,v)},removeItem:(k:string)=>{store.delete(k)}};let lost=true
 const api=createTeamConfigurationRestoreApi(async(endpoint,payload)=>{const value=await handler(endpoint,payload,f.seal);if(endpoint.endsWith('/confirm')&&lost){lost=false;throw Error('response lost')}return value},f.actor.ownerId,{read:()=>storage.getItem('request'),write:value=>storage.setItem('request',value),clear:()=>storage.removeItem('request')})
 const p=await api.preview('general',f.firstTeam.version);await assert.rejects(api.confirm(p),/response lost/);const applied=(await f.current()).revision!;await f.edit('# 提交后的新编辑');const current=await f.current();const restored=await api.recover('general',f.firstTeam.version);assert.equal(restored.result.version,applied.version);assert.deepEqual(await f.current(),current)
})

test('恢复后包再次导入会替换采用且使旧编辑失效，不覆盖旧归档；预览后采用变化使导入确认失效',async t=>{
 const f=await fixture(t),scope={roleIds:[f.roleId],originResourceIds:[f.resource.id]},before=await previewEmployeeKnowledgeImportResetInTransaction(pool,f.actor.ownerId,scope)
 await f.restore();const selected=await f.read(),db=await pool.connect()
 try{await db.query('begin');await assert.rejects(confirmEmployeeKnowledgeImportResetInTransaction(db,f.actor.ownerId,{...scope,expectedDigest:before.digest,resetId:randomUUID(),now:identity.now()}),{code:'teloa/version-conflict'});await db.query('rollback')}finally{db.release()}
 const candidate=await f.reset('# 又一个包版本');assert.equal((await f.read()).resource.id,candidate.id)
 await assert.rejects(f.employee.revise(f.actor,{requestId:randomUUID(),...cas(selected),markdown:'# 旧编辑'}),{code:'teloa/version-conflict'})
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_archives where owner_id=$1',[f.actor.ownerId])).rows[0].n,1)
 await f.restore();assert.equal((await f.read()).markdown,f.first.markdown)
})
test('相同确认并发只生成一次采用；无适配器与共享员工保持阻塞',async t=>{
 const f=await fixture(t),p=await f.preview(),command={scope:'general',version:f.firstTeam.version,requestId:randomUUID(),previewHash:p.previewHash},unsupported=new TeamConfigurationRestoreService(pool,identity,f.roles,f.lifecycle,{authorize:async()=>f.seal})
 assert.ok((await unsupported.preview(f.actor,{scope:'general',version:f.firstTeam.version})).blockers.some(b=>b.code==='unsupported-change'))
 const results=await Promise.all([f.service.confirm(f.actor,command),f.service.confirm(f.actor,command)]);assert.deepEqual(results[0],results[1]);assert.equal((await f.read()).selectionRevision,1)
 await f.edit('# 后续配置');await pool.query("update teloa_roles set definition=jsonb_set(definition,'{scopes}','[\"general\",\"SOC\"]') where owner_id=$1 and id=$2",[f.actor.ownerId,f.roleId])
 const shared=await f.preview();assert.ok(shared.blockers.some(b=>b.layer==='knowledge-adoptions'&&b.code==='shared-employee'));const before=await f.current();await assert.rejects(f.service.confirm(f.actor,{...command,requestId:randomUUID(),previewHash:shared.previewHash}),{code:'teloa/conflict'});assert.deepEqual(await f.current(),before)
})
test('只读准备、被修改的准备结果和跨事务复用都不能提交采用',async t=>{
 const f=await fixture(t),db=await pool.connect();let prepared:Awaited<ReturnType<typeof f.adapter.prepareInTransaction>>
 try{await db.query('begin');const comparison=await f.history.compareInTransaction(db,f.actor,{scope:'general',version:f.firstTeam.version}),readonly=await f.adapter.prepareInTransaction(db,f.actor,comparison);await assert.rejects(f.adapter.applyInTransaction(db,f.actor.ownerId,readonly),{code:'teloa/forbidden'});await db.query('rollback')
  await db.query('begin');const outer=await beginTeamConfigurationChange(db,f.actor.ownerId,['general']);prepared=await f.adapter.prepareInTransaction(db,f.actor,comparison,true,outer);const before=prepared.previews[0]!.available;prepared.previews[0]!.available=!before;await assert.rejects(f.adapter.applyInTransaction(db,f.actor.ownerId,prepared),{code:'teloa/forbidden'});prepared.previews[0]!.available=before;await db.query('rollback')
  await db.query('begin');await assert.rejects(f.adapter.applyInTransaction(db,f.actor.ownerId,prepared),{code:'teloa/forbidden'});await db.query('rollback')
 }finally{await db.query('rollback');db.release()}
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_selections where owner_id=$1',[f.actor.ownerId])).rows[0].n,0)
})
test('恢复缓存的包原始正文不依赖外部来源，撤回仍即时拒绝',async t=>{
 const f=await fixture(t);await f.reset('# 新包');f.texts.delete(f.resource.sourceId);await f.restore(1);assert.equal((await f.read()).markdown,'# 包原始正文')
 await f.resources.withdraw(f.actor,{resourceId:f.resource.id,expectedVersion:1});await assert.rejects(f.read(),{code:'teloa/resource-withdrawn'})
})
test('重新采用归档正文后沿现有索引协调器建立索引，只索引当前采用并受撤权限制',async t=>{
 const f=await fixture(t),indexes=new RetrievalIndexService(pool,f.resources,identity),embedder={profileHash:'a'.repeat(64),embed:async(_kind:string,texts:readonly string[])=>texts.map(()=>{const v=new Float32Array(1024);v[0]=1;return v})}
 await pool.query('insert into teloa_retrieval_enrollments values($1,$2,$3)',[f.actor.ownerId,f.resource.sourceId,identity.now()])
 await f.reset('# 新包');await f.edit('# 后来的副本');await f.restore();const result=await indexes.buildPending(f.actor,embedder,new AbortController().signal);assert.equal(result.failed,0)
 assert.ok((await pool.query("select 1 from teloa_retrieval_indexes where owner_id=$1 and resource_id=$2 and state='ready'",[f.actor.ownerId,f.first.resource.id])).rowCount)
 assert.equal((await pool.query('select count(*)::int n from teloa_retrieval_indexes where owner_id=$1 and resource_id=$2',[f.actor.ownerId,f.latest.resource.id])).rows[0].n,0)
 const db=await pool.connect();try{await db.query('begin');assert.equal((await f.resources.readForIndexInTransaction(db,f.actor,f.first.resource.id)).text,f.first.markdown);await db.query('commit')}finally{db.release()}
 await f.resources.withdraw(f.actor,{resourceId:f.first.resource.id,expectedVersion:1});const client=await pool.connect();try{await assert.rejects(f.resources.readForIndexInTransaction(client,f.actor,f.first.resource.id),{code:'teloa/resource-withdrawn'})}finally{client.release()}
})
async function prepareKnowledgeRun(f:Awaited<ReturnType<typeof fixture>>,roleVersion:number){
 const {TaskService}=await import('../src/work/tasks.ts'),{TaskRunService}=await import('../src/work/task-runs.ts'),{ObjectConversationService}=await import('../src/work/object-conversations.ts')
 const owner=f.actor.ownerId,task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'知识读取',goal:'核对资料',scope:'general'},assignee:{roleId:f.roleId,expectedVersion:roleVersion}})
 const sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({ownerId:owner,id:conversationId,sessionId,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[]})
 const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:f.roleId,expectedRoleVersion:roleVersion,sessionId,expectedLinkVersion:1},undefined,async(target,employee,db)=>f.resources.executionKnowledgeInTransaction(db,{...f.actor,kind:'agent'},['general'],employee.knowledge,undefined,target.fixedKnowledgeRead),undefined,async()=> 'default-agent')
 return {runs,run}
}

test('真实在途任务保留原正文，新任务采用归档旧版；原运行许可不因配置恢复被替换',async t=>{
 const f=await fixture(t);await f.reset('# 新包');const latest=await f.edit('# 新包员工修改'),role=(await f.lifecycle.change(f.actor.ownerId,{roleId:f.roleId,expectedVersion:1,action:'resume',reason:'准备完成'})).role
 const before=await prepareKnowledgeRun(f,role.version),lease=await before.runs.executionAdmission(f.actor.ownerId,before.run.id);assert.equal(before.run.knowledge[0]!.id,latest.resource.id)
 await f.restore();lease.assertCurrent();const after=await prepareKnowledgeRun(f,role.version);assert.equal(after.run.knowledge[0]!.id,f.first.resource.id);assert.equal(after.run.knowledge[0]!.text,f.first.markdown)
 const claimed=await before.runs.claim(f.actor.ownerId,{runId:before.run.id});assert.equal(claimed.dispatch,true);assert.deepEqual(claimed.run.knowledge,before.run.knowledge)
})
