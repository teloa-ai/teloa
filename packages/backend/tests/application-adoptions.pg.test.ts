import {TeamPackageRestorationPlanner} from '../src/work/team-configuration-package-restore.ts'
import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,realpath,rm} from 'node:fs/promises'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {WorkError,applicationGrantRule,applicationOperationGrants,applicationCallAllowed,applicationCallToolName,readIndustryApplicationUpgradePreview,type ApplicationAdoptionSource,type IndustryUpdateChoices,type ProjectKnowledgeEntry,type WorkTask} from '@teloa/contract'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {ConversationWorkService} from '../src/work/conversation-work.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import {ProjectRuntimeService,type ProjectRuntimeActor} from '../src/work/project-runtime.ts'
import {ProjectService} from '../src/work/projects.ts'
import {ProjectKnowledgeService,projectKnowledgeCurrent} from '../src/work/project-knowledge.ts'
import {MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog,markdownKnowledgeReferenceId} from '../src/capabilities/markdown-knowledge-catalog.ts'
import {KnowledgeResourceService} from '../src/capabilities/knowledge-resources.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {ApplicationAccessService,validateApplicationGrants} from '../src/work/application-access.ts'
import {ApplicationAdoptionService} from '../src/work/application-adoptions.ts'
import {applicationReadinessForLoad,prepareRoleApplicationRules} from '../src/work/role-application-readiness.ts'
import {TeamConfigurationRevisionService,beginTeamConfigurationChange} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {TeamApplicationConfigurationRestore} from '../src/work/team-configuration-application-restore.ts'
import {applicationDefinition} from './fixtures/application-package.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {executeApplicationCall} from '../../harness-dsh/src/application-tool.ts'
import {createApplicationHttpTransport} from '../../harness-dsh/src/application-http.ts'
import {createApplicationAdoptionHandler} from '../../harness-dsh/src/application-adoptions.ts'
import {createApplicationAdoptionApi} from '../../client/ui-workbench/src/client/application-adoption-api.ts'
import {createIndustryLoadsHandler} from '../../harness-dsh/src/industry-loads.ts'
import {createIndustryLoadApi} from '../../client/ui-workbench/src/client/industry-load-api.ts'
import {createTeamConfigurationRestoreHandler} from '../../harness-dsh/src/team-configuration-restore.ts'
import {createTeamConfigurationRestoreApi} from '../../client/ui-workbench/src/client/team-configuration-restore-api.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await initializeTeloaDatabase(pool)})
after(async()=>{await pool?.end();await stopTestContainer(container)})

async function fixture(count=2){
 const owner=randomUUID(),scope='soc',actor={ownerId:owner,kind:'human' as const,scopeIds:[scope]},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),roles=new RoleService(pool,identity),history=new TeamConfigurationRevisionService(pool)
 const importPackage=async(version:string,namespace='example.apps',resourceVersion=version)=>{
  const definitions=Array.from({length:count},(_,i)=>({...applicationDefinition(),identity:{namespace,name:'logs-'+i},version:resourceVersion,companionSkills:[]})),resources=definitions.map((d,i)=>({id:'app-'+i,identity:d.identity,kind:'application',title:d.title+' '+i,version:d.version,required:true,source:{kind:'local',path:'app-'+i+'.json'}})),manifest={format:'teloa.business-package/v5',id:'team',identity:{namespace:'example.teams',name:namespace==='example.apps'?'team':'other'},title:'应用工作',version,domain:scope,scope,description:'应用采用验收',resources:[...resources,{id:'analyst',identity:{namespace:'example.roles',name:'analyst'},kind:'role',title:'分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}}],relations:resources.map(r=>({kind:'role-connection',from:'analyst',to:r.id})),entrypoints:[]}
  const content=(await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'应用工作'},manifestPath:'teloa.json',files:[file('teloa.json',manifest),...definitions.map((d,i)=>file('app-'+i+'.json',d)),file('role.json',{format:'teloa.role/v1',kind:'employee',name:'分析员',duty:'检查日志',dataScope:'获准数据',executionScope:'执行已授权操作',runtimeConfig:{agentPresetId:'security-analyst'}})],references:[]})).content
  const entries=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:resources.map(r=>r.id)})).resources
  return {content,entries}
 }
 const old=await importPackage('1.0.0'),next=await importPackage('2.0.0'),space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner),load=await loads.create(owner,{requestId:randomUUID(),contentId:old.content.id,contentHash:old.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const employees=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>assert.fail('没有知识依赖')},roles),role=(await employees.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(i=>i.kind==='role')!.instanceId})).role!
 const materials=applicationMaterialStore(memoryCredentialPort()),app=new ApplicationAccessService(pool,market,materials,identity),seal={assertCurrent:()=>{}},service=new ApplicationAdoptionService(pool,market,identity,async()=>seal)
 const source=(target=next):ApplicationAdoptionSource=>({kind:'select',changes:load.items.filter(i=>i.kind==='application').map(i=>({loadId:load.id,itemInstanceId:i.instanceId,libraryEntryId:target.entries.find(e=>e.localId===i.localId)!.entry.id}))}),command=async(selected=source())=>({requestId:randomUUID(),source:selected,expectedImpactDigest:(await service.preview(actor,{source:selected})).impactDigest}),change=async(selected=source())=>service.change(actor,await command(selected)),current=()=>history.current(actor,{scope})
 const connect=async(pack=old,baseUrl='https://logs.example.com')=>{
  const grants=[]
  for(const {entry} of pack.entries){const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'日志 '+entry.id,environment:'测试',baseUrl,network:baseUrl.startsWith('http://127.0.0.1:')?'private':'public',state:'active'}),credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'账号',upstreamSubject:'analyst',action:'replace',accountConfirmed:true,material:{token:'test-key-'+entry.version}})
   await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:connection.id,credentialId:credential.id,state:'active'});grants.push({application:connection.definition.identity.namespace+'/'+connection.definition.identity.name,connectionId:connection.id,operation:'search',parameterLimits:'{}',confirmation:'never' as const})
  }
  return grants
 }
 const grant=async(rules:ReturnType<typeof applicationGrantRule>[])=>{const r=(await roles.get(owner,role.id))!;return new RoleToolGrantService(pool,identity.now,(db,owner,employee,rules)=>validateApplicationGrants(db,owner,{kind:'employee',id:employee.id},rules)).change(owner,{roleId:role.id,expectedRoleVersion:r.version,action:'save',rules})}
 return {owner,scope,actor,market,library,loads,roles,history,load,role,old,next,importPackage,materials,app,seal,service,source,command,change,current,connect,grant}
}

test('批量采用固定定义，配置回退不迁移连接账号或权限；原请求重试不覆盖后续选择',async()=>{
 const f=await fixture(),grants=await f.connect();await f.grant([applicationGrantRule(grants)]);const access=await f.app.list(f.owner,{}),head=(await f.current()).revision!,command=await f.command()
 f.materials.read=async()=>assert.fail('采用不读取密钥');f.materials.put=async()=>assert.fail('采用不改写密钥')
 const preview=await f.service.preview(f.actor,{source:command.source});assert.equal(preview.changes.length,2);assert.ok(preview.changes.every(c=>c.employees.length===1&&!c.employees[0]!.ready))
 const [a,b]=await Promise.all([f.service.change(f.actor,command),f.service.change(f.actor,command)]);assert.deepEqual(a,b);assert.deepEqual(await f.app.list(f.owner,{}),access)
 const adopted=(await f.current()).revision!;assert.equal(adopted.version,head.version+1);assert.ok('applicationAdoptions'in adopted.snapshot);assert.equal(adopted.snapshot.applicationAdoptions.length,2)
 const restored=await f.change({kind:'restore',requestId:a.requestId});assert.ok(restored.results.every(r=>r.revision===2));assert.ok((await f.service.directory(f.actor,{loadId:f.load.id})).items.every(i=>i.current.definition.version==='1.0.0'))
 assert.deepEqual((await f.current()).revision!.snapshot,head.snapshot);assert.deepEqual(await f.app.list(f.owner,{}),access)
 await f.change();const later=await f.current();assert.deepEqual(await f.service.change(f.actor,command),a);assert.deepEqual(await f.current(),later)
 await assert.rejects(pool.query('delete from teloa_application_adoption_history where owner_id=$1',[f.owner]),/immutable/)
})

test('实际采用决定必需应用就绪及新工作授权集合，已配置旧版本不冒充新版本',async()=>{
 const f=await fixture(),old=await f.connect();await f.grant([applicationGrantRule(old)]);const db=await pool.connect()
 const ready=()=>applicationReadinessForLoad(db,f.owner,f.load.id,f.market)
 const candidates=async()=>{
  const role=(await f.roles.get(f.owner,f.role.id))!
  return (await f.app.conversationTargetCandidates(f.owner,{sessionId:randomUUID(),employee:{roleId:role.id,roleVersion:role.version}})).candidates.map(item=>item.id).sort()
 }
 try{
  assert.ok(Object.values(await ready()).every(r=>r.ready));assert.deepEqual(await candidates(),old.map(g=>g.connectionId).sort())
  await f.change();assert.ok(Object.values(await ready()).every(r=>!r.ready));assert.deepEqual(await candidates(),[])
  await assert.rejects(prepareRoleApplicationRules(db,f.owner,f.role.id,[applicationGrantRule(old)],f.market),{code:'teloa/dependency-unavailable'})
  const next=await f.connect(f.next),rules=[applicationGrantRule([...old,...next])];await f.grant(rules)
  assert.ok(Object.values(await ready()).every(r=>r.ready));assert.deepEqual(applicationOperationGrants(await prepareRoleApplicationRules(db,f.owner,f.role.id,rules,f.market)).map(g=>g.connectionId).sort(),next.map(g=>g.connectionId).sort())
  assert.deepEqual(await candidates(),next.map(g=>g.connectionId).sort())
  const selected:ApplicationAdoptionSource={kind:'select',changes:f.load.items.filter(i=>i.kind==='application').map(i=>({loadId:f.load.id,itemInstanceId:i.instanceId,libraryEntryId:null}))};await f.change(selected)
  assert.deepEqual(applicationOperationGrants(await prepareRoleApplicationRules(db,f.owner,f.role.id,rules,f.market)).map(g=>g.connectionId).sort(),old.map(g=>g.connectionId).sort())
  assert.deepEqual(await candidates(),old.map(g=>g.connectionId).sort())
 }finally{db.release()}
})

test('必需应用的新工作按项目目标检查就绪，项目选择不能绕过实际采用版本',async()=>{
 const f=await fixture(1),first=await f.connect(),second=await f.connect(),rules=[applicationGrantRule([...first,...second])];await f.grant(rules)
 const db=await pool.connect(),targets=second.map(g=>({application:g.application,connectionId:g.connectionId}))
 try{
  await assert.rejects(prepareRoleApplicationRules(db,f.owner,f.role.id,rules,f.market),
   error=>error instanceof WorkError&&error.code==='teloa/conflict'&&error.details?.reason==='application-target-required','没有默认时两个合法目标应要求选择')
  assert.ok(await prepareRoleApplicationRules(db,f.owner,f.role.id,rules,f.market,targets))
  await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:f.role.id},connectionId:first[0]!.connectionId})
  assert.ok(await prepareRoleApplicationRules(db,f.owner,f.role.id,rules,f.market,targets))
  await assert.rejects(prepareRoleApplicationRules(db,f.owner,f.role.id,rules,f.market,[{application:targets[0]!.application,connectionId:randomUUID()}]),{code:'teloa/dependency-unavailable'})
  await f.change();await assert.rejects(prepareRoleApplicationRules(db,f.owner,f.role.id,rules,f.market,targets),{code:'teloa/dependency-unavailable'},'旧版本项目目标不能冒充新依赖')
 }finally{db.release()}
})
test('跨身份与越域拒绝；往返变更、权限变化使旧预览失效，最终撤权回滚整个批次',async()=>{
 const f=await fixture(),other=await f.importPackage('3.0.0','other.apps')
 await assert.rejects(f.service.preview(f.actor,{source:f.source(other)}),{code:'teloa/conflict'});await assert.rejects(f.service.directory({...f.actor,scopeIds:['general']},{loadId:f.load.id}),{code:'teloa/forbidden'})
 const stale=await f.command(),first=await f.change();await f.change({kind:'restore',requestId:first.requestId});await assert.rejects(f.service.change(f.actor,stale),{code:'teloa/version-conflict'})
 const authorizationPreview=await f.command(),grants=await f.connect();await f.grant([applicationGrantRule(grants)]);await assert.rejects(f.service.change(f.actor,authorizationPreview),{code:'teloa/version-conflict'})
 const before=await f.service.directory(f.actor,{loadId:f.load.id}),head=await f.current(),command=await f.command();let assertions=0;f.seal.assertCurrent=()=>{if(++assertions===3)throw new WorkError('teloa/forbidden','提交前确认失效')}
 await assert.rejects(f.service.change(f.actor,command),{code:'teloa/forbidden'});assert.deepEqual(await f.service.directory(f.actor,{loadId:f.load.id}),before);assert.deepEqual(await f.current(),head);assert.equal((await pool.query('select 1 from teloa_application_adoption_requests where owner_id=$1 and request_id=$2',[f.owner,command.requestId])).rowCount,0)
})

test('历史游标只属于当前包及其前身，不接受同一本人其他包的批次',async()=>{
 const f=await fixture(),space=await new BusinessSpaceService(pool,identity).ensurePersonal(f.owner),other=await f.loads.create(f.owner,{requestId:randomUUID(),contentId:f.next.content.id,contentHash:f.next.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}}),receipt=await f.change();assert.notEqual(other.id,f.load.id)
 assert.equal((await f.service.history(f.actor,{loadId:f.load.id})).items.length,1);assert.equal((await f.service.history(f.actor,{loadId:other.id})).items.length,0)
 await assert.rejects(f.service.history(f.actor,{loadId:other.id,before:receipt.requestId}),{code:'teloa/version-conflict'})
})

test('只读、修改后及跨事务准备不能写入；一个真实批次只执行一次采用集合更新',async()=>{
 const f=await fixture(),db=await pool.connect(),before=await f.service.directory(f.actor,{loadId:f.load.id}),queries:string[]=[],tracked=new Proxy(db,{get(target,key){if(key==='query')return (...args:unknown[])=>{queries.push(String(args[0]));return Reflect.apply(target.query,target,args)};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 try{
  await db.query('begin');const read=await f.service.prepareInTransaction(tracked,f.actor,f.source());await assert.rejects(f.service.applyInTransaction(tracked,f.owner,read),{code:'teloa/forbidden'});await db.query('rollback')
  await db.query('begin');const outer=await beginTeamConfigurationChange(tracked,f.owner,[f.scope]),prepared=await f.service.prepareInTransaction(tracked,f.actor,f.source(),{lock:true,outer}),copy=structuredClone(prepared)
  await assert.rejects(f.service.applyInTransaction(tracked,f.owner,copy),{code:'teloa/forbidden'});const originalHash=prepared.effects[0]!.stateHash;prepared.effects[0]!.stateHash='0'.repeat(64);await assert.rejects(f.service.applyInTransaction(tracked,f.owner,prepared),{code:'teloa/forbidden'});prepared.effects[0]!.stateHash=originalHash
  queries.length=0;await f.service.applyInTransaction(tracked,f.owner,prepared);assert.equal(queries.filter(q=>q.startsWith('insert into teloa_application_adoptions(')).length,1);await db.query('rollback')
  await db.query('begin');const next=await f.service.prepareInTransaction(tracked,f.actor,f.source(),{lock:true,outer:await beginTeamConfigurationChange(tracked,f.owner,[f.scope])});await db.query('rollback');await db.query('begin');await assert.rejects(f.service.applyInTransaction(tracked,f.owner,next),{code:'teloa/forbidden'})
 }finally{await db.query('rollback');db.release()}
 assert.deepEqual(await f.service.directory(f.actor,{loadId:f.load.id}),before)
})

test('团队历史恢复应用采用的添加与移除；当前凭据撤销后仍只恢复定义，保持待配置',async()=>{
 const f=await fixture(),grants=await f.connect();await f.grant([applicationGrantRule(grants)]);const target=(await f.current()).revision!
 await f.change();const selected=(await f.current()).revision!,restores=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>f.seal},undefined,undefined,undefined,undefined,new TeamApplicationConfigurationRestore(f.market),f.service)
 const preview=await restores.preview(f.actor,{scope:f.scope,version:target.version});assert.deepEqual(preview.blockers,[]);assert.equal(preview.applicationAdoptions?.length,2);assert.ok(preview.applicationAdoptions!.every(a=>a.employees[0]!.ready))
 const credential=(await f.app.list(f.owner,{})).credentials[0]!;await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:credential.id,expectedVersion:credential.version,connectionId:credential.connectionId,name:credential.name,upstreamSubject:credential.upstreamSubject,action:'revoke'})
 await assert.rejects(restores.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash}),{code:'teloa/version-conflict'})
 const pending=await restores.preview(f.actor,{scope:f.scope,version:target.version}),access=await f.app.list(f.owner,{});assert.deepEqual(pending.blockers,[]);assert.ok(pending.applicationAdoptions!.some(a=>!a.employees[0]!.ready))
 const command={scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:pending.previewHash},[a,b]=await Promise.all([restores.confirm(f.actor,command),restores.confirm(f.actor,command)])
 assert.deepEqual(a,b);assert.deepEqual(a.result.snapshot,target.snapshot);assert.deepEqual(a.pausedRoleIds,[]);assert.deepEqual(await f.app.list(f.owner,{}),access)
 const again=await restores.preview(f.actor,{scope:f.scope,version:selected.version});assert.deepEqual(again.blockers,[]);const receipt=await restores.confirm(f.actor,{scope:f.scope,version:selected.version,requestId:randomUUID(),previewHash:again.previewHash});assert.deepEqual(receipt.result.snapshot,selected.snapshot)
 assert.deepEqual(await restores.confirm(f.actor,command),a);assert.deepEqual((await f.current()).revision,receipt.result)
})

test('团队恢复最终授权失效时，应用采用与团队结果修订一起撤销',async()=>{
 const f=await fixture(),target=(await f.current()).revision!;await f.change();const before=await f.current(),directory=await f.service.directory(f.actor,{loadId:f.load.id});let valid=true,reached=false;f.seal.assertCurrent=()=>{if(!valid)throw new WorkError('teloa/forbidden','最终授权失效')}
 const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,property){if(property==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(client.query,client,args);if(String(args[0]).startsWith('insert into teloa_team_configuration_restores')){reached=true;valid=false}return result};const value=Reflect.get(client,property);return typeof value==='function'?value.bind(client):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 const restores=new TeamConfigurationRestoreService(wrapped,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>f.seal},undefined,undefined,undefined,undefined,undefined,f.service),preview=await restores.preview(f.actor,{scope:f.scope,version:target.version})
 await assert.rejects(restores.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash}),{code:'teloa/forbidden'});assert.ok(reached);assert.deepEqual(await f.current(),before);assert.deepEqual(await f.service.directory(f.actor,{loadId:f.load.id}),directory)
})

test('连续整包升级保留单独采用的版本，原批次恢复沿真实继任关系定位当前使用方',async()=>{
 const f=await fixture(),first=await f.change(),choices:IndustryUpdateChoices={resources:{'app-0':'keep','app-1':'keep'},roles:{},relations:'keep',entrypoints:'keep',positioning:'candidate'};let current=f.load
 const handler=createIndustryLoadsHandler(f.owner,async()=>f.loads,undefined,true)
 let journalText:string|null=null,firstSuccessor:typeof f.load|undefined,drop=true
 const journal={read:()=>journalText,write:(value:string)=>{journalText=value},clear:()=>{journalText=null}}
 const offline=createIndustryLoadApi(async(endpoint,payload)=>{
  const response=await handler(endpoint,payload)
  if(endpoint==='industry-loads/upgrade'&&drop&&'successor'in response){
   drop=false;firstSuccessor=response.successor;throw Error('lost response')
  }
  return response
 },undefined,undefined,journal)
 const later=createIndustryLoadApi(handler)
 for(const version of ['3.0.0','4.0.0']){
  const candidate=await f.importPackage(version),target={loadId:current.id,candidateContentId:candidate.content.id,expectedMappingHash:current.mappingHash}
  const command={...target,requestId:randomUUID(),choices,comparisonDigest:(await later.previewUpgrade(target)).digest}
  let review:ReturnType<typeof readIndustryApplicationUpgradePreview>|undefined
  await assert.rejects(f.loads.upgrade(f.owner,command),error=>{assert.ok(error instanceof WorkError);assert.equal(error.details?.reason,'industry-application-adoption-review');review=readIndustryApplicationUpgradePreview(error.details!.applicationAdoptions);return true})
  assert.ok(review!.items.every(i=>i.current.definition.version==='2.0.0'&&i.target?.definition.version==='2.0.0'))
  const confirmed={...command,applicationAdoptionDigest:review!.digest}
  if(version==='3.0.0'){
   await assert.rejects(offline.upgrade(confirmed),/lost response/)
   assert.ok(journalText);assert.ok(firstSuccessor);current=firstSuccessor
  }else current=(await later.upgrade(confirmed)).successor
  assert.deepEqual(current.upgrade?.applicationAdoptions,review);assert.ok((await f.service.directory(f.actor,{loadId:current.id})).items.every(i=>i.original.definition.version===version&&i.current.definition.version==='2.0.0'))
 }
 const beforeRecovery=await f.current()
 const recovered=await createIndustryLoadApi(handler,undefined,undefined,journal).recoverUpgrade()
 assert.equal(recovered.historical,true)
 assert.equal(recovered.successor.id,firstSuccessor!.id)
 assert.equal(recovered.successor.status,'superseded')
 assert.equal(journalText,null)
 assert.deepEqual(await f.current(),beforeRecovery)
 assert.deepEqual((await f.loads.list(f.owner,{})).items.map(load=>load.id),[current.id])
 const restore:ApplicationAdoptionSource={kind:'restore',requestId:first.requestId},preview=await f.service.preview(f.actor,{source:restore});assert.ok(preview.changes.every(c=>c.loadId===current.id))
 await f.change(restore);assert.ok((await f.service.directory(f.actor,{loadId:current.id})).items.every(i=>i.current.definition.version==='1.0.0'));assert.equal((await f.service.history(f.actor,{loadId:current.id})).items.length,2)
 await assert.rejects(f.service.preview(f.actor,{source:restore}),{code:'teloa/version-conflict'})
})

test('候选采用只替换明确选中的应用，旧预览检测往返修改，旧批次不能覆盖后来的候选选择',async()=>{
 const f=await fixture(),candidate=await f.importPackage('3.0.0'),choices:IndustryUpdateChoices={resources:{'app-0':'candidate','app-1':'keep'},roles:{},relations:'keep',entrypoints:'keep',positioning:'candidate'},command={requestId:randomUUID(),loadId:f.load.id,candidateContentId:candidate.content.id,expectedMappingHash:f.load.mappingHash,choices}
 const compare=(candidateContentId=command.candidateContentId)=>f.loads.previewUpgrade(f.owner,{loadId:f.load.id,candidateContentId,expectedMappingHash:f.load.mappingHash})
 const appComparisons=(preview:Awaited<ReturnType<typeof compare>>)=>preview.resources.filter(row=>row.id.startsWith('app-')).map(row=>[row.baseline,row.current,row.candidate,row.change])
 assert.deepEqual(appComparisons(await compare()),Array.from({length:2},()=>['1.0.0','1.0.0','3.0.0','package-only']))
 const first=await f.change(),unchanged=await f.importPackage('1.1.0','example.apps','1.0.0')
 assert.deepEqual(appComparisons(await compare(f.next.content.id)),Array.from({length:2},()=>['1.0.0','2.0.0','2.0.0','converged']))
 assert.deepEqual(appComparisons(await compare(unchanged.content.id)),Array.from({length:2},()=>['1.0.0','2.0.0','1.0.0','local-only']))
 const priorComparison=await compare()
 assert.deepEqual(appComparisons(priorComparison),Array.from({length:2},()=>['1.0.0','2.0.0','3.0.0','conflict']))
 const review=async()=>{let result:ReturnType<typeof readIndustryApplicationUpgradePreview>|undefined;await assert.rejects(f.loads.upgrade(f.owner,command),error=>{assert.ok(error instanceof WorkError);result=readIndustryApplicationUpgradePreview(error.details!.applicationAdoptions);return true});return result!}
 const prior=await review();await f.change({kind:'restore',requestId:first.requestId});await f.change();await assert.rejects(f.loads.upgrade(f.owner,{...command,applicationAdoptionDigest:prior.digest}),{code:'teloa/version-conflict'})
 const latest=await review(),currentComparison=await compare()
 assert.deepEqual(currentComparison.resources,priorComparison.resources)
 await assert.rejects(f.loads.upgrade(f.owner,{...command,comparisonDigest:priorComparison.digest,applicationAdoptionDigest:latest.digest}),error=>{
  assert.ok(error instanceof WorkError);assert.equal(error.details?.reason,'industry-upgrade-preview-stale');return true
 })
 const fixed={...command,comparisonDigest:currentComparison.digest,applicationAdoptionDigest:latest.digest}
 const receipt=await f.loads.upgrade(f.owner,fixed),{successor}=receipt,directory=await f.service.directory(f.actor,{loadId:successor.id})
 assert.deepEqual(await f.loads.upgrade(f.owner,fixed),receipt)
 assert.equal(directory.items.find(i=>i.itemInstanceId===successor.items.find(i=>i.localId==='app-0')!.instanceId)!.current.definition.version,'3.0.0');assert.equal(directory.items.find(i=>i.itemInstanceId===successor.items.find(i=>i.localId==='app-1')!.instanceId)!.current.definition.version,'2.0.0')
 await assert.rejects(f.service.preview(f.actor,{source:{kind:'restore',requestId:first.requestId}}),{code:'teloa/version-conflict'});assert.deepEqual(await f.service.directory(f.actor,{loadId:successor.id}),directory)
})

async function prepareProjectWork(t:TestContext,f:Awaited<ReturnType<typeof fixture>>){
 const root=await realpath(await mkdtemp(join(tmpdir(),'teloa-project-adoption-')))
 t.after(()=>rm(root,{recursive:true,force:true}))
 const {owner,actor,scope}=f,knowledge=new MarkdownKnowledgeService(pool,root,'default',identity)
 const resources=new ResourceService(pool,new MarkdownKnowledgeCatalog(knowledge),identity),revisions=new KnowledgeResourceService(pool,knowledge,resources)
 const addKnowledge=async(title:string,markdown:string)=>{
  const saved=await knowledge.createPaste(actor,{requestId:randomUUID(),title,category:'reference',topics:[],scopeIds:[scope],markdown})
  const draft=await resources.create(actor,{requestId:randomUUID(),title,scopeIds:[scope],sourceId:markdownKnowledgeReferenceId(saved.item.id),sourceVersion:saved.version.contentHash})
  return {saved,resource:await resources.apply(actor,{draftId:draft.id,expectedVersion:draft.version})}
 }
 const originalKnowledge=await addKnowledge('原项目资料','# 本次使用的第一版资料\n'),projects=new ProjectService(pool,identity)
 const fields={scope,title:'日志复盘',goal:'核对日志',state:'planning',dueDate:null,links:[{kind:'resource',id:originalKnowledge.resource.id}],references:[]}
 const project=await projects.create(owner,{requestId:randomUUID(),fields})
 const members=new ProjectEmployeeService(pool),sessionId='project-'+randomUUID()
 const actors=new Map<string,ProjectRuntimeActor>(),runtime=new ProjectRuntimeService(pool,identity,{
  inspect:async(self,id)=>{assert.equal(self,owner);return actors.get(id)??{sessionId:id,title:'项目对话',scope,submitted:false,running:false,kind:'ordinary'}},
  knowledgeCurrent:(db,who,input)=>projectKnowledgeCurrent(db,who,input,resources,pool),
 })
 t.after(()=>runtime.dispose())
 await runtime.bind(owner,{requestId:randomUUID(),sessionId,projectId:project.id,expectedVersion:0,memoryMode:'off'})
 const material=new ProjectKnowledgeService(runtime,resources)
 const start=async(sessionId:string,messageId:string=randomUUID())=>{
  const prepared=await runtime.prepare(owner,{sessionId,messageId,query:'核对项目资料'});assert.ok(prepared)
  await runtime.recordUsed(owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
  return prepared
 }
 const add={requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:f.role.id,state:'active'}]}
 await members.change(f.owner,add)
 const conversation=new ConversationWorkService(pool,identity.now,async()=>({ownerId:f.owner,sessionId,status:'ready',submitted:false}))
 const role=(await f.roles.get(f.owner,f.role.id))!
 const request={requestId:randomUUID(),sessionId,messageId:'initial-work',messageSeq:1,kind:'task' as const,scope:f.scope,
  title:'核验日志',goal:'查看项目资料',roleId:role.id,expectedRoleVersion:role.version}
 const parent=await start(sessionId,request.messageId),original=await conversation.reserve(owner,request)
 const task=await new TaskService(pool,identity).createForConversation(owner,{sessionId,requestId:request.requestId,roleId:role.id})
 const reference=({projectResourceId,resourceId,resourceVersion,sourceVersion}:ProjectKnowledgeEntry)=>({projectResourceId,resourceId,resourceVersion,sourceVersion})
 const exercise=async(worker:{run:{sessionId:string};policy:()=>Promise<unknown>;execute:(operation?:string)=>Promise<unknown>})=>{
  const workerId=worker.run.sessionId
  actors.set(workerId,{sessionId:workerId,title:'员工项目任务',scope,kind:'task',taskId:task.id,roleId:role.id,roleKind:'employee',roleVersion:role.version,submitted:true,running:true,parentSessionId:sessionId,parentMessageId:request.messageId})
  const context=await start(workerId),before=await worker.policy(),first=reference((await material.list(owner,context,{})).rows[0]!)
  assert.equal((await material.read(owner,context,first)).excerpt,originalKnowledge.saved.version.markdown)
  const {resource:head}=await revisions.revise(actor,{requestId:randomUUID(),knowledgeId:originalKnowledge.saved.item.id,expectedKnowledgeVersion:1,resourceId:originalKnowledge.resource.id,expectedResourceVersion:originalKnowledge.resource.version,markdown:'# 项目资料的第二版\n'})
  const additional=await addKnowledge('本轮新增资料','# 新资料进入项目目录\n')
  await projects.edit(owner,{projectId:project.id,expectedVersion:project.version,fields:{...fields,links:[...fields.links,{kind:'resource',id:additional.resource.id}]}})
  const refreshed=await material.list(owner,context,{})
  const pinned=refreshed.rows.find(row=>row.projectResourceId===first.projectResourceId)
  assert.ok(pinned?.pinned);assert.deepEqual(reference(pinned),first)
  assert.equal((await material.read(owner,context,first)).excerpt,originalKnowledge.saved.version.markdown)
  assert.equal((await material.read(owner,context,reference(refreshed.rows.find(row=>row.resourceId===additional.resource.id)!))).excerpt,additional.saved.version.markdown)
  assert.equal((await material.read(owner,parent,reference((await material.list(owner,parent,{})).rows.find(row=>row.resourceId===head.id)!))).excerpt,'# 项目资料的第二版\n')
  assert.deepEqual(await worker.policy(),before)
  await assert.rejects(worker.execute('delete'),/not allowed/)
  await worker.execute()
  return {head,first,context,additional:additional.resource}
 }
 const revoke=async(used:Awaited<ReturnType<typeof exercise>>)=>{
  await resources.withdraw(actor,{resourceId:used.head.id,expectedVersion:used.head.version})
  await assert.rejects(material.read(owner,used.context,used.first),{code:'teloa/version-conflict'})
 }
 const checkAfterRestore=async(used:Awaited<ReturnType<typeof exercise>>)=>{
  const fresh=await start(sessionId),page=await material.list(owner,fresh,{})
  assert.deepEqual(page.rows.map(row=>row.resourceId),[used.additional.id])
  await assert.rejects(material.read(owner,fresh,used.first),{code:'teloa/resource-withdrawn'})
  const rows=(await pool.query('select resource,text,content_hash from teloa_project_knowledge_reads where owner_id=$1 and session_id=$2 and generation=$3 and project_resource_id=$4',[owner,used.context.binding.sessionId,used.context.binding.generation,used.first.projectResourceId])).rows
  assert.deepEqual(rows.map(row=>[row.resource.id,row.text,row.content_hash]),[[used.first.resourceId,originalKnowledge.saved.version.markdown,originalKnowledge.saved.version.contentHash]])
 }
 return {members,conversation,request,original,add,task,exercise,revoke,checkAfterRestore}
}

for(const packageRestore of [false,true,'adopted'] as const)test(packageRestore==='adopted'?'真实整包回滚恢复独立应用版本，保留运行账号及项目成员撤回':packageRestore?'真实跨升级整包恢复保持在途版本与账号，新工作采用恢复版本，撤权仍阻止全部调用':'真实任务固定原应用与账号；新任务采用当前定义，回退不重建在途任务，撤权仍立即生效',async t=>{
 const calls:string[]=[],server=createServer(async(req,res)=>{for await(const _ of req){}calls.push(req.headers.authorization??'');res.setHeader('content-type','application/json');res.end('{"ok":true}')});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));const origin='http://127.0.0.1:'+(server.address() as {port:number}).port,transport=createApplicationHttpTransport()
 try{
  const f=await fixture(),oldPackage=packageRestore==='adopted'?f.next:f.old,nextPackage=packageRestore==='adopted'?await f.importPackage('3.0.0'):f.next,oldVersion=packageRestore==='adopted'?'2.0.0':'1.0.0',nextVersion=packageRestore==='adopted'?'3.0.0':'2.0.0';if(packageRestore==='adopted')await f.change();const oldGrants=await f.connect(oldPackage,origin),nextGrants=await f.connect(nextPackage,origin);await f.grant([applicationGrantRule([...oldGrants,...nextGrants])]);const role=(await f.roles.get(f.owner,f.role.id))!;await new RoleLifecycleService(pool,identity).change(f.owner,{roleId:role.id,expectedVersion:role.version,action:'resume',reason:'验证应用版本'})
  const prepare=async(projectTask?:WorkTask)=>{
   const r=(await f.roles.get(f.owner,f.role.id))!,task=projectTask??await new TaskService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'应用版本任务',goal:'核对日志',scope:f.scope},assignee:{roleId:r.id,expectedVersion:r.version}}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:f.owner,sessionId,status:'ready'})
   await new ObjectConversationService(pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
   const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:(rules,_knowledge,context)=>validateApplicationGrants(context.db,f.owner,{kind:'employee',id:r.id},rules),recheck:async()=>{}}}),run=await runs.prepare(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:r.id,expectedRoleVersion:r.version,sessionId,expectedLinkVersion:1});await runs.claim(f.owner,{runId:run.id})
   const policy=()=>runs.toolPolicy(f.owner,{sessionId})
   const execute=(operation='search')=>executeApplicationCall({owner:f.owner,service:async()=>f.app,caller:async(_exec,args)=>{const current=await policy();if(!current?.allowedTools.includes(applicationCallToolName)||!applicationCallAllowed(current.argumentRules,args))throw Error('not allowed');return {id:run.id,roleId:r.id,sessionId}}},{name:applicationCallToolName,callId:randomUUID(),arguments:{application:'example.apps/logs-0',operation,parameters:'{"query":"audit"}'},signal:AbortSignal.timeout(5000)} as Parameters<typeof executeApplicationCall>[1],transport)
   return {run,policy,execute}
  }
  const projectWork=packageRestore==='adopted'?await prepareProjectWork(t,f):undefined
  const baseline=(await f.current()).revision!,old=await prepare();await old.execute();assert.equal(calls.at(-1),'Bearer test-key-'+oldVersion)
  const projectInputs=projectWork?await projectWork.exercise(await prepare(projectWork.task)):undefined
  const adopted=packageRestore?undefined:await f.change()
  if(packageRestore){const command={requestId:randomUUID(),loadId:f.load.id,candidateContentId:nextPackage.content.id,expectedMappingHash:f.load.mappingHash,choices:{resources:Object.fromEntries(f.load.items.filter(i=>i.kind==='application').map(i=>[i.localId,'candidate'])),roles:{},relations:'keep' as const,entrypoints:'keep' as const,positioning:'candidate' as const}};try{await f.loads.upgrade(f.owner,command)}catch(error){if(!(error instanceof WorkError)||error.details?.reason!=='industry-application-adoption-review')throw error;await f.loads.upgrade(f.owner,{...command,applicationAdoptionDigest:readIndustryApplicationUpgradePreview(error.details!.applicationAdoptions).digest})}}
  await old.execute();assert.equal(calls.at(-1),'Bearer test-key-'+oldVersion)
  const next=await prepare();await next.execute();assert.equal(calls.at(-1),'Bearer test-key-'+nextVersion)
  if(packageRestore){
   if(projectWork){
    const {members,add}=projectWork
    await projectWork.revoke(projectInputs!)
    await members.change(f.owner,{...add,requestId:randomUUID(),expectedRevision:1,changes:[{roleId:f.role.id,state:'removed'}]})
   }
   const service=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>f.seal},undefined,undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,f.market))
   const handler=createTeamConfigurationRestoreHandler(f.owner,async()=>[f.scope],async()=>service)
   let pending:string|null=null,dropResponse=true
   const journal={read:()=>pending,write:(value:string)=>{pending=value},clear:()=>{pending=null}}
   const makeApi=()=>createTeamConfigurationRestoreApi(async(endpoint,payload)=>{
    const result=await handler(endpoint,payload,f.seal)
    if(dropResponse&&endpoint.endsWith('/confirm')){
     dropResponse=false
     throw Error('恢复提交后断线')
    }
    return result
   },f.owner,journal)
   const api=makeApi(),before=(await f.current()).revision!,preview=await api.preview(f.scope,baseline.version)
   assert.deepEqual(preview.blockers,[])
   await assert.rejects(api.confirm(preview),/恢复提交后断线/)
   const committed=(await f.current()).revision!
   assert.equal(committed.version,before.version+1)
   const restarted=makeApi(),original=restarted.pending()
   assert.ok(original)
   const receipt=await restarted.recover(f.scope,baseline.version)
   assert.equal(receipt.request.requestId,original.requestId)
   assert.deepEqual(receipt.result,committed)
   assert.deepEqual((await f.current()).revision,committed)
   assert.equal(journal.read(),null)
   if(projectWork){
    const {members,add,conversation,request,original}=projectWork
    await projectWork.checkAfterRestore(projectInputs!)
    await members.change(f.owner,add)
    assert.deepEqual(await conversation.reserve(f.owner,request),original)
    const role=(await f.roles.get(f.owner,f.role.id))!
    await assert.rejects(conversation.reserve(f.owner,{...request,requestId:randomUUID(),messageId:'after-restore',messageSeq:2,expectedRoleVersion:role.version}),
     (error:unknown)=>error instanceof WorkError&&error.code==='teloa/forbidden'&&error.details?.reason==='project-member-required')
    const roster=await members.list(f.owner,{projectId:add.projectId})
    assert.equal(roster.revision,2)
    assert.deepEqual(roster.rows.map(row=>[row.roleId,row.state,row.version]),[[role.id,'removed',2]])
   }
  }else{
   await f.change({kind:'restore',requestId:adopted!.requestId})
  }
  const restored=await prepare();await restored.execute();assert.equal(calls.at(-1),'Bearer test-key-'+oldVersion);await next.execute();assert.equal(calls.at(-1),'Bearer test-key-'+nextVersion);await old.execute();assert.equal(calls.at(-1),'Bearer test-key-'+oldVersion)
  const r=(await f.roles.get(f.owner,f.role.id))!;await new RoleToolGrantService(pool,identity.now,(db,owner,role,rules)=>validateApplicationGrants(db,owner,{kind:'employee',id:role.id},rules)).change(f.owner,{roleId:r.id,expectedRoleVersion:r.version,action:'revoke',rules:[]});await assert.rejects(old.execute());await assert.rejects(next.execute());await assert.rejects(restored.execute())
 }finally{transport.dispose();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))}
})

test('恢复已卸载包沿用员工，原应用采用历史仍可查看，旧批次不能覆盖新的团队恢复',async()=>{
 const f=await fixture(1),first=await f.change();await f.change({kind:'select',changes:[{loadId:f.load.id,itemInstanceId:f.load.items.find(i=>i.kind==='application')!.instanceId,libraryEntryId:null}]});const target=(await f.current()).revision!
 await f.loads.unload(f.owner,{loadId:f.load.id,requestId:randomUUID(),expectedMappingHash:f.load.mappingHash})
 const service=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>f.seal},undefined,undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,f.market)),preview=await service.preview(f.actor,{scope:f.scope,version:target.version});assert.deepEqual(preview.blockers,[])
 const result=await service.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash}),loadId=result.result.snapshot.packages[0]!.loadId,directory=await f.service.directory(f.actor,{loadId})
 assert.equal(directory.items[0]!.current.definition.version,'1.0.0');assert.equal((await f.service.history(f.actor,{loadId})).items.length,2);await assert.rejects(f.service.preview(f.actor,{source:{kind:'restore',requestId:first.requestId}}),{code:'teloa/version-conflict'})
 const source:ApplicationAdoptionSource={kind:'select',changes:[{loadId,itemInstanceId:directory.items[0]!.itemInstanceId,libraryEntryId:f.next.entries[0]!.entry.id}]};await f.service.change(f.actor,{requestId:randomUUID(),source,expectedImpactDigest:(await f.service.preview(f.actor,{source})).impactDigest})
 assert.equal((await f.service.directory(f.actor,{loadId})).items[0]!.current.definition.version,'2.0.0');assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'unloaded')
})
test('跨布局恢复取所选历史的独立应用版本，保留当前账号授权并可再次恢复',async()=>{
 const f=await fixture(1),grants=[...await f.connect(),...await f.connect(f.next)];await f.grant([applicationGrantRule(grants)]);const original=(await f.current()).revision!,first=await f.change(),target=(await f.current()).revision!
 await f.change({kind:'restore',requestId:first.requestId});await f.loads.unload(f.owner,{loadId:f.load.id,requestId:randomUUID(),expectedMappingHash:f.load.mappingHash});const before=await f.current(),access=await f.app.list(f.owner,{})
 f.materials.read=async()=>assert.fail('恢复不读取密钥');f.materials.put=async()=>assert.fail('恢复不修改密钥')
 const service=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>f.seal},undefined,undefined,undefined,undefined,undefined,f.service,new TeamPackageRestorationPlanner(f.loads,f.market)),preview=await service.preview(f.actor,{scope:f.scope,version:target.version})
 assert.deepEqual(preview.blockers,[]);assert.deepEqual(await f.current(),before);assert.equal(preview.packageLayout!.applicationVersions!.after[0]!.resource.definition.version,'2.0.0');assert.equal(preview.packageLayout!.applicationVersions!.after[0]!.employees[0]!.ready,true)
 const command={scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash},[result,replayed]=await Promise.all([service.confirm(f.actor,command),service.confirm(f.actor,command)]);assert.deepEqual(result,replayed)
 const loadId=result.result.snapshot.packages[0]!.loadId,directory=await f.service.directory(f.actor,{loadId});assert.equal(directory.items[0]!.current.definition.version,'2.0.0');assert.equal(directory.items[0]!.revision,1);assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'unloaded');assert.deepEqual(await f.app.list(f.owner,{}),access)
 await assert.rejects(f.service.preview(f.actor,{source:{kind:'restore',requestId:first.requestId}}),{code:'teloa/version-conflict'})
 for(const revision of [original,target]){const preview=await service.preview(f.actor,{scope:f.scope,version:revision.version});assert.deepEqual(preview.blockers,[]);const restored=await service.confirm(f.actor,{scope:f.scope,version:revision.version,requestId:randomUUID(),previewHash:preview.previewHash});assert.equal((await f.service.directory(f.actor,{loadId:restored.result.snapshot.packages[0]!.loadId})).items[0]!.current.definition.version,revision===target?'2.0.0':'1.0.0');assert.deepEqual(await f.app.list(f.owner,{}),access)}
 const latest=await f.current();assert.deepEqual(await service.confirm(f.actor,command),result);assert.deepEqual(await f.current(),latest)
})

test('恢复包布局时一起还原未更换加载的应用选择，不漏写同一组合内的版本',async()=>{
 const f=await fixture(1),other=await f.importPackage('1.0.0','example.other'),space=await new BusinessSpaceService(pool,identity).ensurePersonal(f.owner),second=await f.loads.create(f.owner,{requestId:randomUUID(),contentId:other.content.id,contentHash:other.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}}),first=await f.change(),target=(await f.current()).revision!
 await f.change({kind:'restore',requestId:first.requestId});await f.loads.unload(f.owner,{loadId:second.id,requestId:randomUUID(),expectedMappingHash:second.mappingHash})
 const service=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>f.seal},undefined,undefined,undefined,undefined,undefined,f.service,new TeamPackageRestorationPlanner(f.loads,f.market)),preview=await service.preview(f.actor,{scope:f.scope,version:target.version})
 assert.deepEqual(preview.blockers,[]);assert.equal(preview.applicationAdoptions,undefined);assert.equal(preview.packageLayout!.applicationVersions!.after.length,2)
 const result=await service.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash});assert.equal(result.result.snapshot.packages.length,2);assert.ok(result.result.snapshot.packages.some(p=>p.loadId===f.load.id));assert.equal((await f.service.directory(f.actor,{loadId:f.load.id})).items[0]!.current.definition.version,'2.0.0')
})
test('跨布局恢复 101 项应用采用复用固定来源、分两批写入并只追加一份结果修订',async()=>{
 const f=await fixture(101),all=f.source();assert.equal(all.kind,'select');if(all.kind!=='select')throw Error()
 for(let i=0;i<all.changes.length;i+=100)await f.change({kind:'select',changes:all.changes.slice(i,i+100)})
 const target=(await f.current()).revision!;await f.loads.unload(f.owner,{loadId:f.load.id,requestId:randomUUID(),expectedMappingHash:f.load.mappingHash});const before=(await f.current()).revision!,queries:string[]=[],reads:string[]=[]
 const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,property){if(property==='query')return (...args:unknown[])=>{queries.push(String(args[0]));return Reflect.apply(client.query,client,args)};const value=Reflect.get(client,property);return typeof value==='function'?value.bind(client):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}}),market={getInTransaction:async(...args:Parameters<MarketContentStore['getInTransaction']>)=>{reads.push((args[2] as {contentId:string}).contentId);return f.market.getInTransaction(...args)}}
 const service=new TeamConfigurationRestoreService(wrapped,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>f.seal},undefined,undefined,undefined,undefined,undefined,f.service,new TeamPackageRestorationPlanner(f.loads,market)),preview=await service.preview(f.actor,{scope:f.scope,version:target.version})
 assert.deepEqual(preview.blockers,[]);assert.equal(preview.packageLayout!.applicationVersions!.after.length,101);assert.deepEqual(reads.sort(),[f.old.content.id,f.next.content.id].sort());queries.length=0
 const result=await service.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash});assert.equal(result.result.version,before.version+1);assert.equal(queries.filter(q=>q.startsWith('insert into teloa_application_adoptions(')).length,2)
 const directory=await f.service.directory(f.actor,{loadId:result.result.snapshot.packages[0]!.loadId});assert.equal(directory.items.length,101);assert.ok(directory.items.every(i=>i.current.definition.version==='2.0.0'&&i.revision===1))
})

test('独立采用的历史来源不可用或摘要损坏时不先写包布局',async()=>{
 const f=await fixture(1);await f.change();const target=(await f.current()).revision!;await f.loads.unload(f.owner,{loadId:f.load.id,requestId:randomUUID(),expectedMappingHash:f.load.mappingHash});const before=await f.current()
 for(const damaged of [false,true]){
  const market={getInTransaction:async(...args:Parameters<MarketContentStore['getInTransaction']>)=>{if((args[2] as {contentId:string}).contentId!==f.next.content.id)return f.market.getInTransaction(...args);if(!damaged)throw new WorkError('teloa/source-unavailable','历史应用工件暂不可用');return {...await f.market.getInTransaction(...args),hash:'0'.repeat(64)}}}
  const service=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>f.seal},undefined,undefined,undefined,undefined,undefined,f.service,new TeamPackageRestorationPlanner(f.loads,market))
  if(damaged)await assert.rejects(service.preview(f.actor,{scope:f.scope,version:target.version}),{code:'teloa/storage-corrupt'})
  else{const preview=await service.preview(f.actor,{scope:f.scope,version:target.version});assert.ok(preview.blockers.some(b=>b.code==='package-unavailable'));assert.equal(preview.packageLayout,undefined);await assert.rejects(service.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash}),{code:'teloa/conflict'})}
  assert.deepEqual(await f.current(),before)
 }
})
test('已退役员工不能通过跨布局应用恢复重新获得历史包依赖',async()=>{
 const f=await fixture(1);await f.change();const target=(await f.current()).revision!;await f.loads.unload(f.owner,{loadId:f.load.id,requestId:randomUUID(),expectedMappingHash:f.load.mappingHash})
 const role=(await f.roles.get(f.owner,f.role.id))!;await new RoleLifecycleService(pool,identity).change(f.owner,{roleId:role.id,expectedVersion:role.version,action:'retire',reason:'停止使用员工'})
 const before=await f.current(),service=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>f.seal},undefined,undefined,undefined,undefined,undefined,f.service,new TeamPackageRestorationPlanner(f.loads,f.market)),preview=await service.preview(f.actor,{scope:f.scope,version:target.version})
 assert.ok(preview.blockers.some(b=>b.code==='package-unavailable'));assert.equal(preview.packageLayout,undefined);await assert.rejects(service.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash}),{code:'teloa/conflict'});assert.deepEqual(await f.current(),before);assert.equal((await f.roles.get(f.owner,f.role.id))!.state,'retired')
})

test('跨布局应用恢复在预览后撤权会失效，重新预览仍可恢复定义但不会复活凭据',async()=>{
 const f=await fixture(1),grants=await f.connect(f.next);await f.grant([applicationGrantRule(grants)]);await f.change();const target=(await f.current()).revision!;await f.loads.unload(f.owner,{loadId:f.load.id,requestId:randomUUID(),expectedMappingHash:f.load.mappingHash})
 const service=new TeamConfigurationRestoreService(pool,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>f.seal},undefined,undefined,undefined,undefined,undefined,f.service,new TeamPackageRestorationPlanner(f.loads,f.market)),preview=await service.preview(f.actor,{scope:f.scope,version:target.version}),credential=(await f.app.list(f.owner,{})).credentials[0]!
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:credential.id,expectedVersion:credential.version,connectionId:credential.connectionId,name:credential.name,upstreamSubject:credential.upstreamSubject,action:'revoke'})
 await assert.rejects(service.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash}),{code:'teloa/version-conflict'})
 const fresh=await service.preview(f.actor,{scope:f.scope,version:target.version}),access=await f.app.list(f.owner,{});assert.deepEqual(fresh.blockers,[]);assert.equal(fresh.packageLayout!.applicationVersions!.after[0]!.employees[0]!.ready,false)
 await service.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:fresh.previewHash});assert.deepEqual(await f.app.list(f.owner,{}),access)
})

for(const failure of ['adoption','final-authority'])test('跨布局应用恢复 '+failure+' 失败会撤销布局、应用采用及所有回执',async()=>{
 const f=await fixture(1);await f.change();const target=(await f.current()).revision!;await f.loads.unload(f.owner,{loadId:f.load.id,requestId:randomUUID(),expectedMappingHash:f.load.mappingHash});const before=await f.current();let valid=true,reached=false
 f.seal.assertCurrent=()=>{if(!valid)throw new WorkError('teloa/forbidden','最终授权失效')}
 const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,property){if(property==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(client.query,client,args),sql=String(args[0]);if(failure==='adoption'&&sql.startsWith('insert into teloa_application_adoptions')){reached=true;throw Error('injected application write failure')}if(failure==='final-authority'&&sql.startsWith('insert into teloa_team_configuration_restores')){reached=true;valid=false}return result};const value=Reflect.get(client,property);return typeof value==='function'?value.bind(client):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 const service=new TeamConfigurationRestoreService(wrapped,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>f.seal},undefined,undefined,undefined,undefined,undefined,f.service,new TeamPackageRestorationPlanner(f.loads,f.market)),preview=await service.preview(f.actor,{scope:f.scope,version:target.version}),newIds=preview.packageLayout!.restored.map(r=>r.loadId)
 assert.deepEqual(preview.blockers,[]);await assert.rejects(service.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash}),failure==='adoption'?/injected application write failure/:{code:'teloa/forbidden'});assert.ok(reached);assert.deepEqual(await f.current(),before)
 for(const table of ['teloa_industry_loads','teloa_application_adoptions','teloa_application_adoption_history','teloa_industry_load_restorations'])assert.equal((await pool.query('select count(*)::int n from '+table+' where '+(table==='teloa_industry_loads'?'id':'load_id')+'=any($1::uuid[])',[newIds])).rows[0].n,0)
})
test('正式客户端与本人接口断线重开后核对同一批次，候选按需分页且读取不产生采用',async()=>{
 const f=await fixture(),handler=createApplicationAdoptionHandler(f.owner,async()=>f.actor.scopeIds,async()=>f.service),journal={value:null as string|null,read(){return this.value},write(s:string){this.value=s},clear(){this.value=null}},sent:unknown[]=[];let lost=true
 const call=async(endpoint:string,payload:unknown)=>{const value=await handler(endpoint,payload,f.seal);if(endpoint.endsWith('/change')){sent.push(payload);if(lost){lost=false;throw Error('lost response')}}return value},api=createApplicationAdoptionApi(call,f.owner,journal),directory=await api.directory(f.load.id),candidates=await api.candidates(directory.items[0]!);assert.equal(candidates.items.length,2);assert.equal(candidates.nextCursor,null)
 const before=await f.current(),preview=await api.preview(f.load.id,f.source());assert.deepEqual(await f.current(),before);await assert.rejects(api.change(f.load.id,preview),/lost response/);assert.ok(journal.value)
 const rebuilt=createApplicationAdoptionApi(call,f.owner,journal),receipt=await rebuilt.recover();assert.deepEqual(sent[0],sent[1]);assert.equal(journal.value,null);assert.equal((await rebuilt.history(f.load.id)).items.length,1)
 await f.change({kind:'restore',requestId:receipt.requestId});const after=await f.current();await f.service.change(f.actor,sent[0]);assert.deepEqual(await f.current(),after)
})

test('卸载重装保留实际应用定义与批次血缘，恢复原选择不自动创建账号和权限',async()=>{
 const f=await fixture(),first=await f.change(),before=await f.app.list(f.owner,{})
 await f.loads.unload(f.owner,{requestId:randomUUID(),loadId:f.load.id,expectedMappingHash:f.load.mappingHash})
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(f.owner),reload=await f.loads.create(f.owner,{requestId:randomUUID(),contentId:f.old.content.id,contentHash:f.old.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 assert.notEqual(reload.id,f.load.id);assert.ok((await f.service.directory(f.actor,{loadId:reload.id})).items.every(s=>s.current.definition.version==='2.0.0'))
 const restore:ApplicationAdoptionSource={kind:'restore',requestId:first.requestId};assert.ok((await f.service.preview(f.actor,{source:restore})).changes.every(s=>s.loadId===reload.id));await f.change(restore)
 assert.ok((await f.service.directory(f.actor,{loadId:reload.id})).items.every(s=>s.current.definition.version==='1.0.0'));assert.deepEqual(await f.app.list(f.owner,{}),before)
})

test('101 项团队应用恢复整体校验、分两批写入，只追加一次组合修订；候选扫描有界且分页完整',{timeout:120000},async()=>{
 const f=await fixture(101),target=(await f.current()).revision!,source=f.source();assert.equal(source.kind,'select');if(source.kind!=='select')throw Error()
 for(let i=0;i<source.changes.length;i+=100)await f.change({kind:'select',changes:source.changes.slice(i,i+100)})
 const before=(await f.current()).revision!,queries:string[]=[],wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,property){if(property==='query')return (...args:unknown[])=>{queries.push(String(args[0]));return Reflect.apply(client.query,client,args)};const value=Reflect.get(client,property);return typeof value==='function'?value.bind(client):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 const restores=new TeamConfigurationRestoreService(wrapped,identity,f.roles,new RoleLifecycleService(pool,identity),{authorize:async()=>f.seal},undefined,undefined,undefined,undefined,undefined,f.service),preview=await restores.preview(f.actor,{scope:f.scope,version:target.version})
 assert.deepEqual(preview.blockers,[]);assert.equal(preview.applicationAdoptions?.length,101);queries.length=0
 const receipt=await restores.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash})
 assert.deepEqual(receipt.result.snapshot,target.snapshot);assert.equal(receipt.result.version,before.version+1);assert.equal(queries.filter(q=>q.startsWith('insert into teloa_application_adoptions(')).length,2)
 const state=(await f.service.directory(f.actor,{loadId:f.load.id})).items[0]!,seen:string[]=[],cursors=new Set<string>();let cursor:string|undefined
 do{const page=await f.service.candidates(f.actor,{loadId:f.load.id,itemInstanceId:state.itemInstanceId,...cursor?{cursor}:{}});assert.ok(page.items.length<=20);seen.push(...page.items.map(i=>i.libraryEntryId!));if(page.nextCursor){assert.ok(!cursors.has(page.nextCursor));cursors.add(page.nextCursor)}cursor=page.nextCursor??undefined}while(cursor)
 assert.equal(seen.length,2);assert.equal(new Set(seen).size,2);assert.equal(cursors.size,0,'同应用版本在查询中筛选，不逐页扫描另外一百个应用')
})

test('同应用超过二十个版本时候选可分页，跨应用游标拒绝且重复读取不修改采用',async()=>{
 const f=await fixture(1);for(let version=3;version<=23;version++)await f.importPackage(version+'.0.0')
 const other=await f.importPackage('1.0.0','other.apps'),before=await f.current(),item=f.load.items.find(i=>i.kind==='application')!,input={loadId:f.load.id,itemInstanceId:item.instanceId},first=await f.service.candidates(f.actor,input)
 assert.equal(first.items.length,20);assert.ok(first.nextCursor);const next=await f.service.candidates(f.actor,{...input,cursor:first.nextCursor});assert.equal(next.items.length,3);assert.equal(next.nextCursor,null);assert.equal(new Set([...first.items,...next.items].map(i=>i.libraryEntryId)).size,23)
 await assert.rejects(f.service.candidates(f.actor,{...input,cursor:other.entries[0]!.entry.id}),{code:'teloa/version-conflict'});assert.deepEqual(await f.service.candidates(f.actor,input),first);assert.deepEqual(await f.current(),before)
})

test('恢复本身可以再次撤回，沿用包原始版本的历史不丢失，较早批次不能覆盖新代次',async()=>{
 const f=await fixture(),first=await f.change(),restored=await f.change({kind:'restore',requestId:first.requestId})
 assert.ok((await f.service.directory(f.actor,{loadId:f.load.id})).items.every(s=>s.current.libraryEntryId===null))
 await f.change({kind:'restore',requestId:restored.requestId});assert.ok((await f.service.directory(f.actor,{loadId:f.load.id})).items.every(s=>s.current.definition.version==='2.0.0'&&s.revision===3))
 await assert.rejects(f.service.preview(f.actor,{source:{kind:'restore',requestId:first.requestId}}),{code:'teloa/version-conflict'});assert.equal((await f.service.history(f.actor,{loadId:f.load.id})).items.length,3)
})

test('旧加载中被跳过的必需应用不能被当成没有依赖而启用或准备新任务',async()=>{
 const f=await fixture(),grants=await f.connect();await f.grant([applicationGrantRule(grants)])
 await pool.query("update teloa_industry_load_items set status='skipped' where load_id=$1 and kind='application'",[f.load.id])
 const db=await pool.connect();try{await db.query('begin');await assert.rejects(prepareRoleApplicationRules(db,f.owner,f.role.id,[applicationGrantRule(grants)],f.market),{code:'teloa/dependency-unavailable'})}finally{await db.query('rollback');db.release()}
 const role=(await f.roles.get(f.owner,f.role.id))!;await assert.rejects(new RoleLifecycleService(pool,identity).change(f.owner,{roleId:role.id,expectedVersion:role.version,action:'resume',reason:'核对旧依赖'}),{code:'teloa/dependency-unavailable'});assert.equal((await f.roles.get(f.owner,f.role.id))!.state,'paused')
})
