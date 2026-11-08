import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import type {PoolClient} from 'pg'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {WorkError,type DigitalRole,type IndustryUpdateChoices} from '@teloa/contract'
import {createPublicReferenceCatalog} from '@teloa/mcp-reference/local'
import {MarketContentStore,initializeMarketContents} from '../src/market/content-store.ts'
import {IndustryLoadService,initializeIndustryLoads} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {IndustryRoleService,initializeIndustryRoles} from '../src/work/industry-roles.ts'
import {IndustryKnowledgeService,initializeIndustryKnowledge} from '../src/work/industry-knowledge.ts'
import {RoleService,initializeRoles} from '../src/work/roles.ts'
import {RoleLifecycleService,initializeRoleLifecycle} from '../src/work/role-lifecycle.ts'
import {initializeTasks} from '../src/work/tasks.ts'
import {initializeCollaboration} from '../src/work/collaboration.ts'
import {initializeGroupAgentGrants} from '../src/work/group-agent-grants.ts'
import {initializeResources} from '../src/capabilities/schema.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {IndustryReferenceCatalog,combineReferenceCatalogs} from '../src/capabilities/industry-reference-catalog.ts'
import {MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog} from '../src/capabilities/markdown-knowledge-catalog.ts'
import {EmployeeKnowledgeService,replaceEmployeeKnowledgeImportBaselineInTransaction} from '../src/capabilities/employee-knowledge.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'

let pool:Pool,container:StartedPostgreSqlContainer,root:string
const identity={id:randomUUID,now:()=>new Date().toISOString()},file=(path:string,text:string)=>({path,bytes:new TextEncoder().encode(text)})
before(async()=>{
 useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeMarketContents(pool);await initializeIndustryLoads(pool);await initializeResources(pool);await initializeIndustryKnowledge(pool)
 await initializeRoles(pool);await initializeIndustryRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeTasks(pool);await initializeRoleLifecycle(pool)
 root=await mkdtemp(join(tmpdir(),'teloa-knowledge-readiness-'))
},{timeout:180_000})
after(async()=>{await pool?.end();await stopTestContainer(container);if(root)await rm(root,{recursive:true,force:true})})

async function fixture(options:{required?:boolean;missing?:boolean;db?:Pool;loseApplyResponse?:boolean}={}){
 const db=options.db??pool,owner=randomUUID(),market=new MarketContentStore(db,identity),loads=new IndustryLoadService(db,identity,createIndustryLoadSource(market))
 const content=async(version:string,body:string,patch:{removed?:boolean;linked?:boolean;unchanged?:boolean}={})=>{
  const manifest={format:'teloa.business-package/v2',id:'readiness',title:'知识准备',version,domain:'general',description:'员工启用检查',resources:[
   {id:'analyst',kind:'role',title:'分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},
   ...(patch.removed?[]:[{id:'guide',kind:'knowledge',title:'工作指南',version:patch.unchanged?'1.0.0':version,required:options.required!==false,source:{kind:'local',path:'guide.md'}}])
  ],relations:patch.removed||patch.linked===false?[]:[{kind:'role-knowledge',from:'analyst',to:'guide'}],entrypoints:[]}
  return (await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'知识准备'},manifestPath:'teloa.json',files:[
   file('teloa.json',JSON.stringify(manifest)),file('role.json',JSON.stringify({format:'teloa.role/v1',name:'分析员',kind:'employee',duty:'核对资料',dataScope:'已绑定资料',executionScope:'仅分析',responsibility:testRoleResponsibility})),
   ...(options.missing||patch.removed?[]:[file('guide.md',patch.unchanged?'# 原工作指南':body)])
  ],references:[]})).content
 }
 const original=await content('1.0.0','# 原工作指南'),load=await loads.create(owner,{requestId:randomUUID(),contentId:original.id,contentHash:original.hash,target:{kind:'new',spaceId:randomUUID(),name:'知识检查'}})
 const markdown=new MarkdownKnowledgeService(db,root,'default',identity),sources=combineReferenceCatalogs(createPublicReferenceCatalog(),new IndustryReferenceCatalog(db,market,loads),new MarkdownKnowledgeCatalog(markdown))
 const resources=new ResourceService(db,sources,identity),knowledge=new IndustryKnowledgeService(db,identity,loads,sources,resources),roles=new RoleService(db,identity)
 if(options.loseApplyResponse){const apply=resources.apply.bind(resources);let lost=false;resources.apply=async(...args)=>{const result=await apply(...args);if(!lost){lost=true;throw new WorkError('teloa/storage-unavailable','发布提交后回包丢失')}return result}}
 const roleService=new IndustryRoleService(db,identity,loads,new IndustryRoleSource(market,loads),knowledge,roles)
 const guide=options.missing?null:await knowledge.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(item=>item.localId==='guide')!.instanceId})
 const created=await roleService.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(item=>item.localId==='analyst')!.instanceId});assert.ok(created.role)
 const role=created.role,actor={ownerId:owner,kind:'human' as const,scopeIds:role.scopes},checked:string[]=[]
 const ports={verify:async(client:PoolClient,subject:string,current:DigitalRole,ids:readonly string[])=>{for(const id of ids){checked.push(id);await resources.readFixedInTransaction(client,{ownerId:subject,kind:'agent',scopeIds:current.scopes},id)}}}
 const lifecycle=new RoleLifecycleService(db,identity,undefined,undefined,undefined,undefined,ports)
 const resume=(version=role.version)=>({roleId:role.id,expectedVersion:version,action:'resume',reason:'核对必需资料后启用'})
 const upgrade=async(patch:{removed?:boolean;linked?:boolean;unchanged?:boolean}={})=>{
  const candidate=await content('1.1.0','# 新工作指南',patch),choices:IndustryUpdateChoices={resources:patch.unchanged?{}:{guide:patch.removed?'skip':'candidate'},roles:{},relations:'candidate',entrypoints:'keep',positioning:'candidate'}
  return (await loads.upgrade(owner,{requestId:randomUUID(),loadId:load.id,candidateContentId:candidate.id,expectedMappingHash:load.mappingHash,choices})).successor
 }
 return {db,owner,market,loads,load,role,actor,guide,resources,sources,knowledge,roles,roleService,lifecycle,resume,ports,checked,upgrade,employees:new EmployeeKnowledgeService(db,markdown,resources,identity)}
}
type Fixture=Awaited<ReturnType<typeof fixture>>
const failure=(reason:string)=>(error:unknown)=>error instanceof WorkError&&error.code==='teloa/dependency-unavailable'&&error.details?.reason===reason
async function unchanged(f:Fixture,version=f.role.version){
 const current=await f.roles.get(f.owner,f.role.id);assert.equal(current?.state,'paused');assert.equal(current?.version,version)
 assert.equal((await f.db.query('select count(*)::int n from teloa_role_transitions where role_id=$1',[f.role.id])).rows[0].n,0)
}
function fields(role:DigitalRole){const {name,kind,scopes,duty,dataScope,executionScope,skills,knowledge,responsibility}=role;return {name,kind,scopes,duty,dataScope,executionScope,skills,knowledge,responsibility}}

test('必需资料启用复用固定来源验证，未装配核验不能放行；重放不会复活已暂停员工',async()=>{
 const f=await fixture()
 await assert.rejects(new RoleLifecycleService(pool,identity).change(f.owner,f.resume()),failure('role-knowledge-source-unverified'));await unchanged(f)
 const active=await f.lifecycle.change(f.owner,f.resume());assert.equal(active.role.state,'active');assert.deepEqual(f.checked,[f.guide!.resource!.id]);assert.deepEqual(active.role.knowledge,f.role.knowledge)
 const paused=await f.lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:active.role.version,action:'pause',reason:'测试重放'})
 await f.resources.withdraw(f.actor,{resourceId:f.guide!.resource!.id,expectedVersion:1})
 const replay=await f.lifecycle.change(f.owner,f.resume());assert.equal(replay.role.state,'paused');assert.equal(replay.role.version,paused.role.version);assert.equal(replay.appliedVersion,active.appliedVersion);assert.equal(f.checked.length,1)
})

test('移除员工必需知识绑定不能绕过启用检查，也不会自动重新绑定',async()=>{
 const f=await fixture(),edited=await f.roles.edit(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,expectedProfile:{name:f.role.name},fields:{...fields(f.role),knowledge:[]}})
 await assert.rejects(f.lifecycle.change(f.owner,f.resume(edited.version)),failure('role-knowledge-binding-missing'))
 await unchanged(f,edited.version);assert.deepEqual((await f.roles.get(f.owner,f.role.id))?.knowledge,[]);assert.deepEqual(f.checked,[])
})

test('资料发布已提交但回包丢失时，按原正式草案核验同一资料，不重复创建或假报缺失',async()=>{
 const f=await fixture({loseApplyResponse:true}),row=(await pool.query('select resource_id,phase from teloa_industry_knowledge_instances where id=$1',[f.guide!.id])).rows[0]
 assert.equal(row.resource_id,null);assert.equal(row.phase,'needs-recovery')
 assert.equal((await f.lifecycle.change(f.owner,f.resume())).role.state,'active');assert.deepEqual(f.checked,[f.guide!.resource!.id])
 assert.equal((await pool.query('select count(*)::int n from teloa_resources where owner_id=$1',[f.owner])).rows[0].n,1)
})

test('资料撤回和固定来源撤回均阻止启用；校验失败不留下状态回执',async()=>{
 const withdrawn=await fixture();await withdrawn.resources.withdraw(withdrawn.actor,{resourceId:withdrawn.guide!.resource!.id,expectedVersion:1})
 await assert.rejects(withdrawn.lifecycle.change(withdrawn.owner,withdrawn.resume()),failure('role-knowledge-unavailable'));await unchanged(withdrawn)
 const retired=await fixture(),resource=retired.guide!.resource!
 await pool.query('insert into teloa_employee_knowledge_source_retirements values($1,$2,$3,$4,$5,$6)',[retired.owner,resource.sourceId,resource.sourceVersion,resource.id,retired.load.id,identity.now()])
 await assert.rejects(retired.lifecycle.change(retired.owner,retired.resume()),{code:'teloa/not-found'});await unchanged(retired)
})

test('员工合法知识副本参与实际文件核验，损坏正文不能启用，修复后不覆盖副本',async()=>{
 const f=await fixture(),origin=f.guide!.resource!,edited=await f.employees.revise(f.actor,{requestId:randomUUID(),roleId:f.role.id,resourceId:origin.id,expectedBodyVersion:1,expectedContentHash:origin.sourceVersion,markdown:'# 员工已核实的指南'})
 const path=join(root,'workspaces','default','knowledge',edited.document.knowledgeId!,'versions',edited.document.contentHash+'.md'),bytes=await readFile(path)
 await writeFile(path,'被改写的正文')
 await assert.rejects(f.lifecycle.change(f.owner,f.resume()),{code:'teloa/storage-corrupt'});await unchanged(f)
 await writeFile(path,bytes);f.checked.length=0
 const active=await f.lifecycle.change(f.owner,f.resume());assert.equal(active.role.state,'active');assert.deepEqual(new Set(f.checked),new Set([origin.id,edited.document.resource.id]))
 assert.equal((await f.employees.read(f.actor,{roleId:f.role.id,resourceId:origin.id})).markdown,edited.document.markdown)
})

test('升级沿用真实员工，新版必需资料接入完成后按当前基线启用；不重新读旧正文',async()=>{
 const f=await fixture(),next=await f.upgrade()
 await assert.rejects(f.lifecycle.change(f.owner,f.resume()),failure('role-knowledge-unprepared'));await unchanged(f)
 const prepared=await f.knowledge.instantiate(f.owner,{requestId:randomUUID(),loadId:next.id,itemInstanceId:next.items.find(item=>item.localId==='guide')!.instanceId});assert.ok(prepared.resource)
 const originalRead=f.sources.read;f.sources.read=async(...args)=>{assert.notEqual(args[0],f.guide!.resource!.sourceId,'检查新版不读取旧基线正文');return originalRead(...args)}
 const active=await f.lifecycle.change(f.owner,f.resume());assert.equal(active.role.state,'active');assert.deepEqual(active.role.knowledge,[f.guide!.resource!.id]);assert.deepEqual(f.checked,[prepared.resource.id])
})

test('升级中未变更的资料沿用原采用，明确移除或解除关系后不沿用旧必需声明',async()=>{
 const kept=await fixture();await kept.upgrade({unchanged:true});assert.equal((await kept.lifecycle.change(kept.owner,kept.resume())).role.state,'active');assert.deepEqual(kept.checked,[kept.guide!.resource!.id])
 for(const patch of [{removed:true},{linked:false}]){
  const f=await fixture();await f.upgrade(patch);await f.resources.withdraw(f.actor,{resourceId:f.guide!.resource!.id,expectedVersion:1})
  assert.equal((await f.lifecycle.change(f.owner,f.resume())).role.state,'active');assert.deepEqual(f.checked,[])
 }
})

test('未安装的可选资料不阻止启用且不增加资料读取或绑定',async()=>{
 const f=await fixture({required:false,missing:true}),active=await f.lifecycle.change(f.owner,f.resume())
 assert.equal(active.role.state,'active');assert.deepEqual(active.role.knowledge,[]);assert.deepEqual(f.checked,[])
 assert.equal((await pool.query('select count(*)::int n from teloa_industry_knowledge_instances where owner_id=$1',[f.owner])).rows[0].n,0)
})

test('固定映射或源资源摘要被改写时拒绝启用，不拿其他同名资料代替',async()=>{
 for(const kind of ['mapping','resource','draft','same-content-pointer']){
  const f=await fixture()
  if(kind==='mapping')await pool.query('update teloa_industry_knowledge_instances set mapping_digest=$2 where id=$1',[f.guide!.id,'a'.repeat(64)])
  else if(kind==='resource')await pool.query("update teloa_resources set spec=jsonb_set(spec,'{sourceVersion}',$2::jsonb) where id=$1",[f.guide!.resource!.id,JSON.stringify('b'.repeat(64))])
  else if(kind==='draft')await pool.query('update teloa_industry_knowledge_instances set draft_id=$2 where id=$1',[f.guide!.id,randomUUID()])
  else{
   const origin=f.guide!.resource!,draft=await f.resources.create(f.actor,{requestId:randomUUID(),title:origin.title,sourceId:origin.sourceId,sourceVersion:origin.sourceVersion,scopeIds:origin.scopeIds})
   const copy=await f.resources.apply(f.actor,{draftId:draft.id,expectedVersion:draft.version})
   await pool.query('update teloa_industry_knowledge_instances set resource_id=$2 where id=$1',[f.guide!.id,copy.id])
   await pool.query("update teloa_roles set definition=jsonb_set(definition,'{knowledge}',$2::jsonb) where id=$1",[f.role.id,JSON.stringify([copy.id])])
  }
  await assert.rejects(f.lifecycle.change(f.owner,f.resume()),{code:'teloa/storage-corrupt'});await unchanged(f)
 }
})

test('资料核验之后再次执行最终会话授权，失效则回滚员工与操作记录',async()=>{
 const f=await fixture(),events:string[]=[]
 const service=new RoleLifecycleService(pool,identity,undefined,undefined,async()=>{events.push('授权');throw new WorkError('teloa/forbidden','业务会话已切换')},undefined,{verify:async(...args)=>{await f.ports.verify(...args);events.push('资料')}})
 await assert.rejects(service.change(f.owner,f.resume()),{code:'teloa/forbidden'});assert.deepEqual(events,['资料','授权']);await unchanged(f)
})

async function blockedBy(pid:number){
 for(let i=0;i<100;i++){const row=(await pool.query("select 1 from pg_stat_activity where $1=any(pg_blocking_pids(pid)) and wait_event_type='Lock'",[pid])).rows[0];if(row)return;await new Promise(resolve=>setTimeout(resolve,20))}
 assert.fail('没有观察到真实数据库锁等待')
}
test('撤回先取得资料锁时，等待中的启用必须读取撤回结果并回滚',{timeout:15_000},async()=>{
 const f=await fixture(),client=await pool.connect();let running:Promise<unknown>|undefined
 try{
  await client.query('begin');const pid=(await client.query('select pg_backend_pid() as pid')).rows[0].pid
  await client.query("update teloa_resources set status='withdrawn',revision=revision+1 where id=$1",[f.guide!.resource!.id])
  running=assert.rejects(f.lifecycle.change(f.owner,f.resume()),failure('role-knowledge-unavailable'))
  await blockedBy(pid);await client.query('commit');await running;await unchanged(f)
 }finally{await client.query('rollback');client.release();await running}
})

test('单连接池复用生命周期事务完成资料来源和副本核验',{timeout:15_000},async()=>{
 const db=new Pool({connectionString:container.getConnectionUri(),max:1,connectionTimeoutMillis:1500})
 try{const f=await fixture({db});assert.equal((await f.lifecycle.change(f.owner,f.resume())).role.state,'active');assert.equal(f.checked.length,1)}finally{await db.end()}
})

test('资料基线接入等待员工锁时不会先占有资料锁，保持员工再资料的共同顺序',{timeout:15_000},async()=>{
 const f=await fixture(),origin=f.guide!.resource!,draft=await f.resources.create(f.actor,{requestId:randomUUID(),title:origin.title,sourceId:origin.sourceId,sourceVersion:origin.sourceVersion,scopeIds:origin.scopeIds})
 const next=await f.resources.apply(f.actor,{draftId:draft.id,expectedVersion:draft.version}),employee=await pool.connect(),baseline=await pool.connect();let running:Promise<void>|undefined
 try{
  await employee.query('begin');await baseline.query('begin');await employee.query('select id from teloa_roles where id=$1 for update',[f.role.id])
  const pid=(await employee.query('select pg_backend_pid() as pid')).rows[0].pid
  running=replaceEmployeeKnowledgeImportBaselineInTransaction(baseline,f.owner,{previousResourceId:origin.id,resourceId:next.id,now:identity.now()},async(db,id)=>(await f.resources.readFixedInTransaction(db,f.actor,id)).text)
  await blockedBy(pid)
  await employee.query('select id from teloa_resources where id=any($1::uuid[]) order by id for update nowait',[[origin.id,next.id]])
  await employee.query('commit');await running;await baseline.query('commit')
  assert.equal((await pool.query('select current_resource_id from teloa_employee_knowledge_baselines where role_id=$1',[f.role.id])).rows[0].current_resource_id,next.id)
 }finally{await employee.query('rollback');employee.release();await running?.catch(()=>{});await baseline.query('rollback');baseline.release()}
})
