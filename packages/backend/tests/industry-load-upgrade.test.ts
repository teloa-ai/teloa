import {createPublicReferenceCatalog} from '@teloa/mcp-reference/local'
import test,{after,before,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {mkdtemp,rm} from 'node:fs/promises'
import {join} from 'node:path'
import type {Pool as PoolType,PoolClient} from 'pg'
import {Pool} from './postgres-test-lifecycle.ts'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {initializeCollaboration} from '../src/work/collaboration.ts'
import {initializeGroupAgentGrants} from '../src/work/group-agent-grants.ts'
import {
 IndustryDataSourceService,IndustryExecutionToolService,IndustryLoadService,IndustryMcpConnectionService,IndustryPluginService,
 IndustryRoleService,IndustryRoleSource,MarketContentStore,PlanService,RoleService,createIndustryLoadSource,
 initializeIndustryDataSources,initializeIndustryExecutionTools,initializeIndustryLoads,initializeIndustryMcpConnections,
 initializeIndustryPlans,initializeIndustryPlugins,initializeIndustryRoles,initializeMarketContents,initializePlanOccurrences,
 initializePlans,initializeRoles,initializeTasks,initializeResources,initializeIndustryKnowledge,IndustryKnowledgeService,IndustryReferenceCatalog,combineReferenceCatalogs,ResourceService,MarkdownKnowledgeService,MarkdownKnowledgeCatalog,EmployeeKnowledgeService,
 type IndustryLoadRecord,
} from '../src/index.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import type {IndustryUpdateChoices,MarketPluginInstallPreview,MarketPluginInstallationState} from '@teloa/contract'
import type {PluginInstallation} from '../src/market/plugin-installations.ts'
import {WorkError} from '@teloa/contract'
import {isEmployeeKnowledgeContent,isEmployeeKnowledgeRevision} from '@teloa/contract'
import {createEmployeeKnowledgeHandler} from '../../harness-dsh/src/employee-knowledge.ts'
import {createEmployeeKnowledgeApi} from '../../client/ui-workbench/src/client/employee-knowledge-api.ts'
import {resolveRuntimeEmployeeKnowledge} from '../src/capabilities/employee-knowledge.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {BusinessConfigurationStore,businessConfigurationHash,initializeBusinessConfigurations} from '../src/work/business-configuration-store.ts'
import {initializeBusinessDefinitions} from '../src/work/business-definition-local.ts'
import {insertBusinessDefinitionVersion} from '../src/work/business-definition-write.ts'
import type {TeamConfigurationRevision} from '@teloa/contract'

let container:StartedPostgreSqlContainer,pool:PoolType
before(async()=>{
 useLocalContainerRuntime()
 container=await new PostgreSqlContainer('postgres:17-alpine').start()
 pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeMarketContents(pool);await initializeIndustryLoads(pool);await initializeIndustryDataSources(pool)
 await initializeIndustryExecutionTools(pool);await initializeIndustryMcpConnections(pool);await initializeIndustryPlugins(pool)
 await initializeRoles(pool);await initializeIndustryRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool)
 await initializePlans(pool);await initializeIndustryPlans(pool);await initializePlanOccurrences(pool);await initializeTasks(pool)
},{timeout:120000})
after(async()=>{await pool?.end();await container?.stop()})

const identity={id:randomUUID,now:()=>new Date().toISOString()}
const enc=new TextEncoder()
const file=(path:string,text:string)=>({path,bytes:enc.encode(text)})
const guide=(id:string)=>({id,kind:'knowledge' as const,title:'研究手册',version:'1.0.0',required:true,source:{kind:'local' as const,path:'guide.md'}})
const manifest=(version:string,options:{body:string;legacy:boolean;extra:boolean})=>({
 format:'teloa.business-package/v2' as const,id:'research',title:'研究模板',version,domain:'general',description:'研究行业模板',
 resources:[
  guide('guide'),
  {id:'analyst',kind:'role' as const,title:'分析岗',version:'1.0.0',required:true,source:{kind:'local' as const,path:'role.json'}},
  {id:'alerts',kind:'data-source' as const,title:'告警来源',version:'1.0.0',required:true,source:{kind:'local' as const,path:'alerts.json'}},
  ...(options.legacy?[{id:'legacy',kind:'knowledge' as const,title:'旧手册',version:'1.0.0',required:false,source:{kind:'local' as const,path:'legacy.md'}}]:[]),
  ...(options.extra?[{id:'extra',kind:'knowledge' as const,title:'新增手册',version:'1.0.0',required:false,source:{kind:'local' as const,path:'extra.md'}}]:[]),
 ],
 relations:[{kind:'role-knowledge' as const,from:'analyst',to:'guide'}],entrypoints:[] as string[],
})
const files=(body:string,options:{legacy:boolean;extra:boolean},value:ReturnType<typeof manifest>)=>[
 file('teloa.json',JSON.stringify(value)),file('guide.md',body),
 file('role.json',JSON.stringify({format:'teloa.role/v1',name:'分析岗',kind:'employee',duty:'核对',dataScope:'资料',executionScope:'代拟'})),
 file('alerts.json',JSON.stringify({format:'teloa.data-source/v1',sourceId:'research-alert-http',scopes:['general']})),
 ...(options.legacy?[file('legacy.md','# 旧手册')]:[]),
 ...(options.extra?[file('extra.md','# 新增手册')]:[]),
]
async function content(owner:string,market:MarketContentStore,version:string,options:{body:string;legacy:boolean;extra:boolean}){
 const value=manifest(version,options)
 const saved=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'研究'},manifestPath:'teloa.json',files:files(options.body,options,value),references:[]})
 return saved.content
}
const dataSourceDefinition={format:'teloa.data-source/v1' as const,sourceId:'research-alert-http',scopes:['general']}
/** 四类 kit 资源的固定来源形状一致，测试只需按加载项回放同一份定义。 */
const reader=<T>(loads:IndustryLoadService,definition:T)=>({read:async(db:PoolClient,owner:string,input:{loadId:string;itemInstanceId:string})=>{
 const load=await loads.getInTransaction(db,owner,{loadId:input.loadId}),item=load.items.find(value=>value.instanceId===input.itemInstanceId)
 assert.ok(item)
 return {loadId:load.id,itemInstanceId:item.instanceId,itemLocalId:item.localId,contentId:load.contentId,contentHash:load.contentHash,itemVersion:item.version,fileHash:'f'.repeat(64),definition}
}})
const instanceOf=(load:IndustryLoadRecord,localId:string)=>load.items.find(item=>item.localId===localId)!.instanceId
/** 基线 v1.0.0 与候选 v1.1.0：手册正文变化、旧手册移除、新增手册出现，岗位与告警来源原样不动。 */
async function prepare(body='# 原手册'){
 const owner=randomUUID(),market=new MarketContentStore(pool,identity)
 const loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market))
 const baseline=await content(owner,market,'1.0.0',{body,legacy:true,extra:false})
 const candidate=await content(owner,market,'1.1.0',{body:'# 新手册',legacy:false,extra:true})
 const load=await loads.create(owner,{requestId:randomUUID(),contentId:baseline.id,contentHash:baseline.hash,target:{kind:'new',spaceId:randomUUID(),name:'研究空间'}})
 return {owner,market,loads,baseline,candidate,load}
}
const choices=(patch:Partial<IndustryUpdateChoices>={}):IndustryUpdateChoices=>({resources:{guide:'candidate',legacy:'skip',extra:'candidate'},roles:{},relations:'keep',entrypoints:'keep',positioning:'candidate',...patch})
const command=(f:Awaited<ReturnType<typeof prepare>>,patch:Record<string,unknown>={})=>({requestId:randomUUID(),loadId:f.load.id,candidateContentId:f.candidate.id,expectedMappingHash:f.load.mappingHash,choices:choices(),...patch})
const untouched=async(f:Awaited<ReturnType<typeof prepare>>)=>{
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active')
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_loads where owner_id=$1',[f.owner])).rows[0].count,1)
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_upgrade_plans where owner_id=$1',[f.owner])).rows[0].count,0)
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_load_upgrade_requests where owner_id=$1',[f.owner])).rows[0].count,0)
}

async function knowledgeUpgradeFixture(t:TestContext){
 await initializeResources(pool);await initializeIndustryKnowledge(pool)
 const root=await mkdtemp(join(tmpdir(),'teloa-knowledge-choice-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const f=await prepare(),actor={ownerId:f.owner,kind:'human' as const,scopeIds:[f.load.scope]}
 const knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),catalog=combineReferenceCatalogs(createPublicReferenceCatalog(),new IndustryReferenceCatalog(pool,f.market,f.loads),new MarkdownKnowledgeCatalog(knowledge))
 const resources=new ResourceService(pool,catalog,identity),industryKnowledge=new IndustryKnowledgeService(pool,identity,f.loads,catalog,resources),employees=new EmployeeKnowledgeService(pool,knowledge,resources,identity),roleService=new RoleService(pool,identity)
 const original=await industryKnowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'guide')});assert.ok(original.resource)
 const roles=new IndustryRoleService(pool,identity,f.loads,new IndustryRoleSource(f.market,f.loads),industryKnowledge,roleService),created=await roles.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'analyst')});assert.ok(created.role)
 const {id:_id,ownerId:_owner,version:_version,state:_state,createdAt:_createdAt,updatedAt:_updatedAt,...fields}=created.role
 const revise=async(roleId:string,resourceId:string,markdown:string)=>{const previous=await employees.read(actor,{roleId,resourceId});return employees.revise(actor,{roleId,resourceId,requestId:randomUUID(),expectedBodyVersion:previous.bodyVersion,expectedContentHash:previous.contentHash,markdown})}
 return {...f,actor,catalog,resources,industryKnowledge,employees,roleService,original:original.resource,role:created.role,fields:{...fields,responsibility:fields.responsibility??testRoleResponsibility},revise}
}

function selectedKnowledge(revision:TeamConfigurationRevision){
 assert.equal(revision.snapshot.format,'teloa.team-configuration/v3')
 if(revision.snapshot.format!=='teloa.team-configuration/v3')throw Error('missing knowledge composition')
 return revision.snapshot.knowledge
}
test('团队修订沿用keep的真实包资料和员工副本，实例回包缺失仍固定原来源',{timeout:60_000},async t=>{
 const f=await knowledgeUpgradeFixture(t),history=new TeamConfigurationRevisionService(pool),current=()=>history.current(f.actor,{scope:f.load.scope})
 const local=await f.revise(f.role.id,f.original.id,'# 保留的员工副本'),before=(await current()).revision!
 await pool.query("update teloa_industry_knowledge_instances set resource_id=null,phase='needs-recovery' where owner_id=$1 and item_instance_id=$2",[f.owner,instanceOf(f.load,'guide')])
 assert.equal((await current()).matchesCurrent,true,'资源应用成功回包丢失不改变实际采用')
 const request=command(f,{choices:choices({resources:{guide:'keep',legacy:'skip',extra:'candidate'}})}),upgraded=await f.loads.upgrade(f.owner,request),after=(await current()).revision!
 assert.equal(after.version,before.version+1);assert.equal(after.change.kind,'package-upgrade')
 const knowledge=selectedKnowledge(after)
 assert.deepEqual(knowledge.packages,[{loadId:upgraded.successor.id,itemInstanceId:instanceOf(upgraded.successor,'guide'),resourceId:f.original.id}])
 assert.equal(knowledge.employees[0]?.resourceId,local.document.resource.id);assert.equal(knowledge.employees[0]?.copy?.version,2)
 assert.deepEqual(await history.get(f.actor,{scope:f.load.scope,version:before.version}),before)
 await f.loads.upgrade(f.owner,request);assert.deepEqual((await current()).revision,after)
})
test('团队修订将候选包布局、等待接入和真实基线分开；接入记账失败整体回滚，恢复原历史生成新副本',{timeout:60_000},async t=>{
 const f=await knowledgeUpgradeFixture(t),history=new TeamConfigurationRevisionService(pool),current=()=>history.current(f.actor,{scope:f.load.scope}),target={roleId:f.role.id,resourceId:f.original.id}
 const local=await f.revise(f.role.id,f.original.id,'# 升级前的员工规则'),before=(await current()).revision!
 const preview=await f.loads.previewKnowledgeReset(f.owner,{loadId:f.load.id,expectedMappingHash:f.load.mappingHash,candidateContentId:f.candidate.id,candidateContentHash:f.candidate.hash,choices:choices()})
 const upgraded=await f.loads.upgrade(f.owner,command(f,{knowledgeResetDigest:preview.digest})),waiting=(await current()).revision!
 assert.equal(waiting.version,before.version+1);assert.equal(waiting.change.kind,'package-upgrade')
 assert.deepEqual(selectedKnowledge(waiting).packages,[]);assert.equal(selectedKnowledge(waiting).employees[0]?.resourceId,f.original.id);assert.equal(selectedKnowledge(waiting).employees[0]?.copy,null)
 const commandInput={requestId:randomUUID(),loadId:upgraded.successor.id,itemInstanceId:instanceOf(upgraded.successor,'guide')},count=(await pool.query('select count(*)::int n from teloa_resources where owner_id=$1',[f.owner])).rows[0].n
 await pool.query(`create sequence knowledge_adoption_failure_reached;
  create function reject_knowledge_adoption() returns trigger language plpgsql as $$ begin if new.owner_id='${f.owner}' and new.change->>'kind'='knowledge-adoption' then perform nextval('knowledge_adoption_failure_reached'); raise exception 'injected knowledge adoption failure'; end if; return new; end $$;
  create trigger reject_knowledge_adoption before insert on teloa_team_configuration_revisions for each row execute function reject_knowledge_adoption()`)
 try{
  assert.equal((await f.industryKnowledge.instantiate(f.owner,commandInput)).state,'pending')
  assert.equal((await pool.query('select is_called from knowledge_adoption_failure_reached')).rows[0].is_called,true)
 }finally{await pool.query('drop trigger reject_knowledge_adoption on teloa_team_configuration_revisions; drop function reject_knowledge_adoption(); drop sequence knowledge_adoption_failure_reached')}
 assert.equal((await pool.query('select count(*)::int n from teloa_resources where owner_id=$1',[f.owner])).rows[0].n,count)
 assert.deepEqual((await current()).revision,waiting)
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_baselines where owner_id=$1',[f.owner])).rows[0].n,0)
 const prepared=await f.industryKnowledge.instantiate(f.owner,commandInput);assert.ok(prepared.resource)
 const adopted=(await current()).revision!;assert.equal(adopted.version,waiting.version+1);assert.equal(adopted.change.kind,'knowledge-adoption');assert.equal((await current()).matchesCurrent,true)
 const layer=selectedKnowledge(adopted);assert.equal(layer.employees[0]?.baselineResourceId,prepared.resource.id);assert.equal(layer.employees[0]?.resourceId,prepared.resource.id);assert.equal(layer.packages[0]?.resourceId,prepared.resource.id)
 const savedCopy=selectedKnowledge(before).employees[0]!.copy!
 const archived=await f.employees.readArchive(f.actor,{...target,archiveKind:'employee-copy',archiveId:savedCopy.knowledgeId,version:savedCopy.version})
 assert.equal(archived.document.markdown,local.document.markdown);assert.equal(archived.document.contentHash,selectedKnowledge(before).resources.find(row=>row.resourceId===local.document.resource.id)?.spec.sourceVersion)
 const active=await f.employees.read(f.actor,target),restored=await f.employees.restore(f.actor,{...target,requestId:randomUUID(),expectedBodyVersion:active.bodyVersion,expectedContentHash:active.contentHash,archiveKind:'employee-copy',archiveId:savedCopy.knowledgeId,restoreVersion:savedCopy.version})
 const latest=(await current()).revision!;assert.equal(latest.version,adopted.version+1);assert.equal(latest.change.kind,'knowledge-restore');assert.notEqual(restored.document.knowledgeId,savedCopy.knowledgeId)
 assert.equal(selectedKnowledge(latest).employees[0]?.baselineResourceId,prepared.resource.id);assert.deepEqual(await history.get(f.actor,{scope:f.load.scope,version:before.version}),before)
 await f.industryKnowledge.instantiate(f.owner,commandInput);assert.deepEqual((await current()).revision,latest)
})
test('已接入资料的get和list不再收集团队组合或获取配置写锁',{timeout:60_000},async t=>{
 const f=await knowledgeUpgradeFixture(t),history=new TeamConfigurationRevisionService(pool),before=await history.current(f.actor,{scope:f.load.scope})
 const queries:string[]=[],query=pool.query.bind(pool)
 const traced={query:(...args:any[])=>{queries.push(typeof args[0]==='string'?args[0]:args[0].text);return (query as any)(...args)},connect:async()=>{throw Error('普通读取不能新建团队写事务')}} as unknown as PoolType
 const service=new IndustryKnowledgeService(traced,identity,f.loads,f.catalog,f.resources)
 // get/list只需要既有实例和正式资源，固定来源检查走loads；不需要访问新来源目录。
 const instance=(await pool.query('select id from teloa_industry_knowledge_instances where owner_id=$1',[f.owner])).rows[0]
 await service.get(f.owner,{instanceId:instance.id});await service.list(f.owner,{})
 assert.ok(!queries.some(sql=>sql.includes('team_knowledge_employee_references')||sql.includes('pg_advisory_xact_lock')))
 assert.deepEqual(await history.current(f.actor,{scope:f.load.scope}),before)
})
test('重新导入不能在持有本域锁后归档其他业务员工的副本，失败保留当前采用和历史',{timeout:60_000},async t=>{
 const f=await knowledgeUpgradeFixture(t),history=new TeamConfigurationRevisionService(pool),actor={...f.actor,scopeIds:[...f.actor.scopeIds,'AppSec']}
 const independent=await f.roleService.create(f.owner,{requestId:randomUUID(),fields:{...f.fields,name:'独立资料使用者',scopes:['AppSec']}})
 const local=await f.employees.revise(actor,{requestId:randomUUID(),roleId:independent.id,resourceId:f.original.id,expectedBodyVersion:1,expectedContentHash:f.original.sourceVersion,markdown:'# 另一个业务的修改'})
 const unloaded=await f.loads.unload(f.owner,{requestId:randomUUID(),loadId:f.load.id,expectedMappingHash:f.load.mappingHash})
 const preview=await f.loads.previewKnowledgeReset(f.owner,{loadId:f.load.id,expectedMappingHash:f.load.mappingHash})
 assert.ok(preview.documents.some(item=>item.roleId===independent.id))
 const before=await Promise.all([f.load.scope,'AppSec'].map(scope=>history.current(actor,{scope}))),loads=(await pool.query('select count(*)::int n from teloa_industry_loads where owner_id=$1',[f.owner])).rows[0].n
 await assert.rejects(f.loads.create(f.owner,{requestId:randomUUID(),contentId:f.load.contentId,contentHash:f.load.contentHash,target:{kind:'existing',spaceId:unloaded.space.id,expectedVersion:unloaded.space.version},knowledgeResetDigest:preview.digest}),{code:'teloa/version-conflict'})
 assert.equal((await pool.query('select count(*)::int n from teloa_industry_loads where owner_id=$1',[f.owner])).rows[0].n,loads)
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_archives where owner_id=$1',[f.owner])).rows[0].n,0)
 assert.deepEqual(await Promise.all([f.load.scope,'AppSec'].map(scope=>history.current(actor,{scope}))),before)
 assert.equal((await f.employees.read(actor,{roleId:independent.id,resourceId:f.original.id})).contentHash,local.document.contentHash)
})

test('知识显式keep连续升级保留真实原采用、COW及历史，应用响应丢失与请求重放不替换正文',{timeout:60_000},async t=>{
 const f=await knowledgeUpgradeFixture(t),target={roleId:f.role.id,resourceId:f.original.id}
 const local=await f.revise(f.role.id,f.original.id,'# 员工本地规则')
 // 正式资源已应用，但实例尚未保存成功回包；保留选择仍应从正式草案确认真实采用。
 await pool.query("update teloa_industry_knowledge_instances set resource_id=null,phase='needs-recovery' where owner_id=$1 and item_instance_id=$2",[f.owner,instanceOf(f.load,'guide')])
 const selected=choices({resources:{guide:'keep',legacy:'skip',extra:'candidate'}}),preview=await f.loads.previewKnowledgeReset(f.owner,{loadId:f.load.id,expectedMappingHash:f.load.mappingHash,candidateContentId:f.candidate.id,candidateContentHash:f.candidate.hash,choices:selected})
 assert.deepEqual(preview.documents,[])
 const request=command(f,{choices:selected,knowledgeResetDigest:preview.digest}),first=await f.loads.upgrade(f.owner,request)
 assert.equal(first.successor.items.find(item=>item.localId==='guide')?.carriedFrom,instanceOf(f.load,'guide'))
 assert.equal((await f.employees.read(f.actor,target)).contentHash,local.document.contentHash)
 assert.deepEqual((await f.employees.versions(f.actor,target)).map(row=>row.version),[1,2])
 const nextCandidate=await content(f.owner,f.market,'1.2.0',{body:'# 再次变更包正文',legacy:false,extra:true})
 const second=await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:first.successor.id,candidateContentId:nextCandidate.id,expectedMappingHash:first.successor.mappingHash,choices:choices({resources:{guide:'keep'}})})
 assert.equal(second.successor.items.find(item=>item.localId==='guide')?.carriedFrom,instanceOf(f.load,'guide'))
 const latest=await f.revise(f.role.id,f.original.id,'# 连续升级后继续编辑')
 await f.loads.upgrade(f.owner,request)
 assert.equal((await f.employees.read(f.actor,target)).contentHash,latest.document.contentHash)
 const runtime=await resolveRuntimeEmployeeKnowledge(pool,f.owner,(await f.roleService.get(f.owner,f.role.id))!)
 assert.deepEqual(runtime.ids,[latest.document.resource.id]);assert.deepEqual(runtime.unavailable,[])
 for(const table of ['teloa_employee_knowledge_archives','teloa_employee_knowledge_import_transitions'])assert.equal((await pool.query(`select count(*)::int n from ${table} where owner_id=$1`,[f.owner])).rows[0].n,0)
})

test('知识应用回包丢失后选择candidate仍固定正确旧基线，接入新版不遗留pending',{timeout:60_000},async t=>{
 const f=await knowledgeUpgradeFixture(t),target={roleId:f.role.id,resourceId:f.original.id}
 await f.revise(f.role.id,f.original.id,'# 回包丢失前的本地编辑')
 await pool.query("update teloa_industry_knowledge_instances set resource_id=null,phase='needs-recovery' where owner_id=$1 and item_instance_id=$2",[f.owner,instanceOf(f.load,'guide')])
 const preview=await f.loads.previewKnowledgeReset(f.owner,{loadId:f.load.id,expectedMappingHash:f.load.mappingHash,candidateContentId:f.candidate.id,candidateContentHash:f.candidate.hash,choices:choices()})
 assert.deepEqual(preview.documents.map(row=>row.resourceId),[f.original.id])
 const result=await f.loads.upgrade(f.owner,command(f,{knowledgeResetDigest:preview.digest}))
 assert.equal((await pool.query('select previous_resource_id from teloa_employee_knowledge_import_transitions where owner_id=$1',[f.owner])).rows[0].previous_resource_id,f.original.id)
 await f.industryKnowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:result.successor.id,itemInstanceId:instanceOf(result.successor,'guide')})
 assert.equal((await f.employees.read(f.actor,target)).markdown,'# 新手册')
 assert.equal((await pool.query("select count(*)::int n from teloa_employee_knowledge_import_transitions where owner_id=$1 and state='pending'",[f.owner])).rows[0].n,0)
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_archives where owner_id=$1',[f.owner])).rows[0].n,1)
})

test('知识固定采用被篡改时不能通过keep或candidate跳过核验，升级事务保持原样',{timeout:60_000},async t=>{
 const f=await knowledgeUpgradeFixture(t)
 await pool.query('update teloa_industry_knowledge_instances set mapping_digest=$3 where owner_id=$1 and item_instance_id=$2',[f.owner,instanceOf(f.load,'guide'),'0'.repeat(64)])
 for(const choice of ['keep','candidate'] as const)await assert.rejects(f.loads.upgrade(f.owner,command(f,{choices:choices({resources:{guide:choice,legacy:'skip',extra:'candidate'}})})),{code:'teloa/storage-corrupt'})
 await untouched(f)
})

test('尚未准备的变更知识不能keep，未变化知识不携带空实例且仍可准备；必需知识不能skip',{timeout:60_000},async t=>{
 const f=await prepare()
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{choices:choices({resources:{guide:'keep',legacy:'skip',extra:'candidate'}})})),{code:'teloa/dependency-unavailable'})
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{choices:choices({resources:{guide:'skip',legacy:'skip',extra:'candidate'}})})),{code:'teloa/invalid-input'})
 await untouched(f)
 const candidate=await content(f.owner,f.market,'1.2.0',{body:'# 原手册',legacy:false,extra:true})
 const result=await f.loads.upgrade(f.owner,command(f,{candidateContentId:candidate.id,choices:choices({resources:{legacy:'skip',extra:'candidate'}})}))
 assert.equal(result.successor.items.find(item=>item.localId==='guide')?.carriedFrom,undefined)
 await initializeResources(pool);await initializeIndustryKnowledge(pool)
 const root=await mkdtemp(join(tmpdir(),'teloa-empty-knowledge-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),catalog=combineReferenceCatalogs(createPublicReferenceCatalog(),new IndustryReferenceCatalog(pool,f.market,f.loads),new MarkdownKnowledgeCatalog(knowledge)),resources=new ResourceService(pool,catalog,identity)
 const prepared=await new IndustryKnowledgeService(pool,identity,f.loads,catalog,resources).instantiate(f.owner,{requestId:randomUUID(),loadId:result.successor.id,itemInstanceId:instanceOf(result.successor,'guide')})
 assert.equal(prepared.state,'active');assert.ok(prepared.resource)
})

test('混合知识选择只覆盖候选资料和沿用员工；独立采用与保留资料的并发编辑不受影响',{timeout:60_000},async t=>{
 const f=await knowledgeUpgradeFixture(t)
 const legacy=await f.industryKnowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'legacy')});assert.ok(legacy.resource)
 await f.roleService.edit(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,expectedProfile:{name:f.role.name},fields:{...f.fields,knowledge:[f.original.id,legacy.resource.id]}})
 const independent=await f.roleService.create(f.owner,{requestId:randomUUID(),fields:{...f.fields,name:'独立引用者',knowledge:[legacy.resource.id]}})
 const plain=await f.roleService.create(f.owner,{requestId:randomUUID(),fields:{...f.fields,name:'独立原文引用者',knowledge:[legacy.resource.id]}})
 await f.revise(f.role.id,f.original.id,'# 保留的员工编辑');await f.revise(f.role.id,legacy.resource.id,'# 将替换的员工编辑')
 const independentEdit=await f.revise(independent.id,legacy.resource.id,'# 独立编辑不随包更新')
 const options={body:'# 候选主手册',legacy:true,extra:false},base=manifest('1.2.0',options),nextManifest={...base,relations:[...base.relations,{kind:'role-knowledge' as const,from:'analyst',to:'legacy'}]}
 const next=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'混合选择'},manifestPath:'teloa.json',files:files(options.body,options,nextManifest).map(row=>row.path==='legacy.md'?file(row.path,'# 候选旧手册'):row),references:[]})
 const selected=choices({resources:{guide:'keep',legacy:'candidate'},relations:'candidate'}),target={loadId:f.load.id,expectedMappingHash:f.load.mappingHash,candidateContentId:next.content.id,candidateContentHash:next.content.hash,choices:selected}
 const preview=await f.loads.previewKnowledgeReset(f.owner,target)
 assert.deepEqual(preview.documents.map(row=>[row.roleId,row.resourceId]),[[f.role.id,legacy.resource.id]])
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{candidateContentId:next.content.id,choices:{...selected,resources:{guide:'candidate',legacy:'keep'}},knowledgeResetDigest:preview.digest})),{code:'teloa/version-conflict'})
 await untouched(f)
 await f.revise(f.role.id,legacy.resource.id,'# 覆盖预览后的新编辑')
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{candidateContentId:next.content.id,choices:selected,knowledgeResetDigest:preview.digest})),{code:'teloa/version-conflict'})
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_archives where owner_id=$1',[f.owner])).rows[0].n,0)
 const refreshed=await f.loads.previewKnowledgeReset(f.owner,target),kept=await f.revise(f.role.id,f.original.id,'# 保留项在确认后又编辑')
 const result=await f.loads.upgrade(f.owner,command(f,{candidateContentId:next.content.id,choices:selected,knowledgeResetDigest:refreshed.digest}))
 assert.deepEqual((await pool.query('select role_id from teloa_employee_knowledge_import_transitions where owner_id=$1',[f.owner])).rows.map(row=>row.role_id),[f.role.id])
 const prepared=await f.industryKnowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:result.successor.id,itemInstanceId:instanceOf(result.successor,'legacy')});assert.ok(prepared.resource)
 assert.equal((await f.employees.read(f.actor,{roleId:f.role.id,resourceId:f.original.id})).contentHash,kept.document.contentHash)
 assert.equal((await f.employees.read(f.actor,{roleId:f.role.id,resourceId:legacy.resource.id})).markdown,'# 候选旧手册')
 assert.equal((await f.employees.read(f.actor,{roleId:independent.id,resourceId:legacy.resource.id})).contentHash,independentEdit.document.contentHash)
 assert.equal((await f.employees.read(f.actor,{roleId:plain.id,resourceId:legacy.resource.id})).markdown,'# 旧手册')
 assert.deepEqual((await pool.query('select role_id from teloa_employee_knowledge_archives where owner_id=$1',[f.owner])).rows.map(row=>row.role_id),[f.role.id])
 assert.deepEqual((await pool.query('select role_id from teloa_employee_knowledge_baselines where owner_id=$1',[f.owner])).rows.map(row=>row.role_id),[f.role.id])
})

test('跨业务员工的知识调整必须先明确范围，不能由单包升级覆盖其他业务使用',{timeout:60_000},async t=>{
 const f=await knowledgeUpgradeFixture(t)
 await f.roleService.edit(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,expectedProfile:{name:f.role.name},fields:{...f.fields,scopes:[f.load.scope,'security']}})
 f.actor.scopeIds.push('security')
 const local=await f.revise(f.role.id,f.original.id,'# 跨业务员工当前规则')
 await assert.rejects(f.loads.upgrade(f.owner,command(f)),error=>error instanceof WorkError&&error.code==='teloa/conflict'&&error.details?.roleId===f.role.id)
 await untouched(f)
 assert.equal((await f.employees.read(f.actor,{roleId:f.role.id,resourceId:f.original.id})).contentHash,local.document.contentHash)
 // 保留已有资料不改变共享使用关系，仍可升级其他资源。
 await f.loads.upgrade(f.owner,command(f,{choices:choices({resources:{guide:'keep',legacy:'skip',extra:'candidate'}})}))
 assert.equal((await f.employees.read(f.actor,{roleId:f.role.id,resourceId:f.original.id})).contentHash,local.document.contentHash)
})

test('跳过可选知识只撤销包内员工采用，独立引用仍可读原文',{timeout:60_000},async t=>{
 const f=await knowledgeUpgradeFixture(t),legacy=await f.industryKnowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'legacy')});assert.ok(legacy.resource)
 await f.roleService.edit(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,expectedProfile:{name:f.role.name},fields:{...f.fields,knowledge:[f.original.id,legacy.resource.id]}})
 const independent=await f.roleService.create(f.owner,{requestId:randomUUID(),fields:{...f.fields,name:'独立引用者',knowledge:[legacy.resource.id]}})
 const options={body:'# 原手册',legacy:true,extra:false},base=manifest('1.2.0',options)
 const next=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'跳过可选资料'},manifestPath:'teloa.json',files:files(options.body,options,base).map(row=>row.path==='legacy.md'?file(row.path,'# 变更可选资料'):row),references:[]})
 const result=await f.loads.upgrade(f.owner,command(f,{candidateContentId:next.content.id,choices:choices({resources:{legacy:'skip'}})}))
 assert.equal(result.successor.items.find(row=>row.localId==='legacy')?.status,'skipped')
 const current=(await f.roleService.get(f.owner,f.role.id))!,runtime=await resolveRuntimeEmployeeKnowledge(pool,f.owner,current)
 assert.deepEqual(runtime.ids,[f.original.id])
 await assert.rejects(f.employees.read(f.actor,{roleId:f.role.id,resourceId:legacy.resource.id}),{code:'teloa/not-found'})
 assert.equal((await f.employees.read(f.actor,{roleId:independent.id,resourceId:legacy.resource.id})).markdown,'# 旧手册')
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_source_retirements where owner_id=$1',[f.owner])).rows[0].n,0)
})

test('候选必须是同一模板的更高版本，同版本、更低版本与其它模板一律拒绝且不落任何写',async()=>{
 const f=await prepare()
 const lower=await content(f.owner,f.market,'0.9.0',{body:'# 旧手册正文',legacy:true,extra:false})
 const other=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'别的'},manifestPath:'teloa.json',files:files('# 手册',{legacy:false,extra:false},{...manifest('2.0.0',{body:'# 手册',legacy:false,extra:false}),id:'other'}),references:[]})
 for(const candidateContentId of [f.baseline.id,lower.id,other.content.id])
  await assert.rejects(f.loads.upgrade(f.owner,command(f,{candidateContentId,choices:choices({resources:{}})})),{code:'teloa/invalid-input',message:'候选内容必须是同一行业模板的更高版本。'})
 await untouched(f)
})

test('选择必须逐项覆盖变化资源且取值与变化类型相符，越界与错配都不落任何写',async()=>{
 const f=await prepare()
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{choices:choices({resources:{guide:'keep',legacy:'skip'}})})),{code:'teloa/invalid-input',message:'新增手册：请选择处理方式。'})
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{choices:choices({resources:{guide:'keep',legacy:'keep',extra:'candidate'}})})),{code:'teloa/invalid-input',message:'旧手册：处理方式与资源变化不符。'})
 // 被移除的知识不是 kit 管理状态的四类资源，没有"解除"这个终态，只能搁置。
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{choices:choices({resources:{guide:'keep',legacy:'detach',extra:'candidate'}})})),{code:'teloa/invalid-input',message:'旧手册：处理方式与资源变化不符。'})
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{choices:choices({resources:{guide:'detach',legacy:'skip',extra:'candidate'}})})),{code:'teloa/invalid-input',message:'研究手册：处理方式与资源变化不符。'})
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{choices:choices({resources:{guide:'keep',legacy:'skip',extra:'keep'}})})),{code:'teloa/invalid-input',message:'新增手册：处理方式与资源变化不符。'})
 // 未变化的资源不接受选择：它一律沿用旧实例。
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{choices:choices({resources:{guide:'keep',legacy:'skip',extra:'candidate',analyst:'keep'}})})),{code:'teloa/invalid-input',message:'资源选择与当前差异不一致，请重新比较。'})
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{choices:{...choices(),relations:'detach'}})),{code:'teloa/invalid-input'})
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{choices:{...choices(),roles:{[randomUUID()]:'keep-local'}}})),{code:'teloa/invalid-input',message:'员工处理方式指向的员工不属于本次加载。'})
 await untouched(f)
})

test('映射指纹与本人身份不符时拒绝升级，映射指纹按当前加载核对',async()=>{
 const f=await prepare()
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{expectedMappingHash:'a'.repeat(64)})),{code:'teloa/version-conflict'})
 await assert.rejects(f.loads.upgrade(randomUUID(),command(f)),{code:'teloa/forbidden'})
 await assert.rejects(f.loads.upgrade(f.owner,command(f,{expectedMappingHash:'zz'})),{code:'teloa/invalid-input'})
 await untouched(f)
})

test('升级固定计划并建立继任加载：旧加载转 superseded、沿用项记来源实例、计划与回执各一条',async()=>{
 const f=await prepare()
 const input=command(f)
 const {superseded,successor}=await f.loads.upgrade(f.owner,input)
 assert.equal(superseded.id,f.load.id)
 assert.equal(superseded.status,'superseded')
 assert.equal(superseded.upgrade,undefined)
 assert.equal(successor.status,'active')
 assert.equal(successor.templateVersion,'1.1.0')
 assert.equal(successor.contentId,f.candidate.id)
 assert.equal(successor.space.id,f.load.space.id)
 assert.equal(successor.targetVersion,2)
 assert.deepEqual(successor.upgrade,{loadId:f.load.id,templateVersion:'1.0.0',choices:choices(),diffDigest:successor.upgrade!.diffDigest,createdAt:successor.upgrade!.createdAt})
 assert.match(successor.upgrade!.diffDigest,/^[0-9a-f]{64}$/)
 // 员工和连接可沿用；知识采用候选版本，不能沿用旧正文。
 assert.equal(successor.items.find(item=>item.localId==='guide')?.carriedFrom,undefined)
 assert.equal(successor.items.find(item=>item.localId==='analyst')?.carriedFrom,instanceOf(f.load,'analyst'))
 assert.equal(successor.items.find(item=>item.localId==='alerts')?.carriedFrom,instanceOf(f.load,'alerts'))
 assert.equal(successor.items.find(item=>item.localId==='extra')?.carriedFrom,undefined)
 assert.equal(successor.items.some(item=>item.localId==='legacy'),false)
 // 继任加载项自己有新的实例身份，沿用只记来源，不复用身份。
 assert.notEqual(instanceOf(successor,'guide'),instanceOf(f.load,'guide'))
 const plans=(await pool.query('select * from teloa_industry_upgrade_plans where owner_id=$1',[f.owner])).rows
 assert.equal(plans.length,1)
 assert.equal(plans[0].load_id,f.load.id)
 assert.equal(plans[0].successor_load_id,successor.id)
 assert.equal(plans[0].diff_digest,successor.upgrade!.diffDigest)
 assert.deepEqual(plans[0].choices,choices())
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_load_upgrade_requests where owner_id=$1',[f.owner])).rows[0].count,1)
 // 目录默认只剩继任加载，旧加载仍可按身份读出以便追溯。
 assert.deepEqual((await f.loads.list(f.owner,{})).items.map(item=>item.id),[successor.id])
 assert.equal((await f.loads.list(f.owner,{includeUnloaded:true})).items.length,2)
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'superseded')
 // 同请求复放得到完全相同的两条记录；换选择同请求拒绝；换请求再升级同一旧加载拒绝。
 assert.deepEqual(await f.loads.upgrade(f.owner,input),{superseded,successor})
 await assert.rejects(f.loads.upgrade(f.owner,{...input,choices:choices({positioning:'keep'})}),{code:'teloa/conflict',message:'同一升级请求不能更换目标加载、候选内容或处理方式。'})
 await assert.rejects(f.loads.upgrade(f.owner,command(f)),{code:'teloa/conflict',message:'行业模板加载已卸载或已被升级替代。'})
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_loads where owner_id=$1',[f.owner])).rows[0].count,2)
})

test('被替代的加载不再接受实例写入，候选版本已在场时不能再作为继任加载',async()=>{
 const f=await prepare()
 const {successor}=await f.loads.upgrade(f.owner,command(f))
 const dataSources=new IndustryDataSourceService(pool,identity,f.loads,reader(f.loads,dataSourceDefinition),{ready:async()=>({ready:true as const,probedAt:'2026-09-14T00:00:00.000Z'})})
 await assert.rejects(dataSources.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'alerts')}),{code:'teloa/conflict',message:'行业模板已卸载或已被升级替代，不能继续操作。'})
 // 继任加载本身仍可正常登记实例。
 assert.equal((await dataSources.instantiate(f.owner,{requestId:randomUUID(),loadId:successor.id,itemInstanceId:instanceOf(successor,'alerts')})).state,'needs_authorization')
 // 继任加载可以继续往上升级，沿用链逐级记来源实例。
 const third=await content(f.owner,f.market,'1.2.0',{body:'# 第三版手册',legacy:false,extra:true})
 const {successor:latest}=await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:successor.id,candidateContentId:third.id,expectedMappingHash:successor.mappingHash,choices:choices({resources:{guide:'candidate'}})})
 assert.equal(latest.upgrade?.loadId,successor.id)
 assert.equal(latest.upgrade?.templateVersion,'1.1.0')
 assert.equal(latest.items.find(item=>item.localId==='extra')?.carriedFrom,undefined,'尚未准备的知识不沿用空实例，继任加载可直接准备')
})

test('候选版本已单独加载到同一业务空间时不能再作为继任加载，旧加载保持原样',async()=>{
 const f=await prepare()
 await f.loads.create(f.owner,{requestId:randomUUID(),contentId:f.candidate.id,contentHash:f.candidate.hash,target:{kind:'existing',spaceId:f.load.space.id,expectedVersion:1}})
 await assert.rejects(f.loads.upgrade(f.owner,command(f)),{code:'teloa/conflict',message:'候选版本已加载到该业务空间，不能再作为继任加载。'})
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active')
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_upgrade_plans where owner_id=$1',[f.owner])).rows[0].count,0)
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_load_upgrade_requests where owner_id=$1',[f.owner])).rows[0].count,0)
})

test('未接入内容读取端口时升级显式失败，不静默降级为按快照比较',async()=>{
 const f=await prepare()
 const loads=new IndustryLoadService(pool,identity,{read:(owner,contentId,contentHash)=>createIndustryLoadSource(f.market).read(owner,contentId,contentHash)})
 await assert.rejects(loads.upgrade(f.owner,command(f)),{code:'teloa/dependency-unavailable'})
 await untouched(f)
})

/** 同一模板的两个版本各建一套内容与加载，用来只核对版本比较本身。 */
async function versionPair(before:string,after:string){
 const owner=randomUUID(),market=new MarketContentStore(pool,identity)
 const loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market))
 const baseline=await content(owner,market,before,{body:'# 原手册',legacy:false,extra:false})
 const candidate=await content(owner,market,after,{body:'# 新手册',legacy:false,extra:false})
 const load=await loads.create(owner,{requestId:randomUUID(),contentId:baseline.id,contentHash:baseline.hash,target:{kind:'new',spaceId:randomUUID(),name:'研究空间'}})
 return {owner,loads,load,candidate}
}
const upgradeTo=async(pair:Awaited<ReturnType<typeof versionPair>>)=>pair.loads.upgrade(pair.owner,{requestId:randomUUID(),loadId:pair.load.id,candidateContentId:pair.candidate.id,expectedMappingHash:pair.load.mappingHash,choices:choices({resources:{guide:'candidate'}})})

test('版本比较遵循 semver 预发布次序：正式版高于预发布，预发布标识按段比较且数字段按数值',async()=>{
 for(const [before,after] of [['1.0.0-beta.1','1.0.0'],['1.0.0-beta.1','1.0.0-beta.2'],['1.0.0-beta.9','1.0.0-beta.10'],['1.0.0-alpha','1.0.0-alpha.1'],['1.0.0-rc.1','1.0.1']]){
  const pair=await versionPair(before!,after!)
  assert.equal((await upgradeTo(pair)).successor.templateVersion,after)
 }
 for(const [before,after] of [['1.0.0','1.0.0-beta.1'],['1.0.0-beta.2','1.0.0-beta.1'],['1.0.0-beta.10','1.0.0-beta.9'],['1.0.0-alpha.1','1.0.0-alpha'],['1.0.0-beta.1','1.0.0-beta.1+build']]){
  const pair=await versionPair(before!,after!)
  await assert.rejects(upgradeTo(pair),{code:'teloa/invalid-input',message:'候选内容必须是同一行业模板的更高版本。'})
 }
})

test('卸载后建立新加载代次且请求幂等，被替代的旧版本仍拒绝直接加载',async()=>{
 const superseded=await prepare()
 await superseded.loads.upgrade(superseded.owner,command(superseded))
 const reloadSuperseded={requestId:randomUUID(),contentId:superseded.baseline.id,contentHash:superseded.baseline.hash,target:{kind:'existing' as const,spaceId:superseded.load.space.id,expectedVersion:2}}
 await assert.rejects(superseded.loads.create(superseded.owner,reloadSuperseded),{code:'teloa/conflict',message:'同一内容已被升级替代，请使用当前版本或在升级页面核对版本。'})
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_load_requests where owner_id=$1 and request_id=$2',[superseded.owner,reloadSuperseded.requestId])).rows[0].count,0)
 assert.equal((await superseded.loads.list(superseded.owner,{})).items.length,1)

 const unloaded=await prepare()
 await unloaded.loads.unload(unloaded.owner,{requestId:randomUUID(),loadId:unloaded.load.id,expectedMappingHash:unloaded.load.mappingHash})
 const reloadUnloaded={requestId:randomUUID(),contentId:unloaded.baseline.id,contentHash:unloaded.baseline.hash,target:{kind:'existing' as const,spaceId:unloaded.load.space.id,expectedVersion:1}}
 const reloaded=await unloaded.loads.create(unloaded.owner,reloadUnloaded)
 assert.notEqual(reloaded.id,unloaded.load.id)
 assert.equal(reloaded.status,'active')
 assert.equal((await unloaded.loads.create(unloaded.owner,reloadUnloaded)).id,reloaded.id)
 assert.equal((await unloaded.loads.get(unloaded.owner,{loadId:unloaded.load.id})).status,'unloaded')
 assert.equal((await unloaded.loads.list(unloaded.owner,{})).items.length,1)
 assert.equal((await unloaded.loads.list(unloaded.owner,{includeUnloaded:true})).items.length,2)
 // 仍在生效的加载照旧复用同一条记录。
 const active=await prepare()
 const again=await active.loads.create(active.owner,{requestId:randomUUID(),contentId:active.baseline.id,contentHash:active.baseline.hash,target:{kind:'existing',spaceId:active.load.space.id,expectedVersion:1}})
 assert.equal(again.id,active.load.id)
})

const executionToolDefinition={format:'teloa.execution-tool/v1' as const,adapterId:'security-action-http' as const,tools:['security.endpoint.isolate'] as ['security.endpoint.isolate']}
const mcpDefinition={format:'teloa.mcp-connection/v1' as const,serverName:'teloa_reference',tools:['read_reference']}
const pluginDefinition={format:'teloa.plugin/v1' as const,registry:'npm' as const,packageName:'dsh-visualize',version:'0.1.2'}
/**
 * 按选择应用的夹具清单：`alerts` 两版完全相同（未变化，隐含沿用），`probe` 与 `analyst` 定义版本变化（可取候选），
 * 基线独有的四项分别是 kit 管理的四类资源（候选里被移除，可解除），候选独有的 `extra` 是新增资源。
 * `brief` 两版也完全相同，用来核对"没有实例投影的类型即便未变化也不标沿用"。
 */
const applyManifest=(version:string)=>{
 const first=version==='1.0.0',bumped=first?'1.0.0':'1.1.0'
 return {
  format:'teloa.business-package/v2' as const,id:'apply',title:'应用模板',version,domain:'general',description:'按选择应用',
  resources:[
   {id:'alerts',kind:'data-source' as const,title:'告警来源',version:'1.0.0',required:true,source:{kind:'local' as const,path:'alerts.json'}},
   {id:'probe',kind:'data-source' as const,title:'巡检来源',version:bumped,required:false,source:{kind:'local' as const,path:'probe.json'}},
   {id:'analyst',kind:'role' as const,title:'分析岗',version:bumped,required:true,source:{kind:'local' as const,path:'role.json'}},
   {id:'brief',kind:'skill' as const,title:'简报',version:'1.0.0',required:false,source:{kind:'local' as const,path:'skills/brief/SKILL.md'}},
   ...(first?[
    {id:'old-source',kind:'data-source' as const,title:'旧告警来源',version:'1.0.0',required:false,source:{kind:'local' as const,path:'old-source.json'}},
    {id:'old-tool',kind:'execution-tool' as const,title:'旧执行器',version:'1.0.0',required:false,source:{kind:'local' as const,path:'old-tool.json'}},
    {id:'old-mcp',kind:'mcp' as const,title:'旧资料连接',version:'1.0.0',required:false,source:{kind:'local' as const,path:'old-mcp.json'}},
    {id:'old-plugin',kind:'plugin' as const,title:'旧可视化插件',version:'1.0.0',required:false,source:{kind:'local' as const,path:'old-plugin.json'}},
   ]:[{id:'extra',kind:'knowledge' as const,title:'新增手册',version:'1.0.0',required:false,source:{kind:'local' as const,path:'extra.md'}}]),
  ],
  relations:[] as {kind:string;from:string;to:string}[],entrypoints:[] as string[],
 }
}
const applyFiles=(version:string,manifestValue:unknown)=>{
 const first=version==='1.0.0'
 return [
  file('teloa.json',JSON.stringify(manifestValue)),
  file('alerts.json',JSON.stringify({format:'teloa.data-source/v1',sourceId:'research-alert-http',scopes:['general']})),
  file('probe.json',JSON.stringify({format:'teloa.data-source/v1',sourceId:'research-alert-http',scopes:['general']})),
  file('role.json',JSON.stringify({format:'teloa.role/v1',name:'分析岗',kind:'employee',duty:first?'核对':'核对并复盘',dataScope:'资料',executionScope:'代拟'})),
  file('skills/brief/SKILL.md','---\nname: apply-brief\ndescription: 形成简报\n---\n固定方法'),
  ...(first?[file('old-source.json','{}'),file('old-tool.json','{}'),file('old-mcp.json','{}'),file('old-plugin.json','{}')]:[file('extra.md','# 新增手册')]),
 ]
}
async function applyContent(owner:string,market:MarketContentStore,version:string,patch:(value:ReturnType<typeof applyManifest>)=>unknown=value=>value,roleRuntime?:Record<string,unknown>){
 const value=patch(applyManifest(version))
 const files=applyFiles(version,value).map(row=>row.path==='role.json'&&roleRuntime?file('role.json',JSON.stringify({...JSON.parse(new TextDecoder().decode(row.bytes)),runtimeConfig:roleRuntime})):row)
 const saved=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'应用'},manifestPath:'teloa.json',files,references:[]})
 return saved.content
}
const applyChoices=(patch:Partial<IndustryUpdateChoices>={}):IndustryUpdateChoices=>({
 resources:{probe:'candidate',analyst:'candidate','old-source':'detach','old-tool':'detach','old-mcp':'detach','old-plugin':'detach',extra:'candidate'},
 roles:{},relations:'keep',entrypoints:'keep',positioning:'keep',...patch,
})
const detachTables={'old-source':'teloa_industry_data_source_instances','old-tool':'teloa_industry_execution_tool_instances','old-mcp':'teloa_industry_mcp_instances','old-plugin':'teloa_industry_plugin_instances'} as const
/** 建一份四类 kit 实例齐备、岗位已建立、告警来源已连接的加载，用来核对"按选择应用"。 */
async function applyFixture(db:PoolType=pool){
 const owner=randomUUID(),market=new MarketContentStore(db,identity),roleService=new RoleService(db,identity)
 // 岗位服务依赖加载服务，加载服务的重放端口又依赖岗位服务：端口延迟取值，两者才能互指。
 const loads:IndustryLoadService=new IndustryLoadService(db,identity,createIndustryLoadSource(market),new PlanService(db,identity),{applyTemplateInTransaction:async(client,ownerId,input,outer)=>industryRoles.applyTemplateInTransaction(client,ownerId,input,outer)})
 const industryRoles:IndustryRoleService=new IndustryRoleService(db,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>{throw Error('本夹具没有知识依赖')}},roleService)
 const baseline=await applyContent(owner,market,'1.0.0'),candidate=await applyContent(owner,market,'1.1.0')
 const load=await loads.create(owner,{requestId:randomUUID(),contentId:baseline.id,contentHash:baseline.hash,target:{kind:'new',spaceId:randomUUID(),name:'应用空间'}})
 const dataSources=new IndustryDataSourceService(db,identity,loads,reader(loads,dataSourceDefinition),{ready:async()=>({ready:true as const,probedAt:'2026-09-14T00:00:00.000Z'})})
 const alerts=await dataSources.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:instanceOf(load,'alerts')})
 await dataSources.authorize(owner,{requestId:randomUUID(),instanceId:alerts.id,expectedRevision:alerts.revision},new AbortController().signal)
 const oldSource=await dataSources.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:instanceOf(load,'old-source')})
 const executionTools=new IndustryExecutionToolService(db,identity,loads,reader(loads,executionToolDefinition),{ready:async()=>({ready:true as const,observedAt:'2026-09-14T00:00:00.000Z'})})
 await executionTools.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:instanceOf(load,'old-tool')})
 const mcp=new IndustryMcpConnectionService(db,identity,loads,reader(loads,mcpDefinition),{ready:async()=>({ready:true as const,observedAt:'2026-09-14T00:00:00.000Z',tools:['read_reference']})})
 await mcp.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:instanceOf(load,'old-mcp')})
 const plugins=new IndustryPluginService(db,identity,loads,reader(loads,pluginDefinition),{
  preview:async()=>{throw Error('不应预览')},install:async()=>{throw Error('不应安装')},reconcile:async()=>{throw Error('不应核对')},find:async()=>null,
 })
 await plugins.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:instanceOf(load,'old-plugin')})
 const roleRequest={requestId:randomUUID(),loadId:load.id,itemInstanceId:instanceOf(load,'analyst')},roleInstance=await industryRoles.instantiate(owner,roleRequest)
 assert.ok(roleInstance.role)
 return {owner,market,loads,roleService,industryRoles,dataSources,baseline,candidate,load,alerts,oldSource,role:roleInstance.role,roleRequest}
}
const applyCommand=(f:Awaited<ReturnType<typeof applyFixture>>,patch:Record<string,unknown>={})=>({requestId:randomUUID(),loadId:f.load.id,candidateContentId:f.candidate.id,expectedMappingHash:f.load.mappingHash,choices:applyChoices(),...patch})
const detachStates=async(owner:string,load:IndustryLoadRecord)=>Object.fromEntries(await Promise.all(Object.entries(detachTables).map(
 async([localId,table])=>[localId,(await pool.query(`select state,revision from ${table} where owner_id=$1 and item_instance_id=$2`,[owner,instanceOf(load,localId)])).rows[0] as {state:string;revision:number}] as const,
)))
/** 岗位的可写字段：`edit` 只接受完整定义，因此从当前岗位原样带过去再改要改的那两项。 */
const roleFields=(role:{name:string;kind:'employee'|'twin';scopes:string[];duty:string;dataScope:string;executionScope:string;skills:string[];knowledge:string[];responsibility?:unknown},patch:Record<string,unknown>)=>({
 name:role.name,kind:role.kind,scopes:role.scopes,duty:role.duty,dataScope:role.dataScope,executionScope:role.executionScope,skills:role.skills,knowledge:role.knowledge,responsibility:role.responsibility,...patch,
})

test('按选择应用：沿用项投影来源实例状态、候选项仍可实例化、被移除的四类 kit 实例转终态',async()=>{
 const f=await applyFixture()
 const before=await detachStates(f.owner,f.load)
 for(const [localId,row] of Object.entries(before)){assert.notEqual(row.state,'detached',localId);assert.equal(row.revision,1,localId)}
 const {superseded,successor}=await f.loads.upgrade(f.owner,applyCommand(f))
 assert.equal(superseded.status,'superseded')
 // keep（未列出选择即沿用）：继任项记来源实例，状态取来源实例的真实状态——已连接的数据源在继任加载上仍显示可用。
 const carried=successor.items.find(item=>item.localId==='alerts')!
 assert.equal(carried.carriedFrom,instanceOf(f.load,'alerts'))
 assert.equal(carried.status,'active')
 assert.notEqual(carried.instanceId,instanceOf(f.load,'alerts'))
 // 沿用项不再另行实例化，避免同一项两个实例。
 await assert.rejects(f.dataSources.instantiate(f.owner,{requestId:randomUUID(),loadId:successor.id,itemInstanceId:carried.instanceId}),{code:'teloa/conflict'})
 // candidate 与新增：继任项没有沿用来源、仍是待接入，并且可以在继任加载上真正登记新实例。
 const probe=successor.items.find(item=>item.localId==='probe')!
 assert.equal(probe.carriedFrom,undefined)
 assert.equal(probe.status,'pending-adapter')
 assert.equal(successor.items.find(item=>item.localId==='extra')?.status,'pending-adapter')
 assert.equal(successor.items.find(item=>item.localId==='extra')?.carriedFrom,undefined)
 assert.equal((await f.dataSources.instantiate(f.owner,{requestId:randomUUID(),loadId:successor.id,itemInstanceId:probe.instanceId})).state,'needs_authorization')
 // detach：四类 kit 实例都转终态且修订 +1，绑定与定义列保留；被移除的资源在继任加载上根本没有项。
 for(const [localId,row] of Object.entries(await detachStates(f.owner,f.load))){
  assert.equal(row.state,'detached',localId)
  assert.equal(row.revision,before[localId]!.revision+1,localId)
  assert.equal(successor.items.some(item=>item.localId===localId),false,localId)
 }
 // 已解除的旧实例不再接受写入。
 await assert.rejects(f.dataSources.authorize(f.owner,{requestId:randomUUID(),instanceId:f.oldSource.id,expectedRevision:2},new AbortController().signal),{code:'teloa/conflict',message:'行业模板已卸载或已被升级替代，不能继续操作。'})
})

test('岗位选 use-template 时按候选模板重放定义并覆盖本地修改，岗位版本 +1 且落编辑回执',async()=>{
 const f=await applyFixture()
 const edited=await f.roleService.edit(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,expectedProfile:{name:f.role.name,...(f.role.avatarKey?{avatarKey:f.role.avatarKey}:{})},fields:roleFields(f.role,{name:'本地改名',duty:'本地职责'})})
 assert.equal(edited.version,2)
 const history=new TeamConfigurationRevisionService(pool),actor={ownerId:f.owner,scopeIds:[f.load.scope]},before=await history.current(actor,{scope:f.load.scope})
 await f.loads.upgrade(f.owner,applyCommand(f,{choices:applyChoices({roles:{[instanceOf(f.load,'analyst')]:'use-template'}})}))
 const after=await history.current(actor,{scope:f.load.scope});assert.equal(after.matchesCurrent,true);assert.equal(after.revision?.version,before.revision!.version+1);assert.equal(after.revision?.change.kind,'package-upgrade')
 const replayed=(await f.roleService.list(f.owner,{})).find(row=>row.id===f.role.id)!
 assert.equal(replayed.version,3)
 assert.equal(replayed.name,'分析岗')
 assert.equal(replayed.duty,'核对并复盘')
 // 空间范围、能力与知识不是模板字段，仍取实例化当时固定下来的那份。
 assert.deepEqual(replayed.scopes,[f.load.space.scope])
 assert.deepEqual(replayed.skills,[])
 assert.deepEqual(replayed.knowledge,[])
 assert.equal((await pool.query('select count(*)::int as count from teloa_role_edits where role_id=$1',[f.role.id])).rows[0].count,2)
 // 实例行上冻结的创建定义与下游请求身份原样不动，岗位实例仍能读出这个岗位。
 assert.equal((await f.industryRoles.list(f.owner,{})).items[0]!.role?.name,'分析岗')
})

test('复审 M-a/M-b：候选模板带模型指定时 use-template 保留本人已选的岗位模型、其余运行配置按模板，实例补记 model/skipped 提示且回执摘要同步',async()=>{
 const f=await applyFixture()
 const candidate=await applyContent(f.owner,f.market,'1.1.0',value=>value,{agentPresetId:'security-analyst',model:{provider:'deepseek-official',model:'deepseek-flash'},fallbackModel:{provider:'other-cloud',model:'x'}})
 const own={model:{provider:'ollama',model:'qwen3:4b'},fallbackModel:{provider:'deepseek-official',model:'deepseek-v4-pro'}}
 // 本人明确选择模型仍须经过当前目录；模板升级只保留这份已选配置。
 const selectable=new RoleService(pool,f.roleService.identity,undefined,async()=>({default:null,groups:[{id:'ollama',name:'Ollama',remote:false,models:[{id:'qwen3:4b',name:'Qwen'}]},{id:'deepseek-official',name:'DeepSeek',remote:true,models:[{id:'deepseek-v4-pro',name:'Pro'}]}],failures:[]}))
 await selectable.edit(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,fields:roleFields(f.role,{runtimeConfig:own})})
 const before=(await f.industryRoles.list(f.owner,{})).items[0]!
 assert.equal(before.declarations.some(row=>row.kind==='model'),false)
 await f.loads.upgrade(f.owner,applyCommand(f,{candidateContentId:candidate.id,choices:applyChoices({roles:{[instanceOf(f.load,'analyst')]:'use-template'}})}))
 const replayed=(await f.roleService.list(f.owner,{})).find(row=>row.id===f.role.id)!
 assert.equal(replayed.duty,'核对并复盘')
 assert.deepEqual(replayed.runtimeConfig,{agentPresetId:'security-analyst',...own},'模板不能指定岗位模型，本人已选模型不得被清空')
 const after=(await f.industryRoles.list(f.owner,{})).items[0]!
 assert.ok(after.declarations.some(row=>row.kind==='model'&&row.status==='skipped'&&row.itemInstanceId===before.itemInstanceId),JSON.stringify(after.declarations))
 assert.equal(after.revision,before.revision+1)
 assert.equal(after.role?.id,f.role.id)
 // 原实例化请求重放仍按同一回执返回，不因摘要同步而报损坏。
 const replayedInstance=await f.industryRoles.instantiate(f.owner,f.roleRequest)
 assert.equal(replayedInstance.id,before.id)
})

test('岗位选 keep-local 时一个字都不改，既不动岗位定义也不动版本',async()=>{
 const f=await applyFixture()
 const edited=await f.roleService.edit(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,expectedProfile:{name:f.role.name,...(f.role.avatarKey?{avatarKey:f.role.avatarKey}:{})},fields:roleFields(f.role,{name:'本地改名',duty:'本地职责'})})
 await f.loads.upgrade(f.owner,applyCommand(f,{choices:applyChoices({roles:{[instanceOf(f.load,'analyst')]:'keep-local'}})}))
 const kept=(await f.roleService.list(f.owner,{})).find(row=>row.id===f.role.id)!
 assert.deepEqual([kept.version,kept.name,kept.duty],[edited.version,'本地改名','本地职责'])
})

test('应用中途失败整笔回滚：继任加载、计划、回执、替代状态与已解除的实例全部不落',async()=>{
 const f=await applyFixture()
 // 在岗可改联系卡与简介；模板替换执行边界仍需暂停，以真实执行配置差异制造中途失败。
 await pool.query("update teloa_roles set state='active',definition=jsonb_set(definition,'{executionScope}','\"本人本地授权边界\"'::jsonb) where id=$1",[f.role.id])
 await assert.rejects(f.loads.upgrade(f.owner,applyCommand(f,{choices:applyChoices({roles:{[instanceOf(f.load,'analyst')]:'use-template'}})})),{code:'teloa/conflict',message:'请先暂停员工并核对关联工作。'})
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active')
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_loads where owner_id=$1',[f.owner])).rows[0].count,1)
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_upgrade_plans where owner_id=$1',[f.owner])).rows[0].count,0)
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_load_upgrade_requests where owner_id=$1',[f.owner])).rows[0].count,0)
 assert.equal((await pool.query('select count(*)::int as count from teloa_role_edits where role_id=$1',[f.role.id])).rows[0].count,0)
 for(const [localId,row] of Object.entries(await detachStates(f.owner,f.load))){assert.notEqual(row.state,'detached',localId);assert.equal(row.revision,1,localId)}
})

test('候选模板里已移除的岗位不能采用模板定义，未接入岗位服务时带该选择的升级显式失败',async()=>{
 const f=await applyFixture()
 const analyst=instanceOf(f.load,'analyst')
 const withTemplate=applyChoices({roles:{[analyst]:'use-template'}})
 const bare=new IndustryLoadService(pool,identity,createIndustryLoadSource(f.market))
 await assert.rejects(bare.upgrade(f.owner,applyCommand(f,{choices:withTemplate})),{code:'teloa/dependency-unavailable',message:'员工服务尚未接入，不能按模板重放员工定义。'})
 const dropped=await applyContent(f.owner,f.market,'1.2.0',value=>({...value,resources:value.resources.filter(row=>row.id!=='analyst')}))
 await assert.rejects(f.loads.upgrade(f.owner,applyCommand(f,{candidateContentId:dropped.id,choices:applyChoices({resources:{probe:'candidate',analyst:'skip','old-source':'detach','old-tool':'detach','old-mcp':'detach','old-plugin':'detach',extra:'candidate'},roles:{[analyst]:'use-template'}})})),{code:'teloa/invalid-input',message:'采用模板定义的员工在候选模板中已移除或不再是包内定义。'})
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active')
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_upgrade_plans where owner_id=$1',[f.owner])).rows[0].count,0)
})

const schedule={kind:'schedule' as const,cadence:'daily' as const,weekday:1,time:'09:00',timezone:'Asia/Singapore' as const}
/** 仅构造加载索引的旧夹具：可验证未准备领取的阻断，不能冒充已核验的行业计划来源。 */
async function activePlan(owner:string,loadId:string){
 const role=await new RoleService(pool,identity).create(owner,{requestId:randomUUID(),fields:{name:'升级岗',kind:'employee',scopes:['general'],duty:'核对资料',dataScope:'已授权资料',executionScope:'只读整理',skills:[],knowledge:[],responsibility:testRoleResponsibility}})
 await pool.query("update teloa_roles set state='active' where id=$1",[role.id])
 const plans=new PlanService(pool,identity)
 const plan=await plans.create(owner,{requestId:randomUUID(),fields:{title:'每日资料核对',goal:'核对当日资料并形成结论。',scope:'general',dataScope:'已授权资料。',delivery:'结论与待办。',roleId:role.id,expectedRoleVersion:1,trigger:schedule,notificationPolicy:'attention'},source:{kind:'manual'}})
 const enabled=await plans.change(owner,{planId:plan.id,requestId:randomUUID(),expectedVersion:plan.version,action:'enable'})
 await pool.query('insert into teloa_industry_plan_sources values($1,$2,$3,$4,$5,$6,now())',[plan.id,owner,randomUUID(),JSON.stringify({loadId}),JSON.stringify({loadId}),'a'.repeat(64)])
 return enabled
}
/** 领取后尚未落任务的日程：计划仍在生效且版本一致时即为"占用中"。 */
async function claimedOccurrence(owner:string,plan:{id:string;version:number;configVersion:number}){
 const id=randomUUID()
 await pool.query('insert into teloa_plan_occurrences values($1,$2,$3,$4,$5,$6,now(),now(),$7,$8,$9)',[
  id,owner,plan.id,plan.version,plan.configVersion,'2026-09-15T09:00[Asia/Singapore]',randomUUID(),JSON.stringify({fixture:true}),'f'.repeat(64),
 ])
 return id
}

test('沿用来源恒指向真正持有实例的项：二级升级后仍投影来源实例的状态，也不再另开实例',async()=>{
 const f=await applyFixture()
 const {successor}=await f.loads.upgrade(f.owner,applyCommand(f))
 // v1.1 → v1.2 两版资源逐字相同，因此所有资源都未变化、一律隐含沿用。
 const third=await applyContent(f.owner,f.market,'1.2.0')
 const {successor:latest}=await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:successor.id,candidateContentId:third.id,expectedMappingHash:successor.mappingHash,choices:applyChoices({resources:{}})})
 const carried=latest.items.find(item=>item.localId==='alerts')!
 // 跳过中间那一跳：v1.1 的沿用项自己没有实例行，指向它会让状态投影与防重判据一起落空。
 assert.equal(carried.carriedFrom,instanceOf(f.load,'alerts'))
 assert.notEqual(carried.carriedFrom,instanceOf(successor,'alerts'))
 assert.equal(carried.status,'active')
 await assert.rejects(f.dataSources.instantiate(f.owner,{requestId:randomUUID(),loadId:latest.id,itemInstanceId:carried.instanceId}),{code:'teloa/conflict'})
 // 链上的 detach 也只对本次被移除的资源生效：v1.1 起就没有这四项了。
 assert.deepEqual(latest.items.map(item=>item.localId).sort(),['alerts','analyst','brief','extra','probe'])
})

test('没有实例投影的类型不标沿用：能力项在继任加载上是全新的待接入项',async()=>{
 const f=await applyFixture()
 const {successor}=await f.loads.upgrade(f.owner,applyCommand(f))
 const brief=successor.items.find(item=>item.localId==='brief')!
 // 能力的使用关系按 (加载,加载项) 绑定：继任加载上是新的加载项身份，旧加载的安装够不到它。
 assert.equal(brief.carriedFrom,undefined)
 assert.equal(brief.status,'pending-adapter')
 assert.notEqual(brief.instanceId,instanceOf(f.load,'brief'))
 assert.equal((await pool.query("select count(*)::int as count from teloa_industry_load_items where load_id=$1 and carried_from is not null and kind in ('skill','plan','task','work-template')",[successor.id])).rows[0].count,0)
})

test('对沿用项选解除时解除的是持有实例：二级升级上被移除的沿用资源真的转终态',async()=>{
 const f=await applyFixture()
 const {successor}=await f.loads.upgrade(f.owner,applyCommand(f))
 assert.equal(successor.items.find(item=>item.localId==='alerts')?.carriedFrom,instanceOf(f.load,'alerts'))
 const before=(await pool.query('select state,revision from teloa_industry_data_source_instances where id=$1',[f.alerts.id])).rows[0]
 assert.equal(before.state,'active')
 // v1.1 → v1.2 只有 alerts 被移除：它的实例挂在 v1.0 的加载上，按当前加载过滤会一行都匹配不到。
 const third=await applyContent(f.owner,f.market,'1.2.0',value=>({...value,resources:value.resources.filter(row=>row.id!=='alerts')}))
 const {successor:latest}=await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:successor.id,candidateContentId:third.id,expectedMappingHash:successor.mappingHash,
  choices:{resources:{alerts:'detach'},roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'}})
 assert.equal(latest.items.some(item=>item.localId==='alerts'),false)
 const after=(await pool.query('select state,revision from teloa_industry_data_source_instances where id=$1',[f.alerts.id])).rows[0]
 assert.equal(after.state,'detached')
 assert.equal(after.revision,before.revision+1)
 await assert.rejects(f.dataSources.authorize(f.owner,{requestId:randomUUID(),instanceId:f.alerts.id,expectedRevision:after.revision},new AbortController().signal),
  {code:'teloa/conflict',message:'行业模板已卸载或已被升级替代，不能继续操作。'})
})

test('卸载继任加载连沿用来的持有实例一起解除：升级过的模板卸载后不留可写实例',async()=>{
 const f=await applyFixture()
 const {successor}=await f.loads.upgrade(f.owner,applyCommand(f))
 const own=await f.dataSources.instantiate(f.owner,{requestId:randomUUID(),loadId:successor.id,itemInstanceId:instanceOf(successor,'probe')})
 const before=(await pool.query('select state,revision from teloa_industry_data_source_instances where id=$1',[f.alerts.id])).rows[0]
 assert.equal(before.state,'active')
 const unloaded=await f.loads.unload(f.owner,{requestId:randomUUID(),loadId:successor.id,expectedMappingHash:successor.mappingHash})
 assert.equal(unloaded.status,'unloaded')
 // 沿用来的持有实例（仍挂在被替代的加载上）与继任加载自己的实例都转终态。
 const carried=(await pool.query('select state,revision from teloa_industry_data_source_instances where id=$1',[f.alerts.id])).rows[0]
 assert.equal(carried.state,'detached')
 assert.equal(carried.revision,before.revision+1)
 assert.equal((await pool.query('select state from teloa_industry_data_source_instances where id=$1',[own.id])).rows[0].state,'detached')
 await assert.rejects(f.dataSources.authorize(f.owner,{requestId:randomUUID(),instanceId:own.id,expectedRevision:own.revision},new AbortController().signal),
  {code:'teloa/conflict',message:'行业模板已卸载或已被升级替代，不能继续操作。'})
})

test('沿用来的实例仍可推进：被替代加载上尚未连接的数据源在继任加载在场时能完成授权',async()=>{
 const f=await applyFixture()
 const probe=await f.dataSources.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'probe')})
 assert.equal(probe.state,'needs_authorization')
 const {successor}=await f.loads.upgrade(f.owner,applyCommand(f,{choices:applyChoices({resources:{probe:'keep',analyst:'candidate','old-source':'detach','old-tool':'detach','old-mcp':'detach','old-plugin':'detach',extra:'candidate'}})}))
 const carried=successor.items.find(item=>item.localId==='probe')!
 assert.equal(carried.carriedFrom,instanceOf(f.load,'probe'))
 assert.equal(carried.status,'instantiated')
 const authorized=await f.dataSources.authorize(f.owner,{requestId:randomUUID(),instanceId:probe.id,expectedRevision:probe.revision},new AbortController().signal)
 assert.equal(authorized.state,'active')
 assert.equal(authorized.revision,probe.revision+1)
 // 实例仍留在被替代的加载上，只是继任加载把它投影为已连接。
 assert.equal(authorized.loadId,f.load.id)
 assert.equal((await f.loads.get(f.owner,{loadId:successor.id})).items.find(item=>item.localId==='probe')?.status,'active')
 // 新开实例仍然被拒：放行的只有推进。
 await assert.rejects(f.dataSources.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'probe')}),{code:'teloa/conflict',message:'行业模板已卸载或已被升级替代，不能继续操作。'})
 // 已解除的实例不在放行范围内。
 await assert.rejects(f.dataSources.authorize(f.owner,{requestId:randomUUID(),instanceId:f.oldSource.id,expectedRevision:2},new AbortController().signal),{code:'teloa/conflict',message:'行业模板已卸载或已被升级替代，不能继续操作。'})
})

test('尚未准备的计划日程阻止升级；伪造行业来源不能被当作可停止新触发的正式计划',async()=>{
 const blocked=await applyFixture()
 const plan=await activePlan(blocked.owner,blocked.load.id)
 const occurrenceId=await claimedOccurrence(blocked.owner,plan)
 const before=await detachStates(blocked.owner,blocked.load)
 await assert.rejects(blocked.loads.upgrade(blocked.owner,applyCommand(blocked)),error=>{
  assert.equal((error as {code:string}).code,'teloa/conflict')
  assert.deepEqual((error as {details:{blockers:unknown[]}}).details,{blockers:[{kind:'plan-occurrence',id:occurrenceId}]})
  return true
 })
 assert.deepEqual(await detachStates(blocked.owner,blocked.load),before)
 assert.equal((await blocked.loads.get(blocked.owner,{loadId:blocked.load.id})).status,'active')
 assert.equal((await pool.query('select state from teloa_plans where id=$1',[plan.id])).rows[0].state,'active')
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_upgrade_plans where owner_id=$1',[blocked.owner])).rows[0].count,0)
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_load_upgrade_requests where owner_id=$1',[blocked.owner])).rows[0].count,0)

 const f=await applyFixture()
 const kept=await activePlan(f.owner,f.load.id)
 await assert.rejects(f.loads.upgrade(f.owner,applyCommand(f)),{code:'teloa/storage-corrupt'})
 assert.equal((await pool.query('select state from teloa_plans where id=$1',[kept.id])).rows[0].state,'active')
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active')
 assert.equal((await pool.query('select count(*)::int n from teloa_industry_load_upgrade_requests where owner_id=$1',[f.owner])).rows[0].n,0)
})

/**
 * 阻断判据必须先于继任加载 `insert`：同一笔升级既有在途阻断项、候选版本又已单独加载到同一空间时，
 * 用户要看到的是"还有进行中的执行"，而不是 `insert` 的"候选版本已加载"。顺序写反了这一例会先撞重复加载。
 */
test('在途阻断先于继任加载建立：候选版本已单独加载也仍然报阻断项，且不落任何写',async()=>{
 const f=await applyFixture()
 const plan=await activePlan(f.owner,f.load.id)
 const occurrenceId=await claimedOccurrence(f.owner,plan)
 await f.loads.create(f.owner,{requestId:randomUUID(),contentId:f.candidate.id,contentHash:f.candidate.hash,target:{kind:'existing',spaceId:f.load.space.id,expectedVersion:1}})
 const before=await detachStates(f.owner,f.load)
 await assert.rejects(f.loads.upgrade(f.owner,applyCommand(f)),error=>{
  assert.equal((error as {code:string}).code,'teloa/conflict')
  assert.deepEqual((error as {details:{blockers:unknown[]}}).details,{blockers:[{kind:'plan-occurrence',id:occurrenceId}]})
  assert.doesNotMatch((error as Error).message,/候选版本已加载/)
  return true
 })
 assert.deepEqual(await detachStates(f.owner,f.load),before)
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active')
 assert.equal((await pool.query('select state from teloa_plans where id=$1',[plan.id])).rows[0].state,'active')
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_loads where owner_id=$1',[f.owner])).rows[0].count,2)
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_upgrade_plans where owner_id=$1',[f.owner])).rows[0].count,0)
 assert.equal((await pool.query('select count(*)::int as count from teloa_industry_load_upgrade_requests where owner_id=$1',[f.owner])).rows[0].count,0)
})

test('按模板重放岗位定义复用升级事务的连接：连接上限为 1 也能完成整笔升级',async()=>{
 const single=new Pool({connectionString:container.getConnectionUri(),max:1,connectionTimeoutMillis:3000})
 try{
  const f=await applyFixture(single)
  const {successor}=await f.loads.upgrade(f.owner,applyCommand(f,{choices:applyChoices({roles:{[instanceOf(f.load,'analyst')]:'use-template'}})}))
  assert.equal(successor.templateVersion,'1.1.0')
  assert.equal((await f.roleService.list(f.owner,{})).find(row=>row.id===f.role.id)?.duty,'核对并复盘')
 }finally{await single.end()}
})

/**
 * 插件在两版都在（逐字未变化 → 隐含沿用），另有一个只在基线里的插件（被移除 → 解除）。
 * 用来核对 `verifyFresh` 的放宽只覆盖"仍被活跃加载沿用"这一支：核对是写路径，沿用项要能继续核对，已解除的一律拒。
 */
const carryManifest=(version:string)=>({
 format:'teloa.business-package/v2' as const,id:'carry-plugin',title:'插件沿用模板',version,domain:'general',description:'插件沿用',
 resources:[
  {id:'viz',kind:'plugin' as const,title:'可视化插件',version:'1.0.0',required:true,source:{kind:'local' as const,path:'viz.json'}},
  ...(version==='1.0.0'
   ?[{id:'gone',kind:'plugin' as const,title:'待移除插件',version:'1.0.0',required:false,source:{kind:'local' as const,path:'gone.json'}}]
   :[{id:'note',kind:'knowledge' as const,title:'新增说明',version:'1.0.0',required:false,source:{kind:'local' as const,path:'note.md'}}]),
 ],
 relations:[] as {kind:string;from:string;to:string}[],entrypoints:[] as string[],
})
async function carryContent(owner:string,market:MarketContentStore,version:string){
 const value=carryManifest(version),first=version==='1.0.0'
 const saved=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'插件沿用'},manifestPath:'teloa.json',files:[
  file('teloa.json',JSON.stringify(value)),file('viz.json','{}'),
  ...(first?[file('gone.json','{}')]:[file('note.md','# 新增说明')]),
 ],references:[]})
 return saved.content
}
const pluginPreview:MarketPluginInstallPreview={
 schema:'teloa.market-plugin-install-preview/v1',source:{registry:'npm',packageName:'dsh-visualize',version:'0.1.2'},
 trust:{status:'verified',publisher:'Teloa Labs',integrity:'sha512-QWxhZGRpbjpjpbnRlZ3JpdHk='},bundleHash:'b'.repeat(64),
 permissionSummary:{permissions:[{id:'workspace.read',description:'读取当前工作区',required:true}]},
}

test('插件核对在沿用到活跃加载后仍可进行并递增修订，已解除的插件一律拒绝核对',async()=>{
 const owner=randomUUID(),market=new MarketContentStore(pool,identity)
 const loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market))
 const baseline=await carryContent(owner,market,'1.0.0'),candidate=await carryContent(owner,market,'1.1.0')
 const load=await loads.create(owner,{requestId:randomUUID(),contentId:baseline.id,contentHash:baseline.hash,target:{kind:'new',spaceId:randomUUID(),name:'插件沿用空间'}})
 const installed:PluginInstallation={id:randomUUID(),ownerId:owner,preview:pluginPreview,state:'preparing',attempt:1,createdAt:'2026-09-14T00:00:00.000Z',updatedAt:'2026-09-14T00:00:00.000Z'}
 let observed:MarketPluginInstallationState='preparing'
 const plugins=new IndustryPluginService(pool,identity,loads,reader(loads,pluginDefinition),{
  find:async()=>null,preview:async()=>pluginPreview,install:async()=>installed,
  reconcile:async(actor:string,installationId:string)=>{assert.equal(actor,owner);assert.equal(installationId,installed.id);return {...installed,state:observed}},
 })
 const viz=await plugins.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:instanceOf(load,'viz')})
 const gone=await plugins.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:instanceOf(load,'gone')})
 const installing=await plugins.install(owner,{requestId:randomUUID(),instanceId:viz.id,expectedRevision:viz.revision,preview:pluginPreview})
 assert.equal(installing.state,'installing');assert.equal(installing.revision,2)
 const {superseded,successor}=await loads.upgrade(owner,{requestId:randomUUID(),loadId:load.id,candidateContentId:candidate.id,expectedMappingHash:load.mappingHash,
  choices:{resources:{gone:'detach',note:'candidate'},roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'}})
 assert.equal(superseded.status,'superseded')
 assert.equal(successor.items.find(item=>item.localId==='viz')?.carriedFrom,instanceOf(load,'viz'))
 // 沿用到活跃加载的插件仍可核对：状态确有变化时修订递增，实例本身仍留在被替代的加载上。
 observed='installed-active'
 const reconciled=await plugins.reconcile(owner,{instanceId:viz.id})
 assert.equal(reconciled.state,'active');assert.equal(reconciled.revision,3);assert.equal(reconciled.loadId,load.id)
 assert.equal((await loads.get(owner,{loadId:successor.id})).items.find(item=>item.localId==='viz')?.status,'active')
 // 同一状态再核对不写库、不动修订。
 assert.deepEqual(await plugins.reconcile(owner,{instanceId:viz.id}),reconciled)
 assert.equal((await pool.query('select revision from teloa_industry_plugin_instances where id=$1',[viz.id])).rows[0].revision,3)
 // 被移除并解除的插件不在放行范围内：核对一律拒绝，状态与修订都不变。
 const before=(await pool.query('select state,revision from teloa_industry_plugin_instances where id=$1',[gone.id])).rows[0]
 assert.equal(before.state,'detached')
 await assert.rejects(plugins.reconcile(owner,{instanceId:gone.id}),{code:'teloa/conflict',message:'行业模板已卸载或已被升级替代，不能继续操作。'})
 assert.deepEqual((await pool.query('select state,revision from teloa_industry_plugin_instances where id=$1',[gone.id])).rows[0],before)
})

test('升级和卸载先等待配置锁；受管业务拒绝直接换版，归档保留已采用配置',async()=>{
 const {lockBusinessConfiguration}=await import('../src/work/business-configuration-lock.ts')
 await initializeBusinessDefinitions(pool);await initializeBusinessConfigurations(pool)
 for(const operation of ['upgrade','unload'] as const){
  const owner=randomUUID(),scope='Research',market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market))
  const publish=async(version:string,serverName:string)=>(await market.import({ownerId:owner,kind:'human'},{
   kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'研究模板'},manifestPath:'teloa.json',references:[],
   files:[file('teloa.json',JSON.stringify({format:'teloa.business-package/v5',id:'research',identity:{namespace:'example',name:'research'},
    title:'研究模板',version,domain:scope,scope,description:'研究业务',relations:[],entrypoints:[],resources:[{
     id:'logs',kind:'mcp',identity:{namespace:'example.research',name:'logs'},version,title:'日志连接',required:true,source:{kind:'local',path:'logs.json'},
    }]})),file('logs.json',JSON.stringify({format:'teloa.mcp-connection/v1',serverName,tools:['search']}))],
  })).content
  const baseline=await publish('1.0.0','logs'),candidate=await publish('2.0.0','logs_v2')
  const load=await loads.create(owner,{requestId:randomUUID(),contentId:baseline.id,contentHash:baseline.hash,target:{kind:'new',spaceId:randomUUID(),name:'研究空间'}})
  const f={owner,market,loads,baseline,candidate,load},db=await pool.connect(),now=identity.now(),format='teloa.business-configuration/v2'
  let settled:Promise<unknown>|undefined
  try{
   await db.query('begin');await lockBusinessConfiguration(db,f.owner,scope)
   const leaf=await insertBusinessDefinitionVersion(db,{ownerId:f.owner,scope,kind:'object-type',draftId:randomUUID(),now,configurationFormat:format,
    definition:{format:'teloa.business-object-type/v2',id:'ticket',version:'1.0.0',domain:scope,title:'工单',unit:'条',lead:'研究记录',sourceId:'records',
     fields:[{format:'teloa.business-rich-field/v2',name:'amount',type:'money',label:'金额',required:false,from:'金额',currencies:['CNY']}]}})
   const manifest={format,scope,title:'研究业务',sources:[{sourceId:'records',kind:'local-records'}],
    definitions:[{kind:'object-type',localId:leaf.localId,version:leaf.version,definitionHash:leaf.definitionHash}],
    pages:[{id:'home',title:'工单',kind:'records',objectType:'ticket',fields:['amount'],allowCreate:true,allowEdit:true,allowArchive:true}],homePageId:'home'}
   const configHash=businessConfigurationHash(manifest)
   await db.query('insert into teloa_business_local_definition_heads(owner_id,scope_id,kind,local_id,version,revision,updated_at) values($1,$2,$3,$4,$5,1,$6)',[f.owner,scope,'object-type',leaf.localId,leaf.version,now])
   await db.query('insert into teloa_business_configuration_versions(owner_id,scope_id,version,manifest,hash,created_at) values($1,$2,1,$3,$4,$5)',[f.owner,scope,JSON.stringify(manifest),configHash,now])
   await db.query('insert into teloa_business_configuration_heads(owner_id,scope_id,version,updated_at) values($1,$2,1,$3)',[f.owner,scope,now])
   await db.query('update teloa_business_scopes set configuration_managed=true where owner_id=$1 and scope=$2',[f.owner,scope])
   const pid=Number((await db.query('select pg_backend_pid() pid')).rows[0].pid)
   const work=operation==='upgrade'?loads.upgrade(owner,command(f,{choices:choices({resources:{logs:'candidate'}})})):
    loads.unload(owner,{requestId:randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash})
   const pending=work.then(value=>({value}),error=>({error}));settled=pending
   let blocked=false;const deadline=Date.now()+5000
   while(Date.now()<deadline){
    if((await pool.query("select 1 from pg_stat_activity where wait_event='advisory' and $1=any(pg_blocking_pids(pid))",[pid])).rowCount){blocked=true;break}
    await new Promise<void>(resolve=>setImmediate(resolve))
   }
   assert.equal(blocked,true,operation+' 必须先等待配置锁')
   await db.query('select id from teloa_industry_loads where id=$1 for update nowait',[f.load.id])
   await db.query('commit')
   const result=await pending
   if(operation==='upgrade'){
    assert.ok('error' in result);assert.equal(result.error.code,'teloa/conflict',result.error.stack)
    await untouched(f)
   }else{
    assert.ok('value' in result,'error' in result?result.error.stack:undefined)
    assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'unloaded')
   }
   assert.equal((await new BusinessConfigurationStore(pool).currentInTransaction(db,f.owner,scope))?.hash,configHash)
  }finally{await db.query('rollback');db.release();await settled}
 }
})

test('升级固定来源的scope不一致时拒绝，不能持加载行锁再取另一个范围锁',async()=>{
 const f=await prepare(),original=createIndustryLoadSource(f.market)
 const loads=new IndustryLoadService(pool,identity,{...original,read:async(...args)=>({...await original.read(...args),scope:'other-scope'})})
 await assert.rejects(loads.upgrade(f.owner,command(f)),{code:'teloa/source-unavailable'})
 await untouched(f)
})


test('卸载重装沿用原员工身份，旧请求仍返回卸载历史，反复加载不会新建员工',async()=>{
 const f=await applyFixture()
 const before=(await pool.query('select id from teloa_roles where owner_id=$1 order by id',[f.owner])).rows
 await f.loads.unload(f.owner,{requestId:randomUUID(),loadId:f.load.id,expectedMappingHash:f.load.mappingHash})
 const imported=await applyContent(f.owner,f.market,'1.0.0')
 assert.equal(imported.id,f.baseline.id)
 const reload={requestId:randomUUID(),contentId:imported.id,contentHash:imported.hash,target:{kind:'existing' as const,spaceId:f.load.space.id,expectedVersion:f.load.space.version}}
 const result=await f.loads.create(f.owner,reload)
 const role=result.items.find(item=>item.localId==='analyst')!
 assert.equal(role.carriedFrom,instanceOf(f.load,'analyst'))
 assert.equal(role.status,'active')
 assert.equal(result.items.find(item=>item.localId==='alerts')!.carriedFrom,undefined)
 await assert.rejects(f.industryRoles.instantiate(f.owner,{requestId:randomUUID(),loadId:result.id,itemInstanceId:role.instanceId}),{code:'teloa/conflict'})
 assert.equal((await f.loads.create(f.owner,reload)).id,result.id)
 assert.deepEqual((await pool.query('select id from teloa_roles where owner_id=$1 order by id',[f.owner])).rows,before)
 assert.equal((await f.industryRoles.get(f.owner,{instanceId:(await f.industryRoles.list(f.owner,{})).items[0]!.id})).role!.id,f.role.id)
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'unloaded')
 const original=(await pool.query('select request_id,request_spec from teloa_industry_load_requests where owner_id=$1 and load_id=$2',[f.owner,f.load.id])).rows[0]
 assert.equal((await f.loads.create(f.owner,{requestId:original.request_id,...original.request_spec})).status,'unloaded')
 await f.loads.unload(f.owner,{requestId:randomUUID(),loadId:result.id,expectedMappingHash:result.mappingHash})
 const third=await f.loads.create(f.owner,{...reload,requestId:randomUUID(),target:{...reload.target,expectedVersion:result.space.version}})
 assert.equal(third.items.find(item=>item.localId==='analyst')!.carriedFrom,instanceOf(f.load,'analyst'))
 assert.deepEqual((await pool.query('select id from teloa_roles where owner_id=$1 order by id',[f.owner])).rows,before)
})


test('未编辑包原文在正式升级中保留，旧库历史懒补快照，恢复不改变当前基线与员工版本',{timeout:60_000},async t=>{
 await initializeResources(pool);await initializeIndustryKnowledge(pool)
 const root=await mkdtemp(join(tmpdir(),'teloa-package-baseline-'));t.after(()=>rm(root,{recursive:true,force:true}))
 for(const legacy of [false,true]){
  const raw='\uFEFF# 原手册\r\n\r\n保留原始字节。\r\n',f=await prepare(raw),actor={ownerId:f.owner,kind:'human' as const,scopeIds:[f.load.scope]}
  const knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),catalog=combineReferenceCatalogs(createPublicReferenceCatalog(),new IndustryReferenceCatalog(pool,f.market,f.loads),new MarkdownKnowledgeCatalog(knowledge))
  const resources=new ResourceService(pool,catalog,identity),industryKnowledge=new IndustryKnowledgeService(pool,identity,f.loads,catalog,resources),employees=new EmployeeKnowledgeService(pool,knowledge,resources,identity),roleService=new RoleService(pool,identity)
  const original=await industryKnowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'guide')});assert.ok(original.resource)
  const created=await new IndustryRoleService(pool,identity,f.loads,new IndustryRoleSource(f.market,f.loads),industryKnowledge,roleService).instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'analyst')});assert.ok(created.role)
  const role=created.role,target={roleId:role.id,resourceId:original.resource.id}
  let oldReads=0;const fixed=resources.readFixedInTransaction.bind(resources)
  resources.readFixedInTransaction=async(...args)=>{if(args[2]===original.resource!.id)oldReads++;return fixed(...args)}
  const upgraded=await f.loads.upgrade(f.owner,command(f,{choices:choices({roles:{[instanceOf(f.load,'analyst')]:'keep-local'}})}))
  const next=await industryKnowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:upgraded.successor.id,itemInstanceId:instanceOf(upgraded.successor,'guide')});assert.ok(next.resource)
  assert.equal(oldReads,1,'升级事务仅保存一次原正文')
  assert.equal((await pool.query('select markdown from teloa_employee_knowledge_baseline_contents where owner_id=$1',[f.owner])).rows[0].markdown,raw)
  await industryKnowledge.get(f.owner,{instanceId:next.id});await industryKnowledge.list(f.owner,{})
  assert.equal(oldReads,1,'重复投影不重新读取旧正文')
  if(legacy){
   // 模拟升级前只有引用、没有正文快照和归档时间的旧库；仅隔离夹具允许移除快照。
   const db=await pool.connect();try{await db.query('begin');await db.query('alter table teloa_employee_knowledge_baseline_contents disable trigger teloa_employee_knowledge_baseline_contents_immutable');await db.query('delete from teloa_employee_knowledge_baseline_contents where owner_id=$1',[f.owner]);await db.query('update teloa_employee_knowledge_baseline_refs set archived_at=null where owner_id=$1',[f.owner]);await db.query('alter table teloa_employee_knowledge_baseline_contents enable trigger teloa_employee_knowledge_baseline_contents_immutable');await db.query('commit')}catch(error){await db.query('rollback');throw error}finally{db.release()}
  }
  oldReads=0
  const history=await employees.history(actor,target);assert.equal(history.versions.length,1);assert.equal(history.versions[0]?.archiveKind,'package-baseline');assert.equal(history.versions[0]?.bytes,Buffer.byteLength(raw));assert.equal(oldReads,0,'分页摘要不读固定正文')
  const archive={...target,archiveKind:'package-baseline',archiveId:original.resource.id,version:1},body=await employees.readArchive(actor,archive)
  assert.equal(body.document.markdown,raw);assert.equal(oldReads,legacy?1:0)
  resources.readFixedInTransaction=async(...args)=>{if(args[2]===original.resource!.id)throw new WorkError('teloa/source-unavailable','原适配器不可用');return fixed(...args)}
  assert.equal((await employees.readArchive(actor,archive)).document.markdown,raw)
  const current=await employees.read(actor,target),request={...target,requestId:randomUUID(),archiveKind:'package-baseline',archiveId:original.resource.id,restoreVersion:1,expectedBodyVersion:1,expectedContentHash:current.contentHash}
  const restored=await employees.restore(actor,request);assert.equal(restored.document.markdown,raw.replace(/^\uFEFF/,'').replace(/\r\n/g,'\n'));assert.equal(restored.document.bodyVersion,2);assert.equal(restored.document.origin.sourceVersion,next.resource.sourceVersion)
  assert.deepEqual(await new EmployeeKnowledgeService(pool,knowledge,resources,identity).restore(actor,request),restored)
  assert.equal((await roleService.get(f.owner,role.id))!.version,role.version)
  assert.equal((await pool.query('select current_resource_id from teloa_employee_knowledge_baselines where owner_id=$1',[f.owner])).rows[0].current_resource_id,next.resource.id)
 }
})

test('明确采用候选知识：覆盖确认绑定版本，keep-local员工采用candidate正文并从v1重新编辑',{timeout:60_000},async t=>{
 await initializeResources(pool);await initializeIndustryKnowledge(pool)
 const root=await mkdtemp(join(tmpdir(),'teloa-import-knowledge-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const f=await prepare(),actor={ownerId:f.owner,kind:'human' as const,scopeIds:[f.load.scope]},knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),catalog=combineReferenceCatalogs(createPublicReferenceCatalog(),new IndustryReferenceCatalog(pool,f.market,f.loads),new MarkdownKnowledgeCatalog(knowledge)),resources=new ResourceService(pool,catalog,identity),industryKnowledge=new IndustryKnowledgeService(pool,identity,f.loads,catalog,resources),employees=new EmployeeKnowledgeService(pool,knowledge,resources,identity)
 const original=await industryKnowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'guide')});assert.ok(original.resource)
 const roleService=new RoleService(pool,identity),industryRoles=new IndustryRoleService(pool,identity,f.loads,new IndustryRoleSource(f.market,f.loads),industryKnowledge,roleService),created=await industryRoles.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'analyst')});assert.ok(created.role)
 const role=created.role!,target={roleId:role.id,resourceId:original.resource.id},before=await employees.read(actor,target),edit=await employees.revise(actor,{...target,requestId:randomUUID(),expectedBodyVersion:before.bodyVersion,expectedContentHash:before.contentHash,markdown:'# 本地手册覆盖'})
 const request=command(f,{choices:choices({roles:{[instanceOf(f.load,'analyst')]:'keep-local'}})})
 await assert.rejects(f.loads.upgrade(f.owner,request),(error:unknown)=>error instanceof Error&&'details'in error&&(error.details as {reason:string}).reason==='employee-knowledge-reset-required')
 const first=await f.loads.previewKnowledgeReset(f.owner,{loadId:f.load.id,expectedMappingHash:f.load.mappingHash,candidateContentId:f.candidate.id,candidateContentHash:f.candidate.hash});assert.equal(first.documents.length,1)
 const changed=await employees.revise(actor,{...target,requestId:randomUUID(),expectedBodyVersion:edit.document.bodyVersion,expectedContentHash:edit.document.contentHash,markdown:'# 预览之后又修改'})
 await assert.rejects(f.loads.upgrade(f.owner,{...request,knowledgeResetDigest:first.digest}),{code:'teloa/version-conflict'})
 const confirmation=await f.loads.previewKnowledgeReset(f.owner,{loadId:f.load.id,expectedMappingHash:f.load.mappingHash,candidateContentId:f.candidate.id,candidateContentHash:f.candidate.hash})
 const result=await f.loads.upgrade(f.owner,{...request,knowledgeResetDigest:confirmation.digest})
 assert.equal((await employees.read(actor,target)).bodyVersion,1,'待接入期间旧原文仍可查看')
 await assert.rejects(employees.revise(actor,{...target,requestId:randomUUID(),expectedBodyVersion:1,expectedContentHash:before.contentHash,markdown:'不能在导入窗口重建旧版副本'}),error=>error instanceof WorkError&&error.details?.reason==='employee-knowledge-import-pending')
 const nextRequest={requestId:randomUUID(),loadId:result.successor.id,itemInstanceId:instanceOf(result.successor,'guide')},apply=resources.apply.bind(resources)
 resources.apply=async()=>{throw new WorkError('teloa/storage-unavailable','合成接入暂时不可用')}
 const pending=await industryKnowledge.instantiate(f.owner,nextRequest);assert.equal(pending.state,'pending')
 assert.equal((await pool.query("select state from teloa_employee_knowledge_import_transitions where owner_id=$1 and role_id=$2",[f.owner,role.id])).rows[0].state,'pending')
 resources.apply=apply
 const next=await industryKnowledge.instantiate(f.owner,nextRequest);assert.ok(next.resource)
 assert.equal((await pool.query("select state from teloa_employee_knowledge_import_transitions where owner_id=$1 and role_id=$2",[f.owner,role.id])).rows[0].state,'completed')
 const imported=await employees.read(actor,target);assert.equal(imported.markdown,'# 新手册');assert.equal(imported.bodyVersion,1);assert.equal(imported.resource.id,next.resource.id);assert.equal((await roleService.get(f.owner,role.id))!.version,role.version);assert.deepEqual((await employees.versions(actor,target)).map(row=>row.version),[1])
 await assert.rejects(knowledge.readVersion(actor,{knowledgeId:changed.document.knowledgeId,version:changed.document.bodyVersion}),{code:'teloa/not-found'})
 const editedAgain=await employees.revise(actor,{...target,requestId:randomUUID(),expectedBodyVersion:1,expectedContentHash:imported.contentHash,markdown:'# 再次本地编辑'});assert.equal(editedAgain.document.bodyVersion,2)
 const reloadPlan=await f.loads.previewKnowledgeReset(f.owner,{loadId:result.successor.id,expectedMappingHash:result.successor.mappingHash})
 const reimport={requestId:randomUUID(),contentId:f.candidate.id,contentHash:f.candidate.hash,target:{kind:'existing',spaceId:result.successor.space.id,expectedVersion:result.successor.space.version},knowledgeResetDigest:reloadPlan.digest}
 const same=await f.loads.create(f.owner,reimport);assert.equal(same.id,result.successor.id)
 const reset=await employees.read(actor,target);assert.equal(reset.markdown,'# 新手册');assert.equal(reset.bodyVersion,1);assert.deepEqual((await employees.versions(actor,target)).map(row=>row.version),[1])
 const postResetEdit=await employees.revise(actor,{...target,requestId:randomUUID(),expectedBodyVersion:1,expectedContentHash:reset.contentHash,markdown:'# 导入后本人继续编辑'})
 await f.loads.create(f.owner,reimport);assert.equal((await employees.read(actor,target)).contentHash,postResetEdit.document.contentHash,'导入成功请求重放不应再次清除后续编辑')
 // 新版尚未接入时卸载，事务取消 pending；用户仍可查看、维护原独立资料。
 const g=await prepare(),gActor={ownerId:g.owner,kind:'human' as const,scopeIds:[g.load.scope]},gKnowledge=new IndustryKnowledgeService(pool,identity,g.loads,catalog,resources)
 const gOriginal=await gKnowledge.instantiate(g.owner,{requestId:randomUUID(),loadId:g.load.id,itemInstanceId:instanceOf(g.load,'guide')});assert.ok(gOriginal.resource)
 const gRoles=new IndustryRoleService(pool,identity,g.loads,new IndustryRoleSource(g.market,g.loads),gKnowledge,roleService),gCreated=await gRoles.instantiate(g.owner,{requestId:randomUUID(),loadId:g.load.id,itemInstanceId:instanceOf(g.load,'analyst')});assert.ok(gCreated.role)
 const gResult=await g.loads.upgrade(g.owner,command(g,{choices:choices({roles:{[instanceOf(g.load,'analyst')]:'keep-local'}})}))
 assert.equal((await pool.query("select state from teloa_employee_knowledge_import_transitions where owner_id=$1",[g.owner])).rows[0].state,'pending')
 await g.loads.unload(g.owner,{requestId:randomUUID(),loadId:gResult.successor.id,expectedMappingHash:gResult.successor.mappingHash})
 assert.equal((await pool.query("select state from teloa_employee_knowledge_import_transitions where owner_id=$1",[g.owner])).rows[0].state,'cancelled')
 const gTarget={roleId:gCreated.role.id,resourceId:gOriginal.resource.id},gCurrent=await employees.read(gActor,gTarget)
 assert.equal((await employees.revise(gActor,{...gTarget,requestId:randomUUID(),expectedBodyVersion:1,expectedContentHash:gCurrent.contentHash,markdown:'卸载后仍可维护原知识'})).document.bodyVersion,2)
})

test('知识未变化而其他资源升级时保留员工编辑与完整历史，不产生pending',{timeout:60_000},async t=>{
 await initializeResources(pool);await initializeIndustryKnowledge(pool)
 const root=await mkdtemp(join(tmpdir(),'teloa-unchanged-knowledge-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const f=await prepare(),actor={ownerId:f.owner,kind:'human' as const,scopeIds:[f.load.scope]},knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),catalog=combineReferenceCatalogs(createPublicReferenceCatalog(),new IndustryReferenceCatalog(pool,f.market,f.loads),new MarkdownKnowledgeCatalog(knowledge)),resources=new ResourceService(pool,catalog,identity),industryKnowledge=new IndustryKnowledgeService(pool,identity,f.loads,catalog,resources),employees=new EmployeeKnowledgeService(pool,knowledge,resources,identity)
 const original=await industryKnowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'guide')});assert.ok(original.resource)
 const roles=new IndustryRoleService(pool,identity,f.loads,new IndustryRoleSource(f.market,f.loads),industryKnowledge,new RoleService(pool,identity)),created=await roles.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'analyst')});assert.ok(created.role)
 const target={roleId:created.role.id,resourceId:original.resource.id},before=await employees.read(actor,target)
 const edited=await employees.revise(actor,{...target,requestId:randomUUID(),expectedBodyVersion:1,expectedContentHash:before.contentHash,markdown:'升级仍保留的本地历史'})
 const candidate=await content(f.owner,f.market,'1.2.0',{body:'# 原手册',legacy:false,extra:true}),preview=await f.loads.previewKnowledgeReset(f.owner,{loadId:f.load.id,expectedMappingHash:f.load.mappingHash,candidateContentId:candidate.id,candidateContentHash:candidate.hash})
 const upgraded=await f.loads.upgrade(f.owner,command(f,{candidateContentId:candidate.id,choices:choices({resources:{legacy:'skip',extra:'candidate'}}),knowledgeResetDigest:preview.digest}))
 assert.deepEqual(preview.documents,[])
 assert.equal(upgraded.successor.items.find(item=>item.localId==='guide')?.carriedFrom,instanceOf(f.load,'guide'))
 assert.equal((await pool.query("select count(*)::int n from teloa_employee_knowledge_import_transitions where owner_id=$1 and state='pending'",[f.owner])).rows[0].n,0)
 const listed=await employees.list(actor,{roleId:created.role.id,requireReady:true});assert.equal(listed[0]?.bodyVersion,2);assert.equal(listed[0]?.resource.id,edited.document.resource.id)
 assert.equal((await employees.read(actor,target)).markdown,'升级仍保留的本地历史');assert.deepEqual((await employees.versions(actor,target)).map(row=>row.version),[1,2])
})

test('candidate删除员工知识时未来列表与解析移除旧文，重新引入同localId后从新基线v1恢复',{timeout:60_000},async t=>{
 await initializeResources(pool);await initializeIndustryKnowledge(pool)
 const root=await mkdtemp(join(tmpdir(),'teloa-removed-knowledge-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const f=await prepare(),actor={ownerId:f.owner,kind:'human' as const,scopeIds:[f.load.scope]},knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),catalog=combineReferenceCatalogs(createPublicReferenceCatalog(),new IndustryReferenceCatalog(pool,f.market,f.loads),new MarkdownKnowledgeCatalog(knowledge)),resources=new ResourceService(pool,catalog,identity),industryKnowledge=new IndustryKnowledgeService(pool,identity,f.loads,catalog,resources),employees=new EmployeeKnowledgeService(pool,knowledge,resources,identity)
 const original=await industryKnowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'guide')});assert.ok(original.resource)
 const roleService=new RoleService(pool,identity),roles=new IndustryRoleService(pool,identity,f.loads,new IndustryRoleSource(f.market,f.loads),industryKnowledge,roleService),created=await roles.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'analyst')});assert.ok(created.role)
 const base=manifest('1.3.0',{body:'',legacy:false,extra:false}),removedManifest={...base,resources:base.resources.filter(item=>item.id!=='guide'),relations:[]},removed=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'删除知识的包'},manifestPath:'teloa.json',files:files('',{legacy:false,extra:false},removedManifest as ReturnType<typeof manifest>),references:[]})
 const upgraded=await f.loads.upgrade(f.owner,command(f,{candidateContentId:removed.content.id,choices:choices({resources:{guide:'skip',legacy:'skip'},relations:'candidate'})}))
 assert.deepEqual(await employees.list(actor,{roleId:created.role.id,requireReady:true}),[])
 await assert.rejects(employees.read(actor,{roleId:created.role.id,resourceId:original.resource.id}),{code:'teloa/not-found'})
 assert.ok((await resources.list(actor)).resources.some(row=>row.id===original.resource!.id),'包内停止采用不撤回独立资源库中的原资源')
 const role=await roleService.get(f.owner,created.role.id);assert.equal(role!.version,created.role.version);assert.deepEqual(role!.knowledge,[original.resource.id],'原控制身份保留，内容可用性由有效引用解析')
 const reintroduced=await content(f.owner,f.market,'1.4.0',{body:'# 重新引入的手册',legacy:false,extra:false}),next=await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:upgraded.successor.id,candidateContentId:reintroduced.id,expectedMappingHash:upgraded.successor.mappingHash,choices:choices({resources:{guide:'candidate'},relations:'candidate'})})
 await assert.rejects(employees.list(actor,{roleId:created.role.id,requireReady:true}),error=>error instanceof WorkError&&error.code==='teloa/dependency-unavailable'&&error.details?.reason==='role-knowledge-unprepared')
 const restored=await industryKnowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:next.successor.id,itemInstanceId:instanceOf(next.successor,'guide')});assert.ok(restored.resource)
 const listed=await employees.list(actor,{roleId:created.role.id,requireReady:true});assert.equal(listed[0]?.bodyVersion,1);assert.equal(listed[0]?.resource.id,restored.resource.id)
 assert.equal((await employees.read(actor,{roleId:created.role.id,resourceId:original.resource.id})).markdown,'# 重新引入的手册')
 const currentRole=(await roleService.get(f.owner,created.role.id))!,{id:_id,ownerId:_owner,version:_version,state:_state,createdAt:_createdAt,updatedAt:_updatedAt,...fields}=currentRole
 const editedRole=await roleService.edit(f.owner,{roleId:currentRole.id,expectedVersion:currentRole.version,expectedProfile:{name:currentRole.name},fields:{...fields,duty:'重新引入资料后仍可维护职责',responsibility:fields.responsibility??testRoleResponsibility}})
 assert.deepEqual(editedRole.knowledge,[original.resource.id]);assert.equal((await employees.list(actor,{roleId:created.role.id,requireReady:true}))[0]?.resource.id,restored.resource.id)
 const independent=await roleService.create(f.owner,{requestId:randomUUID(),fields:{...fields,name:'独立采用原手册的员工',responsibility:fields.responsibility??testRoleResponsibility}})
 assert.equal((await employees.read(actor,{roleId:independent.id,resourceId:original.resource.id})).markdown,'# 原手册')
 await pool.query("update teloa_roles set state='paused' where owner_id=$1 and id=$2",[f.owner,editedRole.id])
 const withoutKnowledge=await roleService.edit(f.owner,{roleId:editedRole.id,expectedVersion:editedRole.version,expectedProfile:{name:editedRole.name},fields:{...fields,knowledge:[],responsibility:fields.responsibility??testRoleResponsibility}})
 const rebound=await roleService.edit(f.owner,{roleId:withoutKnowledge.id,expectedVersion:withoutKnowledge.version,expectedProfile:{name:withoutKnowledge.name},fields:{...fields,responsibility:fields.responsibility??testRoleResponsibility}})
 assert.deepEqual(rebound.knowledge,[original.resource.id],'原资源仍有效，可经显式员工编辑重新绑定')
})

test('原包首次COW复用v1资源的历史回读与恢复通过真实PG、宿主校验和contract',{timeout:60_000},async t=>{
 await initializeResources(pool);await initializeIndustryKnowledge(pool)
 const root=await mkdtemp(join(tmpdir(),'teloa-cow-history-contract-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const f=await prepare(),actor={ownerId:f.owner,kind:'human' as const,scopeIds:[f.load.scope]},knowledge=new MarkdownKnowledgeService(pool,root,'default',identity),catalog=combineReferenceCatalogs(createPublicReferenceCatalog(),new IndustryReferenceCatalog(pool,f.market,f.loads),new MarkdownKnowledgeCatalog(knowledge)),resources=new ResourceService(pool,catalog,identity),industryKnowledge=new IndustryKnowledgeService(pool,identity,f.loads,catalog,resources),employees=new EmployeeKnowledgeService(pool,knowledge,resources,identity)
 const original=await industryKnowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'guide')});assert.ok(original.resource)
 const roles=new IndustryRoleService(pool,identity,f.loads,new IndustryRoleSource(f.market,f.loads),industryKnowledge,new RoleService(pool,identity)),created=await roles.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:instanceOf(f.load,'analyst')});assert.ok(created.role)
 const handle=createEmployeeKnowledgeHandler({service:async()=>employees,actor:async()=>actor}),api=createEmployeeKnowledgeApi(handle),target={roleId:created.role.id,resourceId:original.resource.id},before=await handle('employee-knowledge/read',target);assert.ok(isEmployeeKnowledgeContent(before))
 const revised=await handle('employee-knowledge/revise',{...target,requestId:randomUUID(),expectedBodyVersion:1,expectedContentHash:before.contentHash,markdown:'# 本员工修改后的正文'});assert.ok(isEmployeeKnowledgeRevision(revised));assert.equal(revised.document.bodyVersion,2)
 const row=(await pool.query('select resource_id from teloa_employee_knowledge_versions where owner_id=$1 and role_id=$2 and body_version=1',[f.owner,created.role.id])).rows[0]
 assert.equal(row.resource_id,original.resource.id,'覆盖既有v1原resource存储形式，不以迁移数据绕过契约')
 const baseline=await api.read({...target,version:1});assert.ok(isEmployeeKnowledgeContent(baseline));assert.equal(baseline.markdown,'# 原手册');assert.equal(baseline.resource.id,original.resource.id);assert.equal(baseline.editing,'employee-copy');assert.equal(baseline.knowledgeId,revised.document.knowledgeId);assert.equal(baseline.resource.sourceId,baseline.origin.sourceId);assert.equal(baseline.contentHash,baseline.origin.sourceVersion)
 const restore={...target,requestId:randomUUID(),expectedBodyVersion:2,expectedContentHash:revised.document.contentHash,restoreVersion:1},restored=await api.restore(restore);assert.ok(isEmployeeKnowledgeRevision(restored));assert.equal(restored.document.bodyVersion,3);assert.equal(restored.document.markdown,baseline.markdown);assert.equal(restored.document.resource.sourceId,'knowledge_'+restored.document.knowledgeId)
 assert.deepEqual(await api.restore(restore),restored)
 assert.ok(isEmployeeKnowledgeContent(await api.read({...target,version:1})))
 assert.ok(isEmployeeKnowledgeContent(await api.read({...target,version:2})))
 assert.equal((await resources.getResource(actor,{resourceId:original.resource.id})).sourceVersion,before.contentHash)
})
