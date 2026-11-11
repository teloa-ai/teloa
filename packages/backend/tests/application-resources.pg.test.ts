import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {MarketContentStore,initializeMarketContents,readMarketApplicationResource,type MarketContentReference} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {OfficialCatalogService} from '../src/market/official-catalog.ts'
import {IndustryLoadService,initializeIndustryLoads} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {IndustryRoleService,initializeIndustryRoles} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {RoleService,initializeRoles} from '../src/work/roles.ts'
import {RoleLifecycleService,initializeRoleLifecycle} from '../src/work/role-lifecycle.ts'
import {RoleReadinessService} from '../src/work/role-readiness.ts'
import {initializeTasks} from '../src/work/tasks.ts'
import {initializeResources} from '../src/capabilities/schema.ts'
import {initializeCollaboration} from '../src/work/collaboration.ts'
import {initializeGroupAgentGrants} from '../src/work/group-agent-grants.ts'
import {initializeRoleToolGrants} from '../src/work/role-tool-grants.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {ApplicationAccessService,initializeApplicationAccess,validateApplicationGrants,validateApplicationMaterial} from '../src/work/application-access.ts'
import {applicationReadinessForLoad} from '../src/work/role-application-readiness.ts'
import {WorkError,applicationGrantRule,applicationProgramDigest,readApplicationConnection,type ApplicationOperationGrant} from '@teloa/contract'
import {applicationOperationGrants,applicationPresetOperationGrant,applicationPresetReviewHash,type PackageApplicationPreset} from '@teloa/contract'
import {httpScope} from '../../contract/tests/fixtures/application-http-scope.ts'
import {applicationMcpTool} from '../../harness-dsh/tests/fixtures/application-mcp-server.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {createMarketContentHandler} from '../../harness-dsh/src/market-content.ts'
import {createMarketContentApi} from '../../client/ui-workbench/src/client/market-content-api.ts'
import {referenceCandidates,resolveIndustryReferences} from '../../client/ui-workbench/src/client/industry-reference.ts'
import {readIndustryDirectory} from '../../client/ui-workbench/src/client/industry-directory.ts'
import {inspectIndustryContent} from '../../client/ui-workbench/src/client/industry-content.ts'
import {isIndustryManifest} from '../../client/ui-workbench/src/client/industry-manifest.ts'
import {applicationPackage,applicationCatalogSnapshot} from './fixtures/application-package.ts'

let container:StartedPostgreSqlContainer,pool:Pool,market:MarketContentStore,library:MarketLibraryService
const identity={id:randomUUID,now:()=>new Date().toISOString()},actor=(owner:string)=>({ownerId:owner,kind:'human' as const})
const file=(path:string,value:unknown)=>({path,bytes:new TextEncoder().encode(typeof value==='string'?value:JSON.stringify(value))})
const importPackage=(owner:string,pack:{manifest:unknown;files:{path:string;bytes:Uint8Array}[]},references:MarketContentReference[]=[])=>market.import(actor(owner),{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'应用定义'},manifestPath:'teloa.json',files:[file('teloa.json',pack.manifest),...pack.files.filter(row=>row.path!=='teloa.json')],references})
const target=(content:{id:string;hash:string})=>({contentId:content.id,contentHash:content.hash})
const install=(owner:string,content:{id:string;hash:string},resourceIds:string[])=>library.install(owner,{...target(content),resourceIds,requestId:randomUUID()})
before(async()=>{
 useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start();pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeMarketContents(pool);await initializeResources(pool);await initializeIndustryLoads(pool);await initializeRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeTasks(pool);await initializeRoleLifecycle(pool);await initializeIndustryRoles(pool);await initializeRoleToolGrants(pool)
 market=new MarketContentStore(pool,identity);library=new MarketLibraryService(pool,market,identity)
},{timeout:180000})
after(async()=>{await pool?.end();await container?.stop()})
const api=(owner:string)=>{
 const handler=createMarketContentHandler(owner,async()=>({import:(actor,input)=>market.import(actor,input),get:(actor,input)=>market.get(actor,input),getImport:(actor,input)=>market.getImport(actor,input),list:(actor,input)=>market.list(actor,input),importGithub:async()=>assert.fail('不请求远程文件'),importGithubSkill:async()=>assert.fail('不请求远程技能')}))
 return createMarketContentApi((endpoint,payload)=>handler(endpoint,payload))
}

test('应用可独立安装，配套 Skill 选装且复用原子安装身份；不会创建员工或授予工具',async()=>{
 const owner=randomUUID(),pack=applicationPackage(),{content}=await importPackage(owner,pack)
 assert.deepEqual(readMarketApplicationResource(content,'app'),pack.definition)
 assert.equal((await library.list(owner,{})).total,0)
 const first=await install(owner,content,['app']);assert.equal(first.resources[0]!.entry.kind,'application')
 assert.equal((await library.list(owner,{kind:'skill'})).total,0)
 const both=await install(owner,content,['app','method']);assert.equal(both.resources.find(row=>row.localId==='app')!.entry.id,first.resources[0]!.entry.id)
 const standalone=(await market.import(actor(owner),{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'独立方法'},metadata:{id:'method',identity:pack.definition.companionSkills[0]!.identity,title:'调查方法',version:'2.0.0',categories:[]},files:[{...pack.files.find(row=>row.path==='method/SKILL.md')!,path:'SKILL.md'}]})).content
 const selected=await install(owner,standalone,['method']);assert.equal(selected.resources[0]!.entry.id,both.resources.find(row=>row.localId==='method')!.entry.id)
 const rows=(await pool.query('select (select count(*)::int from teloa_roles where owner_id=$1) roles,(select count(*)::int from teloa_role_tool_grants g join teloa_roles r on r.id=g.role_id where r.owner_id=$1) grants',[owner])).rows[0]
 assert.deepEqual(rows,{roles:0,grants:0})
 const mcp=(await importPackage(owner,applicationPackage({mcp:true,packageId:'remote-kit',skill:false}))).content
 const definition=readMarketApplicationResource(mcp,'app');assert.ok(definition.capabilities.kind==='mcp');assert.deepEqual(definition.capabilities.requiredTools,[])
 assert.equal((await install(owner,mcp,['app'])).resources[0]!.entry.kind,'application')
})

test('应用正文、稳定身份和格式严读；同版本不同字节冲突在保存前失败',async()=>{
 const owner=randomUUID(),pack=applicationPackage({skill:false}),body=pack.definition
 const contents=()=>pool.query('select count(*)::int n from teloa_market_contents where owner_id=$1',[owner])
 for(const invalid of [{...body,token:'secret'},{...body,identity:{namespace:'other',name:'logs'}},{...body,version:'9.0.0'}])await assert.rejects(importPackage(owner,{...pack,files:[file('app.json',invalid)]}),{code:'teloa/invalid-input'})
 const {identity:_packageIdentity,...legacy}=pack.manifest
 for(const format of ['teloa.business-package/v2','teloa.business-package/v3','teloa.business-package/v4'])await assert.rejects(importPackage(owner,{...pack,manifest:{...legacy,purpose:undefined,format,resources:legacy.resources.map(({identity:_identity,...resource})=>resource)}}),{code:'teloa/invalid-input'})
 assert.equal((await contents()).rows[0].n,0)
 const {content}=await importPackage(owner,pack)
 await assert.rejects(importPackage(owner,{...pack,manifest:{...pack.manifest,version:'2.1.0'},files:[file('app.json',{...body,title:'改过的同版本'})]}),{code:'teloa/conflict'})
 assert.equal((await contents()).rows[0].n,1)
 assert.throws(()=>readMarketApplicationResource({...content,files:content.files.map(row=>row.path==='app.json'?{...row,bytes:new TextEncoder().encode('{}')}:row)},'app'),{code:'teloa/source-unavailable'})
})

test('应用公共引用贯通本地选择、固定内容回包和独立安装；异域同名资源不能冒充',async()=>{
 const owner=randomUUID(),pack=applicationPackage({skill:false}),{content:source}=await importPackage(owner,pack)
 await importPackage(owner,applicationPackage({namespace:'another.apps',packageId:'other-kit',skill:false}))
 const client=api(owner),sources=await Promise.all((await client.list()).map(item=>client.hydrate(item)))
 const manifest={...pack.manifest,id:'team',purpose:'team',identity:{namespace:'example.teams',name:'team'},scope:'soc',version:'4.0.0',resources:[{...pack.manifest.resources[0]!,id:'logs',source:{kind:'public',id:'app',version:'1.0.0'}}]}
 const bytes=file('teloa.json',manifest),draft=await readIndustryDirectory([{path:bytes.path,size:bytes.bytes.length,read:async()=>bytes.bytes}],'teloa.json','team')
 const choices=referenceCandidates(draft,sources,'logs');assert.equal(choices.length,1);assert.equal(choices[0]!.sourceContentId,source.id)
 const resolved=await resolveIndustryReferences(draft,sources,choices);assert.ok(isIndustryManifest(resolved.manifest)&&resolved.packageContent)
 assert.equal(inspectIndustryContent(resolved.manifest,resolved.packageContent)[0]!.definition?.kind,'application')
 const ref={...choices[0]!,sourceContentId:source.id},{content}=await importPackage(owner,{manifest,files:[]},[ref])
 const listed=(await client.list()).find(item=>item.contentStorage?.contentId===content.id)!,hydrated=await client.hydrate(listed)
 assert.ok(isIndustryManifest(hydrated.manifest)&&hydrated.packageContent)
 assert.equal(inspectIndustryContent(hydrated.manifest,hydrated.packageContent)[0]!.definition?.kind,'application')
 const direct=await install(owner,source,['app']),referenced=await install(owner,content,['logs'])
 assert.equal(direct.resources[0]!.entry.id,referenced.resources[0]!.entry.id)
 await assert.rejects(importPackage(randomUUID(),{manifest,files:[]},[ref]),{code:'teloa/source-unavailable'})
})

test('远程应用引用按资源版本和稳定身份解析，分发包版本可以不同且浏览不安装',async()=>{
 const owner=randomUUID(),catalog=new OfficialCatalogService(market,applicationCatalogSnapshot({duplicate:'same'})),page=await catalog.listModules(actor(owner),{})
 assert.deepEqual(page.issues,[])
 const module=page.items.find(row=>row.via.entryId==='example.team')!
 assert.equal(module.kind,'application');assert.equal(module.version,'1.0.0');assert.equal(module.source.version,'2.0.0');assert.equal(module.source.entryId,'example.app-kit')
 assert.equal((await library.list(owner,{})).total,0)
 const saved=await catalog.add(actor(owner),{entryId:'example.team',requestId:randomUUID()})
 assert.equal(saved.content.references.length,1);assert.equal((await install(owner,saved.content,['logs'])).resources[0]!.entry.kind,'application')
 const conflicting=new OfficialCatalogService(market,applicationCatalogSnapshot({duplicate:'conflict'})),conflicted=await conflicting.listModules(actor(owner),{})
 assert.equal(conflicted.issues.length,1);assert.equal(conflicted.issues[0]!.entryId,'example.team')
 await assert.rejects(conflicting.add(actor(owner),{entryId:'example.team',requestId:randomUUID()}),{code:'teloa/source-unavailable'})
})

test('本地 MCP 程序及依赖锁随应用安装，移动定义目录仍复用发行；安装不代表可以执行',async()=>{
 const owner=randomUUID(),pack=applicationPackage({stdio:true,skill:false}),{content}=await importPackage(owner,pack)
 assert.deepEqual(readMarketApplicationResource(content,'app'),pack.definition)
 const first=(await install(owner,content,['app'])).resources[0]!.entry
 const moved={...pack,manifest:{...pack.manifest,id:'moved-kit',identity:{namespace:'example.kits',name:'moved-kit'},resources:pack.manifest.resources.map(row=>({...row,source:{...row.source,path:'apps/logs/app.json'}}))},files:pack.files.map(row=>row.path==='app.json'||row.path==='package-lock.json'?{...row,path:'apps/logs/'+row.path}:row)}
 const copied=(await importPackage(owner,moved)).content
 assert.deepEqual(readMarketApplicationResource(copied,'app'),pack.definition)
 assert.equal((await install(owner,copied,['app'])).resources[0]!.entry.id,first.id)
 await initializeApplicationAccess(pool)
 const app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity)
 const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:first.id,name:'本地日志',environment:'验收',baseUrl:'https://logs.example.com',network:'public',state:'active'})
 assert.equal((await app.list(owner,{})).programPermissions,undefined)
 await assert.rejects(app.resolveIdentity(owner,{kind:'owner'},connection.id),error=>error instanceof WorkError&&error.details?.reason==='application-program-permission-required')
})

test('本地 MCP 缺失或替换依赖锁时整体导入失败，读取固定定义仍核对实际字节',async()=>{
 const owner=randomUUID(),pack=applicationPackage({stdio:true,skill:false}),lock=pack.files.find(row=>row.path==='package-lock.json')!
 for(const files of [pack.files.filter(row=>row!==lock),pack.files.map(row=>row===lock?file(row.path,'{}'):row)])await assert.rejects(importPackage(owner,{...pack,files}),{code:'teloa/source-unavailable'})
 assert.equal((await pool.query('select count(*)::int n from teloa_market_contents where owner_id=$1',[owner])).rows[0].n,0)
 const {content}=await importPackage(owner,pack)
 const changed=file('package-lock.json','{}')
 for(const updateHash of [false,true])assert.throws(()=>readMarketApplicationResource({...content,files:content.files.map(row=>row.path===lock.path?{...row,bytes:changed.bytes,...(updateHash?{hash:createHash('sha256').update(changed.bytes).digest('hex')}:{})}:row)},'app'),{code:'teloa/source-unavailable'})
})

test('本地程序 API Key 映射与平台真实凭据材料使用同一字段',async()=>{
 const owner=randomUUID(),pack=applicationPackage({stdio:true,skill:false}),capabilities=pack.definition.capabilities
 assert.ok(capabilities.kind==='mcp'&&capabilities.transport==='stdio'&&capabilities.program)
 pack.definition.authentication={kind:'api-key',in:'header',name:'X-Api-Key'}
 capabilities.program.credentials=[{field:'key',variable:'LOGS_KEY'}]
 pack.files=pack.files.map(row=>row.path==='app.json'?file(row.path,pack.definition):row)
 const {content}=await importPackage(owner,pack),definition=readMarketApplicationResource(content,'app')
 const connection=readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'本地',environment:'验收',baseUrl:'https://logs.example.com',network:'public',state:'active',definition})
 assert.doesNotThrow(()=>validateApplicationMaterial(connection,{key:'test-api-key'}))
 assert.throws(()=>validateApplicationMaterial(connection,{token:'test-api-key'}),{code:'teloa/invalid-input'})
})

test('本地 MCP 锁文件即使摘要吻合，仍拒绝版本替换、目录逃逸、链接和第三方下载源',async()=>{
 const pack=applicationPackage({stdio:true,skill:false}),capabilities=pack.definition.capabilities
 assert.ok(capabilities.kind==='mcp'&&capabilities.transport==='stdio'&&capabilities.program)
 const program=capabilities.program,original=pack.files.find(row=>row.path==='package-lock.json')!
 const mutations:((lock:{lockfileVersion:number;packages:Record<string,Record<string,unknown>>})=>void)[]=[
  lock=>{lock.lockfileVersion=2},
  lock=>{lock.packages['']!.dependencies={[program.package]:'latest'}},
  lock=>{lock.packages['node_modules/'+program.package]!.version='9.9.9'},
  lock=>{lock.packages['node_modules/'+program.package]!.integrity='sha512-'+Buffer.alloc(64,1).toString('base64')},
  lock=>{lock.packages['node_modules/'+program.package]!.resolved='https://other.example/pkg.tgz'},
  lock=>{lock.packages['node_modules/'+program.package]!.link=true},
  lock=>{lock.packages['node_modules/../escape']={...lock.packages['node_modules/'+program.package]}},
 ]
 for(const mutate of mutations){
  const owner=randomUUID(),lock=JSON.parse(new TextDecoder().decode(original.bytes));mutate(lock)
  const replacement=file(original.path,lock),definition={...pack.definition,capabilities:{...capabilities,program:{...program,dependencyLock:{...program.dependencyLock,sha256:createHash('sha256').update(replacement.bytes).digest('hex')}}}}
  await assert.rejects(importPackage(owner,{...pack,files:pack.files.map(row=>row.path===original.path?replacement:row.path==='app.json'?file(row.path,definition):row)}),{code:'teloa/forbidden'})
  assert.equal((await pool.query('select count(*)::int n from teloa_market_contents where owner_id=$1',[owner])).rows[0].n,0)
 }
})

test('更换合法依赖锁必须发行新的应用版本，不能借分发包升级覆盖旧程序',async()=>{
 const owner=randomUUID(),pack=applicationPackage({stdio:true,skill:false}),{content}=await importPackage(owner,pack),first=(await install(owner,content,['app'])).resources[0]!.entry
 const capabilities=pack.definition.capabilities;assert.ok(capabilities.kind==='mcp'&&capabilities.transport==='stdio'&&capabilities.program)
 const lock=JSON.parse(new TextDecoder().decode(pack.files.find(row=>row.path==='package-lock.json')!.bytes));lock.name='renamed-wrapper'
 const replacement=file('package-lock.json',lock),definition={...pack.definition,capabilities:{...capabilities,program:{...capabilities.program,dependencyLock:{path:'package-lock.json',sha256:createHash('sha256').update(replacement.bytes).digest('hex')}}}}
 const files=()=>pack.files.map(row=>row.path===replacement.path?replacement:row.path==='app.json'?file(row.path,definition):row)
 await assert.rejects(importPackage(owner,{...pack,manifest:{...pack.manifest,version:'2.1.0'},files:files()}),{code:'teloa/conflict'})
 assert.deepEqual(readMarketApplicationResource(content,'app'),pack.definition)
 definition.version='1.1.0'
 const next=(await importPackage(owner,{...pack,manifest:{...pack.manifest,version:'2.1.0',resources:pack.manifest.resources.map(row=>({...row,version:'1.1.0'}))},files:files()})).content
 assert.notEqual((await install(owner,next,['app'])).resources[0]!.entry.id,first.id)
 assert.equal((await library.list(owner,{kind:'application'})).total,2)
})

test('远程目录及公共引用保留本地程序与完整依赖锁，独立安装与随包安装共用身份',async()=>{
 const owner=randomUUID(),catalog=new OfficialCatalogService(market,applicationCatalogSnapshot({stdio:true})),page=await catalog.listModules(actor(owner),{})
 assert.deepEqual(page.issues,[]);assert.ok(page.items.some(row=>row.via.entryId==='example.team'&&row.kind==='application'))
 assert.equal((await library.list(owner,{})).total,0)
 const referenced=await catalog.add(actor(owner),{entryId:'example.team',requestId:randomUUID()}),direct=await catalog.add(actor(owner),{entryId:'example.app-kit',requestId:randomUUID()})
 assert.deepEqual(readMarketApplicationResource(direct.content,'app'),applicationPackage({stdio:true}).definition)
 assert.ok(direct.content.files.some(row=>row.path==='package-lock.json'))
 const standalone=await install(owner,direct.content,['app']),team=await install(owner,referenced.content,['logs'])
 assert.equal(standalone.resources[0]!.entry.id,team.resources[0]!.entry.id)
 const client=api(owner),hydrated=await client.hydrate((await client.list()).find(item=>item.contentStorage?.contentId===referenced.content.id)!)
 assert.ok(isIndustryManifest(hydrated.manifest)&&hydrated.packageContent)
 const definition=inspectIndustryContent(hydrated.manifest,hydrated.packageContent)[0]!.definition
 assert.ok(definition?.kind==='application');assert.deepEqual(definition.definition,applicationPackage({stdio:true}).definition)
})

for(const kind of ['http','remote','local'])test(kind+' 必需应用缺少身份或授权时拒绝恢复，配置完整才就绪；可选缺项不阻止其余能力',async()=>{
 for(const required of [true,false]){
  const mcp=kind!=='http',stdio=kind==='local'
  const owner=randomUUID(),pack=applicationPackage({skill:false,mcp,stdio}),manifest={...pack.manifest,purpose:'team',resources:[{...pack.manifest.resources[0]!,required},{id:'analyst',kind:'role',identity:{namespace:'example.roles',name:'analyst'},title:'分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}}],relations:[{kind:'role-connection',from:'analyst',to:'app'}]}
  if(pack.definition.capabilities.kind==='mcp'){pack.definition.capabilities.requiredTools=['search_logs','read_alert'];pack.files=pack.files.map(row=>row.path==='app.json'?file('app.json',pack.definition):row)}
  const {content}=await importPackage(owner,{manifest,files:[...pack.files,file('role.json',{format:'teloa.role/v1',kind:'employee',name:'分析员',duty:'检查日志',dataScope:'获准数据',executionScope:'执行已授权操作'})]})
  const entry=(await install(owner,content,['app'])).resources[0]!.entry
  const loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),load=await loads.create(owner,{...target(content),requestId:randomUUID(),target:{kind:'new',spaceId:randomUUID(),name:'应用团队'}})
  const roles=new RoleService(pool,identity),service=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>assert.fail('未声明知识依赖')},roles)
  const instance=await service.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(row=>row.kind==='role')!.instanceId})
  assert.equal(instance.state,'paused');assert.equal(instance.declarations[0]!.kind,'application')
  let probes=0,node:'ready'|'unavailable'|'unconfigured'='ready'
  const role=instance.role!,lifecycle=new RoleLifecycleService(pool,identity,undefined,undefined,undefined,undefined,undefined,async()=>{probes++;assert.ok(stdio&&required,'只有必需本地能力检查运行节点');return {state:node}}),input={roleId:role.id,expectedVersion:role.version,action:'resume',reason:'核对后启用'}
  if(required){
   await assert.rejects(lifecycle.change(owner,input),{code:'teloa/dependency-unavailable',details:{reason:'application-access-unconfigured',roleId:role.id,itemInstanceId:load.items.find(row=>row.kind==='application')!.instanceId}});assert.equal((await roles.get(owner,role.id))?.state,'paused')
   await initializeApplicationAccess(pool)
   const app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'必需日志',environment:'生产',baseUrl:'https://logs.example.com',network:'public',state:'active'}),credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'分析账号',upstreamSubject:'analyst',action:'replace',accountConfirmed:true,material:{token:'test-key'}})
   await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:connection.id,credentialId:credential.id,state:'active'})
   await assert.rejects(lifecycle.change(owner,input),{code:'teloa/dependency-unavailable'})
   let operations:ApplicationOperationGrant[]=[{application:'example.apps/logs',connectionId:connection.id,operation:'search',parameterLimits:'{}',confirmation:'never'}]
   if(stdio)await app.saveProgramPermission(owner,{requestId:randomUUID(),connectionId:connection.id,expectedVersion:0,digest:applicationProgramDigest(connection)!,action:'grant'})
   if(mcp){const context=await app.resolveIdentity(owner,{kind:'employee',id:role.id},connection.id),pending=await app.beginMcpDiscovery(owner,context),catalog=await app.finishMcpDiscovery(owner,context,pending.version,{tools:[applicationMcpTool(),applicationMcpTool('read_alert')],protocolVersion:'2025-11-25'});operations=catalog.tools.map(tool=>({application:stdio?'example.apps/local':'example.apps/remote',connectionId:connection.id,operation:tool.name,parameterLimits:'{}',confirmation:'never',toolHash:tool.hash,toolRevision:tool.revision}))}
   const grants=new RoleToolGrantService(pool,identity.now,(db,actor,employee,rules)=>validateApplicationGrants(db,actor,{kind:'employee',id:employee.id},rules));let expectedVersion=role.version
   if(mcp){const partial=await grants.change(owner,{roleId:role.id,expectedRoleVersion:expectedVersion,action:'save',rules:[applicationGrantRule(operations.slice(0,1))]});expectedVersion=partial.roleVersion;await assert.rejects(lifecycle.change(owner,{...input,expectedVersion}),{code:'teloa/dependency-unavailable'})}
   const grant=await grants.change(owner,{roleId:role.id,expectedRoleVersion:expectedVersion,action:'save',rules:[applicationGrantRule(operations)]})
   const db=await pool.connect();try{const facts=await applicationReadinessForLoad(db,owner,load.id,market);assert.equal(facts[load.items.find(row=>row.kind==='application')!.instanceId]!.ready,true)}finally{db.release()}
   const selection=await app.saveSelections(owner,{requestId:randomUUID(),changes:[{roleId:role.id,expectedVersion:0,connectionIds:[]}]})
   await assert.rejects(lifecycle.change(owner,{...input,expectedVersion:grant.roleVersion}),{code:'teloa/dependency-unavailable'})
   await app.saveSelections(owner,{requestId:randomUUID(),changes:[{roleId:role.id,expectedVersion:selection[0]!.version,connectionIds:[connection.id]}]})
   if(stdio){for(const state of ['unconfigured','unavailable'] as const){node=state;await assert.rejects(lifecycle.change(owner,{...input,expectedVersion:grant.roleVersion}),{code:'teloa/dependency-unavailable',details:{reason:'role-execution-node-'+state,roleId:role.id}});assert.equal((await roles.get(owner,role.id))?.state,'paused');assert.equal((await roles.get(owner,role.id))?.version,grant.roleVersion)}}
   node='ready';assert.equal((await lifecycle.change(owner,{...input,expectedVersion:grant.roleVersion})).role.state,'active');assert.equal(probes,stdio?3:0)
  }
  else{assert.equal((await lifecycle.change(owner,input)).role.state,'active');assert.equal(probes,0)}
 }
})

async function employeeApplicationTeam(linked=true,applicationPresets?:PackageApplicationPreset[]){
 const owner=randomUUID(),pack=applicationPackage({skill:false}),manifest={...pack.manifest,purpose:'team',resources:[...pack.manifest.resources,{id:'analyst',kind:'role',identity:{namespace:'example.roles',name:'analyst'},title:'分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}}],relations:linked?[{kind:'role-connection',from:'analyst',to:'app'}]:[],...(applicationPresets?{applicationPresets}:{})}
 const files=[...pack.files,file('role.json',{format:'teloa.role/v1',kind:'employee',name:'分析员',duty:'检查日志',dataScope:'获准数据',executionScope:'执行已授权操作'})],content=(await importPackage(owner,{manifest,files})).content
 const loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),load=await loads.create(owner,{...target(content),requestId:randomUUID(),target:{kind:'new',spaceId:randomUUID(),name:'应用团队'}}),roles=new RoleService(pool,identity)
 const employees=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>assert.fail('没有知识依赖')},roles)
 await initializeApplicationAccess(pool)
 const app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity)
 const facts=async(loadId=load.id)=>{const db=await pool.connect();try{return await applicationReadinessForLoad(db,owner,loadId,market)}finally{db.release()}}
 const createEmployee=async()=>(await employees.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(item=>item.kind==='role')!.instanceId})).role!
 return {owner,pack,manifest,files,content,loads,load,roles,app,facts,createEmployee}
}
async function connectEmployeeApplication(f:Awaited<ReturnType<typeof employeeApplicationTeam>>,content=f.content,roleId?:string){
 const entry=(await install(f.owner,content,['app'])).resources[0]!.entry,connection=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'日志',environment:'生产',baseUrl:'https://logs.example.com',network:'public',state:'active'})
 const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'账号',upstreamSubject:'analyst',action:'replace',accountConfirmed:true,material:{token:'test-key'}}),subject=roleId?{kind:'employee' as const,id:roleId}:{kind:'owner' as const}
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:connection.id,credentialId:credential.id,state:'active'})
 const operations:ApplicationOperationGrant[]=[{application:'example.apps/logs',connectionId:connection.id,operation:'search',parameterLimits:'{}',confirmation:'never'}]
 if(roleId){const role=(await f.roles.get(f.owner,roleId))!;await new RoleToolGrantService(pool,identity.now,(db,actor,employee,rules)=>validateApplicationGrants(db,actor,{kind:'employee',id:employee.id},rules)).change(f.owner,{roleId,expectedRoleVersion:role.version,action:'save',rules:[applicationGrantRule(operations)]})}
 else await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:0,grants:operations})
}

test('HTTP 预设采用核对实际账号与请求范围，保留同名的手动授权',async()=>{
 const f=await employeeApplicationTeam(true,[{role:'analyst',application:'app',credentialSlot:'logs',operations:[{operation:'search',parameterLimits:{query:['index=security']}},{operation:'@http',httpScope:httpScope()}]}])
 const role=await f.createEmployee()
 await connectEmployeeApplication(f,f.content,role.id)
 const access=await f.app.list(f.owner,{}),connection=access.connections[0]!,binding=access.bindings[0]!,credential=access.credentials[0]!
 const grants=new RoleToolGrantService(pool,identity.now,(db,actor,employee,rules)=>validateApplicationGrants(db,actor,{kind:'employee',id:employee.id},rules))
 const previous=await grants.get(f.owner,{roleId:role.id}),key={loadId:f.load.id,itemInstanceId:f.load.items.find(item=>item.kind==='application')!.instanceId}
 const preset=(await f.app.packagePresets(f.owner,key)).items[0]!,offered=applicationPresetOperationGrant(preset.operations[1]!,{application:'example.apps/logs',connectionId:connection.id,operation:'@http',confirmation:'always',parameterLimits:'{}',httpScope:'{"rules":[]}'})
 const command={...key,requestId:randomUUID(),contentHash:f.content.hash,roleId:role.id,expectedRoleVersion:previous.roleVersion,connectionId:connection.id,reviewHash:applicationPresetReviewHash(connection,binding,credential,null,[offered])}
 await assert.rejects(f.app.adoptPackagePreset(f.owner,{...command,reviewHash:'0'.repeat(64)},grants,()=>{}),{code:'teloa/version-conflict'})
 assert.deepEqual(await grants.get(f.owner,{roleId:role.id}),previous)
 const receipt=await f.app.adoptPackagePreset(f.owner,command,grants,()=>{})
 assert.deepEqual(receipt.operations,['@http'])
 assert.deepEqual(applicationOperationGrants((await grants.get(f.owner,{roleId:role.id})).grant!.rules),[...applicationOperationGrants(previous.grant!.rules),offered])
 assert.deepEqual(await f.app.list(f.owner,{}),access)
})

async function checkEmployee(owner:string,roleId:string,version:number){
 const db=await pool.connect()
 try{
  await db.query('begin')
  const role=await new RoleReadinessService(pool,identity,{executor:async()=>assert.fail('远程应用不检查本地运行节点')}).checkInTransaction(db,owner,roleId,version)
  await db.query('commit');return role
 }catch(error){await db.query('rollback');throw error}finally{db.release()}
}

test('当前员工就绪核对不恢复暂停状态或续签权限，失效凭据仍被拒绝',async()=>{
 const f=await employeeApplicationTeam(),initial=await f.createEmployee()
 await assert.rejects(checkEmployee(f.owner,initial.id,initial.version),{code:'teloa/dependency-unavailable'})
 await connectEmployeeApplication(f,f.content,initial.id)
 const role=(await f.roles.get(f.owner,initial.id))!,access=await f.app.list(f.owner,{})
 f.app.materials.read=async()=>assert.fail('就绪核对不读取凭据明文')
 const transitions=await pool.query('select * from teloa_role_transitions where role_id=$1',[role.id])
 assert.equal(role.state,'paused');assert.deepEqual(await checkEmployee(f.owner,role.id,role.version),role)
 assert.deepEqual(await f.roles.get(f.owner,role.id),role);assert.deepEqual(await f.app.list(f.owner,{}),access)
 assert.deepEqual((await pool.query('select * from teloa_role_transitions where role_id=$1',[role.id])).rows,transitions.rows)
 const credential=access.credentials[0]!
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:credential.id,connectionId:credential.connectionId,expectedVersion:credential.version,name:credential.name,upstreamSubject:credential.upstreamSubject,action:'revoke'})
 const revoked=await f.app.list(f.owner,{})
 await assert.rejects(checkEmployee(f.owner,role.id,role.version),{code:'teloa/dependency-unavailable'})
 assert.deepEqual(await f.app.list(f.owner,{}),revoked);assert.deepEqual(await f.roles.get(f.owner,role.id),role)
})

test('当前员工核对接受原在岗身份；过期版本、他人身份和已退休员工不能当作恢复依据',async()=>{
 const f=await employeeApplicationTeam(false),role=await f.createEmployee(),lifecycle=new RoleLifecycleService(pool,identity)
 const active=(await lifecycle.change(f.owner,{roleId:role.id,expectedVersion:role.version,action:'resume',reason:'无需应用依赖'})).role
 assert.deepEqual(await checkEmployee(f.owner,active.id,active.version),active)
 await assert.rejects(checkEmployee(f.owner,active.id,role.version),{code:'teloa/version-conflict'})
 await assert.rejects(checkEmployee(randomUUID(),active.id,active.version),{code:'teloa/forbidden'})
 const retired=(await lifecycle.change(f.owner,{roleId:active.id,expectedVersion:active.version,action:'retire',reason:'保留历史'})).role
 await assert.rejects(checkEmployee(f.owner,retired.id,retired.version),{code:'teloa/conflict'})
 assert.deepEqual(await f.roles.get(f.owner,retired.id),retired)
})

test('本人和员工应用尚未就绪时，连接、账号与身份变更仍推进准备摘要且不读取密钥',async()=>{
 for(const linked of [false,true]){
  const f=await employeeApplicationTeam(linked),role=linked?await f.createEmployee():undefined,item=f.load.items.find(row=>row.kind==='application')!,subject=role?{kind:'employee' as const,id:role.id}:{kind:'owner' as const}
  f.app.materials.read=async()=>assert.fail('准备清单不读取密钥材料')
  let previous=(await f.facts())[item.instanceId]!.fingerprint
  const changed=async()=>{const value=(await f.facts())[item.instanceId]!;assert.equal(value.ready,false);assert.notEqual(value.fingerprint,previous);previous=value.fingerprint;assert.deepEqual((await f.facts())[item.instanceId],value)}
  const entry=(await install(f.owner,f.content,['app'])).resources[0]!.entry
  const connection=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'未完成配置',environment:'测试',baseUrl:'https://logs.example.com',network:'public',state:'active'});await changed()
  assert.equal((await f.facts())[item.instanceId]!.preparation!.checks[0]!.connections[0]!.state,'binding')
  let credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'待确认账号',upstreamSubject:'analyst',action:'replace',accountConfirmed:false,material:{token:'synthetic-secret'}});await changed()
  credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:credential.id,expectedVersion:credential.version,connectionId:connection.id,name:credential.name,upstreamSubject:credential.upstreamSubject,action:'replace',accountConfirmed:true,material:{token:'synthetic-confirmed-secret'}});await changed()
  const binding=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:connection.id,credentialId:credential.id,state:'active'});await changed()
  const configured=(await f.facts())[item.instanceId]!.preparation!;assert.deepEqual(configured.checks[0]!.subject,subject);assert.equal(configured.checks[0]!.connections[0]!.state,'operations')
  await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject,connectionId:connection.id,credentialId:credential.id,state:'revoked'});await changed()
  const current=(await f.facts())[item.instanceId]!,other=await employeeApplicationTeam(false);await connectEmployeeApplication(other)
  assert.deepEqual((await f.facts())[item.instanceId],current,'其他本人的配置不影响当前团队摘要')
  assert.deepEqual(Object.keys(current).sort(),['fingerprint','preparation','ready']);assert.equal(current.preparation!.checks[0]!.connections[0]!.state,'binding');assert.ok(!JSON.stringify(current).includes('synthetic'))
 }
})
test('准备缺项区分员工未选用与账号失效，已存在的操作授权不能掩盖它们',async()=>{
 const f=await employeeApplicationTeam(),role=await f.createEmployee();await connectEmployeeApplication(f,f.content,role.id)
 const item=f.load.items.find(row=>row.kind==='application')!,view=await f.app.list(f.owner,{}),connection=view.connections[0]!,credential=view.credentials[0]!,read=async()=>(await f.facts())[item.instanceId]!
 assert.equal((await read()).ready,true)
 const selections=await f.app.saveSelections(f.owner,{requestId:randomUUID(),changes:[{roleId:role.id,expectedVersion:0,connectionIds:[]}]})
 const unselected=await read();assert.equal(unselected.ready,false);assert.equal(unselected.preparation!.checks[0]!.state,'selection');assert.deepEqual(unselected.preparation!.checks[0]!.connections.map(c=>[c.selected,c.state]),[[false,'ready']])
 await f.app.saveSelections(f.owner,{requestId:randomUUID(),changes:[{roleId:role.id,expectedVersion:selections[0]!.version,connectionIds:[connection.id]}]})
 assert.equal((await read()).ready,true)
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:credential.id,expectedVersion:credential.version,connectionId:connection.id,name:credential.name,upstreamSubject:credential.upstreamSubject,action:'replace',accountConfirmed:false,material:{token:'new-unconfirmed-material'}})
 const pending=await read();assert.equal(pending.ready,false);assert.equal(pending.preparation!.checks[0]!.connections[0]!.state,'credential');assert.ok(!JSON.stringify(pending).includes('material'))
})
test('多个可用连接要求明确目标，默认连接就绪后准备清单才标记就绪',async()=>{
 const f=await employeeApplicationTeam(false);await connectEmployeeApplication(f)
 const item=f.load.items.find(row=>row.kind==='application')!,view=await f.app.list(f.owner,{}),original=view.connections[0]!
 const connection=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:original.libraryEntryId,name:'测试日志',environment:'测试',baseUrl:'https://test-logs.example.com',network:'public',state:'active'})
 const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'测试账号',upstreamSubject:'tester',action:'replace',accountConfirmed:true,material:{token:'synthetic-test'}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:connection.id,credentialId:credential.id,state:'active'})
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:view.ownerPermissionVersion,grants:[...view.ownerPermissions,{...view.ownerPermissions[0],connectionId:connection.id}]})
 const unresolved=(await f.facts())[item.instanceId]!;assert.equal(unresolved.ready,false);assert.equal(unresolved.preparation!.checks[0]!.state,'target');assert.equal(unresolved.preparation!.checks[0]!.connections.filter(c=>c.state==='ready').length,2)
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:connection.id})
 const resolved=(await f.facts())[item.instanceId]!;assert.equal(resolved.ready,true);assert.equal(resolved.preparation!.checks[0]!.state,'ready')
})
async function upgradeEmployeeApplication(f:Awaited<ReturnType<typeof employeeApplicationTeam>>,mode:'version'|'remove'|'unlink'|'add-link'|'unchanged'){
 const definition={...f.pack.definition,version:mode==='version'?'1.1.0':f.pack.definition.version},manifest={...f.manifest,version:'2.1.0',resources:f.manifest.resources.flatMap(item=>item.kind!=='application'?[item]:mode==='remove'?[]:[{...item,version:definition.version}]),relations:mode==='remove'||mode==='unlink'?[]:[{kind:'role-connection',from:'analyst',to:'app'}]}
 const content=(await importPackage(f.owner,{manifest,files:f.files.filter(row=>mode!=='remove'||row.path!=='app.json').map(row=>row.path==='app.json'?file('app.json',definition):row)})).content
 const result=await f.loads.upgrade(f.owner,{requestId:randomUUID(),loadId:f.load.id,candidateContentId:content.id,expectedMappingHash:f.load.mappingHash,choices:{resources:mode==='version'?{app:'candidate'}:mode==='remove'?{app:'skip'}:{},roles:{},relations:'candidate',entrypoints:'keep',positioning:'keep'}})
 return {content,load:result.successor}
}

test('尚未创建员工时，本人已配置的应用不冒充员工就绪；升级沿用员工后仍检查员工身份',async()=>{
 const f=await employeeApplicationTeam();await connectEmployeeApplication(f)
 const item=f.load.items.find(row=>row.kind==='application')!
 assert.equal((await f.facts())[item.instanceId]!.ready,false)
 assert.deepEqual((await f.facts())[item.instanceId]!.preparation!.checks.map(c=>[c.subject,c.state,c.connections]),[[null,'employee',[]]])
 const role=await f.createEmployee();assert.equal((await f.facts())[item.instanceId]!.ready,false)
 const next=await upgradeEmployeeApplication(f,'unchanged'),nextItem=next.load.items.find(row=>row.kind==='application')!
 assert.equal((await f.facts(next.load.id))[nextItem.instanceId]!.ready,false)
 await assert.rejects(new RoleLifecycleService(pool,identity).change(f.owner,{roleId:role.id,expectedVersion:role.version,action:'resume',reason:'检查继任依赖'}),{code:'teloa/dependency-unavailable',details:{reason:'application-access-unconfigured',roleId:role.id,itemInstanceId:nextItem.instanceId}})
 await connectEmployeeApplication(f,next.content,role.id)
 assert.equal((await f.facts(next.load.id))[nextItem.instanceId]!.ready,true)
 assert.equal((await f.facts())[item.instanceId]!.ready,false,'历史加载不能被显示为当前已就绪')
 const current=(await f.roles.get(f.owner,role.id))!
 assert.equal((await new RoleLifecycleService(pool,identity).change(f.owner,{roleId:role.id,expectedVersion:current.version,action:'resume',reason:'员工已配置'})).role.state,'active')
})

test('升级引入新的应用版本后，旧连接不能满足新依赖，重新配置后才能启用',async()=>{
 const f=await employeeApplicationTeam(),role=await f.createEmployee();await connectEmployeeApplication(f,f.content,role.id)
 const next=await upgradeEmployeeApplication(f,'version'),item=next.load.items.find(row=>row.kind==='application')!,current=(await f.roles.get(f.owner,role.id))!
 assert.equal((await f.facts(next.load.id))[item.instanceId]!.ready,false)
 await assert.rejects(new RoleLifecycleService(pool,identity).change(f.owner,{roleId:role.id,expectedVersion:current.version,action:'resume',reason:'新应用尚未配置'}),{code:'teloa/dependency-unavailable'})
 await connectEmployeeApplication(f,next.content,role.id);const configured=(await f.roles.get(f.owner,role.id))!
 assert.equal((await f.facts(next.load.id))[item.instanceId]!.ready,true)
 assert.equal((await new RoleLifecycleService(pool,identity).change(f.owner,{roleId:role.id,expectedVersion:configured.version,action:'resume',reason:'新应用已配置'})).role.state,'active')
})

test('升级删除应用或解除员工关系后不再检查旧依赖；新增关系不能漏检',async()=>{
 for(const mode of ['remove','unlink','add-link'] as const){
  const f=await employeeApplicationTeam(mode!=='add-link'),role=await f.createEmployee();await upgradeEmployeeApplication(f,mode)
  const request=new RoleLifecycleService(pool,identity).change(f.owner,{roleId:role.id,expectedVersion:role.version,action:'resume',reason:'检查实际依赖'})
  if(mode==='add-link')await assert.rejects(request,{code:'teloa/dependency-unavailable'})
  else assert.equal((await request).role.state,'active',mode)
 }
})
