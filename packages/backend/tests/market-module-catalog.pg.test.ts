import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeMarketContents,MarketContentStore} from '../src/market/content-store.ts'
import {OfficialCatalogService} from '../src/market/official-catalog.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {createMarketModuleCatalogHandler} from '../../harness-dsh/src/market-module-catalog.ts'
import {createMarketModuleCatalogApi} from '../../client/ui-workbench/src/client/market-module-catalog-api.ts'
import {marketModuleIndex} from '../../client/ui-workbench/src/client/market-module-index.ts'
import {marketDirectoryIndex} from '../../client/ui-workbench/src/client/market-directory-index.ts'
import {createMarketContentApi} from '../../client/ui-workbench/src/client/market-content-api.ts'
import {createMarketContentHandler} from '../../harness-dsh/src/market-content.ts'
import {moduleCatalogSnapshot} from './fixtures/market-module-snapshot.ts'
import {unifiedMarketSnapshot,unifiedUpstreamEntry} from './fixtures/unified-market-snapshot.ts'
import {createMarketCatalogApi,loadCatalogListing} from '../../client/ui-workbench/src/client/market-catalog-api.ts'
import {adoptRemoteUpstreamEntries} from '../src/market/official-upstream.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const identity={id:randomUUID,now:()=>new Date().toISOString()}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeMarketContents(pool)})
after(async()=>{await pool?.end();await container?.stop()})

test('全部目录的团队身份来自固定包，真实导入前后计数与来源不变，浏览和导入不产生安装',async()=>{
 adoptRemoteUpstreamEntries([])
 const owner=randomUUID(),actor={ownerId:owner,kind:'human' as const},store=new MarketContentStore(pool,identity),catalog=new OfficialCatalogService(store,unifiedMarketSnapshot())
 const api=createMarketCatalogApi(async(_endpoint,input)=>catalog.list(actor,input as any)),before=await loadCatalogListing(api),modules=await createMarketModuleCatalogApi(async(_endpoint,input)=>catalog.listModules(actor,input)).refresh()
 const contentHandler=createMarketContentHandler(owner,async()=>({import:(actor,input)=>store.import(actor,input),get:(actor,input)=>store.get(actor,input),getImport:(actor,input)=>store.getImport(actor,input),list:(actor,input)=>store.list(actor,input),importGithub:async()=>assert.fail('不访问外网'),importGithubSkill:async()=>assert.fail('不访问外网')})),content=createMarketContentApi(contentHandler)
 const rows=marketDirectoryIndex([],[],'zh-CN',modules,before.items);assert.equal(rows.length,167);assert.equal(rows.filter(row=>row.kind==='team').length,3)
 for(const id of ['example.team-0','example.mixed-team']){
  const entry=before.items.find(item=>item.entry.id===id)!,imported=await catalog.add(actor,{requestId:randomUUID(),entryId:id,expectedTreeHash:entry.artifact!.treeHash})
  assert.equal(entry.packageSummary?.contentHash,imported.content.hash,'同一公式涵盖包内文件及公共固定引用')
  if(id==='example.team-0')assert.equal(entry.packageSummary?.purpose,'team','客户端读取经过复核的分发用途')
 }
 const latest=await loadCatalogListing(api),items=await content.list(),after=marketDirectoryIndex(items,[],'zh-CN',modules,latest.items)
 assert.equal(after.length,rows.length);assert.equal(after.filter(row=>row.kind==='team').length,3)
 assert.ok(after.filter(row=>row.kind==='team').every(row=>!row.conflict&&row.sources.every(source=>!source.installed&&!source.adoptions?.length)))
 assert.equal((await new MarketLibraryService(pool,store,identity).list(owner,{})).total,0)
 const other=await loadCatalogListing(createMarketCatalogApi(async(_endpoint,input)=>catalog.list({ownerId:randomUUID(),kind:'human'},input as any)))
 assert.ok(other.items.every(item=>item.addedContentId===null));assert.deepEqual(other.items.map(item=>item.packageSummary),latest.items.map(item=>item.packageSummary))
})

test('旧独立目录与包模块使用固定来源关联；完整分页批量查导入、不产生安装和员工',async()=>{
 adoptRemoteUpstreamEntries([])
 const store=new MarketContentStore(pool,identity),owner=randomUUID(),actor={ownerId:owner,kind:'human' as const}
 let batches=0,singles=0
 const catalog=new OfficialCatalogService({import:store.import.bind(store),findByCatalogSources:store.findByCatalogSources.bind(store),findByIdentity:async(...args)=>{singles++;return store.findByIdentity(...args)},findByIdentities:async(...args)=>{batches++;return store.findByIdentities(...args)}},unifiedMarketSnapshot())
 const api=createMarketCatalogApi(async(_endpoint,input)=>catalog.list(actor,input as any)),legacy=await loadCatalogListing(api)
 assert.equal(legacy.items.length,60);assert.equal(batches,2);assert.equal(singles,0)
 const modules=createMarketModuleCatalogApi(async(_endpoint,input)=>catalog.listModules(actor,input)),remote=await modules.refresh()
 const method=legacy.items.find(item=>item.entry.id==='example.method-0')!,worker=legacy.items.find(item=>item.entry.id==='example.worker')!
 assert.ok(method.moduleKey);assert.ok(worker.moduleKey)
 assert.equal(remote.find(row=>row.key===method.moduleKey)?.source.entryId,method.entry.id)
 assert.equal(remote.find(row=>row.key===worker.moduleKey)?.id,'worker')
 const rows=marketModuleIndex([],[],'zh-CN',remote,legacy.items)
 assert.equal(rows.filter(row=>row.kind==='skill').length,57);assert.equal(rows.filter(row=>row.kind==='role').length,1);assert.equal(rows.filter(row=>row.kind==='mcp').length,1)
 assert.equal((await pool.query('select count(*)::int n from teloa_market_contents where owner_id=$1',[owner])).rows[0].n,0)
 const imported=await catalog.add(actor,{requestId:randomUUID(),entryId:method.entry.id,expectedTreeHash:method.artifact!.treeHash})
 const fresh=await loadCatalogListing(api),library=new MarketLibraryService(pool,store,identity),source=remote.find(row=>row.key===method.moduleKey)!.source
 assert.equal(fresh.items.find(row=>row.entry.id===method.entry.id)?.addedContentId,imported.content.id);assert.equal((await library.list(owner,{})).total,0)
 const receipt=await library.install(owner,{requestId:randomUUID(),contentId:imported.content.id,contentHash:source.contentHash,resourceIds:[source.resourceId]})
 const withInstall=marketModuleIndex([],receipt.resources.map(row=>row.entry),'zh-CN',remote,fresh.items)
 assert.equal(withInstall.filter(row=>row.kind==='skill').length,57);assert.equal(withInstall.filter(row=>row.sources.some(source=>source.installed)).length,1)
 const other=await catalog.list({ownerId:randomUUID(),kind:'human'},{marketplace:'teloa'});assert.ok(other.items.every(row=>row.addedContentId===null));assert.equal(other.revision,legacy.revision)
 adoptRemoteUpstreamEntries([unifiedUpstreamEntry()])
 const changed=await loadCatalogListing(api);assert.equal(changed.items.length,61);assert.notEqual(changed.revision,legacy.revision);assert.equal(changed.catalogVersion,legacy.catalogVersion)
 adoptRemoteUpstreamEntries([])
})

test('真实远程索引分页只查询来源，不导入或安装；缓存、来源固定及本人隔离贯通',async()=>{
 const store=new MarketContentStore(pool,identity),owner=randomUUID(),actor={ownerId:owner,kind:'human' as const},snapshot=moduleCatalogSnapshot(),catalog=new OfficialCatalogService(store,snapshot),handler=createMarketModuleCatalogHandler(owner,async()=>catalog)
 let reads=0;const api=createMarketModuleCatalogApi(async(_endpoint,payload)=>{reads++;return handler(payload)})
 const first=api.refresh(),second=api.refresh();assert.equal(first,second)
 const rows=await first;assert.equal(rows.length,108);assert.equal(reads,2);assert.ok(rows.every(row=>row.source.contentId===null))
 assert.equal(rows.filter(row=>!row.available).length,2,'缺失可选文件保留声明，但不能安装')
 assert.equal((await pool.query('select count(*)::int n from teloa_market_contents where owner_id=$1',[owner])).rows[0].n,0)
 await api.refresh();assert.equal(reads,2)
 const selected=rows.find(row=>row.kind==='knowledge'&&row.via.entryId==='example.team-0')!,requestId=randomUUID()
 const imported=await catalog.add(actor,{requestId,entryId:selected.source.entryId,expectedTreeHash:selected.source.treeHash})
 assert.equal(imported.content.hash,selected.source.contentHash)
 const library=new MarketLibraryService(pool,store,identity);assert.equal((await library.list(owner,{})).total,0)
 const refreshed=await api.refresh(true),bound=refreshed.find(row=>row.key===selected.key)!
 assert.equal(bound.source.contentId,imported.content.id)
 assert.equal((await catalog.listModules({ownerId:randomUUID(),kind:'human'},{})).items.every(row=>row.source.contentId===null),true)
 const receipt=await library.install(owner,{requestId:randomUUID(),contentId:bound.source.contentId,contentHash:bound.source.contentHash,resourceIds:[bound.source.resourceId]})
 assert.equal(receipt.resources.length,1);assert.equal(receipt.resources[0]!.entry.artifactHash,bound.artifactHash)
 const indexed=marketModuleIndex([],receipt.resources.map(row=>row.entry),'zh-CN',refreshed)
 assert.equal(indexed.filter(row=>row.identity?.name==='doc-0').length,1)
 assert.equal(indexed.find(row=>row.identity?.name===receipt.resources[0]!.entry.identity!.name)?.conflict,false)
 await assert.rejects(catalog.listModules(actor,{cursor:rows[0]!.key,revision:'f'.repeat(64)}),{code:'teloa/conflict'})
 await assert.rejects(catalog.listModules({ownerId:owner,kind:'ai'} as any,{}),{code:'teloa/forbidden'})
})

test('远程声明同身份同版本但字节不同提前显示冲突；损坏包显式报告且不污染其余包',async()=>{
 const owner=randomUUID(),store=new MarketContentStore(pool,identity),actor={ownerId:owner,kind:'human' as const}
 const conflict=new OfficialCatalogService(store,moduleCatalogSnapshot({count:2,conflict:true})),page=await conflict.listModules(actor,{})
 const indexed=marketModuleIndex([],[],'zh-CN',page.items),doc=indexed.find(row=>row.identity?.name==='doc-0')!
 assert.equal(doc.conflict,true);assert.equal(doc.sources.length,2)
 const broken=new OfficialCatalogService(store,moduleCatalogSnapshot({count:2,broken:true})),result=await broken.listModules(actor,{})
 assert.equal(result.total,3);assert.equal(result.issues.length,1);assert.equal(result.issues[0]!.entryId,'example.team-1')
 assert.equal((await pool.query('select count(*)::int n from teloa_market_contents where owner_id=$1',[owner])).rows[0].n,0)
})

test('批量来源查询不能借用同名内容、别人的记录或另一份信任声明',async()=>{
 const store=new MarketContentStore(pool,identity),owner=randomUUID(),actor={ownerId:owner,kind:'human' as const},catalog=new OfficialCatalogService(store,moduleCatalogSnapshot({count:1}))
 const selected=(await catalog.listModules(actor,{})).items.find(row=>row.kind==='knowledge')!
 await catalog.add(actor,{requestId:randomUUID(),entryId:selected.source.entryId,expectedTreeHash:selected.source.treeHash})
 await assert.rejects(store.findByIdentities(actor,[{key:'x',logicalId:'team-0',version:'1.0.0',contentHash:selected.source.contentHash,trustHash:'invalid'}]),{code:'teloa/invalid-input'})
 const misses=await store.findByIdentities(actor,[{key:'other-trust',logicalId:selected.source.entryId.split('.')[1]!,version:'1.0.0',contentHash:selected.source.contentHash,trustHash:'0'.repeat(64)}])
 assert.equal(misses.size,0)
})
