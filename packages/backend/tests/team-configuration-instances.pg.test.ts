import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {createServer} from 'node:http'
import {fileURLToPath} from 'node:url'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {WorkError,industryConnectorAdoptionChoices,mcpToolFullName,type TeamConfigurationRevision,type MarketPluginInstallPreview,type MarketPluginInstallObservation,type MarketPluginRegistrySource} from '@teloa/contract'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore,type MarketContent} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {PluginInstallationService} from '../src/market/plugin-installations.ts'
import {ApplicationAccessService} from '../src/work/application-access.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {RoleReadinessService} from '../src/work/role-readiness.ts'
import type {RoleIndustryConnectionReadiness} from '../src/work/role-industry-connection-readiness.ts'
import {PlanService} from '../src/work/plans.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {BusinessScopeService} from '../src/work/business-scopes.ts'
import {listMarketLibraryAdoptions} from '../src/work/market-configuration-adoptions.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {TaskService} from '../src/work/tasks.ts'
import {IndustryTaskService} from '../src/work/industry-tasks.ts'
import {IndustryPlanService} from '../src/work/industry-plans.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {IndustryDataSourceService,activeSourceIds} from '../src/work/industry-data-sources.ts'
import {IndustryDataSourceSource} from '../src/work/industry-data-source-source.ts'
import {BusinessDefinitionSourceReader} from '../src/work/business-definition-source.ts'
import {IndustryMcpConnectionService} from '../src/work/industry-mcp-connections.ts'
import {IndustryMcpConnectionSource} from '../src/work/industry-mcp-connection-source.ts'
import {IndustryExecutionToolService} from '../src/work/industry-execution-tools.ts'
import {IndustryExecutionToolSource} from '../src/work/industry-execution-tool-source.ts'
import {IndustryPluginService} from '../src/work/industry-plugins.ts'
import {IndustryPluginSource} from '../src/work/industry-plugin-source.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {IndustryWorkSource} from '../src/work/industry-work-source.ts'
import {IndustryPlanSource} from '../src/work/industry-plan-source.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'
import {TeamPackageRestorationPlanner} from '../src/work/team-configuration-package-restore.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {lockBusinessConfiguration} from '../src/work/business-configuration-lock.ts'
import {createTeamConfigurationHandler} from '../../harness-dsh/src/team-configuration.ts'
import {createTeamConfigurationApi} from '../../client/ui-workbench/src/client/team-configuration-api.ts'
import {createTeamConfigurationRestoreHandler} from '../../harness-dsh/src/team-configuration-restore.ts'
import {createTeamConfigurationRestoreApi} from '../../client/ui-workbench/src/client/team-configuration-restore-api.ts'
import {createIndustryLoadsHandler} from '../../harness-dsh/src/industry-loads.ts'
import {createMarketLibraryHandler} from '../../harness-dsh/src/market-library.ts'
import {createIndustryLoadApi} from '../../client/ui-workbench/src/client/industry-load-api.ts'
import {createMarketLibraryApi} from '../../client/ui-workbench/src/client/market-library-api.ts'
import {createMarketContentHandler} from '../../harness-dsh/src/market-content.ts'
import {createMarketContentApi} from '../../client/ui-workbench/src/client/market-content-api.ts'
import {createCompleteBusinessSource} from '../../client/ui-workbench/src/client/complete-business-source.ts'
import {buildCompleteBusinessPackage} from '../../client/ui-workbench/src/client/complete-business-package.ts'
import {createIndustryDataSourceReadiness} from '../../harness-dsh/src/industry-data-source-readiness.ts'
import {createIndustryMcpReadiness,employeeMcpToolRules,narrowEmployeeMcpToolRules} from '../../harness-dsh/src/industry-mcp-readiness.ts'
import {SecurityAlertHttpSource} from '../../harness-dsh/src/security-alert-source.ts'
import {SecurityActionHttpAdapter} from '../../harness-dsh/src/security-action-http-adapter.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},kinds=['data-source','mcp','execution-tool','plugin'] as const,sha=(text:string)=>createHash('sha256').update(text).digest('hex')
const definitions={
 'data-source':{format:'teloa.data-source/v1',sourceId:'security-alert-http',scopes:['SOC']},
 mcp:{format:'teloa.mcp-connection/v1',serverName:'logs',tools:['search']},
 'execution-tool':{format:'teloa.execution-tool/v1',adapterId:'security-action-http',tools:['security.endpoint.isolate']},
 plugin:{format:'teloa.plugin/v1',registry:'npm' as const,packageName:'example-plugin',version:'1.0.0'},
}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:8});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
function instances(revision:TeamConfigurationRevision){assert.equal(revision.snapshot.format,'teloa.team-configuration/v7');return revision.snapshot.packageInstances}
async function fixture(required=false){
 const owner=randomUUID(),market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),history=new TeamConfigurationRevisionService(pool),actor={ownerId:owner,scopeIds:['SOC']}
 const importPack=async(version='1.0.0',suffix='',id='instance-config',sourceId=definitions['data-source'].sourceId)=>{
  const namespace='example.'+id,resources=kinds.map(kind=>({id:kind,identity:{namespace,name:kind},kind,title:kind,version,required,source:{kind:'local',path:kind+'.json'}}))
  const manifest={format:'teloa.business-package/v5',identity:{namespace,name:id},purpose:'team',id,title:'实例配置',version,scope:'SOC',domain:'SOC',description:'组合验收'+suffix,resources,relations:[],entrypoints:[]}
  const files=[{path:'teloa.json',bytes:new TextEncoder().encode(JSON.stringify(manifest))},...kinds.map(kind=>({path:kind+'.json',bytes:new TextEncoder().encode(JSON.stringify({...definitions[kind],...kind==='data-source'?{sourceId,...suffix?{sourceNoun:suffix}:{}}:{}}))}))]
  return (await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'实例配置验收'},manifestPath:'teloa.json',files,references:[]})).content
 }
 const content=await importPack(),load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'new',spaceId:randomUUID(),name:'安全运营'}}),probe={calls:0,after:undefined as (()=>Promise<void>)|undefined}
 const data=new IndustryDataSourceService(pool,identity,loads,new IndustryDataSourceSource(market,loads),{ready:async()=>{probe.calls++;await probe.after?.();return {ready:true,probedAt:identity.now()}}}),mcp=new IndustryMcpConnectionService(pool,identity,loads,new IndustryMcpConnectionSource(market,loads),{ready:async()=>({ready:true,observedAt:identity.now()})}),tool=new IndustryExecutionToolService(pool,identity,loads,new IndustryExecutionToolSource(market,loads),{ready:async()=>({ready:true})})
 const preview:MarketPluginInstallPreview={schema:'teloa.market-plugin-install-preview/v1',source:{registry:'npm',packageName:'example-plugin',version:'1.0.0'},trust:{status:'verified',publisher:'Teloa Labs',integrity:'sha512-QWxhZGRpbjpjpbnRlZ3JpdHk='},bundleHash:sha('bundle'),permissionSummary:{permissions:[{id:'workspace.read',description:'读取工作空间',required:true}]}}
 const installation={id:randomUUID(),ownerId:owner,preview,state:'installed-pending-enable' as const,attempt:1,createdAt:identity.now(),updatedAt:identity.now()},plugin=new IndustryPluginService(pool,identity,loads,new IndustryPluginSource(market,loads),{find:async()=>null,preview:async()=>preview,install:async()=>installation,reconcile:async()=>({...installation,state:'installed-active'})})
 const services={'data-source':data,mcp,'execution-tool':tool,plugin},create=(kind:typeof kinds[number],selected=load)=>services[kind].instantiate(owner,{requestId:randomUUID(),loadId:selected.id,itemInstanceId:selected.items.find(item=>item.kind===kind)!.instanceId}),current=()=>history.current(actor,{scope:'SOC'})
 return {owner,actor,market,loads,history,load,content,importPack,probe,data,mcp,tool,plugin,services,create,current,preview,installation}
}

async function extensionVersions(){
 const owner=randomUUID(),market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),spaces=new BusinessSpaceService(pool,identity)
 await spaces.ensurePersonal(owner)
 const handler=createIndustryLoadsHandler(owner,async()=>loads)
 const api=createIndustryLoadApi(async(endpoint,input)=>{
  try{return await handler(endpoint,input)}catch(error){if(error instanceof WorkError)throw Object.assign(error,{rejected:true});throw error}
 })
 const importPack=async(scope:string,version:string,extensionVersion:string,required=false)=>{
  const id=scope.toLowerCase(),file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})
  const manifest={format:'teloa.business-package/v5',identity:{namespace:'example.teams',name:id},purpose:'team',id,title:scope,version,scope,domain:scope,description:'平台扩展版本验收',
   resources:[{id:'plugin',identity:{namespace:'example.runtime',name:'shared-extension'},kind:'plugin',title:'共享扩展',version:extensionVersion,required,source:{kind:'local',path:'plugin.json'}}],relations:[],entrypoints:[]}
  return (await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:scope},manifestPath:'teloa.json',files:[file('teloa.json',manifest),file('plugin.json',{...definitions.plugin,version:extensionVersion})],references:[]})).content
 }
 const load=async(content:MarketContent,requestId=randomUUID())=>{
  const space=await spaces.current(owner)
  return api.create({requestId,contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 }
 const upgrade=(current:Awaited<ReturnType<typeof load>>,content:MarketContent,choice:'candidate'|'skip'|'keep',requestId=randomUUID())=>api.upgrade({
  requestId,loadId:current.id,candidateContentId:content.id,expectedMappingHash:current.mappingHash,
  choices:{resources:{plugin:choice},roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'},
 })
 const preview=(source:MarketPluginRegistrySource):MarketPluginInstallPreview=>({schema:'teloa.market-plugin-install-preview/v1',source,trust:{status:'verified',publisher:'Teloa Labs',integrity:'sha512-QWxhZGRpbjpjpbnRlZ3JpdHk='},bundleHash:sha('extension-'+source.version),permissionSummary:{permissions:[]}})
 let effects=0
 const native=new PluginInstallationService(pool,identity,{preview:async source=>preview(source),install:async()=>{effects++;return {schema:'teloa.market-plugin-install-receipt/v1',outcome:'succeeded'}},
  observe:async source=>({schema:'teloa.market-plugin-install-observation/v1',status:'active',source,bundleHash:preview(source).bundleHash,permissionSummary:preview(source).permissionSummary}),enable:async()=>{throw Error('本用例不启用另一个版本')},
 })
 const install=(version:string,requestId=randomUUID())=>native.install(owner,{schema:'teloa.market-plugin-install-spec/v1',requestId,preview:preview({registry:'npm',packageName:definitions.plugin.packageName,version})})
 const plugins=new IndustryPluginService(pool,identity,loads,new IndustryPluginSource(market,loads),{find:async()=>null,preview:async(_owner,source)=>preview(source),install:(actor,spec)=>native.install(actor,spec),reconcile:(actor,id)=>native.reconcile(actor,{installationId:id})})
 const register=(pack:Awaited<ReturnType<typeof load>>)=>plugins.instantiate(owner,{requestId:randomUUID(),loadId:pack.id,itemInstanceId:pack.items.find(item=>item.kind==='plugin')!.instanceId})
 const prepare=async(instance:Awaited<ReturnType<typeof register>>)=>plugins.install(owner,{requestId:randomUUID(),instanceId:instance.id,expectedRevision:instance.revision,preview:await plugins.preview(owner,{instanceId:instance.id})})
 return {owner,market,loads,spaces,api,importPack,load,upgrade,install,register,prepare,effects:()=>effects}
}
const extensionConflict=(error:unknown)=>error instanceof WorkError&&error.code==='teloa/conflict'&&error.details?.reason==='plugin-version-conflict'

test('独立连接和扩展批量采用、换版及回退，核对员工授权、在途运行和宿主冲突',async()=>{
 const f=await extensionVersions(),scope='Audit',outside='Operations',firstVersion='1.0.0',nextVersion='2.0.0'
 const actor={ownerId:f.owner,scopeIds:[scope,outside]},space=await f.spaces.current(f.owner)
 for(const team of actor.scopeIds)await BusinessScopeService.ensure(pool,f.owner,{scope:team,title:team,kind:'domain',spaceId:space.id})
 const library=new MarketLibraryService(pool,f.market,identity,listMarketLibraryAdoptions),history=new TeamConfigurationRevisionService(pool)
 const handler=createMarketLibraryHandler(f.owner,async()=>library,async()=>f.loads),api=createMarketLibraryApi(handler)
 const initialTool=mcpToolFullName('logs','search'),nextTool=mcpToolFullName('logs_v2','search')
 const mcp=new IndustryMcpConnectionService(pool,identity,f.loads,new IndustryMcpConnectionSource(f.market,f.loads),
  createIndustryMcpReadiness(()=>[{name:initialTool},{name:nextTool}],identity.now))
 const install=async(version:string,serverName:string)=>{
  const entries=[['mcp',serverName==='logs'?definitions.mcp:{...definitions.mcp,serverName}],['plugin',{...definitions.plugin,version}]] as const
  const file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})
  const manifest={format:'teloa.business-package/v5',id:'audit-connections',identity:{namespace:'example',name:'audit-connections'},
   title:'审计连接',scope:'publisher',domain:'audit',description:'连接和平台扩展',version,relations:[],entrypoints:[],
   resources:entries.map(([kind])=>({id:kind,identity:{namespace:'example.audit',name:kind},kind,title:kind,version,required:true,source:{kind:'local',path:kind+'.json'}}))}
  const {content}=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'审计连接'},
   manifestPath:'teloa.json',files:[file('teloa.json',manifest),...entries.map(([kind,definition])=>file(kind+'.json',definition))],references:[]})
  const receipt=await api.install({contentId:content.id,contentHash:content.hash},['mcp','plugin'])
  return receipt.resources.map(({entry})=>entry.id)
 }
 const initial=await install(firstVersion,'logs'),next=await install(nextVersion,'logs_v2')
 assert.deepEqual((await f.loads.list(f.owner,{})).items,[])
 const prepare=(ids:string[])=>api.teamResourceAdoptions.preview(scope,ids)
 const commit=(ids:string[],previewHash:string)=>api.teamResourceAdoptions.prepare(scope,ids,previewHash)
 const current=()=>history.current(actor,{scope})
 const first=await commit(initial,(await prepare(initial)).previewHash)
 const itemFor=async(receipt:typeof first,kind:'mcp'|'plugin')=>{
  const items=await Promise.all(receipt.items.map(async item=>({item,load:await f.loads.get(f.owner,{loadId:item.loadId})})))
  return items.find(({load})=>load.standaloneResourceId===kind)!.item
 }
 const connect=async(receipt:typeof first)=>{
  const {loadId,itemInstanceId}=await itemFor(receipt,'mcp')
  const saved=await mcp.instantiate(f.owner,{requestId:randomUUID(),loadId,itemInstanceId})
  return mcp.connect(f.owner,{requestId:randomUUID(),instanceId:saved.id,expectedRevision:saved.revision},new AbortController().signal)
 }
 assert.deepEqual((await mcp.list(f.owner,{})).items,[]);assert.equal(f.effects(),0)
 const role=await new RoleService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{kind:'employee',name:'审计员',scopes:[scope],
  duty:'查日志',dataScope:'审计业务',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility}},{state:'paused'})
 const candidates=(db:Parameters<typeof mcp.activeToolRulesForRoleInTransaction>[0],selected=scope)=>employeeMcpToolRules(mcp,db,f.owner,role.id,selected,()=>[])
 const grants=new RoleToolGrantService(pool,identity.now,async(db,_owner,_role,rules)=>assert.deepEqual(rules,await candidates(db)))
 assert.equal((await grants.get(f.owner,{roleId:role.id})).grant,null)
 const connected=await connect(first),rule={name:initialTool,anyArguments:true,allowed:[]}
 const grant=await grants.change(f.owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules:[rule]})
 const {role:active}=await new RoleLifecycleService(pool,identity).change(f.owner,{roleId:role.id,expectedVersion:grant.roleVersion,action:'resume',reason:'工具授权已核对'})
 const task=await new TaskService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'核对日志',goal:'查询审计日志',scope},
  assignee:{roleId:role.id,expectedVersion:active.version}})
 const sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,sessionId,ownerId:f.owner,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,
  expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{
  narrow:async(rules,_knowledge,context)=>narrowEmployeeMcpToolRules(rules,await candidates(context.db,context.scope)),
  validate:async(rules,_knowledge,context)=>assert.deepEqual(rules,await candidates(context.db,context.scope)),recheck:async()=>{},
 }})
 const beforeRun=await prepare(next)
 const run=await runs.prepare(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,
  expectedRoleVersion:active.version,sessionId,expectedLinkVersion:1},async()=>[])
 assert.deepEqual(run.allowedTools,[initialTool])
 const before=await current()
 const activeWork=(error:unknown)=>error instanceof WorkError&&error.details?.reason==='market-connection-active-work'
 await assert.rejects(prepare(next),activeWork)
 await assert.rejects(handler('market-library/adopt-team-resources',{scope,entryIds:next,requestId:randomUUID(),previewHash:beforeRun.previewHash}),activeWork)
 assert.deepEqual(await current(),before)
 await runs.withdraw(f.owner,{runId:run.id})
 const other=await f.load(await f.importPack('Secondary',firstVersion,firstVersion))
 await assert.rejects(prepare(next),extensionConflict)
 assert.deepEqual(await current(),before)
 await f.loads.unload(f.owner,{requestId:randomUUID(),loadId:other.id,expectedMappingHash:other.mappingHash})
 const preview=await prepare(next)
 assert.ok(preview.items.every(item=>item.currentVersion===firstVersion&&item.connectionsToPrepare===1))
 const switched=await commit(next,preview.previewHash)
 assert.equal((await mcp.get(f.owner,{instanceId:connected.id})).state,'detached')
 const adopted=(await library.list(f.owner,{})).moduleAdoptions?.filter(item=>item.scope===scope).map(item=>[item.kind,item.version])
 assert.deepEqual(adopted?.sort(),[['mcp',nextVersion],['plugin',nextVersion]])
 const changed=await connect(switched)
 const db=await pool.connect()
 try{
  await db.query('begin')
  assert.deepEqual(await candidates(db,outside),[])
  const scoped=await candidates(db)
  assert.deepEqual(scoped.map(item=>item.name),[nextTool])
  assert.deepEqual(narrowEmployeeMcpToolRules(grant.rules,scoped),[])
  await db.query('commit')
 }finally{db.release()}
 const rolledBack=await commit(initial,(await prepare(initial)).previewHash)
 assert.equal((await mcp.get(f.owner,{instanceId:changed.id})).state,'detached')
 const restored=await itemFor(rolledBack,'mcp')
 assert.equal((await f.loads.get(f.owner,{loadId:restored.loadId})).items[0]?.status,'pending-adapter')
 assert.equal(f.effects(),0)
 await f.install(firstVersion)
 await assert.rejects(prepare(next),extensionConflict)
 assert.equal(f.effects(),1)
})

test('新包采用、升级和市场安装对同一原生扩展版本互斥，团队可共用相同版本或跳过可选扩展',async()=>{
 const f=await extensionVersions(),a=await f.load(await f.importPack('ExtA','1.0.0','1.0.0')),b=await f.load(await f.importPack('ExtB','1.0.0','1.0.0'))
 const candidate=await f.importPack('ExtA','2.0.0','2.0.0'),other=await f.importPack('ExtC','1.0.0','2.0.0')
 const space=await f.spaces.current(f.owner),loadRequest=randomUUID(),upgradeRequest=randomUUID(),installRequest=randomUUID()
 await assert.rejects(f.load(other,loadRequest),extensionConflict)
 await assert.rejects(f.upgrade(a,candidate,'candidate',upgradeRequest),extensionConflict)
 await assert.rejects(f.install('2.0.0',installRequest),extensionConflict)
 assert.deepEqual(await f.spaces.current(f.owner),space)
 assert.equal((await f.loads.get(f.owner,{loadId:a.id})).status,'active')
 assert.equal((await f.loads.get(f.owner,{loadId:b.id})).status,'active')
 assert.equal((await f.market.get({ownerId:f.owner,kind:'human'},{contentId:other.id})).hash,other.hash)
 for(const [table,request] of [['teloa_industry_load_requests',loadRequest],['teloa_industry_load_upgrade_requests',upgradeRequest],['teloa_plugin_install_requests',installRequest]]){
  assert.equal((await pool.query(`select 1 from ${table} where owner_id=$1 and request_id=$2`,[f.owner,request])).rowCount,0)
 }
 assert.equal(f.effects(),0)
 assert.equal(f.api.upgradePending(),undefined,'明确的服务端拒绝允许调整选择后重新提交')
 const first=await f.prepare(await f.register(a)),shared=await f.prepare(await f.register(b))
 assert.ok(first.installationId)
 assert.equal(first.installationId,shared.installationId)
 assert.equal(first.state,'active')
 assert.equal(shared.state,'active')
 assert.equal(f.effects(),1)
 const {successor:kept}=await f.upgrade(a,candidate,'keep')
 assert.equal(kept.items[0]?.carriedFrom,first.itemInstanceId)
 assert.equal(kept.items[0]?.status,'active')
 assert.equal(first.definition.version,'1.0.0')
 const {successor}=await f.upgrade(kept,await f.importPack('ExtA','3.0.0','2.1.0'),'skip')
 assert.equal(successor.items[0]?.status,'skipped')
 assert.equal(f.effects(),1)
 await f.loads.unload(f.owner,{requestId:randomUUID(),loadId:b.id,expectedMappingHash:b.mappingHash})
 await assert.rejects(f.load(other),error=>extensionConflict(error)&&error instanceof WorkError&&Array.isArray(error.details?.scopes)&&error.details.scopes.length===0)
})

test('保留尚未登记的扩展时，以所选固定发行检查宿主版本并执行后续安装',async()=>{
 const f=await extensionVersions(),initial=await f.importPack('ExtA','1.0.0','1.0.0'),candidate=await f.importPack('ExtA','2.0.0','2.0.0')
 const original=await f.load(initial),{successor}=await f.upgrade(original,candidate,'keep'),item=successor.items[0]!
 assert.equal(item.status,'pending-adapter');assert.equal(item.carriedFrom,undefined);assert.equal(item.version,'1.0.0')
 assert.deepEqual(item.definitionSource,{contentId:initial.id,contentHash:initial.hash})
 await assert.rejects(f.install('2.0.0'),extensionConflict)
 const registered=await f.register(successor)
 assert.equal(registered.definition.version,'1.0.0');assert.equal(f.effects(),0)
 assert.equal((await f.prepare(registered)).state,'active');assert.equal(f.effects(),1)
})

test('团队恢复旧扩展前核对其他团队的当前版本，解除冲突后同一目标可恢复',async()=>{
 const f=await extensionVersions(),scope='ExtA',actor={ownerId:f.owner,scopeIds:[scope]},history=new TeamConfigurationRevisionService(pool)
 const first=await f.load(await f.importPack(scope,'1.0.0','1.0.0')),target=(await history.current(actor,{scope})).revision!
 const {successor}=await f.upgrade(first,await f.importPack(scope,'2.0.0','2.0.0'),'candidate')
 const other=await f.load(await f.importPack('ExtB','1.0.0','2.0.0')),before=(await history.current(actor,{scope})).revision!
 const restore=new TeamConfigurationRestoreService(pool,identity,new RoleService(pool,identity),new RoleLifecycleService(pool,identity),{authorize:async()=>({assertCurrent(){}})},
  undefined,undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,f.market))
 const requestId=randomUUID(),preview=await restore.preview(actor,{scope,version:target.version})
 assert.deepEqual(preview.blockers,[])
 await assert.rejects(restore.confirm(actor,{scope,version:target.version,requestId,previewHash:preview.previewHash}),extensionConflict)
 assert.deepEqual((await history.current(actor,{scope})).revision,before)
 assert.equal((await f.loads.get(f.owner,{loadId:successor.id})).status,'active')
 assert.equal((await f.loads.get(f.owner,{loadId:other.id})).status,'active')
 assert.equal((await pool.query('select 1 from teloa_team_configuration_restores where owner_id=$1 and request_id=$2',[f.owner,requestId])).rowCount,0)
 await f.loads.unload(f.owner,{requestId:randomUUID(),loadId:other.id,expectedMappingHash:other.mappingHash})
 const fresh=await restore.preview(actor,{scope,version:target.version})
 await restore.confirm(actor,{scope,version:target.version,requestId,previewHash:fresh.previewHash})
 const current=(await history.current(actor,{scope})).revision!
 assert.equal(current.snapshot.packages[0]?.contentId,first.contentId)
 assert.equal((await f.loads.get(f.owner,{loadId:successor.id})).status,'superseded')
})

test('首次团队采用与不同版本的独立市场安装并发时只允许一方生效',async()=>{
 const f=await extensionVersions(),candidate=await f.importPack('ExtA','1.0.0','1.0.0')
 const [load,install]=await Promise.allSettled([f.load(candidate),f.install('2.0.0')])
 assert.notEqual(load.status,install.status)
 const denied=load.status==='rejected'?load:install
 assert.ok(denied.status==='rejected'&&extensionConflict(denied.reason))
 const active=(await f.loads.list(f.owner,{})).items.filter(load=>load.status==='active')
 assert.equal(active.length,load.status==='fulfilled'?1:0)
 assert.equal(f.effects(),install.status==='fulfilled'?1:0)
})

test('v5 员工直接启用逐项核对实际资源、运行状态和 MCP 工具授权，可选资源缺失不阻止其余工作',async t=>{
 const owner=randomUUID(),scope='SOC',market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),roles=new RoleService(pool,identity),space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 const file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})
 const item=(id:string,kind:string,required=true)=>({id,identity:{namespace:'example.readiness',name:id},kind,title:id,version:'1.0.0',required,source:{kind:'local',path:id+'.json'}})
 const members=[...kinds.map(kind=>item('employee-'+kind,'role')),item('optional-employee','role')],resources=[...kinds.map(kind=>item(kind,kind)),item('optional-connection','mcp',false),...members]
 const relations=members.map((member,index)=>({kind:'role-connection',from:member.id,to:kinds[index]??'optional-connection'}))
 const manifest={format:'teloa.business-package/v5',purpose:'team',id:'readiness-team',identity:{namespace:'example.teams',name:'readiness-team'},title:'启用核验',version:'1.0.0',domain:scope,scope,description:'核对必需连接和扩展',resources,relations,entrypoints:[]}
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'启用核验'},manifestPath:'teloa.json',files:[file('teloa.json',manifest),...kinds.map(kind=>file(kind+'.json',definitions[kind])),file('optional-connection.json',{...definitions.mcp,serverName:'optional'}),...members.map(member=>file(member.source.path,{format:'teloa.role/v1',kind:'employee',name:member.id,duty:'核对获准资源',dataScope:'业务范围',executionScope:'明确操作'}))],references:[]})
 const load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}}),itemId=(id:string)=>load.items.find(row=>row.localId===id)!.instanceId
 const employees=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>assert.fail('无资料依赖')},roles)
 const createRole=async(id:string)=>(await employees.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:itemId(id)})).role!
 const capabilityPath='/v1/security-actions/capabilities',calls:string[]=[],online={data:true,tool:true},server=createServer((req,res)=>{
  const url=new URL(req.url!,'http://127.0.0.1'),isData=url.pathname==='/alerts'
  calls.push(req.method+' '+url.pathname)
  if(req.method!=='GET'||req.headers.authorization!=='Bearer readiness-token'||(isData?url.searchParams.get('scope')!==scope||url.searchParams.get('limit')!=='1':url.pathname!==capabilityPath)||!(isData?online.data:online.tool)){res.writeHead(503).end();return}
  res.setHeader('content-type','application/json');res.end(JSON.stringify(isData?{items:[]}:{schema:'teloa.security-action-capabilities/v1',idempotency:{key:'operationId',persistence:'durable',sameRequest:'same-operation',differentRequest:'conflict'}}))
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{server.closeAllConnections();return new Promise<void>((resolve,reject)=>server.close(error=>error?reject(error):resolve()))})
 const baseUrl='http://127.0.0.1:'+(server.address() as {port:number}).port,directory=await mkdtemp(join(tmpdir(),'teloa-role-readiness-')),config=join(directory,'data.json')
 t.after(()=>rm(directory,{recursive:true,force:true}));await writeFile(config,JSON.stringify({url:baseUrl+'/alerts',bearerToken:'readiness-token'}),{mode:0o600})
 const data=new IndustryDataSourceService(pool,identity,loads,new IndustryDataSourceSource(market,loads),createIndustryDataSourceReadiness([new SecurityAlertHttpSource(config)],identity.now))
 const adapter=new SecurityActionHttpAdapter({baseUrl,token:'readiness-token'}),tool=new IndustryExecutionToolService(pool,identity,loads,new IndustryExecutionToolSource(market,loads),{ready:async(name,signal)=>{assert.equal(name,adapter.tool);return adapter.ready(signal)}})
 const name=mcpToolFullName('logs','search');let exposed=[{name}]
 const mcp=new IndustryMcpConnectionService(pool,identity,loads,new IndustryMcpConnectionSource(market,loads),createIndustryMcpReadiness(()=>exposed,identity.now))
 const preview:MarketPluginInstallPreview={schema:'teloa.market-plugin-install-preview/v1',source:{registry:'npm',packageName:'example-plugin',version:'1.0.0'},trust:{status:'verified',publisher:'Teloa Labs',integrity:'sha512-QWxhZGRpbjpjpbnRlZ3JpdHk='},bundleHash:sha('fixed-bundle'),permissionSummary:{permissions:[{id:'workspace.read',description:'读取工作空间',required:true}]}}
 let pluginState:'active'|'pending-enable'|'restart-required'='pending-enable'
 const observe=async():Promise<MarketPluginInstallObservation>=>({schema:'teloa.market-plugin-install-observation/v1',status:pluginState,source:preview.source,bundleHash:preview.bundleHash,permissionSummary:preview.permissionSummary})
 const nativePlugins=new PluginInstallationService(pool,identity,{preview:async()=>preview,install:async()=>({schema:'teloa.market-plugin-install-receipt/v1',outcome:'succeeded'}),observe,enable:async()=>{pluginState='active'}})
 const plugin=new IndustryPluginService(pool,identity,loads,new IndustryPluginSource(market,loads),{find:async()=>null,preview:async()=>preview,install:(actor,input)=>nativePlugins.install(actor,input),reconcile:(actor,installationId)=>nativePlugins.reconcile(actor,{installationId}),observeActive:observe})
 const connections={'data-source':data,mcp,'execution-tool':tool,plugin},verify:RoleIndustryConnectionReadiness=(db,actor,kind,id,scopeId,role,signal)=>kind==='mcp'?mcp.readinessInTransaction(db,actor,id,scopeId,role.id,signal):connections[kind].readinessInTransaction(db,actor,id,scopeId,signal)
 const plans=new PlanService(pool,identity,market),lifecycle=new RoleLifecycleService(pool,identity,{plans},undefined,undefined,undefined,undefined,undefined,verify),readiness=new RoleReadinessService(pool,identity,{connections:verify})
 const resume=(role:Awaited<ReturnType<typeof createRole>>)=>lifecycle.change(owner,{roleId:role.id,expectedVersion:role.version,action:'resume',reason:'核对后启用'})
 const blocked=async(role:Awaited<ReturnType<typeof createRole>>,resource:string,reason:string)=>{
  await assert.rejects(resume(role),{code:'teloa/dependency-unavailable',details:{reason:'role-industry-connection-'+reason,roleId:role.id,loadId:load.id,itemInstanceId:itemId(resource),kind:resource,title:resource}})
  assert.deepEqual(await roles.get(owner,role.id),role)
  assert.equal((await pool.query('select 1 from teloa_role_transitions where role_id=$1',[role.id])).rowCount,0)
  assert.equal((await pool.query('select 1 from teloa_plans where owner_id=$1 and role_id=$2',[owner,role.id])).rowCount,0)
 }
 const makeInstance=async(kind:typeof kinds[number])=>({requestId:randomUUID(),instanceId:(await connections[kind].instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:itemId(kind)})).id,expectedRevision:1})
 const optional=await createRole('optional-employee');assert.equal((await resume(optional)).role.state,'active');assert.deepEqual(calls,[])
 const analyst=await createRole('employee-data-source');await blocked(analyst,'data-source','configuration')
 const history=new TeamConfigurationRevisionService(pool),actor={ownerId:owner,scopeIds:[scope]},dataAuthorization=await makeInstance('data-source')
 const registered=(await history.current(actor,{scope})).revision!
 const boundData=await data.authorize(owner,dataAuthorization,AbortSignal.timeout(5000));online.data=false
 await blocked(analyst,'data-source','unavailable');online.data=true;assert.equal((await resume(analyst)).role.state,'active')
 const operator=await createRole('employee-execution-tool');await blocked(operator,'execution-tool','configuration')
 const boundTool=await tool.authorize(owner,await makeInstance('execution-tool'),AbortSignal.timeout(5000));online.tool=false
 await blocked(operator,'execution-tool','unavailable');online.tool=true;assert.equal((await resume(operator)).role.state,'active')
 const engineer=await createRole('employee-plugin');await blocked(engineer,'plugin','configuration')
 const installed=await plugin.install(owner,{...await makeInstance('plugin'),preview});assert.equal(installed.state,'pending-enable')
 await blocked(engineer,'plugin','configuration');await plugin.enable(owner,{instanceId:installed.id,preview});pluginState='restart-required'
 await blocked(engineer,'plugin','unavailable');pluginState='active';assert.equal((await resume(engineer)).role.state,'active')
 const reader=await createRole('employee-mcp');await blocked(reader,'mcp','configuration')
 await mcp.connect(owner,await makeInstance('mcp'),AbortSignal.timeout(5000));await blocked(reader,'mcp','permission')
 const grants=new RoleToolGrantService(pool,identity.now,async(db,actor,role,rules)=>assert.deepEqual(rules,await mcp.activeToolRulesForRoleInTransaction(db,actor,role.id)))
 await grants.change(owner,{roleId:reader.id,expectedRoleVersion:reader.version,action:'save',rules:[{name,anyArguments:true,allowed:[]}]})
 const granted=(await roles.get(owner,reader.id))!;exposed=[];await blocked(granted,'mcp','unavailable');exposed=[{name}]
 const db=await pool.connect();try{await db.query('begin');assert.deepEqual(await readiness.checkInTransaction(db,owner,granted.id,granted.version),granted);await db.query('commit')}catch(error){await db.query('rollback');throw error}finally{db.release()}
 assert.equal((await resume(granted)).role.state,'active')
 assert.deepEqual(calls,['GET /alerts','GET /alerts','GET /alerts',...Array(3).fill('GET '+capabilityPath)])

 const activeAnalyst=(await roles.get(owner,analyst.id))!,paused=(await lifecycle.change(owner,{roleId:analyst.id,expectedVersion:activeAnalyst.version,action:'pause',reason:'核对历史配置'})).role
 const planner=new TeamPackageRestorationPlanner(loads,market),restore=new TeamConfigurationRestoreService(pool,identity,roles,lifecycle,{authorize:async()=>({assertCurrent(){}})},undefined,undefined,undefined,undefined,undefined,undefined,planner)
 const selection=[`package-instances:${load.id}:${itemId('data-source')}`],request={scope,version:registered.version,selection}
 const review=await restore.preview(actor,request)
 assert.deepEqual(review.blockers,[]);assert.deepEqual(review.packageLayout?.instanceAdoptions?.detachInstanceIds,[boundData.id]);assert.deepEqual(review.packageLayout?.instanceAdoptions?.needsPreparation,[boundData.id])
 const prior=(await history.current(actor,{scope})).revision!,beforeRestore=calls.length
 const confirmed=await restore.confirm(actor,{...request,requestId:randomUUID(),previewHash:review.previewHash})
 assert.equal(confirmed.result.change.kind,'configuration-restore-selection');assert.equal(calls.length,beforeRestore)
 const adopted=await loads.get(owner,{loadId:confirmed.packageLayout!.plan.restored[0]!.loadId}),adoptedItem=adopted.items.find(item=>item.kind==='data-source')!
 assert.equal(adoptedItem.carriedFrom,undefined);assert.equal(adoptedItem.status,'pending-adapter')
 assert.deepEqual(await roles.get(owner,analyst.id),paused)
 assert.deepEqual(instances(confirmed.result).map(row=>row.instanceId).sort(),instances(prior).filter(row=>row.kind!=='data-source').map(row=>row.instanceId).sort())
 const detached=await data.get(owner,{instanceId:boundData.id});assert.equal(detached.state,'detached');assert.deepEqual(detached.binding,boundData.binding)
 await assert.rejects(resume(paused),{code:'teloa/dependency-unavailable',details:{reason:'role-industry-connection-configuration',roleId:analyst.id,loadId:adopted.id,itemInstanceId:adoptedItem.instanceId,kind:'data-source',title:'data-source'}})
 assert.equal(calls.length,beforeRestore)
 const newData=await data.instantiate(owner,{requestId:randomUUID(),loadId:adopted.id,itemInstanceId:adoptedItem.instanceId})
 assert.equal(newData.state,'needs_authorization');assert.notEqual(newData.id,boundData.id)
 await data.authorize(owner,{requestId:randomUUID(),instanceId:newData.id,expectedRevision:newData.revision},AbortSignal.timeout(5000))
 assert.equal((await resume(paused)).role.state,'active');assert.deepEqual(calls.slice(beforeRestore),['GET /alerts','GET /alerts'])
 assert.deepEqual(await restore.confirm(actor,confirmed.request),confirmed)
 assert.equal((await data.get(owner,{instanceId:newData.id})).state,'active')

 const secondScope='AppSec',secondId='appsec-execution',secondVersion='2.0.0',toolDefinition=item('execution-tool','execution-tool')
 const {content:secondRelease}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:secondScope},manifestPath:'teloa.json',files:[
  file('teloa.json',{...manifest,id:secondId,identity:{namespace:'example.teams',name:secondId},scope:secondScope,domain:secondScope,version:secondVersion,relations:[],
   resources:[{...toolDefinition,version:secondVersion}]}),
  file('execution-tool.json',definitions['execution-tool']),
 ]})
 const currentSpace=await new BusinessSpaceService(pool,identity).current(owner)
 const secondLoad=await loads.create(owner,{requestId:randomUUID(),contentId:secondRelease.id,contentHash:secondRelease.hash,target:{kind:'existing',spaceId:currentSpace.id,expectedVersion:currentSpace.version}})
 const secondItem=secondLoad.items[0]!,secondTool=await tool.instantiate(owner,{requestId:randomUUID(),loadId:secondLoad.id,itemInstanceId:secondItem.instanceId})
 const secondBinding=await tool.authorize(owner,{requestId:randomUUID(),instanceId:secondTool.id,expectedRevision:secondTool.revision},AbortSignal.timeout(5000))
 assert.equal(boundTool.itemVersion,'1.0.0')
 assert.equal(secondBinding.itemVersion,secondVersion)
 assert.notEqual(boundTool.binding!.definitionHash,secondBinding.binding!.definitionHash)
 const bindingDb=await pool.connect()
 try{
  await bindingDb.query('begin')
  const toolName='security.endpoint.isolate'
  assert.deepEqual(await tool.activeBindingForItemInTransaction(bindingDb,owner,{loadId:secondLoad.id,itemInstanceId:secondItem.instanceId,tool:toolName}),secondBinding.binding)
  assert.equal(await tool.activeBindingForItemInTransaction(bindingDb,owner,{loadId:secondLoad.id,itemInstanceId:boundTool.itemInstanceId,tool:toolName}),null)
  assert.equal(await tool.readinessInTransaction(bindingDb,owner,boundTool.itemInstanceId,secondScope,AbortSignal.timeout(5000)),'configuration')
  assert.equal(await tool.readinessInTransaction(bindingDb,owner,secondItem.instanceId,secondScope,AbortSignal.timeout(5000)),'ready')
  await bindingDb.query('commit')
 }finally{bindingDb.release()}
})

test('归档后清除四类已解除的实例及其配置历史，保留原市场包',async()=>{
 const f=await fixture(),{owner,actor,loads,load,market,content}=f,scope=load.scope,signal=new AbortController().signal
 const created=await Promise.all(kinds.map(kind=>f.create(kind))),input=(index:number)=>({requestId:randomUUID(),instanceId:created[index]!.id,expectedRevision:1})
 await f.data.authorize(owner,input(0),signal)
 await f.mcp.connect(owner,input(1),signal)
 await f.tool.authorize(owner,input(2),signal)
 await f.plugin.install(owner,{...input(3),preview:f.preview})
 const archiveRequestId=randomUUID()
 await loads.unload(owner,{requestId:archiveRequestId,loadId:load.id,expectedMappingHash:load.mappingHash})
 const {TeamPurgeImpactService}=await import('../src/work/team-purge-impact.ts'),{TeamPurgeService}=await import('../src/work/team-purge.ts')
 const impacts=new TeamPurgeImpactService(pool,async({references})=>{
  assert.deepEqual(references,[])
  return {state:'observed',direct:0,descendants:0,shared:0,unresolved:0,stored:0,attached:0,missing:0,unsupported:0,bytes:0,unknownBytes:0,independentForks:0,evidenceHash:'a'.repeat(64)}
 })
 const purge=new TeamPurgeService(pool,identity,impacts,{prepare:async()=>({evidenceHash:'b'.repeat(64),blockedBy:[],sessions:[]}),purge:async()=>assert.fail('无原生会话')})
 const {impactHash}=await impacts.inspect(actor,{scope})
 assert.equal((await purge.execute(actor,{scope,requestId:randomUUID(),archiveRequestId,impactHash},{assertCurrent(){}},signal)).state,'completed')
 for(const [i,table] of ['teloa_industry_data_source_instances','teloa_industry_mcp_instances','teloa_industry_execution_tool_instances','teloa_industry_plugin_instances'].entries())
  assert.equal((await pool.query('select 1 from '+table+' where id=$1',[created[i]!.id])).rowCount,0,table)
 assert.equal((await market.get({ownerId:owner,kind:'human'},{contentId:content.id})).hash,content.hash)
})

test('四类实例登记和实际采用均在团队修订中，运行状态和探测时间不进入可恢复配置',async()=>{
 const f=await fixture(),initial=await f.current();assert.deepEqual(instances(initial.revision!),[])
 const created=await Promise.all(kinds.map(kind=>f.create(kind))),registered=await f.current();assert.equal(registered.revision!.version,initial.revision!.version+4);assert.equal(instances(registered.revision!).length,4)
 const input=(kind:typeof kinds[number])=>({requestId:randomUUID(),instanceId:created[kinds.indexOf(kind)]!.id,expectedRevision:1})
 const dataInput=input('data-source'),data=await f.data.authorize(f.owner,dataInput,new AbortController().signal)
 await f.mcp.connect(f.owner,input('mcp'),new AbortController().signal);await f.tool.authorize(f.owner,input('execution-tool'),new AbortController().signal);const plugin=await f.plugin.install(f.owner,{...input('plugin'),preview:f.preview})
 const adopted=await f.current();assert.equal(adopted.revision!.version,registered.revision!.version+4);assert.equal(adopted.matchesCurrent,true)
 const selected=instances(adopted.revision!),source=selected.find(row=>row.kind==='data-source')!;assert.equal(source.kind,'data-source');if(source.kind==='data-source'){assert.equal(source.binding!.sourceId,data.binding!.sourceId);assert.equal(source.binding!.definitionHash,data.binding!.definitionHash)}
 const extension=selected.find(row=>row.kind==='plugin')!;assert.equal(extension.installationId,f.installation.id)
 const encoded=JSON.stringify(selected);for(const excluded of ['probedAt','observedAt','state','revision','credentials','permissions'])assert.ok(!encoded.includes('"'+excluded+'"'))
 await f.data.authorize(f.owner,dataInput,new AbortController().signal);assert.equal(f.probe.calls,1)
 await f.plugin.reconcile(f.owner,{instanceId:plugin.id});assert.deepEqual(await f.current(),adopted,'扩展启用投影不改变已采用配置')
 const api=createTeamConfigurationApi(createTeamConfigurationHandler(f.owner,async()=>f.actor.scopeIds,async()=>f.history),f.owner);assert.equal((await api.history('SOC')).items[0]!.packageInstances,4);assert.deepEqual(await api.get('SOC',adopted.revision!.version),adopted.revision)
 await pool.query('delete from teloa_industry_data_source_create_requests where instance_id=$1',[data.id]);await pool.query('delete from teloa_industry_data_source_authorize_requests where instance_id=$1',[data.id])
 await assert.rejects(pool.query('delete from teloa_industry_data_source_instances where id=$1',[data.id]),{code:'23503',constraint:'teloa_team_configuration_data_source_refs_instance'})
 await assert.rejects(pool.query('delete from teloa_team_configuration_data_source_refs where owner_id=$1',[f.owner]),/immutable/)
})
test('新组合同时保留员工应用层与包内实例层，各自变更不会丢失另一层的历史引用',async()=>{
 const f=await fixture(),created=await f.create('data-source'),pack=applicationPackage({skill:false}),definition={...pack.definition,authentication:{kind:'none'}}
 pack.files.find(file=>file.path==='app.json')!.bytes=new TextEncoder().encode(JSON.stringify(definition))
 const {content}=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'应用组合验收'},manifestPath:'teloa.json',files:pack.files,references:[]}),library=new MarketLibraryService(pool,f.market,identity)
 const entry=(await library.install(f.owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const app=new ApplicationAccessService(pool,f.market,{put:async()=>{throw Error('不应写密钥')},read:async()=>{throw Error('不应读密钥')}},identity),connection=await app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'无需认证的公开日志',environment:'测试',baseUrl:'https://logs.example.com',network:'public',state:'active'})
 const role=await new RoleService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{name:'公开日志核对',kind:'employee',scopes:['SOC'],duty:'核对',dataScope:'明确资料',executionScope:'明确操作',skills:[],knowledge:[],responsibility:testRoleResponsibility}},{state:'paused'})
 await app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:connection.id,credentialId:null,state:'active'})
 const selected=await f.current();assert.equal(instances(selected.revision!)[0]!.instanceId,created.id)
 await f.data.authorize(f.owner,{requestId:randomUUID(),instanceId:created.id,expectedRevision:1},new AbortController().signal)
 const current=await f.current();assert.equal(current.matchesCurrent,true);assert.equal(current.revision!.version,selected.revision!.version+1)
 const snapshot=current.revision!.snapshot;if(snapshot.format!=='teloa.team-configuration/v7')throw Error('missing combined configuration')
 assert.equal(snapshot.applications.connections[0]!.id,connection.id);assert.equal(snapshot.applications.employees[0]!.roleId,role.id)
 assert.deepEqual((await pool.query('select connection_id from teloa_team_configuration_connection_refs where owner_id=$1 and scope=$2 and version=$3',[f.owner,'SOC',current.revision!.version])).rows,[{connection_id:connection.id}])
 assert.deepEqual((await pool.query('select instance_id from teloa_team_configuration_data_source_refs where owner_id=$1 and scope=$2 and version=$3',[f.owner,'SOC',current.revision!.version])).rows,[{instance_id:created.id}])
 assert.deepEqual(await f.history.get(f.actor,{scope:'SOC',version:selected.revision!.version}),selected.revision)
})
test('实例采用记账失败或提交前失去管理权时，绑定、回执和历史一起回滚',async()=>{
 const f=await fixture(),created=await f.create('data-source'),before=await f.current(),input={requestId:randomUUID(),instanceId:created.id,expectedRevision:1}
 await pool.query(`create function reject_instance_revision() returns trigger language plpgsql as $$ begin if new.owner_id='${f.owner}' and new.change->>'kind'='package-instance-adoption' then raise exception 'injected instance revision failure'; end if;return new;end $$;create trigger reject_instance_revision before insert on teloa_team_configuration_revisions for each row execute function reject_instance_revision()`)
 try{await assert.rejects(f.data.authorize(f.owner,input,new AbortController().signal),/injected instance revision failure/)}finally{await pool.query('drop trigger reject_instance_revision on teloa_team_configuration_revisions;drop function reject_instance_revision()')}
 assert.deepEqual(await f.current(),before);assert.deepEqual(await f.data.get(f.owner,{instanceId:created.id}),created);assert.equal((await pool.query('select count(*)::int n from teloa_industry_data_source_authorize_requests where owner_id=$1',[f.owner])).rows[0].n,0)
 let valid=true;f.probe.after=async()=>{valid=false}
 await assert.rejects(f.data.authorize(f.owner,input,new AbortController().signal,{scope:'SOC',assertCurrent:async()=>{if(!valid)throw Error('management revoked')}}),/management revoked/)
 assert.deepEqual(await f.current(),before);f.probe.after=undefined
 await f.data.authorize(f.owner,input,new AbortController().signal);assert.equal((await f.current()).revision!.version,before.revision!.version+1)
})
test('真实实例及历史写入后失去业务权限，最终提交复核同时撤回全部本地变化',async()=>{
 const f=await fixture(),created=await f.create('data-source'),before=await f.current(),input={requestId:randomUUID(),instanceId:created.id,expectedRevision:1};let valid=true,reached=false
 const servicePool=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const client=await target.connect();return new Proxy(client,{get(db,property){if(property==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(db.query,db,args);if(String(args[0]).startsWith('insert into teloa_team_configuration_revisions')){reached=true;valid=false}return result};const value=Reflect.get(db,property);return typeof value==='function'?value.bind(db):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 const service=new IndustryDataSourceService(servicePool,identity,f.loads,new IndustryDataSourceSource(f.market,f.loads),{ready:async()=>({ready:true,probedAt:identity.now()})}),management={scope:'SOC',assertCurrent:async()=>{if(!valid)throw Error('management revoked at commit')}}
 await assert.rejects(service.authorize(f.owner,input,new AbortController().signal,management),/management revoked at commit/);assert.equal(reached,true)
 assert.deepEqual(await f.current(),before);assert.deepEqual(await f.data.get(f.owner,{instanceId:created.id}),created);assert.equal((await pool.query('select count(*)::int n from teloa_industry_data_source_authorize_requests where owner_id=$1',[f.owner])).rows[0].n,0)
 await f.data.authorize(f.owner,input,new AbortController().signal);assert.equal((await f.current()).revision!.version,before.revision!.version+1)
})
test('当前实例固定来源损坏不能形成新配置；旧历史及其他本人的组合继续可读',async()=>{
 const f=await fixture(),created=await f.create('data-source');await f.data.authorize(f.owner,{requestId:randomUUID(),instanceId:created.id,expectedRevision:1},new AbortController().signal)
 const before=(await f.current()).revision!,other=await fixture(),otherBefore=await other.current()
 await pool.query('update teloa_industry_data_source_instances set content_hash=$2 where id=$1',[created.id,'0'.repeat(64)])
 await assert.rejects(f.current(),{code:'teloa/storage-corrupt'});assert.deepEqual(await other.current(),otherBefore);assert.deepEqual(await f.history.get(f.actor,{scope:'SOC',version:before.version}),before)
 await pool.query('update teloa_industry_data_source_instances set content_hash=$2,binding=binding||$3::jsonb where id=$1',[created.id,f.content.hash,JSON.stringify({observedAt:identity.now()})])
 await assert.rejects(f.current(),{code:'teloa/storage-corrupt'},'其他类型的探测字段不得被静默剥除后当作有效配置')
 await pool.query("update teloa_industry_data_source_instances set binding=binding-'observedAt' where id=$1",[created.id]);assert.deepEqual((await f.current()).revision,before)
})
test('升级保留实际旧实例，候选采用和卸载分别记真实组合，原历史仍可读取',async()=>{
 const f=await fixture(),created=await f.create('data-source');await f.data.authorize(f.owner,{requestId:randomUUID(),instanceId:created.id,expectedRevision:1},new AbortController().signal)
 const before=(await f.current()).revision!,candidate=await f.importPack('2.0.0','日志'),choices={resources:{'data-source':'keep',mcp:'candidate','execution-tool':'candidate',plugin:'candidate'},relations:'candidate',entrypoints:'candidate',positioning:'candidate',roles:{}}
 const target={loadId:f.load.id,candidateContentId:candidate.id,expectedMappingHash:f.load.mappingHash}
 const preview=await f.loads.previewUpgrade(f.owner,target)
 assert.ok(kinds.every(kind=>preview.resources.find(row=>row.id===kind)?.change==='package-only'))
 const request={...target,requestId:randomUUID(),comparisonDigest:preview.digest,choices},upgraded=await f.loads.upgrade(f.owner,request),current=await f.current(),kept=instances(current.revision!)[0]!
 assert.equal(kept.instanceId,created.id);assert.equal(kept.source.loadId,f.load.id);assert.equal(kept.source.contentHash,f.content.hash);assert.equal(kept.loadId,upgraded.successor.id);assert.equal(current.matchesCurrent,true)
 const following=await f.importPack('3.0.0','日志'),next=await f.loads.previewUpgrade(f.owner,{
  loadId:upgraded.successor.id,candidateContentId:following.id,expectedMappingHash:upgraded.successor.mappingHash,
 })
 assert.deepEqual(next.resources.find(row=>row.id==='data-source'),{
  id:'data-source',title:preview.resources.find(row=>row.id==='data-source')!.title,baseline:'2.0.0',current:'1.0.0',candidate:'3.0.0',change:'conflict',
 })
 await f.loads.upgrade(f.owner,request);assert.deepEqual(await f.current(),current)
 await f.loads.unload(f.owner,{requestId:randomUUID(),loadId:upgraded.successor.id,expectedMappingHash:upgraded.successor.mappingHash});assert.deepEqual(instances((await f.current()).revision!),[])
 assert.deepEqual(await f.history.get(f.actor,{scope:'SOC',version:before.version}),before);assert.deepEqual(await f.history.get(f.actor,{scope:'SOC',version:current.revision!.version}),current.revision)
})
test('整包跨版本恢复四类固定实例，沿用仍有效的实例，已解除的授权保持待准备，回执可恢复',async()=>{
 const f=await fixture(),scope='SOC',signal=new AbortController().signal
 const attach=async(selected:typeof f.load,kind:typeof kinds[number],activatePlugin=true)=>{
  const saved=await f.create(kind,selected),input={requestId:randomUUID(),instanceId:saved.id,expectedRevision:saved.revision}
  if(kind==='data-source')return {kind,instance:await f.data.authorize(f.owner,input,signal)}
  if(kind==='mcp')return {kind,instance:await f.mcp.connect(f.owner,input,signal)}
  if(kind==='execution-tool')return {kind,instance:await f.tool.authorize(f.owner,input,signal)}
  const installed=await f.plugin.install(f.owner,{...input,preview:f.preview})
  return {kind,instance:activatePlugin?await f.plugin.reconcile(f.owner,{instanceId:saved.id}):installed}
 }
 const fixedElsewhere=await f.importPack('1.0.0','','second-instance-config'),space=f.load.space
 const unrelated=await f.loads.create(f.owner,{requestId:randomUUID(),contentId:fixedElsewhere.id,contentHash:fixedElsewhere.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const {instance:retained}=await attach(unrelated,'data-source'),empty=(await f.current()).revision!
 for(const kind of kinds)await f.create(kind)
 const registered=(await f.current()).revision!
 const original=[]
 for(const kind of kinds)original.push(await attach(f.load,kind,false))
 const target=(await f.current()).revision!,candidate=await f.importPack('2.0.0','新版','instance-config','new-security-alerts')
 const choices={resources:{'data-source':'candidate',mcp:'candidate','execution-tool':'keep',plugin:'candidate'},relations:'keep',entrypoints:'keep',positioning:'candidate',roles:{}}
 const {successor}=await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:f.load.id,candidateContentId:candidate.id,expectedMappingHash:f.load.mappingHash,choices})
 const next=[]
 for(const kind of ['data-source','mcp','plugin'] as const)next.push(await attach(successor,kind))
 const before=(await f.current()).revision!,probes=f.probe.calls,seal={assertCurrent:()=>{}}
 const service=new TeamConfigurationRestoreService(pool,identity,new RoleService(pool,identity),new RoleLifecycleService(pool,identity),{authorize:async()=>seal},
  undefined,undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,f.market))
 const handler=createTeamConfigurationRestoreHandler(f.owner,async()=>[scope],async()=>service)
 let pending:string|null=null,drop=true
 const journal={read:()=>pending,write:(value:string)=>{pending=value},clear:()=>{pending=null}}
 const client=()=>createTeamConfigurationRestoreApi(async(endpoint,input)=>{
  const result=await handler(endpoint,input,seal)
  if(endpoint.endsWith('/confirm')&&drop){drop=false;throw Error('提交后断线')}
  return result
 },f.owner,journal)
 let api=client()
 const registeredPreview=await api.preview(scope,registered.version)
 assert.deepEqual(registeredPreview.blockers,[])
 assert.deepEqual(registeredPreview.packageLayout?.instanceAdoptions?.needsPreparation,original.map(row=>row.instance.id).sort())
 const preview=await api.preview(scope,target.version)
 assert.deepEqual(preview.blockers,[])
 assert.deepEqual(preview.packageLayout!.instanceAdoptions!.detachInstanceIds,next.map(row=>row.instance.id).sort())
 assert.deepEqual(preview.packageLayout!.instanceAdoptions!.needsPreparation,original.filter(row=>row.kind!=='execution-tool').map(row=>row.instance.id).sort())
 assert.deepEqual((await f.current()).revision,before)

 const command={scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash}
 await pool.query(`create function reject_native_restore_receipt() returns trigger language plpgsql as $$ begin
  if new.owner_id='${f.owner}' then raise exception 'injected native receipt failure';end if;return new;end $$;
  create trigger reject_native_restore_receipt before insert on teloa_team_configuration_restores for each row execute function reject_native_restore_receipt()`)
 try{await assert.rejects(service.confirm(f.actor,command),/injected native receipt failure/)}
 finally{await pool.query('drop trigger reject_native_restore_receipt on teloa_team_configuration_restores;drop function reject_native_restore_receipt()')}
 assert.deepEqual((await f.current()).revision,before)
 for(const item of next)assert.deepEqual(await f.services[item.kind].get(f.owner,{instanceId:item.instance.id}),item.instance)

 await assert.rejects(api.confirm(preview),/提交后断线/)
 api=client()
 const receipt=await api.recover(scope,target.version)
 assert.equal(receipt.result.version,before.version+1)
 assert.deepEqual(await f.history.get(f.actor,{scope,version:target.version}),target)
 const selected=instances(receipt.result).filter(item=>item.loadId!==unrelated.id)
 assert.deepEqual(selected.map(item=>item.instanceId),original.filter(item=>item.kind==='execution-tool').map(item=>item.instance.id))
 for(const item of next)assert.equal((await f.services[item.kind].get(f.owner,{instanceId:item.instance.id})).state,'detached')
 for(const item of original.filter(row=>row.kind!=='execution-tool'))assert.equal((await f.services[item.kind].get(f.owner,{instanceId:item.instance.id})).state,'detached')
 await assert.rejects(f.plugin.reconcile(f.owner,{instanceId:original.find(item=>item.kind==='plugin')!.instance.id}),{code:'teloa/conflict'})
 assert.deepEqual(await f.data.get(f.owner,{instanceId:retained.id}),retained)
 const restoredTool=selected.find(item=>item.kind==='execution-tool')!,db=await pool.connect()
 try{
  await db.query('begin isolation level repeatable read read only')
  assert.equal((await f.tool.activeBindingForItemInTransaction(db,f.owner,{loadId:restoredTool.loadId,itemInstanceId:restoredTool.itemInstanceId,tool:'security.endpoint.isolate'}))?.adapterId,'security-action-http')
  await db.query('commit')
 }catch(error){await db.query('rollback');throw error}finally{db.release()}
 assert.equal(f.probe.calls,probes)
 const restoredLoad=await f.loads.get(f.owner,{loadId:receipt.packageLayout!.plan.restored[0]!.loadId})
 for(const item of restoredLoad.items.filter(row=>row.kind!=='execution-tool')){
  assert.equal(item.carriedFrom,undefined)
  assert.equal(item.status,'pending-adapter')
 }
 const reconnected=await attach(restoredLoad,'data-source')
 assert.equal(reconnected.kind,'data-source')
 assert.equal(reconnected.instance.state,'active')
 assert.notEqual(reconnected.instance.id,original.find(item=>item.kind==='data-source')!.instance.id)
 assert.equal(reconnected.instance.binding?.sourceId,'security-alert-http')
 const reconnectedMcp=await attach(restoredLoad,'mcp')
 assert.equal(reconnectedMcp.instance.state,'active')
 const reinstalled=await attach(restoredLoad,'plugin')
 assert.equal(reinstalled.instance.state,'active')
 assert.deepEqual(await f.history.get(f.actor,{scope,version:target.version}),target)
 assert.deepEqual(await service.confirm(f.actor,receipt.request),receipt)

 const undo=await api.preview(scope,before.version)
 assert.deepEqual(undo.blockers,[])
 const undone=await api.confirm(undo)
 assert.deepEqual(instances(undone.result).map(row=>row.instanceId).sort(),[retained.id,restoredTool.instanceId].sort())
 const redone=await f.loads.get(f.owner,{loadId:undone.packageLayout!.plan.restored[0]!.loadId})
 const newSource=await attach(redone,'data-source')
 assert.equal(newSource.kind,'data-source');assert.equal(newSource.instance.binding?.sourceId,'new-security-alerts')
 const unprepared=await api.preview(scope,empty.version)
 assert.deepEqual(unprepared.blockers,[])
 const reset=await api.confirm(unprepared)
 assert.deepEqual(instances(reset.result).map(row=>row.instanceId),[retained.id])
 assert.deepEqual(await f.data.get(f.owner,{instanceId:retained.id}),retained)
})
test('真实历史页恢复所保留的四类连接版本，区分已保存和待准备并保留原绑定证据',{timeout:90000},async t=>{
 const f=await fixture(true),scope='SOC',signal=AbortSignal.timeout(15000)
 const api=createIndustryLoadApi(createIndustryLoadsHandler(f.owner,async()=>f.loads)),pin={contentId:f.content.id,contentHash:f.content.hash}
 const upgrade=async(current:typeof f.load,version:string)=>{
  const candidate=await f.importPack(version,'新版','instance-config','new-security-alerts')
  return (await api.upgrade({requestId:randomUUID(),loadId:current.id,candidateContentId:candidate.id,expectedMappingHash:current.mappingHash,
   choices:{resources:Object.fromEntries(kinds.map(kind=>[kind,'keep' as const])),relations:'keep',entrypoints:'keep',positioning:'candidate',roles:{}}})).successor
 }
 const retained=await upgrade(f.load,'2.0.0'),unregistered=(await f.current()).revision!
 for(const item of retained.items){
  assert.equal(item.status,'pending-adapter');assert.equal(item.carriedFrom,undefined);assert.equal(item.version,'1.0.0');assert.deepEqual(item.definitionSource,pin)
 }
 const adopted=(await new MarketLibraryService(pool,f.market,identity,listMarketLibraryAdoptions).list(f.owner,{})).moduleAdoptions
 assert.deepEqual(adopted?.map(item=>[item.kind,item.version,item.source.contentHash]).sort(),[...kinds].sort().map(kind=>[kind,'1.0.0',f.content.hash]))
 const marketApi=createMarketContentApi(createMarketContentHandler(f.owner,async()=>({
  import:(actor,input)=>f.market.import(actor,input),get:(actor,input)=>f.market.get(actor,input),getImport:(actor,input)=>f.market.getImport(actor,input),
  list:(actor,input)=>f.market.list(actor,input),importGithub:async()=>assert.fail(),importGithubSkill:async()=>assert.fail(),
 })))
 const complete=createCompleteBusinessSource({declarations:{read:async()=>({objectTypes:[],views:[],actions:[],sources:[],available:{workTemplates:[],executionTools:[]}})},
  loads:api,market:marketApi,roles:{list:async()=>[]},industryRoles:{list:async()=>[]},industryKnowledge:{list:async()=>[]},skills:async()=>[],
  resources:{directory:async()=>({drafts:[],resources:[]}),sources:async()=>[],listKnowledgeVersions:async()=>[],readKnowledgeVersion:async()=>assert.fail()}})
 const exported=await buildCompleteBusinessPackage({...await complete.read(scope),packageId:'kept-connectors',packageVersion:'1.0.0',title:'保留的连接版本',description:'按实际采用导出'})
 const imported=await marketApi.importIndustry(exported.item)
 const content=await f.market.get({ownerId:f.owner,kind:'human'},{contentId:imported.contentStorage!.contentId})
 assert.deepEqual(content.provides.map(item=>[item.kind,item.version]).sort(),[...kinds].sort().map(kind=>[kind,'1.0.0']))
 const dataFile=content.files.find(file=>file.path===content.provides.find(item=>item.kind==='data-source')?.path)
 assert.equal(JSON.parse(Buffer.from(dataFile!.bytes).toString('utf8')).sourceId,definitions['data-source'].sourceId)
 const created=await Promise.all(kinds.map(kind=>f.create(kind,retained)))
 assert.ok(created.every(instance=>instance.itemVersion==='1.0.0'))
 const target=(await f.current()).revision!,command=(i:number)=>({requestId:randomUUID(),instanceId:created[i]!.id,expectedRevision:created[i]!.revision})
 const installed=await f.plugin.install(f.owner,{...command(3),preview:f.preview})
 const prior=[await f.data.authorize(f.owner,command(0),signal),await f.mcp.connect(f.owner,command(1),signal),await f.tool.authorize(f.owner,command(2),signal),await f.plugin.reconcile(f.owner,{instanceId:installed.id})] as const
 assert.equal(prior[0].binding?.sourceId,definitions['data-source'].sourceId)
 const continued=await upgrade(retained,'3.0.0')
 for(const item of continued.items){
  assert.equal(item.status,'active');assert.equal(item.carriedFrom,created[kinds.indexOf(item.kind as typeof kinds[number])]?.itemInstanceId)
  assert.deepEqual(item.definitionSource,pin)
 }
 const db=await pool.connect()
 try{
  const definitionsReader=new BusinessDefinitionSourceReader(f.market,f.loads,{activeSourceIds})
  const bundle=await definitionsReader.bundle(db,f.owner,continued.id)
  assert.deepEqual([...bundle.sources],[[definitions['data-source'].sourceId,{connected:true}]])
 }finally{db.release()}
 const head=(await f.current()).revision!,probes=f.probe.calls
 const seal={assertCurrent:()=>{}},planner=new TeamPackageRestorationPlanner(f.loads,f.market),restore=new TeamConfigurationRestoreService(pool,identity,new RoleService(pool,identity),new RoleLifecycleService(pool,identity),{authorize:async()=>seal},undefined,undefined,undefined,undefined,undefined,undefined,planner)
 const scopes=async()=>[scope],historyHandler=createTeamConfigurationHandler(f.owner,scopes,async()=>f.history),restoreHandler=createTeamConfigurationRestoreHandler(f.owner,scopes,async()=>restore)
 const {build}=await import('vite')
 // @ts-expect-error 复用工作树浏览器加载器。
 const {loadPlaywright,launchOptions}=await import('../../client/ui-workbench/tests/fixtures/load-playwright.mjs')
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),entry=root+'__team_instance_restore.tsx'
 const source=`import React from 'react';import {createRoot} from 'react-dom/client';
 import {TeamConfigurationHistory} from '${client}TeamConfigurationHistory.tsx';
 import {createTeamConfigurationApi} from '${client}team-configuration-api.ts';import {createTeamConfigurationRestoreApi} from '${client}team-configuration-restore-api.ts';
 import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
 import {ThemePresenter} from '${client}theme-presenter.ts';import tokens from '${client}theme-tokens.module.css';
 document.body.classList.add(tokens.tokens);new ThemePresenter().apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20,code:18,terminal:18}});
 const owner=${JSON.stringify(f.owner)},locale={locale:'zh-CN',dshLocale:'zh-CN',revision:1};
 const call=async(endpoint,payload)=>{const r=await(await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})})).json();if(!r.ok)throw Object.assign(Error(r.message),{code:r.code,details:r.details});return r.value};
 const journal={read:()=>localStorage.getItem('restore'),write:v=>localStorage.setItem('restore',v),clear:()=>localStorage.removeItem('restore')};
 createRoot(document.getElementById('root')).render(<I18nProvider runtime={{getSnapshot:()=>locale,subscribe:()=>()=>{},t:(key,params)=>translateMessage('zh-CN',key,params)}}><TeamConfigurationHistory scope="SOC" api={createTeamConfigurationApi(call,owner)} restoreApi={createTeamConfigurationRestoreApi(call,owner,journal)} prepareResources={()=>{document.body.dataset.prepareScope='SOC'}}/></I18nProvider>);`
 const output=await build({root,configFile:false,logLevel:'error',resolve:{alias:{'@teloa/contract':root+'packages/contract/src/index.ts'}},
  plugins:[{name:'team-instance-restore',enforce:'pre',resolveId:id=>id.endsWith('team-instance-restore')?entry:null,load:id=>id===entry?source:null}],
  define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:'team-instance-restore',name:'TeamInstanceRestore',formats:['iife']}}})
 const bundle=Array.isArray(output)?output[0]:output;assert.ok(bundle&&'output'in bundle)
 const script=bundle.output.find(part=>part.type==='chunk')!.code,styles=bundle.output.flatMap(part=>part.type==='asset'&&part.fileName.endsWith('.css')?[String(part.source)]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:850}}),errors:Error[]=[],requests:{endpoint:string;payload:unknown}[]=[]
 page.on('pageerror',(error:Error)=>errors.push(error))
 await page.route('http://127.0.0.1/**',async (route:any)=>{
  const path=new URL(route.request().url()).pathname
  if(path==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><meta charset="utf-8"><style>${styles}</style><div id="root"></div><script src="/fixture.js"></script>`})
  if(path==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(path!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON();requests.push({endpoint,payload})
  try{const value=endpoint.startsWith('team-configuration/restore/')?await restoreHandler(endpoint,payload,seal):await historyHandler(endpoint,payload);return route.fulfill({json:{ok:true,value}})}
  catch(error){const failure=error as {code:string;message:string;details?:unknown};return route.fulfill({json:{ok:false,code:failure.code,message:failure.message,details:failure.details}})}
 })
 await page.goto('http://127.0.0.1/')
 const region=page.getByRole('region',{name:'恢复配置',exact:true})
 await page.getByRole('button',{name:'比较修订 '+unregistered.version,exact:true}).click()
 await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 await region.getByText('恢复后有 4 个包内资源实例尚未就绪。',{exact:true}).waitFor()
 await page.getByRole('button',{name:'比较修订 '+target.version,exact:true}).click()
 await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 await region.getByText('本次恢复将解除 4 个当前实例。',{exact:true}).waitFor()
 await region.getByText('恢复后有 4 个包内资源实例尚未就绪。',{exact:true}).waitFor()
 assert.equal(await region.getByRole('button',{name:'打开团队资源进行准备',exact:true}).count(),0)
 await region.getByRole('checkbox',{name:/我确认恢复上述配置/}).check()
 await region.getByRole('button',{name:'确认恢复配置',exact:true}).click()
 await region.getByText('配置已保存。本次恢复涉及 4 个待准备的实例。',{exact:true}).waitFor()
 await region.getByRole('button',{name:'打开团队资源进行准备',exact:true}).click()
 assert.equal(await page.locator('body').getAttribute('data-prepare-scope'),scope)
 assert.equal(requests.filter(row=>row.endpoint.endsWith('/preview')).length,2)
 assert.equal(requests.filter(row=>row.endpoint.endsWith('/confirm')).length,1)
 assert.equal(f.probe.calls,probes)
 const result=(await f.current()).revision!,active=result.snapshot.packages[0]!
 assert.equal(result.version,head.version+1);assert.deepEqual(instances(result),[])
 assert.equal(active.templateVersion,retained.templateVersion);assert.notEqual(active.loadId,retained.id)
 assert.equal((await f.loads.get(f.owner,{loadId:continued.id})).status,'superseded')
 for(const [index,kind] of kinds.entries()){
  const original=prior[index]!,detached=await f.services[kind].get(f.owner,{instanceId:original.id})
  assert.equal(detached.state,'detached')
  if('binding'in original&&'binding'in detached)assert.deepEqual(detached.binding,original.binding)
  if('installationId'in original&&'installationId'in detached)assert.equal(detached.installationId,original.installationId)
  const fresh=await f.create(kind,await f.loads.get(f.owner,{loadId:active.loadId}))
  assert.notEqual(fresh.id,original.id)
  assert.equal(fresh.itemVersion,'1.0.0')
  assert.equal(fresh.state,kind==='plugin'?'needs_install':kind==='mcp'?'needs_connection':'needs_authorization')
 }
 assert.equal(f.probe.calls,probes);assert.deepEqual(await f.history.get(f.actor,{scope,version:target.version}),target)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);assert.deepEqual(errors,[])
})
test('包内连接在资源页面批量换版、断线恢复、单项回退与团队历史恢复',{timeout:90000},async t=>{
 const f=await fixture(true),scope='SOC',signal=AbortSignal.timeout(30000)
 const handler=createIndustryLoadsHandler(f.owner,async()=>f.loads),api=createIndustryLoadApi(handler)
 const employees=new IndustryRoleService(pool,identity,f.loads,new IndustryRoleSource(f.market,f.loads),{get:async()=>assert.fail('无资料依赖')},new RoleService(pool,identity))
 const workTemplates=new IndustryWorkSource(f.market,f.loads),planTemplates=new IndustryPlanSource(f.market,f.loads,workTemplates)
 const library=new MarketLibraryService(pool,f.market,identity,listMarketLibraryAdoptions)
 const marketApi=createMarketLibraryApi(createMarketLibraryHandler(f.owner,async()=>library,async()=>f.loads))
 const saved=await f.create('mcp'),unselected=await f.create('execution-tool')
 const oldMcp=await f.mcp.connect(f.owner,{requestId:randomUUID(),instanceId:saved.id,expectedRevision:saved.revision},signal)
 const original=await api.get(f.load.id)
 const file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(value))})
 const releaseResources=[
  {id:'log-search',kind:'mcp',title:'日志查询',definition:{...definitions.mcp,serverName:'logs_v2'}},
  {id:'event-feed',kind:'data-source',title:'事件来源',definition:{...definitions['data-source'],sourceNoun:'事件'}},
 ] as const
 const manifest={format:'teloa.business-package/v5',id:'connection-releases',identity:{namespace:'publisher',name:'connection-releases'},
  version:'2.0.0',scope:'publisher',domain:'SOC',title:'独立发行',description:'发布端使用另一套包内编号',
  relations:[],entrypoints:[],resources:releaseResources.map(({id,kind,title})=>({id,kind,title,version:'2.0.0',
   identity:{namespace:'example.instance-config',name:kind},required:true,source:{kind:'local',path:id+'.json'}}))}
 const {content}=await f.market.import({ownerId:f.owner,kind:'human'},{requestId:randomUUID(),kind:'industry-template',
  source:{kind:'upload',name:'连接独立发行'},manifestPath:'teloa.json',references:[],
  files:[file('teloa.json',manifest),...releaseResources.map(item=>file(item.id+'.json',item.definition))]})
 assert.deepEqual((await api.connectorCandidates(original.id)).items,[])
 const installation=await marketApi.install({contentId:content.id,contentHash:content.hash},releaseResources.map(item=>item.id))
 const entries=new Map(installation.resources.map(({entry})=>[entry.kind,entry.id]))
 const changes=releaseResources.map(({kind})=>({localId:kind,entryId:entries.get(kind)!}))
 const request={loadId:original.id,expectedMappingHash:original.mappingHash,changes}
 const before=(await f.current()).revision!,preview=await api.previewConnectorAdoption(request)
 assert.deepEqual(await f.current(),{revision:before,matchesCurrent:true})
 const write={...request,requestId:randomUUID(),candidateContentId:original.contentId,choices:industryConnectorAdoptionChoices(changes),
  connectorAdoption:{changes,previewHash:preview.previewHash}}
 const {changes:_changes,...stale}=write
 await f.create('plugin')
 await assert.rejects(handler('industry-loads/upgrade',stale),{code:'teloa/version-conflict'})
 await assert.rejects(f.loads.connectorCandidates(randomUUID(),{loadId:original.id}),{code:'teloa/forbidden'})
 await assert.rejects(api.previewConnectorAdoption({...request,changes:[{localId:'plugin',entryId:entries.get('mcp')!}]}),{code:'teloa/invalid-input'})
 const head=(await f.current()).revision!
 const {build}=await import('vite')
 // @ts-expect-error 复用工作树浏览器加载器。
 const {loadPlaywright,launchOptions}=await import('../../client/ui-workbench/tests/fixtures/load-playwright.mjs')
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url))
 const entry=root+'__package_connector_versions.tsx'
 const source=`import React,{useState,useEffect} from 'react';import {createRoot} from 'react-dom/client';
 import {SavedIndustryDirectory} from '${client}SavedIndustryDirectory.tsx';
 import {createIndustryLoadApi} from '${client}industry-load-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';
 import {translateMessage} from '${client}i18n/messages.ts';import tokens from '${client}theme-tokens.module.css';
 document.body.classList.add(tokens.tokens);
 const locale={locale:'zh-CN',dshLocale:'zh-CN',revision:1};
 const call=async(endpoint,payload)=>{const r=await(await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})})).json();if(!r.ok)throw Object.assign(Error(r.message),{code:r.code,rejected:true});return r.value};
 const journal={read:()=>localStorage.getItem('upgrade'),write:v=>localStorage.setItem('upgrade',v),clear:()=>localStorage.removeItem('upgrade')};
 const api=createIndustryLoadApi(call,undefined,undefined,journal);
 const noop=async()=>{},empty={items:[],partial:false,refresh:noop,instantiate:noop,recover:noop};
 const task={api:{preview:(loadId,itemInstanceId)=>call('fixture/work-template',{loadId,itemInstanceId})},pending:false,create:noop,recover:noop};
 const plan={...task,api:{preview:(loadId,itemInstanceId)=>call('fixture/plan-template',{loadId,itemInstanceId})},openRole:noop};
 function Test(){const [load,setLoad]=useState(),[roles,setRoles]=useState([]);useEffect(()=>{const id=new URLSearchParams(location.search).get('load');
  (id?api.get(id):api.list().then(rows=>rows[0])).then(setLoad);void call('fixture/employees',{}).then(result=>setRoles(result.items))},[]);
  return load?<main data-load={load.id}><SavedIndustryDirectory key={load.id} loads={[load]} connectorVersions={{api,onApplied:async r=>setLoad(r.successor)}}
   refresh={noop} openMarket={noop} nativeSettings={noop} knowledge={empty} dataSources={empty} executionTools={empty} mcpConnections={empty}
   plugins={empty} roles={{...empty,items:roles,open:noop}} tasks={task} plans={plan} unload={{pending:false,run:noop,recover:noop}}
   skillInstallApi={{}}/></main>:null;}
 createRoot(document.getElementById('root')).render(<I18nProvider runtime={{getSnapshot:()=>locale,subscribe:()=>()=>{},t:(key,params)=>translateMessage('zh-CN',key,params)}}><Test/></I18nProvider>);`
 const output=await build({root,configFile:false,logLevel:'error',resolve:{alias:{'@teloa/contract':root+'packages/contract/src/index.ts'}},
  plugins:[{name:'package-connector-versions',enforce:'pre',resolveId:id=>id.endsWith('package-connector-versions')?entry:null,load:id=>id===entry?source:null}],
  define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},
   lib:{entry:'package-connector-versions',name:'PackageConnectorVersions',formats:['iife']}}})
 const bundle=Array.isArray(output)?output[0]:output;assert.ok(bundle&&'output'in bundle)
 const script=bundle.output.find(part=>part.type==='chunk')!.code,styles=bundle.output.flatMap(part=>part.type==='asset'&&part.fileName.endsWith('.css')?[String(part.source)]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:850}}),errors:Error[]=[],calls:{endpoint:string;payload:unknown}[]=[]
 page.on('pageerror',(error:Error)=>errors.push(error))
 let drop=true,upgradeFailure:unknown
 await page.route('http://127.0.0.1/**',async (route:any)=>{
  const path=new URL(route.request().url()).pathname
  if(path==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:`<!doctype html><meta charset="utf-8"><style>${styles}</style><div id="root"></div><script src="/fixture.js"></script>`})
  if(path==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(path!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON();calls.push({endpoint,payload})
  try{
   const value=endpoint==='fixture/employees'?await employees.list(f.owner,{}):
    endpoint==='fixture/work-template'?await workTemplates.read(f.owner,payload.loadId,payload.itemInstanceId):
    endpoint==='fixture/plan-template'?await planTemplates.read(f.owner,payload.loadId,payload.itemInstanceId):await handler(endpoint,payload)
   if(endpoint==='industry-loads/upgrade'&&drop){drop=false;return route.abort()}
   return route.fulfill({json:{ok:true,value}})
  }catch(error){
   if(endpoint==='industry-loads/upgrade')upgradeFailure=error
   const failure=error as WorkError;return route.fulfill({json:{ok:false,code:failure.code,message:failure.message}})
  }
 })
 await page.goto('http://127.0.0.1/')
 const open=page.getByText('包内资源版本',{exact:true})
 await open.waitFor()
 assert.equal(calls.filter(row=>row.endpoint==='industry-loads/connector-candidates').length,0)
 await open.click()
 for(const {localId,entryId} of changes)await page.getByRole('combobox',{name:localId,exact:true}).selectOption(entryId)
 await page.getByRole('button',{name:'预览所选变更（2）',exact:true}).click()
 await page.getByText('日志查询 · 1.0.0 → 2.0.0',{exact:true}).waitFor()
 await page.getByText('切换后请重新准备所选资源。',{exact:true}).waitFor()
 await page.getByRole('button',{name:'确认切换版本',exact:true}).click()
 await page.getByRole('button',{name:'核对原版本请求',exact:true}).waitFor()
 await page.getByRole('alert').waitFor()
 if(upgradeFailure)throw upgradeFailure
 const next=(await api.list())[0]!,adopted=(await f.current()).revision!
 assert.equal(adopted.version,head.version+1)
 assert.equal(next.templateVersion,original.templateVersion);assert.equal(next.contentId,original.contentId)
 assert.equal(next.items.find(item=>item.kind==='execution-tool')?.carriedFrom,unselected.itemInstanceId)
 assert.equal((await f.mcp.get(f.owner,{instanceId:oldMcp.id})).state,'detached')
 for(const {id,kind} of releaseResources){
  const item=next.items.find(item=>item.kind===kind)!
  assert.equal(item.status,'pending-adapter')
  assert.deepEqual(item.definitionSource,{contentId:content.id,contentHash:content.hash,resourceId:id})
 }
 assert.deepEqual((await library.list(f.owner,{})).moduleAdoptions?.filter(row=>row.version==='2.0.0')
  .map(row=>[row.kind,row.source.resourceId]).sort(),releaseResources.map(row=>[row.kind,row.id]).sort())
 await page.reload()
 await open.click()
 await page.getByRole('button',{name:'核对原版本请求',exact:true}).click()
 await page.getByRole('button',{name:'核对原版本请求',exact:true}).waitFor({state:'hidden'})
 assert.deepEqual(await f.current(),{revision:adopted,matchesCurrent:true})
 const newer=await f.create('mcp',next)
 assert.equal(newer.state,'needs_connection')
 const connected=await f.mcp.connect(f.owner,{requestId:randomUUID(),instanceId:newer.id,expectedRevision:newer.revision},signal)
 assert.equal(connected.binding?.serverName,'logs_v2')
 const data=await f.create('data-source',next)
 assert.equal(data.state,'needs_authorization')
 await f.data.authorize(f.owner,{requestId:randomUUID(),instanceId:data.id,expectedRevision:data.revision},signal)
 const savedVersion=(await f.current()).revision!
 await page.getByRole('button',{name:'刷新可选版本',exact:true}).click()
 await page.getByRole('combobox',{name:'日志查询',exact:true}).selectOption('original')
 await page.getByRole('button',{name:'预览所选变更（1）',exact:true}).click()
 await page.getByText('mcp · 2.0.0 → 1.0.0',{exact:true}).waitFor()
 await page.getByRole('button',{name:'确认切换版本',exact:true}).click()
 await page.getByRole('button',{name:'确认切换版本',exact:true}).waitFor({state:'hidden'})
 const rolled=(await api.list())[0]!
 assert.equal(rolled.items.find(item=>item.kind==='mcp')?.version,'1.0.0')
 assert.equal(rolled.items.find(item=>item.kind==='mcp')?.definitionSource,undefined)
 assert.deepEqual(rolled.items.find(item=>item.kind==='data-source')?.definitionSource,next.items.find(item=>item.kind==='data-source')?.definitionSource)
 const upgrades=calls.filter(row=>row.endpoint==='industry-loads/upgrade')
 assert.equal(upgrades.length,3)
 assert.deepEqual(upgrades[0]?.payload,upgrades[1]?.payload)
 const replay=await api.upgrade(upgrades[0]?.payload as Parameters<typeof api.upgrade>[0])
 assert.equal(replay.successor.id,next.id);assert.equal(replay.successor.status,'superseded')
 const seal={assertCurrent:()=>{}},restoration=new TeamConfigurationRestoreService(pool,identity,new RoleService(pool,identity),
  new RoleLifecycleService(pool,identity),{authorize:async()=>seal},undefined,undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,f.market))
 let recovery:string|null=null
 const restore=createTeamConfigurationRestoreApi((endpoint,payload)=>createTeamConfigurationRestoreHandler(f.owner,async()=>[scope],async()=>restoration)(endpoint,payload,seal),f.owner,
  {read:()=>recovery,write:value=>{recovery=value},clear:()=>{recovery=null}})
 const restorePreview=await restore.preview(scope,savedVersion.version)
 assert.deepEqual(restorePreview.blockers,[])
 await restore.confirm(restorePreview)
 const recovered=(await api.list())[0]!
 assert.deepEqual(recovered.items.find(item=>item.kind==='mcp')?.definitionSource,next.items.find(item=>item.kind==='mcp')?.definitionSource)
 assert.equal((await f.create('mcp',recovered)).state,'needs_connection')
 const release=await f.importPack('3.0.0','整包新版')
 const {successor:upgraded}=await api.upgrade({requestId:randomUUID(),loadId:recovered.id,expectedMappingHash:recovered.mappingHash,
  candidateContentId:release.id,choices:{resources:Object.fromEntries(kinds.map(kind=>[kind,'keep'])),roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'}})
 for(const {kind} of releaseResources)assert.deepEqual(upgraded.items.find(item=>item.kind===kind)?.definitionSource,
  next.items.find(item=>item.kind===kind)?.definitionSource)
 const contents=createMarketContentApi(createMarketContentHandler(f.owner,async()=>({
  import:(actor,input)=>f.market.import(actor,input),get:(actor,input)=>f.market.get(actor,input),getImport:(actor,input)=>f.market.getImport(actor,input),
  list:(actor,input)=>f.market.list(actor,input),importGithub:async()=>assert.fail(),importGithubSkill:async()=>assert.fail(),
 })))
 const complete=createCompleteBusinessSource({declarations:{read:async()=>({objectTypes:[],views:[],actions:[],sources:[],available:{workTemplates:[],executionTools:[]}})},
  loads:api,market:contents,roles:{list:async()=>[]},industryRoles:{list:async()=>[]},industryKnowledge:{list:async()=>[]},skills:async()=>[],
  resources:{directory:async()=>({drafts:[],resources:[]}),sources:async()=>[],listKnowledgeVersions:async()=>[],readKnowledgeVersion:async()=>assert.fail()}})
 const exported=await buildCompleteBusinessPackage({...await complete.read(scope),packageId:'embedded-connector-export',packageVersion:'1.0.0',title:'连接组合',description:'导出已采用的固定发行'})
 const imported=await contents.importIndustry(exported.item),copy=await f.market.get({ownerId:f.owner,kind:'human'},{contentId:imported.contentStorage!.contentId})
 for(const {kind,definition} of releaseResources){
  const item=copy.provides.find(row=>row.kind===kind)!
  assert.equal(item.version,'2.0.0')
  assert.deepEqual(JSON.parse(Buffer.from(copy.files.find(row=>row.path===item.path)!.bytes).toString('utf8')),definition)
 }
 const workflow=[
  {id:'inspect-work',kind:'work-template',title:'工单检查任务',definition:{format:'teloa.work-template/v1',id:'inspect-work',version:'1.0.0',
   title:'工单检查任务',domain:'general',description:'检查工单',requirements:['工单'],output:'工单简报',skills:[]}},
  {id:'inspect-plan',kind:'plan',title:'工单检查计划',definition:{format:'teloa.plan/v1',version:'1.0.0',title:'工单检查计划',
   workTemplate:'inspect-work',dataScope:'本人获准资料',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Shanghai'}}},
 ]
 const roleManifest={format:'teloa.business-package/v5',purpose:'team',id:'package-inspector',identity:{namespace:'example.employee',name:'package-inspector'},
  title:'检查员团队',description:'采用包内员工模板',version:'1.0.0',scope,domain:scope,
  relations:workflow.map(row=>({kind:'role-work',from:'inspector',to:row.id})),entrypoints:['inspect-work'],resources:[{
   id:'inspector',kind:'role',identity:{namespace:'example.employee',name:'inspector'},title:'检查员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'},
  },...workflow.map(row=>({id:row.id,kind:row.kind,identity:{namespace:'example.employee',name:row.id},
   title:row.title,version:'1.0.0',required:true,source:{kind:'local',path:row.id+'.json'}}))]}
 const roleTemplate={format:'teloa.role/v1',kind:'employee',name:'检查员',duty:'核对工单',dataScope:'获准资料',executionScope:'只读核对',responsibility:testRoleResponsibility}
 const roleContent=(await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'检查员团队'},
  manifestPath:'teloa.json',files:[file('teloa.json',roleManifest),file('role.json',roleTemplate),...workflow.map(row=>file(row.id+'.json',row.definition))],references:[]})).content
 const baseRoleLoad=await api.create({requestId:randomUUID(),contentId:roleContent.id,contentHash:roleContent.hash,target:{kind:'existing',spaceId:upgraded.space.id,expectedVersion:upgraded.space.version}})
 await page.goto('http://127.0.0.1/?load='+baseRoleLoad.id)
 await page.locator('main[data-load="'+baseRoleLoad.id+'"]').waitFor()
 await open.click()
 await page.getByRole('combobox',{name:'检查员',exact:true}).selectOption('edit')
 await page.getByLabel('岗位使命',{exact:true}).fill('按工单来源逐项核对')
 for(const row of workflow){
  await page.getByRole('combobox',{name:row.title,exact:true}).selectOption('edit')
  const editor=page.getByRole('textbox',{name:'定义 JSON · '+row.title,exact:true})
  const definition=JSON.parse(await editor.inputValue())
  await editor.fill('{')
  await page.getByText('请填写有效且完整的定义 JSON。',{exact:true}).waitFor()
  assert.equal(await page.getByRole('button',{name:/预览所选变更/}).isDisabled(),true)
  if(row.kind==='work-template')definition.description='逐项检查工单签名'
  else definition.trigger.time='10:30'
  await editor.fill(JSON.stringify(definition))
 }
 await page.getByRole('button',{name:'预览所选变更（3）',exact:true}).click()
 await page.getByRole('region',{name:'包内资源版本预览',exact:true}).waitFor()
 for(const summary of await page.getByText('查看定义和依赖',{exact:true}).all())await summary.click()
 await page.getByText(/"description": "逐项检查工单签名"/).waitFor()
 await page.getByText(/"time": "10:30"/).waitFor()
 assert.equal((await api.get(baseRoleLoad.id)).status,'active')
 await page.getByRole('button',{name:'确认切换版本',exact:true}).click()
 await page.getByRole('button',{name:'确认切换版本',exact:true}).waitFor({state:'hidden'})
 if(upgradeFailure)throw upgradeFailure
 const derivedLoad=(await api.list()).find(row=>row.contentId===roleContent.id)!,derivedRole=derivedLoad.items.find(item=>item.localId==='inspector')!
 assert.equal(derivedLoad.templateVersion,'1.0.0');assert.match(derivedRole.version,/\+local\./)
 assert.ok(derivedRole.definitionSource)
 const nextManifest={...roleManifest,version:'2.0.0',resources:roleManifest.resources.map(item=>({...item,version:'2.0.0'}))}
 const newRoleContent=(await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'检查员团队新版'},
  manifestPath:'teloa.json',files:[file('teloa.json',nextManifest),file('role.json',{...roleTemplate,duty:'新版包内职责'}),
   ...workflow.map(row=>file(row.id+'.json',{...row.definition,version:'2.0.0'}))],references:[]})).content
 const preserved=await api.upgrade({requestId:randomUUID(),loadId:derivedLoad.id,expectedMappingHash:derivedLoad.mappingHash,candidateContentId:newRoleContent.id,
  choices:{resources:{inspector:'keep','inspect-work':'keep','inspect-plan':'keep'},roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'}})
 const currentRole=preserved.successor.items.find(item=>item.localId==='inspector')!
 assert.deepEqual(currentRole.definitionSource,derivedRole.definitionSource);assert.equal(currentRole.version,derivedRole.version)
 const prepared=await employees.instantiate(f.owner,{requestId:randomUUID(),loadId:preserved.successor.id,itemInstanceId:currentRole.instanceId})
 assert.equal(prepared.role?.duty,'按工单来源逐项核对')
 const worker=prepared.role!
 const {role:enabled}=await new RoleLifecycleService(pool,identity).change(f.owner,{roleId:worker.id,expectedVersion:worker.version,action:'resume',reason:'资源已准备'})
 const planItem=preserved.successor.items.find(item=>item.localId==='inspect-plan')!
 const plan=await planTemplates.read(f.owner,preserved.successor.id,planItem.instanceId)
 assert.equal(plan.trigger.time,'10:30');assert.equal(plan.work.method,'逐项检查工单签名')
 for(const {id} of workflow)assert.deepEqual(preserved.successor.items.find(item=>item.localId===id)?.definitionSource,
  derivedLoad.items.find(item=>item.localId===id)?.definitionSource)
 const external=workflow.map(row=>({...row,id:'published-'+row.id,localId:row.id,definition:{...row.definition,version:'3.0.0',
  ...(row.kind==='work-template'?{id:'published-'+row.id}:{workTemplate:'published-inspect-work'})}}))
 const externalManifest={...roleManifest,id:'workflow-publisher',identity:{namespace:'publisher',name:'workflow-publisher'},scope:'publisher',
  version:'3.0.0',relations:[],entrypoints:[],resources:external.map(row=>({id:row.id,kind:row.kind,title:row.title,
   version:'3.0.0',identity:{namespace:'example.employee',name:row.localId},required:true,source:{kind:'local',path:row.id+'.json'}}))}
 const externalContent=(await f.market.import({ownerId:f.owner,kind:'human'},{requestId:randomUUID(),kind:'industry-template',
  source:{kind:'upload',name:'检查流程发行版'},manifestPath:'teloa.json',references:[],files:[
   file('teloa.json',externalManifest),...external.map(row=>file(row.id+'.json',row.definition)),
  ]})).content
 const versions=await marketApi.install({contentId:externalContent.id,contentHash:externalContent.hash},external.map(row=>row.id))
 const workflowChoices=external.map(row=>({localId:row.localId,entryId:versions.resources.find(item=>item.localId===row.id)!.entry.id}))
 const workflowTarget={loadId:preserved.successor.id,expectedMappingHash:preserved.successor.mappingHash}
 const exportPreview=await api.previewConnectorAdoption({...workflowTarget,changes:workflowChoices})
 const {successor:workflowAdoption}=await api.upgrade({...workflowTarget,requestId:randomUUID(),candidateContentId:newRoleContent.id,choices:industryConnectorAdoptionChoices(workflowChoices),
  connectorAdoption:{changes:workflowChoices,previewHash:exportPreview.previewHash}})
 await page.goto('http://127.0.0.1/?load='+workflowAdoption.id)
 await page.locator('main[data-load="'+workflowAdoption.id+'"]').waitFor()
 for(const [title,action] of [['工单检查任务','创建任务'],['工单检查计划','创建计划']] as const){
  await page.getByRole('listbox').getByRole('option',{name:new RegExp(title)}).click()
  await page.getByRole('button',{name:action+'：'+title,exact:true}).click()
  const dialog=page.getByRole('dialog')
  const select=dialog.getByRole('combobox',{name:'选择关联员工',exact:true})
  await select.locator('option[value="'+enabled.id+'"]').waitFor({state:'attached'})
  await select.selectOption(enabled.id)
  await dialog.getByRole('button',{name:'取消',exact:true}).click()
 }
 const share=await buildCompleteBusinessPackage({...await complete.read(scope),packageId:'adopted-workflow-export',packageVersion:'1.0.0',
  title:'任务和自动化组合',description:'导出实际采用的工作定义'})
 const reimported=await contents.importIndustry(share.item)
 const reloaded=await f.market.get({ownerId:f.owner,kind:'human'},{contentId:reimported.contentStorage!.contentId})
 const readExport=(id:string)=>JSON.parse(Buffer.from(reloaded.files.find(file=>file.path===reloaded.provides.find(row=>row.resourceId===id)!.path)!.bytes).toString('utf8'))
 assert.equal(readExport('inspect-work').id,'inspect-work');assert.equal(readExport('inspect-work').version,'3.0.0')
 assert.equal(readExport('inspect-plan').workTemplate,'inspect-work');assert.equal(readExport('inspect-plan').version,'3.0.0')
 assert.equal((await f.market.get({ownerId:f.owner,kind:'human'},{contentId:roleContent.id})).hash,roleContent.hash)

 const localWork={...workflow[0]!.definition,id:'local-review-work',domain:scope,title:'本地复查任务',description:'复查证据与处置结果'}
 const localPlan={...workflow[1]!.definition,title:'本地复查计划',workTemplate:localWork.id}
 const templates=[
  {localId:'local-review-work',definition:localWork},
  {localId:'local-review-plan',definition:localPlan,links:[{kind:'role-work',from:'inspector',to:'local-review-plan'}]},
  {localId:'local-reviewer',definition:{...roleTemplate,name:'本地复查员'}},
 ]
 await open.click()
 await page.getByText('新增包内模板',{exact:true}).click()
 await page.getByRole('textbox',{name:'新增模板 JSON',exact:true}).fill(JSON.stringify(templates))
 await page.getByRole('button',{name:'预览所选变更（3）',exact:true}).click()
 await page.getByRole('region',{name:'包内资源版本预览',exact:true}).waitFor()
 assert.equal((await api.get(workflowAdoption.id)).status,'active')
 await page.getByRole('button',{name:'确认切换版本',exact:true}).click()
 await page.locator('main[data-load="'+workflowAdoption.id+'"]').waitFor({state:'detached'})
 if(upgradeFailure)throw upgradeFailure
 const localLoad=(await api.list()).find(row=>row.contentId===newRoleContent.id)!,localItem=localLoad.items.find(item=>item.localId==='local-review-plan')!
 const localDefinition=await planTemplates.read(f.owner,localLoad.id,localItem.instanceId)
 assert.equal(localDefinition.work.method,localWork.description);assert.equal(localLoad.templateVersion,workflowAdoption.templateVersion)
 const localVersion=(await f.current()).revision!
 const localShare=await buildCompleteBusinessPackage({...await complete.read(scope),packageId:'local-template-export',packageVersion:'1.0.0',
  title:'本地复查组合',description:'包含新增的复查模板'})
 const localImport=await contents.importIndustry(localShare.item)
 const localContent=await f.market.get({ownerId:f.owner,kind:'human'},{contentId:localImport.contentStorage!.contentId})
 assert.ok(localContent.provides.some(row=>row.resourceId===localWork.id));assert.ok(localContent.provides.some(row=>row.resourceId==='local-reviewer'))
 assert.ok((localContent.metadata.relations as {kind:string;from:string;to:string}[]).some(link=>link.kind==='role-work'&&link.to==='local-review-plan'))

 const newPackageContent=(await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'检查员团队 4.0'},
  manifestPath:'teloa.json',files:newRoleContent.files.map(row=>row.path==='teloa.json'?file('teloa.json',{...nextManifest,version:'4.0.0'}):{path:row.path,bytes:row.bytes}),references:[]})).content
 const {successor:upgradedLocal}=await api.upgrade({requestId:randomUUID(),loadId:localLoad.id,expectedMappingHash:localLoad.mappingHash,candidateContentId:newPackageContent.id,
  choices:{resources:{inspector:'keep','inspect-work':'keep','inspect-plan':'keep'},roles:{},relations:'candidate',entrypoints:'candidate',positioning:'candidate'}})
 const upgradedPlan=upgradedLocal.items.find(item=>item.localId===localItem.localId)!
 assert.deepEqual(upgradedPlan.definitionSource,localItem.definitionSource)
 assert.equal((await planTemplates.read(f.owner,upgradedLocal.id,upgradedPlan.instanceId)).work.method,localWork.description)
 await page.goto('http://127.0.0.1/?load='+upgradedLocal.id)
 await page.locator('main[data-load="'+upgradedLocal.id+'"]').waitFor()

 await open.click()
 for(const title of ['本地复查任务','本地复查计划'])await page.getByRole('combobox',{name:title,exact:true}).selectOption('remove')
 await page.getByRole('button',{name:'预览所选变更（2）',exact:true}).click()
 await page.getByRole('region',{name:'包内资源版本预览',exact:true}).waitFor()
 await page.getByRole('button',{name:'确认切换版本',exact:true}).click()
 await page.locator('main[data-load="'+upgradedLocal.id+'"]').waitFor({state:'detached'})
 if(upgradeFailure)throw upgradeFailure
 const removedLoad=(await api.list()).find(row=>row.contentId===newPackageContent.id)!
 assert.ok(!removedLoad.items.some(item=>item.localId===localWork.id||item.localId===localItem.localId))
 const restoreLocal=await restore.preview(scope,localVersion.version)
 assert.deepEqual(restoreLocal.blockers,[])
 await restore.confirm(restoreLocal)
 const restoredLoad=(await api.list()).find(row=>row.contentId===newRoleContent.id)!,restoredPlan=restoredLoad.items.find(row=>row.localId===localItem.localId)!
 assert.deepEqual(restoredPlan.definitionSource,localItem.definitionSource)
 assert.equal((await planTemplates.read(f.owner,restoredLoad.id,restoredPlan.instanceId)).work.method,localWork.description)
 const newTask=await new IndustryTaskService(pool,identity,workTemplates,new TaskService(pool,identity)).create(f.owner,{
  requestId:randomUUID(),loadId:restoredLoad.id,itemInstanceId:restoredLoad.items.find(item=>item.localId===localWork.id)!.instanceId,
  goal:'完成本地证据复查',inputs:['核对记录'],
 })
 assert.equal(newTask.source.method,localWork.description)
 const currentWorker=await new RoleService(pool,identity).get(f.owner,enabled.id);assert.ok(currentWorker)
 const automation=await new IndustryPlanService(pool,identity,planTemplates,new PlanService(pool,identity,f.market)).create(f.owner,{
  requestId:randomUUID(),loadId:restoredLoad.id,itemInstanceId:restoredPlan.instanceId,goal:'复查工单证据',delivery:'提交复查说明',
  roleId:currentWorker.id,expectedRoleVersion:currentWorker.version,trigger:localDefinition.trigger,notificationPolicy:'attention',
 })
 assert.equal(automation.plan.state,'paused');assert.equal(automation.source.work.method,localWork.description)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),true);assert.deepEqual(errors,[])
})

test('实例提交先等待团队锁，解锁后同一事务追加当前采用',async()=>{
 const f=await fixture(),created=await f.create('data-source'),before=(await f.current()).revision!,blocker=await pool.connect();let pending:ReturnType<IndustryDataSourceService['authorize']>|undefined
 try{
  await blocker.query('begin');await lockBusinessConfiguration(blocker,f.owner,'SOC');const pid=(await blocker.query('select pg_backend_pid() pid')).rows[0].pid
  pending=f.data.authorize(f.owner,{requestId:randomUUID(),instanceId:created.id,expectedRevision:1},new AbortController().signal);void pending.catch(()=>{})
  const deadline=Date.now()+10000;let waiting=false
  while(Date.now()<deadline){waiting=(await pool.query('select exists(select 1 from pg_stat_activity where $1=any(pg_blocking_pids(pid))) waiting',[pid])).rows[0].waiting;if(waiting)break;await new Promise(resolve=>setTimeout(resolve,10))}
  assert.ok(waiting);assert.equal((await pool.query('select binding from teloa_industry_data_source_instances where id=$1',[created.id])).rows[0].binding,null)
  await blocker.query('commit');await pending;assert.equal((await f.current()).revision!.version,before.version+1)
 }finally{await blocker.query('rollback');blocker.release();await pending?.catch(()=>{})}
})
