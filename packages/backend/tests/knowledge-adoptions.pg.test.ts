import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {createPublicReferenceCatalog} from '@teloa/mcp-reference/local'
import {ReferenceCatalog} from '@teloa/mcp-reference/catalog'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {MarketKnowledgeCatalog} from '../src/capabilities/market-knowledge.ts'
import {BusinessScopeService} from '../src/work/business-scopes.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {IndustryKnowledgeService} from '../src/work/industry-knowledge.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {IndustryReferenceCatalog,combineReferenceCatalogs} from '../src/capabilities/industry-reference-catalog.ts'
import {MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog} from '../src/capabilities/markdown-knowledge-catalog.ts'
import {KnowledgeTreeService} from '../src/capabilities/knowledge-tree.ts'
import {withResourceManagement} from '../src/capabilities/resource-management.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {EmployeeKnowledgeService,resolveRuntimeEmployeeKnowledge} from '../src/capabilities/employee-knowledge.ts'
import {KnowledgeAdoptionService} from '../src/work/knowledge-adoptions.ts'
import {RoleService} from '../src/work/roles.ts'
import {assertRoleKnowledgeReady} from '../src/work/role-knowledge-readiness.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {TeamPackageRestorationPlanner} from '../src/work/team-configuration-package-restore.ts'
import {TeamKnowledgeConfigurationRestore} from '../src/work/team-configuration-knowledge-restore.ts'
import {TeamPurgeImpactService} from '../src/work/team-purge-impact.ts'
import {TeamPurgeService} from '../src/work/team-purge.ts'
import {ProjectService} from '../src/work/projects.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {packageKnowledgeReadiness} from '../src/work/knowledge-adoption-state.ts'
import {createKnowledgeAdoptionHandler} from '../../harness-dsh/src/knowledge-adoptions.ts'
import {createKnowledgeAdoptionApi} from '../../client/ui-workbench/src/client/knowledge-adoption-api.ts'
import {createMarketLibraryHandler} from '../../harness-dsh/src/market-library.ts'
import {createMarketLibraryApi} from '../../client/ui-workbench/src/client/market-library-api.ts'
import {createResourceApi} from '../../client/ui-workbench/src/client/resource-api.ts'
import {listMarketLibraryAdoptions} from '../src/work/market-configuration-adoptions.ts'
import {WorkError,readKnowledgeAdoptionDirectory,readKnowledgeAdoptionReceipt,compareTeamConfiguration,type KnowledgeAdoptionSource,type IndustryUpdateChoices} from '@teloa/contract'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},file=(path:string,text:string)=>({path,bytes:new TextEncoder().encode(text)})
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

async function fixture(t:TestContext,knowledgeCount=2,withEmployees=true){
 const knowledgeIndices=Array.from({length:knowledgeCount},(_,i)=>i)
 const root=await mkdtemp(join(tmpdir(),'teloa-package-knowledge-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const owner=randomUUID(),scope='soc',actor={ownerId:owner,kind:'human' as const,scopeIds:[scope]},market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),roles=new RoleService(pool,identity),history=new TeamConfigurationRevisionService(pool)
 const markdown=new MarkdownKnowledgeService(pool,root,'default',identity),sources=combineReferenceCatalogs(createPublicReferenceCatalog(),new IndustryReferenceCatalog(pool,market,loads),new MarkdownKnowledgeCatalog(markdown),undefined,undefined,new MarketKnowledgeCatalog(pool)),resources=new ResourceService(pool,sources,identity),knowledge=new IndustryKnowledgeService(pool,identity,loads,sources,resources),employee=new EmployeeKnowledgeService(pool,markdown,resources,identity)
 const roleService=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),knowledge,roles),seal={assertCurrent:()=>{}},service=new KnowledgeAdoptionService(pool,resources,identity,async()=>seal)
 const importPackage=async(version:string,namespace='example')=>{
  const manifest={format:'teloa.business-package/v5',id:'team',identity:{namespace,name:'team'},title:'知识工作',version,domain:scope,scope,description:'知识采用测试',resources:[
   ...knowledgeIndices.map(i=>({id:'guide-'+i,identity:{namespace,name:'guide-'+i},kind:'knowledge',title:'知识 '+i,version,required:true,source:{kind:'local',path:'guide-'+i+'.md'}})),
   ...[0,1,2].map(i=>({id:'analyst-'+i,identity:{namespace,name:'analyst-'+i},kind:'role',title:'分析员 '+i,version:'1.0.0',required:true,source:{kind:'local',path:'role-'+i+'.json'}}))],relations:[0,1,2].flatMap(i=>knowledgeIndices.map(j=>({kind:'role-knowledge',from:'analyst-'+i,to:'guide-'+j}))),entrypoints:[]}
  return (await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'知识工作'},manifestPath:'teloa.json',files:[file('teloa.json',JSON.stringify(manifest)),...knowledgeIndices.map(i=>file('guide-'+i+'.md','# 指南 '+version+' / '+i)),...[0,1,2].map(i=>file('role-'+i+'.json',JSON.stringify({format:'teloa.role/v1',name:'分析员 '+i,kind:'employee',duty:'分析',dataScope:'资料',executionScope:'代拟'})))],references:[]})).content
 }
 const loadPackage=async(version:string,namespace='example')=>{const content=await importPackage(version,namespace),space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner),load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}}),unprepared=(await history.current(actor,{scope})).revision!,instances=[];for(const item of load.items.filter(i=>i.kind==='knowledge'))instances.push(await knowledge.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:item.instanceId}));return {load,instances,content,unprepared}}
 const old=await loadPackage('1.0.0'),next=await loadPackage('2.0.0')
 const createRole=async(i:number)=>(await roleService.instantiate(owner,{requestId:randomUUID(),loadId:old.load.id,itemInstanceId:old.load.items.find(r=>r.localId==='analyst-'+i)!.instanceId})).role!
 const followers=withEmployees?[await createRole(0),await createRole(1)]:[],source=(target=next):KnowledgeAdoptionSource=>({kind:'select',changes:old.load.items.filter(i=>i.kind==='knowledge').map(i=>({loadId:old.load.id,itemInstanceId:i.instanceId,targetResourceId:target.instances.find(k=>k.itemLocalId===i.localId)!.resource!.id}))})
 const command=async(selected=source())=>({requestId:randomUUID(),source:selected,expectedImpactDigest:(await service.preview(actor,{source:selected})).impactDigest}),change=async(selected=source())=>service.change(actor,await command(selected)),read=(i=0)=>employee.read(actor,{roleId:followers[i]!.id,resourceId:old.instances[0]!.resource!.id})
 return {owner,scope,actor,market,loads,roles,history,resources,knowledge,markdown,root,employee,service,seal,old,next,followers,createRole,source,command,change,read,loadPackage,importPackage}
}

test('独立批量采用只改变所选使用方；员工实际正文、启用检查、新员工与团队修订采用新版本',async t=>{
 const f=await fixture(t),directory=readKnowledgeAdoptionDirectory(await f.service.directory(f.actor,{loadId:f.old.load.id}));assert.equal(directory.items.length,2);assert.equal(directory.candidates.length,4);assert.ok(directory.targets.every(v=>v.resourceIds.length===2))
 const command=await f.command(),preview=await f.service.preview(f.actor,{source:command.source});assert.ok(preview.changes.every(c=>c.employees.length===2&&c.employees.every(e=>e.action==='follow')))
 const [a,b]=await Promise.all([f.service.change(f.actor,command),f.service.change(f.actor,command)]);assert.deepEqual(a,b);readKnowledgeAdoptionReceipt(a)
 assert.equal((await f.read()).markdown,'# 指南 2.0.0 / 0');assert.equal((await f.knowledge.get(f.owner,{instanceId:f.old.instances[0]!.id})).resource!.id,f.old.instances[0]!.resource!.id)
 const resolved=await resolveRuntimeEmployeeKnowledge(pool,f.owner,f.followers[0]!),actual=await f.resources.executionKnowledge({...f.actor,kind:'agent'},[f.scope],resolved.ids,undefined,resolved.fixedKnowledgeRead);assert.deepEqual(actual.map(r=>r.text).sort(),['# 指南 2.0.0 / 0','# 指南 2.0.0 / 1'])
 const db=await pool.connect();try{await db.query('begin');await assertRoleKnowledgeReady(db,f.owner,f.followers[0]!,{verify:async(client,owner,role,ids)=>{for(const id of ids)await f.resources.readFixedInTransaction(client,f.actor,id)}});await db.query('commit')}finally{db.release()}
 const created=await f.createRole(2);assert.deepEqual(created.knowledge.sort(),f.next.instances.map(i=>i.resource!.id).sort())
 const current=(await f.history.current(f.actor,{scope:f.scope})).revision!.snapshot;assert.ok('knowledge'in current);assert.equal(current.knowledge.packages.filter(p=>p.loadId===f.old.load.id&&f.next.instances.some(i=>i.resource!.id===p.resourceId)).length,2)
 const restore:KnowledgeAdoptionSource={kind:'restore',requestId:a.requestId};await f.change(restore);assert.equal((await f.read()).markdown,'# 指南 1.0.0 / 0');assert.equal((await f.service.directory(f.actor,{loadId:f.next.load.id})).items[0]!.revision,0)
 await f.change();const before=await f.service.directory(f.actor,{loadId:f.old.load.id});assert.deepEqual(await f.service.change(f.actor,command),a);assert.deepEqual(await f.service.directory(f.actor,{loadId:f.old.load.id}),before)
 await assert.rejects(pool.query('delete from teloa_package_knowledge_adoption_history where owner_id=$1',[f.owner]),/immutable/)
})

test('清除归档团队的包知识与采用历史，同一市场发行在其他业务仍可读取',async t=>{
 const f=await fixture(t),{owner,scope,actor,market,loads,seal}=f
 const otherScope='another-knowledge-team',space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 await BusinessScopeService.ensure(pool,owner,{scope:otherScope,title:'独立知识团队',kind:'domain',spaceId:space.id})
 const library=new MarketLibraryService(pool,market,identity),entry=(await library.install(owner,{requestId:randomUUID(),contentId:f.next.content.id,contentHash:f.next.content.hash,resourceIds:['guide-0']})).resources[0]!.entry
 const prepare=(scope:string)=>library.prepareKnowledge(owner,{requestId:randomUUID(),scope,entryIds:[entry.id]},()=>{})
 const local=(await prepare(scope)).items[0]!,outside=(await prepare(otherScope)).items[0]!
 const original=f.old.load.items.find(item=>item.localId==='guide-0')!
 await f.change({kind:'select',changes:[{loadId:f.old.load.id,itemInstanceId:original.instanceId,targetResourceId:local.resourceId}]})
 assert.equal((await f.read()).markdown,'# 指南 2.0.0 / 0')
 const projects=new ProjectService(pool,identity),fields={scope:otherScope,title:'仍在引用资料的项目',goal:'核对资料',dueDate:null,state:'planning',links:[]}
 const project=await projects.create(owner,{requestId:randomUUID(),fields:{...fields,references:[{scope,kind:'resource',id:local.resourceId}]}})
 const archiveRequestId=randomUUID()
 await loads.unload(owner,{requestId:randomUUID(),loadId:f.old.load.id,expectedMappingHash:f.old.load.mappingHash})
 await loads.unload(owner,{requestId:archiveRequestId,loadId:f.next.load.id,expectedMappingHash:f.next.load.mappingHash})
 const impacts=new TeamPurgeImpactService(pool,async({references})=>{
  assert.deepEqual(references,[])
  return {state:'observed',direct:0,descendants:0,shared:0,unresolved:0,stored:0,attached:0,missing:0,unsupported:0,bytes:0,unknownBytes:0,independentForks:0,evidenceHash:'b'.repeat(64)}
 })
 const purge=new TeamPurgeService(pool,identity,impacts,{prepare:async()=>({evidenceHash:'b'.repeat(64),blockedBy:[],sessions:[]}),purge:async()=>assert.fail('没有原生会话')})
 const impact=await impacts.inspect(actor,{scope}),request={scope,archiveRequestId,requestId:randomUUID(),impactHash:impact.impactHash}
 assert.equal(impact.affected.find(item=>item.kind==='knowledge')?.count,5)
 assert.ok(impact.recoveryPoints.total>0)
 await assert.rejects(purge.execute(actor,request,seal,AbortSignal.timeout(20000)),{code:'teloa/dependency-unavailable',details:{reason:'team-purge-unsupported-areas',areas:['shared-knowledge']}})
 assert.equal(await purge.status(owner,{scope},seal),null)
 assert.equal((await f.resources.executionKnowledge(actor,[scope],[local.resourceId]))[0]!.text,'# 指南 2.0.0 / 0')
 await projects.edit(owner,{projectId:project.id,expectedVersion:project.version,fields:{...fields,references:[]}})
 const result=await purge.execute(actor,request,seal,AbortSignal.timeout(20000))
 assert.equal(result.state,'completed');assert.deepEqual(await purge.status(owner,{scope},seal),result)
 for(const table of ['teloa_knowledge_adoption_requests','teloa_package_knowledge_adoption_history','teloa_industry_knowledge_instances','teloa_resource_drafts','teloa_employee_knowledge_selections']){
  assert.equal((await pool.query(`select 1 from ${table} where owner_id=$1`,[owner])).rowCount,0,table)
 }
 const outsideActor={...actor,scopeIds:[otherScope]}
 assert.deepEqual((await pool.query('select id from teloa_resources where owner_id=$1',[owner])).rows,[{id:outside.resourceId}])
 assert.equal((await f.resources.executionKnowledge(outsideActor,[otherScope],[outside.resourceId]))[0]!.text,'# 指南 2.0.0 / 0')
 assert.deepEqual((await prepare(otherScope)).items,[outside])
 assert.equal((await market.get(actor,{contentId:f.next.content.id})).hash,f.next.content.hash)
})

test('清除员工编辑副本及本机资料的实际文件，旧回滚版本和其他业务的同正文各按原身份处理',async t=>{
 const f=await fixture(t,1),{owner,scope,actor,loads,markdown,root,seal}=f
 const source=await f.read(),edited=(await f.employee.revise(actor,{requestId:randomUUID(),roleId:source.roleId,resourceId:source.resourceId,
  expectedBodyVersion:source.bodyVersion,expectedContentHash:source.contentHash,markdown:'# 员工校正的值班规则'})).document
 const title='团队本机说明',text='# 业务专用说明',paste=(actor:typeof f.actor,title:string,text:string)=>markdown.createPaste(actor,{requestId:randomUUID(),title,category:'reference',topics:[],scopeIds:actor.scopeIds,markdown:text})
 const own=await paste(actor,title,text),outsideActor={...actor,scopeIds:['general']},outside=await paste(outsideActor,'其他资料',text)
 const revised=await markdown.revise(actor,{requestId:randomUUID(),knowledgeId:own.item.id,expectedVersion:1,markdown:'# 业务说明第二版'})
 await markdown.restore(actor,{requestId:randomUUID(),knowledgeId:own.item.id,expectedVersion:2,version:1})
 const tree=new KnowledgeTreeService(pool,'default',identity),visible=await tree.list(actor,{}),page=visible.nodes.find(node=>node.type==='page'&&node.knowledgeId===own.item.id)!
 await tree.renameNode(actor,{requestId:randomUUID(),nodeId:page.id,title:'已编辑的目录标题',expectedDirectoryRevision:visible.space.directoryRevision})
 const folder=await withResourceManagement({ownerId:owner,scope,assertCurrent:async()=>{}},true,()=>tree.createFolder(actor,{requestId:randomUUID(),parentId:visible.space.rootNodeId,
  title:'团队资料目录',expectedDirectoryRevision:visible.space.directoryRevision+1}))
 await tree.moveNode(actor,{requestId:randomUUID(),nodeId:page.id,parentId:folder.node.id,expectedDirectoryRevision:folder.space.directoryRevision})
 const archiveRequestId=randomUUID()
 await loads.unload(owner,{requestId:randomUUID(),loadId:f.old.load.id,expectedMappingHash:f.old.load.mappingHash})
 await loads.unload(owner,{requestId:archiveRequestId,loadId:f.next.load.id,expectedMappingHash:f.next.load.mappingHash})
 const impacts=new TeamPurgeImpactService(pool,async({references})=>{
  assert.deepEqual(references,[])
  return {state:'observed',direct:0,descendants:0,shared:0,unresolved:0,stored:0,attached:0,missing:0,unsupported:0,bytes:0,unknownBytes:0,independentForks:0,evidenceHash:'b'.repeat(64)}
 })
 let interrupt=true
 const purge=new TeamPurgeService(pool,identity,impacts,{prepare:async()=>({evidenceHash:'b'.repeat(64),blockedBy:[],sessions:[]}),purge:async()=>assert.fail('没有原生会话')},
  {purgeFile:async(file,check)=>{await markdown.purgeFile(file,check);if(check&&interrupt){interrupt=false;throw Error('清除正文后中断')}}})
 const impact=await impacts.inspect(actor,{scope}),request={scope,archiveRequestId,requestId:randomUUID(),impactHash:impact.impactHash}
 assert.equal(impact.affected.find(item=>item.kind==='knowledge-sources')?.count,2)
 const ownFile=join(root,'workspaces','default','knowledge',own.item.id,'versions',own.version.contentHash+'.md')
 await writeFile(ownFile,'# 已被替换的文件')
 await assert.rejects(purge.execute(actor,request,seal,AbortSignal.timeout(20000)),{code:'teloa/dependency-unavailable',details:{reason:'team-purge-unsupported-areas',areas:['knowledge-sources']}})
 assert.equal(await purge.status(owner,{scope},seal),null)
 await writeFile(ownFile,text)
 await assert.rejects(purge.execute(actor,request,seal,AbortSignal.timeout(20000)),/清除正文后中断/)
 assert.equal((await purge.status(owner,{scope},seal))?.state,'started')
 const result=await purge.execute(actor,request,seal,AbortSignal.timeout(20000));assert.equal(result.state,'completed')
 assert.deepEqual(await purge.status(owner,{scope},seal),result)
 const paths=[[edited.knowledgeId!,edited.contentHash],[edited.knowledgeId!,source.contentHash],[own.item.id,own.version.contentHash],[own.item.id,revised.version.contentHash]] as const
 for(const [id,digest] of paths)await assert.rejects(readFile(join(root,'workspaces','default','knowledge',id,'versions',digest+'.md')),{code:'ENOENT'})
 assert.equal((await markdown.readVersion(outsideActor,{knowledgeId:outside.item.id,version:1})).markdown,text)
 assert.deepEqual((await tree.list(outsideActor,{})).nodes.flatMap(node=>node.type==='page'?[node.knowledgeId]:[]),[outside.item.id])
 assert.ok(!(await tree.list(outsideActor,{})).nodes.some(node=>node.id===folder.node.id))
 assert.equal((await pool.query('select 1 from teloa_employee_knowledge_operations where owner_id=$1',[owner])).rowCount,0)
 assert.equal((await pool.query('select 1 from teloa_knowledge_directory_operations where owner_id=$1',[owner])).rowCount,0)
})

test('员工自己的修改继续采用，包原文使用者跟随；切换期间的编辑让旧预览失效',async t=>{
 const f=await fixture(t),command=await f.command(),first=await f.read(1),custom=(await f.employee.revise(f.actor,{requestId:randomUUID(),roleId:first.roleId,resourceId:first.resourceId,expectedBodyVersion:first.bodyVersion,expectedContentHash:first.contentHash,markdown:'# 员工定制规则'})).document
 await assert.rejects(f.service.change(f.actor,command),{code:'teloa/version-conflict'})
 const preview=await f.service.preview(f.actor,{source:f.source()});assert.ok(preview.changes.some(c=>c.employees.some(e=>e.roleId===f.followers[1]!.id&&e.action==='preserve')))
 const receipt=await f.change();assert.equal((await f.read(1)).resource.id,custom.resource.id);assert.equal((await f.read(0)).markdown,'# 指南 2.0.0 / 0')
 await f.change({kind:'restore',requestId:receipt.requestId});assert.equal((await f.read(1)).resource.id,custom.resource.id)
})

test('同名异身份、越域、旧采用代次与最终授权失效均拒绝，失败不留下采用或修订',async t=>{
 const f=await fixture(t),other=await f.loadPackage('1.0.0','other'),bad=f.source(other)
 await assert.rejects(f.service.preview(f.actor,{source:bad}),{code:'teloa/conflict'});await assert.rejects(f.service.directory({...f.actor,scopeIds:['general']},{loadId:f.old.load.id}),{code:'teloa/forbidden'})
 const old=await f.command(),a=await f.change();await f.change({kind:'restore',requestId:a.requestId});await assert.rejects(f.service.change(f.actor,old),{code:'teloa/version-conflict'})
 const before=await f.service.directory(f.actor,{loadId:f.old.load.id}),command=await f.command();let assertions=0;f.seal.assertCurrent=()=>{if(++assertions===3)throw new WorkError('teloa/forbidden','确认已失效')}
 await assert.rejects(f.service.change(f.actor,command),{code:'teloa/forbidden'});assert.deepEqual(await f.service.directory(f.actor,{loadId:f.old.load.id}),before);assert.equal((await pool.query('select 1 from teloa_knowledge_adoption_requests where owner_id=$1 and request_id=$2',[f.owner,command.requestId])).rowCount,0)
})

test('团队恢复原子切回包级采用及员工正文，保留后来编辑链；撤回的目标不重新获得使用权',async t=>{
 const f=await fixture(t),target=(await f.history.current(f.actor,{scope:f.scope})).revision!;await f.change()
 const first=await f.read(),custom=(await f.employee.revise(f.actor,{requestId:randomUUID(),roleId:first.roleId,resourceId:first.resourceId,expectedBodyVersion:first.bodyVersion,expectedContentHash:first.contentHash,expectedSelectionRevision:first.selectionRevision,expectedEditVersion:first.editVersion,markdown:'# 采用之后的修改'})).document
 const restores=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>f.seal},undefined,undefined,new TeamKnowledgeConfigurationRestore(f.employee,identity),f.service)
 const preview=await restores.preview(f.actor,{scope:f.scope,version:target.version});assert.deepEqual(preview.blockers,[]);assert.equal(preview.packageKnowledgeAdoptions?.flatMap(p=>p.changes).length,2)
 const result=await restores.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash});assert.deepEqual(compareTeamConfiguration(result.result.snapshot,target.snapshot).differences,[]);assert.equal((await f.read()).markdown,'# 指南 1.0.0 / 0')
 assert.equal((await f.employee.readArchive(f.actor,{roleId:first.roleId,resourceId:first.resourceId,archiveId:custom.knowledgeId!,version:custom.bodyVersion})).document.markdown,custom.markdown)
 await f.change();await f.resources.withdraw(f.actor,{resourceId:f.old.instances[0]!.resource!.id,expectedVersion:1})
 const withdrawn=await restores.preview(f.actor,{scope:f.scope,version:target.version});assert.deepEqual(withdrawn.blockers,[]);assert.ok(withdrawn.packageKnowledgeAdoptions!.some(p=>p.changes.some(c=>!c.available)))
 await restores.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:withdrawn.previewHash});await assert.rejects(f.read(),{code:'teloa/resource-withdrawn'})
})

test('连续保留升级传递实际采用，原批次恢复沿血缘定位当前使用方，后续独立修改拒绝旧恢复',async t=>{
 const f=await fixture(t),receipt=await f.change(),choices:IndustryUpdateChoices={resources:{'guide-0':'keep','guide-1':'keep'},roles:{},relations:'keep',entrypoints:'keep',positioning:'candidate'}
 let current=await f.loads.get(f.owner,{loadId:f.old.load.id})
 for(const version of ['3.0.0','4.0.0']){
  const content=await f.importPackage(version),target={loadId:current.id,candidateContentId:content.id,expectedMappingHash:current.mappingHash}
  const comparison=await f.loads.previewUpgrade(f.owner,target)
  assert.deepEqual(comparison.resources.filter(row=>row.id.startsWith('guide-')).map(row=>[row.baseline,row.current,row.candidate,row.change]),
   Array.from({length:2},()=>[current.templateVersion,'2.0.0',version,'conflict']))
  current=(await f.loads.upgrade(f.owner,{...target,requestId:randomUUID(),comparisonDigest:comparison.digest,choices})).successor
  assert.ok((await f.service.directory(f.actor,{loadId:current.id})).items.every(s=>f.next.instances.some(i=>i.resource!.id===s.current.id)))
 }
 const source:KnowledgeAdoptionSource={kind:'restore',requestId:receipt.requestId},preview=await f.service.preview(f.actor,{source});assert.ok(preview.changes.every(c=>c.loadId===current.id));await f.change(source);assert.equal((await f.read()).markdown,'# 指南 1.0.0 / 0')
 assert.equal((await f.service.history(f.actor,{loadId:current.id})).items.length,2)
 await assert.rejects(f.service.preview(f.actor,{source}),{code:'teloa/version-conflict'})
})

test('候选升级归档受影响副本并推进新基线；随后独立采用不被原实例复读改回',async t=>{
 const f=await fixture(t);await f.change();const before=await f.read(1),custom=(await f.employee.revise(f.actor,{requestId:randomUUID(),roleId:before.roleId,resourceId:before.resourceId,expectedBodyVersion:before.bodyVersion,expectedContentHash:before.contentHash,expectedSelectionRevision:before.selectionRevision,expectedEditVersion:before.editVersion,markdown:'# 升级前定制规则'})).document
 const candidate=await f.importPackage('3.0.0'),choices:IndustryUpdateChoices={resources:{'guide-0':'candidate','guide-1':'keep'},roles:{},relations:'keep',entrypoints:'keep',positioning:'candidate'},target={loadId:f.old.load.id,expectedMappingHash:f.old.load.mappingHash,candidateContentId:candidate.id,candidateContentHash:candidate.hash,choices},review=await f.loads.previewKnowledgeReset(f.owner,target)
 assert.equal(review.documents.length,1);const {successor}=await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:target.loadId,expectedMappingHash:target.expectedMappingHash,candidateContentId:candidate.id,choices,knowledgeResetDigest:review.digest}),item=successor.items.find(i=>i.localId==='guide-0')!
 await assert.rejects(resolveRuntimeEmployeeKnowledge(pool,f.owner,f.followers[0]!),{code:'teloa/dependency-unavailable'})
 const installed=await f.knowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:successor.id,itemInstanceId:item.instanceId});assert.equal((await f.read(1)).markdown,'# 指南 3.0.0 / 0')
 assert.equal((await f.employee.readArchive(f.actor,{roleId:before.roleId,resourceId:before.resourceId,archiveId:custom.knowledgeId!,version:custom.bodyVersion})).document.markdown,custom.markdown)
 const source:KnowledgeAdoptionSource={kind:'select',changes:[{loadId:successor.id,itemInstanceId:item.instanceId,targetResourceId:f.old.instances[0]!.resource!.id}]};await f.change(source);const selected=await f.read(),current=(await f.history.current(f.actor,{scope:f.scope})).revision!
 await f.knowledge.get(f.owner,{instanceId:installed.id});assert.equal((await f.read()).resource.id,selected.resource.id);assert.deepEqual((await f.history.current(f.actor,{scope:f.scope})).revision,current)
})

test('真实客户端及本人入口丢失提交响应后只恢复原回执，准备摘要反映采用及当前撤回',async t=>{
 const f=await fixture(t),before=await packageKnowledgeReadiness(pool,f.owner,f.old.load.id),handler=createKnowledgeAdoptionHandler(f.owner,async()=>[f.scope],async()=>f.service)
 let raw:string|null=null,lost=true;const commands:unknown[]=[],journal={read:()=>raw,write:(s:string)=>{raw=s},clear:()=>{raw=null}},call=async(endpoint:string,payload:unknown)=>{const result=await handler(endpoint,payload,f.seal);if(endpoint.endsWith('/change')){commands.push(payload);if(lost){lost=false;throw Error('response lost')}}return result}
 const api=createKnowledgeAdoptionApi(call,f.owner,journal),preview=await api.preview(f.old.load.id,f.source());await assert.rejects(api.change(f.old.load.id,preview),/response lost/);assert.ok(raw)
 const rebuilt=createKnowledgeAdoptionApi(call,f.owner,journal),receipt=await rebuilt.recover();assert.deepEqual(commands[0],commands[1]);assert.equal(raw,null);assert.equal((await f.service.history(f.actor,{loadId:f.old.load.id})).items.length,1)
 const after=await packageKnowledgeReadiness(pool,f.owner,f.old.load.id);assert.notDeepEqual(after,before);assert.ok(Object.values(after).every(s=>s.state==='active'))
 await f.resources.withdraw(f.actor,{resourceId:f.next.instances[0]!.resource!.id,expectedVersion:1});const withdrawn=await packageKnowledgeReadiness(pool,f.owner,f.old.load.id);assert.equal(withdrawn[f.old.instances[0]!.itemInstanceId]!.state,'withdrawn');await assert.rejects(f.read(),{code:'teloa/resource-withdrawn'});assert.equal(receipt.results.length,2)
})

test('创建映射已固定而员工尚未完成时不能切换知识，完成后新员工与既有员工一起跟随',async t=>{
 const f=await fixture(t);let release!:()=>void,entered!:()=>void;const waiting=new Promise<void>(resolve=>{release=resolve}),ready=new Promise<void>(resolve=>{entered=resolve})
 const roles={create:async(...args:Parameters<RoleService['create']>)=>{entered();await waiting;return f.roles.create(...args)},createOrExisting:f.roles.createOrExisting.bind(f.roles),findByRequest:f.roles.findByRequest.bind(f.roles),editInTransaction:f.roles.editInTransaction.bind(f.roles)}
 const service=new IndustryRoleService(pool,identity,f.loads,new IndustryRoleSource(f.market,f.loads),f.knowledge,roles),creating=service.instantiate(f.owner,{requestId:randomUUID(),loadId:f.old.load.id,itemInstanceId:f.old.load.items.find(i=>i.localId==='analyst-2')!.instanceId})
 await ready;try{await assert.rejects(f.service.preview(f.actor,{source:f.source()}),{code:'teloa/conflict'})}finally{release()}
 const result=await creating;await f.change();const content=await f.employee.read(f.actor,{roleId:result.role!.id,resourceId:f.old.instances[0]!.resource!.id});assert.equal(content.markdown,'# 指南 2.0.0 / 0')
})


function teamRestorer(f:Awaited<ReturnType<typeof fixture>>,db=pool){return new TeamConfigurationRestoreService(db,identity,f.roles,new RoleLifecycleService(db,identity),{authorize:async()=>f.seal},undefined,undefined,new TeamKnowledgeConfigurationRestore(f.employee,identity),f.service,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,f.market,undefined,f.service))}
async function inspectTeamPackage(f:Awaited<ReturnType<typeof fixture>>,version:number){const db=await pool.connect();try{await db.query('begin isolation level repeatable read');const comparison=await f.history.compareInTransaction(db,f.actor,{scope:f.scope,version});return await new TeamPackageRestorationPlanner(f.loads,f.market,undefined,f.service).prepareInTransaction(db,f.actor,comparison)}finally{await db.query('rollback');db.release()}}
async function upgradeKept(f:Awaited<ReturnType<typeof fixture>>){const content=await f.importPackage('3.0.0');return (await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:f.old.load.id,candidateContentId:content.id,expectedMappingHash:f.old.load.mappingHash,choices:{resources:Object.fromEntries(f.old.load.items.filter(i=>i.kind==='knowledge').map(i=>[i.localId,'keep' as const])),roles:{},relations:'keep',entrypoints:'keep',positioning:'candidate'}})).successor}
test('跨升级恢复同事务切换包布局、包知识和员工资料绑定，原请求可核对',async t=>{
 const f=await fixture(t),target=(await f.history.current(f.actor,{scope:f.scope})).revision!,independent=await f.change()
 const doc=await f.read(),custom=(await f.employee.revise(f.actor,{requestId:randomUUID(),roleId:doc.roleId,resourceId:doc.resourceId,expectedBodyVersion:doc.bodyVersion,expectedContentHash:doc.contentHash,expectedSelectionRevision:doc.selectionRevision,expectedEditVersion:doc.editVersion,markdown:'# 后来的编辑'})).document
 const library=new MarketLibraryService(pool,f.market,identity,listMarketLibraryAdoptions)
 const installed=await library.install(f.owner,{requestId:randomUUID(),contentId:f.next.content.id,contentHash:f.next.content.hash,resourceIds:['guide-0']})
 const prepared=await library.prepareKnowledge(f.owner,{requestId:randomUUID(),scope:f.scope,entryIds:installed.resources.map(row=>row.entry.id)},()=>{})
 const extra=prepared.items[0]!.resourceId
 const {id,version,ownerId:_,state:_state,createdAt:_created,updatedAt:_updated,...fields}=(await f.roles.get(f.owner,doc.roleId))!
 await f.roles.edit(f.owner,{roleId:id,expectedVersion:version,fields:{...fields,knowledge:[...fields.knowledge,extra]}})
 const latest=(await f.history.current(f.actor,{scope:f.scope})).revision!
 await upgradeKept(f);await inspectTeamPackage(f,target.version);const restore=teamRestorer(f),before=await f.history.current(f.actor,{scope:f.scope}),preview=await restore.preview(f.actor,{scope:f.scope,version:target.version});assert.deepEqual(preview.blockers,[]);assert.equal(preview.packageLayout!.knowledgeVersions!.after.length,2);assert.deepEqual(await f.history.current(f.actor,{scope:f.scope}),before)
 const command={scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash},[receipt,replay]=await Promise.all([restore.confirm(f.actor,command),restore.confirm(f.actor,command)]);assert.deepEqual(receipt,replay);assert.equal((await f.read()).markdown,'# 指南 1.0.0 / 0');assert.equal(receipt.result.snapshot.packages.length,2)
 assert.equal(receipt.result.version,before.revision!.version+1)
 await assert.rejects(f.employee.read(f.actor,{roleId:id,resourceId:extra}),{code:'teloa/forbidden'})
 assert.equal((await f.employee.readArchive(f.actor,{roleId:doc.roleId,resourceId:doc.resourceId,archiveId:custom.knowledgeId!,version:custom.bodyVersion})).document.markdown,custom.markdown)
 const again=await restore.preview(f.actor,{scope:f.scope,version:latest.version});assert.deepEqual(again.blockers,[]);await restore.confirm(f.actor,{scope:f.scope,version:latest.version,requestId:randomUUID(),previewHash:again.previewHash});assert.equal((await f.read()).markdown,custom.markdown)
 assert.equal((await f.employee.read(f.actor,{roleId:id,resourceId:extra})).markdown,'# 指南 2.0.0 / 0')
 const after=await f.history.current(f.actor,{scope:f.scope});assert.deepEqual(await restore.confirm(f.actor,command),receipt);assert.deepEqual(await f.history.current(f.actor,{scope:f.scope}),after)
 await assert.rejects(f.service.preview(f.actor,{source:{kind:'restore',requestId:independent.requestId}}),{code:'teloa/version-conflict'})
 const restored=after.revision!.snapshot.packages.find(p=>p.templateVersion==='1.0.0')!,directory=await f.service.directory(f.actor,{loadId:restored.loadId}),selection:KnowledgeAdoptionSource={kind:'select',changes:directory.items.map(i=>({loadId:restored.loadId,itemInstanceId:i.itemInstanceId,targetResourceId:i.original.id}))};await f.change(selection);assert.equal((await f.read(1)).markdown,'# 指南 1.0.0 / 0');assert.equal((await f.read()).markdown,custom.markdown)
})
test('候选升级后的团队恢复重新采用归档的员工正文，保留升级后的资料',async t=>{
 const f=await fixture(t);await f.change();const doc=await f.read(),custom=(await f.employee.revise(f.actor,{requestId:randomUUID(),roleId:doc.roleId,resourceId:doc.resourceId,expectedBodyVersion:doc.bodyVersion,expectedContentHash:doc.contentHash,expectedSelectionRevision:doc.selectionRevision,expectedEditVersion:doc.editVersion,markdown:'# 升级前的员工工作方法'})).document,target=(await f.history.current(f.actor,{scope:f.scope})).revision!,candidate=await f.importPackage('3.0.0'),choices:IndustryUpdateChoices={resources:{'guide-0':'candidate','guide-1':'keep'},roles:{},relations:'keep',entrypoints:'keep',positioning:'candidate'},command={loadId:f.old.load.id,expectedMappingHash:f.old.load.mappingHash,candidateContentId:candidate.id,candidateContentHash:candidate.hash,choices},review=await f.loads.previewKnowledgeReset(f.owner,command),{successor}=await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:command.loadId,expectedMappingHash:command.expectedMappingHash,candidateContentId:candidate.id,choices,knowledgeResetDigest:review.digest})
 const installed=await f.knowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:successor.id,itemInstanceId:successor.items.find(i=>i.localId==='guide-0')!.instanceId});assert.equal((await f.read()).markdown,'# 指南 3.0.0 / 0')
 const restore=teamRestorer(f),preview=await restore.preview(f.actor,{scope:f.scope,version:target.version});assert.deepEqual(preview.blockers,[]);await restore.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash});assert.equal((await f.read()).markdown,custom.markdown);assert.equal((await f.read(1)).markdown,'# 指南 2.0.0 / 0');assert.equal((await f.resources.getResource(f.actor,{resourceId:installed.resource!.id})).status,'active')
})
test('恢复未准备的知识保留原资料，同时恢复未换加载的采用，并可再次恢复准备后的组合',async t=>{
 const f=await fixture(t),extra=await f.loadPackage('4.0.0'),prepared=(await f.history.current(f.actor,{scope:f.scope})).revision!,restore=teamRestorer(f);await f.change();await inspectTeamPackage(f,extra.unprepared.version);const preview=await restore.preview(f.actor,{scope:f.scope,version:extra.unprepared.version});assert.deepEqual(preview.blockers,[]);assert.equal(preview.packageLayout!.restored[0]!.sourceLoadId,extra.load.id);assert.equal(preview.packageLayout!.knowledgeVersions!.after.length,2);assert.ok(preview.packageLayout!.knowledgeVersions!.after.every(i=>i.loadId===f.old.load.id))
 const result=await restore.confirm(f.actor,{scope:f.scope,version:extra.unprepared.version,requestId:randomUUID(),previewHash:preview.previewHash}),restored=result.result.snapshot.packages.find(p=>p.templateVersion==='4.0.0')!;assert.notEqual(restored.loadId,extra.load.id);assert.ok(restored.items.filter(i=>i.kind==='knowledge').every(i=>i.carriedFrom===null));assert.deepEqual(await packageKnowledgeReadiness(pool,f.owner,restored.loadId),{});assert.equal((await f.read()).markdown,'# 指南 1.0.0 / 0')
 for(const i of extra.instances)assert.equal((await f.resources.getResource(f.actor,{resourceId:i.resource!.id})).status,'active')
 const again=await restore.preview(f.actor,{scope:f.scope,version:prepared.version});assert.deepEqual(again.blockers,[]);await restore.confirm(f.actor,{scope:f.scope,version:prepared.version,requestId:randomUUID(),previewHash:again.previewHash});assert.equal((await f.read()).markdown,'# 指南 1.0.0 / 0')
})

test('跨布局恢复保持当前撤回，预览后的撤回使确认失效，重做预览只恢复配置',async t=>{
 const f=await fixture(t),target=(await f.history.current(f.actor,{scope:f.scope})).revision!;await f.change();await upgradeKept(f);const restore=teamRestorer(f),preview=await restore.preview(f.actor,{scope:f.scope,version:target.version}),command={scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash}
 await f.resources.withdraw(f.actor,{resourceId:f.old.instances[0]!.resource!.id,expectedVersion:1});const before=await f.history.current(f.actor,{scope:f.scope});await assert.rejects(restore.confirm(f.actor,command),{code:'teloa/version-conflict'});assert.deepEqual(await f.history.current(f.actor,{scope:f.scope}),before)
 const next=await restore.preview(f.actor,{scope:f.scope,version:target.version});assert.deepEqual(next.blockers,[]);assert.ok(next.packageLayout!.knowledgeVersions!.after.some(i=>!i.available));await restore.confirm(f.actor,{...command,previewHash:next.previewHash});await assert.rejects(f.read(),{code:'teloa/resource-withdrawn'});assert.equal((await f.resources.getResource(f.actor,{resourceId:f.old.instances[0]!.resource!.id})).status,'withdrawn')
})
test('跨布局知识写入、员工采用、回执或最终授权失败时撤销整次恢复',async t=>{
 for(const failAt of ['package','employee','receipt','authorization']){
  const f=await fixture(t),target=(await f.history.current(f.actor,{scope:f.scope})).revision!;await f.change();await upgradeKept(f);const restore=teamRestorer(f),preview=await restore.preview(f.actor,{scope:f.scope,version:target.version}),command={scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash},before=await f.history.current(f.actor,{scope:f.scope});let hit=false,valid=true
  const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(db,key){if(key==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(db.query,db,args),sql=String(args[0]),matches=failAt==='package'?sql.startsWith('insert into teloa_package_knowledge_adoptions'):failAt==='employee'?sql.startsWith('insert into teloa_employee_knowledge_selections'):sql.startsWith('insert into teloa_team_configuration_restores');if(matches){hit=true;if(failAt==='authorization')valid=false;else throw Error('injected knowledge restoration failure')}return result};const value=Reflect.get(db,key);return typeof value==='function'?value.bind(db):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
  f.seal.assertCurrent=()=>{if(!valid)throw new WorkError('teloa/forbidden','确认撤销')};await assert.rejects(teamRestorer(f,wrapped).confirm(f.actor,command));assert.equal(hit,true,failAt);assert.deepEqual(await f.history.current(f.actor,{scope:f.scope}),before);assert.equal((await f.read()).markdown,'# 指南 2.0.0 / 0');assert.equal((await pool.query('select count(*)::int n from teloa_team_configuration_restores where owner_id=$1',[f.owner])).rows[0].n,0)
  valid=true;await restore.confirm(f.actor,command);assert.equal((await f.read()).markdown,'# 指南 1.0.0 / 0')
 }
})
async function knowledgeWork(f:Awaited<ReturnType<typeof fixture>>){
 const {TaskService}=await import('../src/work/tasks.ts'),{TaskRunService}=await import('../src/work/task-runs.ts'),{ObjectConversationService}=await import('../src/work/object-conversations.ts')
 let role=(await f.roles.get(f.owner,f.followers[0]!.id))!
 if(role.state!=='active')role=(await new RoleLifecycleService(pool,identity,undefined,undefined,undefined,undefined,{verify:async(db,_owner,_role,ids)=>{for(const id of ids)await f.resources.readFixedInTransaction(db,f.actor,id)}}).change(f.owner,{roleId:role.id,expectedVersion:role.version,action:'resume',reason:'准备完成'})).role
 const task=await new TaskService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'核对资料',goal:'知识恢复',scope:f.scope},assignee:{roleId:role.id,expectedVersion:role.version}}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({ownerId:f.owner,id:conversationId,sessionId,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[]}),run=await runs.prepare(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1},undefined,async(target,employee,db)=>f.resources.executionKnowledgeInTransaction(db,{...f.actor,kind:'agent'},[f.scope],employee.knowledge,undefined,target.fixedKnowledgeRead),undefined,async()=>'default-agent')
 return {runs,run}
}

test('资源库知识无需加载来源包即可加入团队、批量切换和恢复，保留在途任务及当前撤回',{timeout:60_000},async t=>{
 const f=await fixture(t),content=await f.importPackage('3.0.0')
 const library=new MarketLibraryService(pool,f.market,identity,listMarketLibraryAdoptions)
 const install=await library.install(f.owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['guide-0','guide-1']})
 const entryIds=install.resources.map(row=>row.entry.id),loadCount=(await f.loads.list(f.owner,{})).items.length
 const original=(await f.history.current(f.actor,{scope:f.scope})).revision!
 const before=await f.service.directory(f.actor,{loadId:f.old.load.id})
 assert.ok(!before.versions.some(item=>item.version==='3.0.0'))
 const stage={requestId:randomUUID(),scope:f.scope,entryIds}
 await assert.rejects(library.prepareKnowledge(f.owner,{...stage,scope:'missing-business'},()=>{}),{code:'teloa/forbidden'})
 await assert.rejects(library.prepareKnowledge(randomUUID(),stage,()=>{}),{code:'teloa/forbidden'})
 await pool.query(`create function test_market_knowledge_receipt_failure() returns trigger language plpgsql as $$
  begin raise exception 'receipt failure';end $$;
  create trigger test_market_knowledge_receipt_failure before insert on teloa_market_knowledge_preparations
  for each row execute function test_market_knowledge_receipt_failure()`)
 try{await assert.rejects(library.prepareKnowledge(f.owner,stage,()=>{}),{code:'teloa/storage-unavailable'})}
 finally{await pool.query('drop trigger test_market_knowledge_receipt_failure on teloa_market_knowledge_preparations;drop function test_market_knowledge_receipt_failure()')}
 assert.equal((await pool.query('select 1 from teloa_market_knowledge_versions where owner_id=$1',[f.owner])).rowCount,0)
 let checks=0
 await assert.rejects(library.prepareKnowledge(f.owner,stage,()=>{
  if(++checks===3)throw new WorkError('teloa/forbidden','本人授权失效')
 }),{code:'teloa/forbidden'})
 assert.equal((await pool.query('select 1 from teloa_market_knowledge_versions where owner_id=$1',[f.owner])).rowCount,0)
 const handler=createMarketLibraryHandler(f.owner,async()=>library)
 let saved:string|null=null,dropResponse=true
 const requests:unknown[]=[],journal={read:()=>saved,write:(value:string)=>{saved=value},clear:()=>{saved=null}}
 const createClient=()=>createMarketLibraryApi(async(endpoint,payload)=>{
  const receipt=await handler(endpoint,payload,()=>{})
  if(endpoint==='market-library/prepare-knowledge'){
   requests.push(payload)
   if(dropResponse){dropResponse=false;throw Error('丢失加入回包')}
  }
  return receipt
 },undefined,()=>stage.requestId,journal)
 await assert.rejects(createClient().prepareKnowledge(f.scope,entryIds),/丢失加入回包/)
 const recovered=await createClient().retryKnowledge()
 assert.deepEqual(requests[0],requests[1])
 assert.equal(saved,null)
 const repeated=await library.prepareKnowledge(f.owner,{...stage,requestId:randomUUID()},()=>{})
 assert.deepEqual(repeated.items,recovered.items)
 assert.equal((await f.loads.list(f.owner,{})).items.length,loadCount)
 assert.deepEqual((await f.history.current(f.actor,{scope:f.scope})).revision,original)
 assert.equal((await f.read()).markdown,'# 指南 1.0.0 / 0')

 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(f.owner),otherScope='second-team'
 await BusinessScopeService.ensure(pool,f.owner,{scope:otherScope,title:'第二团队',kind:'domain',spaceId:space.id})
 await assert.rejects(library.prepareKnowledge(f.owner,{...stage,scope:otherScope},()=>{}),{code:'teloa/conflict'})
 const other=await library.prepareKnowledge(f.owner,{...stage,scope:otherScope,requestId:randomUUID()},()=>{})
 assert.notDeepEqual(other.items,recovered.items)
 await assert.rejects(f.resources.getResource(f.actor,{resourceId:other.items[0]!.resourceId}),{code:'teloa/forbidden'})
 const manual=await f.roles.create(f.owner,{requestId:randomUUID(),fields:{name:'第二团队分析员',kind:'employee',scopes:[otherScope],duty:'核对指南',
  dataScope:'明确绑定的资料',executionScope:'整理要点',skills:[],knowledge:[other.items[0]!.resourceId],
  responsibility:{triggers:['本人交办'],autonomousActions:['读取指定资料'],confirmationPoints:[],escalationRules:[],deliveryChecks:['标明资料版本']}}})
 const manualSelection=await resolveRuntimeEmployeeKnowledge(pool,f.owner,manual)
 assert.deepEqual(manualSelection.ids,[other.items[0]!.resourceId])
 const directory=readKnowledgeAdoptionDirectory(await f.service.directory(f.actor,{loadId:f.old.load.id}))
 assert.equal(directory.versions.filter(item=>item.version==='3.0.0').length,2)
 assert.ok(other.items.every(item=>!directory.candidates.some(resource=>resource.id===item.resourceId)))
 const byEntry=new Map(recovered.items.map(item=>[item.entryId,item.resourceId]))
 const target=Object.fromEntries(install.resources.map(item=>[item.localId,byEntry.get(item.entry.id)!]))
 const document=await f.resources.getResource(f.actor,{resourceId:target['guide-0']!})
 const reader=createResourceApi(async(endpoint,payload)=>{
  assert.equal(endpoint,'resources/read-content')
  return f.resources.readContent(f.actor,payload)
 })
 assert.equal((await reader.readContent!(document,AbortSignal.timeout(5000))).text,'# 指南 3.0.0 / 0')
 const source:KnowledgeAdoptionSource={kind:'select',changes:f.old.load.items.filter(item=>item.kind==='knowledge').map(item=>({
  loadId:f.old.load.id,itemInstanceId:item.instanceId,targetResourceId:target[item.localId]!,
 }))}
 const old=await knowledgeWork(f),adopted=await f.change(source)
 assert.equal((await f.read()).markdown,'# 指南 3.0.0 / 0')
 assert.ok((await library.list(f.owner,{})).moduleAdoptions?.some(row=>row.kind==='knowledge'&&row.source.contentId===content.id&&row.version==='3.0.0'))
 const fresh=await knowledgeWork(f)
 assert.ok(fresh.run.knowledge.every(row=>row.text.includes('3.0.0')))
 const adoptedRevision=(await f.history.current(f.actor,{scope:f.scope})).revision!
 await f.change({kind:'restore',requestId:adopted.requestId})
 const rolledBack=await knowledgeWork(f)
 assert.ok(rolledBack.run.knowledge.every(row=>row.text.includes('1.0.0')))
 const doc=await f.read(),history=await f.employee.history(f.actor,{roleId:doc.roleId,resourceId:doc.resourceId})
 const archived=history.versions.find(row=>row.resourceId===target['guide-0'])
 assert.ok(archived)
 const archivedBody=await f.employee.readArchive(f.actor,{roleId:doc.roleId,resourceId:doc.resourceId,
  archiveId:archived.archiveId,archiveKind:archived.archiveKind,version:archived.version})
 assert.equal(archivedBody.document.markdown,'# 指南 3.0.0 / 0')
 for(const work of [old,fresh]){
  assert.equal((await work.runs.claim(f.owner,{runId:work.run.id})).dispatch,true)
  const execution=await work.runs.executionScope(f.owner,{runId:work.run.id})
  assert.deepEqual(await f.resources.executionKnowledge({...f.actor,kind:'agent'},[f.scope],work.run.knowledge.map(row=>row.id),undefined,execution.fixedKnowledgeRead),work.run.knowledge)
 }
 const restoredBody=await f.employee.restore(f.actor,{requestId:randomUUID(),roleId:doc.roleId,resourceId:doc.resourceId,
  archiveId:archived.archiveId,archiveKind:archived.archiveKind,restoreVersion:archived.version,
  expectedBodyVersion:doc.bodyVersion,expectedContentHash:doc.contentHash,expectedSelectionRevision:doc.selectionRevision,expectedEditVersion:doc.editVersion})
 assert.equal(restoredBody.document.markdown,'# 指南 3.0.0 / 0')
 const restore=teamRestorer(f),preview=await restore.preview(f.actor,{scope:f.scope,version:adoptedRevision.version})
 assert.deepEqual(preview.blockers,[])
 await restore.confirm(f.actor,{scope:f.scope,version:adoptedRevision.version,previewHash:preview.previewHash,requestId:randomUUID()})
 assert.equal((await f.read()).markdown,'# 指南 3.0.0 / 0')
 await upgradeKept(f)
 const crossLayout=await restore.preview(f.actor,{scope:f.scope,version:adoptedRevision.version})
 assert.deepEqual(crossLayout.blockers,[])
 assert.ok(crossLayout.packageLayout?.knowledgeVersions?.after.some(row=>row.resourceId===target['guide-0']))
 await restore.confirm(f.actor,{scope:f.scope,version:adoptedRevision.version,previewHash:crossLayout.previewHash,requestId:randomUUID()})
 assert.equal((await f.read()).markdown,'# 指南 3.0.0 / 0')
 const resourceId=target['guide-0']!
 const withdrawn=await f.resources.withdraw(f.actor,{resourceId,expectedVersion:1})
 assert.equal(withdrawn.status,'withdrawn')
 await assert.rejects(fresh.runs.executionAdmission(f.owner,fresh.run.id),{code:'teloa/resource-withdrawn'})
 await assert.rejects(library.prepareKnowledge(f.owner,{...stage,requestId:randomUUID()},()=>{}),{code:'teloa/resource-withdrawn'})
 assert.equal((await library.prepareKnowledge(f.owner,stage,()=>{})).items.find(item=>item.resourceId===resourceId)?.resourceId,resourceId)
 const otherResource=await f.resources.getResource({...f.actor,scopeIds:[otherScope]},{resourceId:other.items.find(item=>item.entryId===recovered.items.find(item=>item.resourceId===resourceId)!.entryId)!.resourceId})
 assert.equal(otherResource.status,'active')
})

test('跨升级知识恢复保留升级前在途任务的正文，新任务使用恢复后的版本，撤回仍即时阻止执行',async t=>{
 const f=await fixture(t),target=(await f.history.current(f.actor,{scope:f.scope})).revision!;await f.change()
 const before=await knowledgeWork(f),lease=await before.runs.executionAdmission(f.owner,before.run.id);assert.ok(before.run.knowledge.every(k=>k.text.includes('2.0.0')));await upgradeKept(f)
 const restore=teamRestorer(f),preview=await restore.preview(f.actor,{scope:f.scope,version:target.version});assert.deepEqual(preview.blockers,[]);await restore.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash});lease.assertCurrent();const after=await knowledgeWork(f);assert.ok(after.run.knowledge.every(k=>k.text.includes('1.0.0')))
 const claimed=await before.runs.claim(f.owner,{runId:before.run.id});assert.equal(claimed.dispatch,true);assert.deepEqual(claimed.run.knowledge,before.run.knowledge)
 await f.resources.withdraw(f.actor,{resourceId:f.next.instances[0]!.resource!.id,expectedVersion:1});await assert.rejects(before.runs.executionAdmission(f.owner,before.run.id),{code:'teloa/resource-withdrawn'});await assert.rejects(before.runs.executionScope(f.owner,{runId:before.run.id}),{code:'teloa/resource-withdrawn'});await assert.rejects(before.runs.toolPolicy(f.owner,{sessionId:before.run.sessionId}),{code:'teloa/resource-withdrawn'});(await after.runs.executionAdmission(f.owner,after.run.id)).assertCurrent()
})

test('候选包知识接入期间旧任务仍可领取和读取固定正文，新任务等待接入后使用新基线',async t=>{
 const f=await fixture(t);await f.change();const before=await knowledgeWork(f),lease=await before.runs.executionAdmission(f.owner,before.run.id),candidate=await f.importPackage('3.0.0'),choices:IndustryUpdateChoices={resources:{'guide-0':'candidate','guide-1':'keep'},roles:{},relations:'keep',entrypoints:'keep',positioning:'candidate'},command={loadId:f.old.load.id,expectedMappingHash:f.old.load.mappingHash,candidateContentId:candidate.id,candidateContentHash:candidate.hash,choices},review=await f.loads.previewKnowledgeReset(f.owner,command)
 const {successor}=await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:command.loadId,expectedMappingHash:command.expectedMappingHash,candidateContentId:candidate.id,choices,knowledgeResetDigest:review.digest});lease.assertCurrent()
 await assert.rejects(knowledgeWork(f),(error:unknown)=>{assert.ok(error instanceof WorkError);assert.equal(error.details?.reason,'role-knowledge-unprepared');return true})
 const claimed=await before.runs.claim(f.owner,{runId:before.run.id});assert.equal(claimed.dispatch,true);assert.deepEqual(claimed.run.knowledge,before.run.knowledge);(await before.runs.executionAdmission(f.owner,before.run.id)).assertCurrent()
 const target=await before.runs.executionScope(f.owner,{runId:before.run.id}),read=await f.resources.executionKnowledge({...f.actor,kind:'agent'},[f.scope],before.run.knowledge.map(k=>k.id),undefined,target.fixedKnowledgeRead);assert.deepEqual(read,before.run.knowledge)
 await f.knowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:successor.id,itemInstanceId:successor.items.find(i=>i.localId==='guide-0')!.instanceId})
 const after=await knowledgeWork(f);assert.ok(after.run.knowledge.some(k=>k.text.includes('3.0.0')));assert.ok(after.run.knowledge.some(k=>k.text.includes('2.0.0')));assert.ok(before.run.knowledge.every(k=>k.text.includes('2.0.0')))
})

test('本人固定资料撤回后，后续执行、上下文和尚未派发的领取均被阻止',async t=>{
 const {TaskService}=await import('../src/work/tasks.ts'),{TaskRunService}=await import('../src/work/task-runs.ts'),{ObjectConversationService}=await import('../src/work/object-conversations.ts'),{ConversationWorkService}=await import('../src/work/conversation-work.ts')
 const root=await mkdtemp(join(tmpdir(),'teloa-owner-knowledge-'));t.after(()=>rm(root,{recursive:true,force:true}));await writeFile(join(root,'guide.md'),'# 本人原固定资料')
 const owner=randomUUID(),actor={ownerId:owner,kind:'human' as const,scopeIds:['general']},sourceId=randomUUID(),catalog=new ReferenceCatalog(root,[{id:sourceId,title:'资料',file:'guide.md'}]),resources=new ResourceService(pool,catalog,identity),reference=(await catalog.list()).references[0]!,draft=await resources.create(actor,{requestId:randomUUID(),title:'资料',sourceId,sourceVersion:reference.version,scopeIds:['general']}),resource=await resources.apply(actor,{draftId:draft.id,expectedVersion:draft.version}),knowledge=await resources.executionKnowledge(actor,['general'],[resource.id])
 const make=async()=>{
  const source={sessionId:randomUUID(),messageId:'owner-request',messageSeq:1,requestId:randomUUID()},requests=new ConversationWorkService(pool,identity.now,async()=>({ownerId:owner,sessionId:source.sessionId,status:'ready',submitted:true}))
  await requests.reserve(owner,{...source,kind:'task',executor:'general',scope:'general',title:'核对资料',goal:'核对本人提供的资料',sourceText:'使用我的资料核对内容'})
  const task=await new TaskService(pool,identity).createForConversation(owner,{sessionId:source.sessionId,requestId:source.requestId,executor:'general'}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({ownerId:owner,sessionId,id:conversationId,status:'ready'})
  await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const runs=new TaskRunService(pool,identity,inspect),run=await runs.prepareOwner(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,executor:task.executor,sessionId,expectedLinkVersion:1},{agentPresetId:'teloa-standard',knowledge});return {runs,run,task,sessionId}
 }
 const active=await make(),prepared=await make();assert.equal((await active.runs.claim(owner,{runId:active.run.id})).dispatch,true);(await active.runs.executionAdmission(owner,active.run.id)).assertCurrent()
 await resources.withdraw(actor,{resourceId:resource.id,expectedVersion:resource.version})
 await assert.rejects(active.runs.executionAdmission(owner,active.run.id),{code:'teloa/resource-withdrawn'});await assert.rejects(active.runs.executionScope(owner,{runId:active.run.id}),{code:'teloa/resource-withdrawn'});await assert.rejects(active.runs.toolPolicy(owner,{sessionId:active.sessionId}),{code:'teloa/resource-withdrawn'})
 let injected=false;await assert.rejects(active.runs.contextSnapshot(owner,active.sessionId,async()=>{injected=true}),{code:'teloa/resource-withdrawn'});assert.equal(injected,false)
 await assert.rejects(prepared.runs.claim(owner,{runId:prepared.run.id}),{code:'teloa/resource-withdrawn'});assert.equal((await pool.query('select state from teloa_task_runs where id=$1',[prepared.run.id])).rows[0].state,'prepared');assert.equal((await pool.query('select state from teloa_tasks where id=$1',[prepared.task.id])).rows[0].state,prepared.task.state)
})

test('101 项跨布局资料按批写入，每个实际正文只核验一次，历史采用不被移除', {timeout:240000},async t=>{
 const f=await fixture(t,101,false),target=(await f.history.current(f.actor,{scope:f.scope})).revision!,source=f.source();if(source.kind!=='select')throw Error()
 for(let i=0;i<source.changes.length;i+=100)await f.change({kind:'select',changes:source.changes.slice(i,i+100)})
 await upgradeKept(f);const reads:string[]=[],resources=new Proxy(f.resources,{get(target,key){if(key==='readFixedInTransaction')return async(...args:Parameters<ResourceService['readFixedInTransaction']>)=>{reads.push(args[2]);return target.readFixedInTransaction(...args)};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}}),service=new KnowledgeAdoptionService(pool,resources,identity,async()=>f.seal),measured={...f,service},restore=teamRestorer(measured),preview=await restore.preview(f.actor,{scope:f.scope,version:target.version});assert.deepEqual(preview.blockers,[]);assert.equal(preview.packageLayout!.knowledgeVersions!.after.length,101);assert.equal(reads.length,101);assert.equal(new Set(reads).size,101)
 const writes:string[]=[],wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(db,key){if(key==='query')return async(...args:unknown[])=>{const sql=String(args[0]);if(sql.startsWith('insert into teloa_package_knowledge_adoptions'))writes.push(sql);return Reflect.apply(db.query,db,args)};const value=Reflect.get(db,key);return typeof value==='function'?value.bind(db):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 reads.length=0;const before=(await f.history.current(f.actor,{scope:f.scope})).revision!,result=await teamRestorer(measured,wrapped).confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash});assert.equal(writes.length,2);assert.equal(reads.length,202);assert.equal(new Set(reads).size,101);assert.equal(result.result.version,before.version+1)
 assert.equal((await pool.query('select count(*)::int n from teloa_package_knowledge_adoptions where owner_id=$1 and load_id=$2',[f.owner,f.old.load.id])).rows[0].n,101)
})
