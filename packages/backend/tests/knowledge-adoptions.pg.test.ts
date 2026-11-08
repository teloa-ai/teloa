import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {createPublicReferenceCatalog} from '@teloa/mcp-reference/local'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {IndustryKnowledgeService} from '../src/work/industry-knowledge.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {IndustryReferenceCatalog,combineReferenceCatalogs} from '../src/capabilities/industry-reference-catalog.ts'
import {MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog} from '../src/capabilities/markdown-knowledge-catalog.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {EmployeeKnowledgeService,resolveRuntimeEmployeeKnowledge} from '../src/capabilities/employee-knowledge.ts'
import {KnowledgeAdoptionService} from '../src/work/knowledge-adoptions.ts'
import {RoleService} from '../src/work/roles.ts'
import {assertRoleKnowledgeReady} from '../src/work/role-knowledge-readiness.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {TeamKnowledgeConfigurationRestore} from '../src/work/team-configuration-knowledge-restore.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {packageKnowledgeReadiness} from '../src/work/knowledge-adoption-state.ts'
import {createKnowledgeAdoptionHandler} from '../../harness-dsh/src/knowledge-adoptions.ts'
import {createKnowledgeAdoptionApi} from '../../client/ui-workbench/src/client/knowledge-adoption-api.ts'
import {WorkError,readKnowledgeAdoptionDirectory,readKnowledgeAdoptionReceipt,compareTeamConfiguration,type KnowledgeAdoptionSource,type IndustryUpdateChoices} from '@teloa/contract'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},file=(path:string,text:string)=>({path,bytes:new TextEncoder().encode(text)})
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

async function fixture(t:TestContext){
 const root=await mkdtemp(join(tmpdir(),'teloa-package-knowledge-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const owner=randomUUID(),scope='soc',actor={ownerId:owner,kind:'human' as const,scopeIds:[scope]},market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),roles=new RoleService(pool,identity),history=new TeamConfigurationRevisionService(pool)
 const markdown=new MarkdownKnowledgeService(pool,root,'default',identity),sources=combineReferenceCatalogs(createPublicReferenceCatalog(),new IndustryReferenceCatalog(pool,market,loads),new MarkdownKnowledgeCatalog(markdown)),resources=new ResourceService(pool,sources,identity),knowledge=new IndustryKnowledgeService(pool,identity,loads,sources,resources),employee=new EmployeeKnowledgeService(pool,markdown,resources,identity)
 const roleService=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),knowledge,roles),seal={assertCurrent:()=>{}},service=new KnowledgeAdoptionService(pool,resources,identity,async()=>seal)
 const importPackage=async(version:string,namespace='example')=>{
  const manifest={format:'teloa.business-package/v5',id:'team',identity:{namespace,name:'team'},title:'知识工作',version,domain:scope,scope,description:'知识采用测试',resources:[
   ...[0,1].map(i=>({id:'guide-'+i,identity:{namespace,name:'guide-'+i},kind:'knowledge',title:'知识 '+i,version,required:true,source:{kind:'local',path:'guide-'+i+'.md'}})),
   ...[0,1,2].map(i=>({id:'analyst-'+i,identity:{namespace,name:'analyst-'+i},kind:'role',title:'分析员 '+i,version:'1.0.0',required:true,source:{kind:'local',path:'role-'+i+'.json'}}))],relations:[0,1,2].flatMap(i=>[0,1].map(j=>({kind:'role-knowledge',from:'analyst-'+i,to:'guide-'+j}))),entrypoints:[]}
  return (await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'知识工作'},manifestPath:'teloa.json',files:[file('teloa.json',JSON.stringify(manifest)),...[0,1].map(i=>file('guide-'+i+'.md','# 指南 '+version+' / '+i)),...[0,1,2].map(i=>file('role-'+i+'.json',JSON.stringify({format:'teloa.role/v1',name:'分析员 '+i,kind:'employee',duty:'分析',dataScope:'资料',executionScope:'代拟'})))],references:[]})).content
 }
 const loadPackage=async(version:string,namespace='example')=>{const content=await importPackage(version,namespace),space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner),load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}}),instances=[];for(const item of load.items.filter(i=>i.kind==='knowledge'))instances.push(await knowledge.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:item.instanceId}));return {load,instances,content}}
 const old=await loadPackage('1.0.0'),next=await loadPackage('2.0.0')
 const createRole=async(i:number)=>(await roleService.instantiate(owner,{requestId:randomUUID(),loadId:old.load.id,itemInstanceId:old.load.items.find(r=>r.localId==='analyst-'+i)!.instanceId})).role!
 const followers=[await createRole(0),await createRole(1)],source=(target=next):KnowledgeAdoptionSource=>({kind:'select',changes:old.load.items.filter(i=>i.kind==='knowledge').map(i=>({loadId:old.load.id,itemInstanceId:i.instanceId,targetResourceId:target.instances.find(k=>k.itemLocalId===i.localId)!.resource!.id}))})
 const command=async(selected=source())=>({requestId:randomUUID(),source:selected,expectedImpactDigest:(await service.preview(actor,{source:selected})).impactDigest}),change=async(selected=source())=>service.change(actor,await command(selected)),read=(i=0)=>employee.read(actor,{roleId:followers[i]!.id,resourceId:old.instances[0]!.resource!.id})
 return {owner,scope,actor,market,loads,roles,history,resources,knowledge,employee,service,seal,old,next,followers,createRole,source,command,change,read,loadPackage,importPackage}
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
 for(const version of ['3.0.0','4.0.0']){const content=await f.importPackage(version);current=(await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:current.id,candidateContentId:content.id,expectedMappingHash:current.mappingHash,choices})).successor;assert.ok((await f.service.directory(f.actor,{loadId:current.id})).items.every(s=>f.next.instances.some(i=>i.resource!.id===s.current.id)))}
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
