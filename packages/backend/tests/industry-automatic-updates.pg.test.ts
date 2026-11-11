import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {
 BusinessConfigurationDraftService,BusinessConfigurationPreviewService,BusinessConfigurationService,BusinessConfigurationStore,
 BusinessDefinitionSourceReader,BusinessRecordService,BusinessRuntimeService,BusinessSnapshotReferenceService,BusinessSpaceService,BusinessWarehouseService,
 IndustryAutomaticUpdateService,IndustryConfigurationUpgradeService,IndustryLoadService,MarketContentStore,RoleReadinessService,
 TeamConfigurationRevisionService,TeamConfigurationRestoreService,TeamBusinessConfigurationRestore,TeamPackageRestorationPlanner,
 RoleService,RoleLifecycleService,createIndustryLoadSource,inspectTeamWorkReadiness,initializeTeloaDatabase,normalizeMarketSourceTrust,
} from '../src/index.ts'
import {createIndustryAutomaticUpdatesHandler} from '../../harness-dsh/src/industry-automatic-updates.ts'
import {createIndustryLoadsHandler} from '../../harness-dsh/src/industry-loads.ts'
import {createMarketContentHandler} from '../../harness-dsh/src/market-content.ts'
// @ts-expect-error 仓库内实际浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'
import {WorkError,readBusinessConfigurationCandidateV2,type BusinessConfigurationCandidateV2,type IndustryAutomaticUpdateKind} from '@teloa/contract'
import {applicationDefinition} from './fixtures/application-package.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},signal=()=>new AbortController().signal
const hash=(value:unknown)=>createHash('sha256').update(JSON.stringify(value)).digest('hex')
const file=(path:string,body:unknown)=>({path,bytes:new TextEncoder().encode(JSON.stringify(body))})
before(async()=>{
 useLocalContainerRuntime()
 container=await new PostgreSqlContainer('postgres:17-alpine').start()
 pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeTeloaDatabase(pool)
},{timeout:120_000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

async function fixture(withApp=false){
 const owner=randomUUID(),market=new MarketContentStore(pool,identity),spaces=new BusinessSpaceService(pool,identity)
 const drafts=new BusinessConfigurationDraftService(pool,identity),store=new BusinessConfigurationStore(pool),source=createIndustryLoadSource(market)
 const catalog=new IndustryLoadService(pool,identity,source),definitions=new BusinessDefinitionSourceReader(market,catalog,{activeSourceIds:async()=>new Set()},undefined,store)
 const configuration=new BusinessConfigurationService(pool,identity,{drafts,store,definitions,runtime:new BusinessRuntimeService(pool,identity),spaces})
 const preview=new BusinessConfigurationPreviewService(pool,drafts,definitions,identity)
 const loads=new IndustryLoadService(pool,identity,source,undefined,undefined,undefined,async()=>new IndustryConfigurationUpgradeService({market,store,definitions,configuration}))
 const readiness=new RoleReadinessService(pool,identity),definitionCheck=async(...args:Parameters<typeof definitions.forScopeVersioned>)=>{await definitions.forScopeVersioned(...args)}
 const ports={loads,market,readiness:async(db:Parameters<typeof inspectTeamWorkReadiness>[0],actor:string,scope:string)=>
  (await inspectTeamWorkReadiness(db,actor,scope,loads,readiness,{definitions:definitionCheck})).blockers}
 const service=new IndustryAutomaticUpdateService(pool,ports),handler=createIndustryAutomaticUpdatesHandler(owner,async()=>service),seal={assertCurrent:()=>{}}
 const actor={ownerId:owner,scopeIds:[] as string[]},initial=await drafts.begin(actor,{requestId:randomUUID(),title:'业务工单',format:'teloa.business-configuration/v2'}),scope=initial.scope
 const fields=[
  {name:'name',label:'名称',type:'text' as const,from:'名称',required:true},
  {name:'notes',label:'备注',type:'text' as const,from:'备注',required:false},
 ]
 const object={format:'teloa.business-object-type/v2' as const,domain:scope,id:'ticket',version:'1.0.0',title:'工单',unit:'条',lead:'核对工单',sourceId:initial.candidate.sources[0]!.sourceId,fields}
 const page={id:'tickets',kind:'records' as const,title:'工单列表',objectType:'ticket',fields:['name'],allowCreate:true,allowEdit:true,allowArchive:true}
 const revise=async(draftId:string,expectedRevision:number,patch:unknown)=>{
  const draft=await drafts.revise(actor,{requestId:randomUUID(),draftId,expectedRevision,patch})
  const review=await preview.preview(actor,{draftId,expectedRevision:draft.revision})
  const result=await configuration.apply(actor,{requestId:randomUUID(),draftId,expectedRevision:draft.revision,expectedBaseVersion:draft.baseVersion,previewReceipt:review.receipt})
  return {draft,result}
 }
 const start=await revise(initial.id,initial.revision,{upsertDefinitions:[{kind:'object-type',definition:object}],upsertPages:[page],homePageId:page.id})
 actor.scopeIds=[scope]
 const board=readBusinessConfigurationCandidateV2(start.draft.candidate),app={...applicationDefinition(),companionSkills:[]}
 const publish=async(version:string,options:{
  title?:string;board?:BusinessConfigurationCandidateV2;source?:'upload'|'other';app?:typeof app;trustPublisher?:string;namespace?:string
 }={})=>{
  const configurationVersion=options.board?version:'1.0.0',application=options.app??app
  const manifest={format:'teloa.business-package/v5',purpose:'team',id:'ticket-team',identity:{namespace:options.namespace??'example.team',name:'tickets'},
   title:options.title??'工单团队',version,domain:'support',scope,description:'处理工单',resources:[
    {id:'configuration',identity:{namespace:'example.team',name:'configuration'},kind:'business-configuration',title:'工单配置',version:configurationVersion,required:true,source:{kind:'local',path:'configuration.json'}},
    ...withApp?[{id:'logs',identity:application.identity,kind:'application',title:application.title,version:application.version,required:true,source:{kind:'local',path:'app.json'}}]:[],
   ],relations:[],entrypoints:[]}
  const files=[file('teloa.json',manifest),file('configuration.json',{format:'teloa.business-dashboard-resource/v1',id:'configuration',version:configurationVersion,configuration:options.board??board}),
   ...withApp?[file('app.json',application)]:[]]
  const commit=hash(files.map(item=>[item.path,Buffer.from(item.bytes).toString('base64')]))
  const release=options.source==='upload'?{kind:'upload',name:'同身份本地上传'}:
   {kind:'github',owner:'example',repo:options.source==='other'?'another':'tickets',requestedRef:'v'+version,resolvedCommit:commit.slice(0,40),archiveHash:commit}
  return (await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:release,manifestPath:'teloa.json',files,
   ...options.trustPublisher?{trust:normalizeMarketSourceTrust(undefined,options.trustPublisher)}:{}})).content
 }
 const baseline=await publish('1.0.0'),space=await spaces.current(owner)
 const load=await loads.createForConfiguration(owner,{requestId:randomUUID(),contentId:baseline.id,contentHash:baseline.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}},
  {scope,version:start.result.version,hash:start.result.configurationHash})
 const history=new TeamConfigurationRevisionService(pool),head=async()=>(await history.current(actor,{scope})).revision!
 const view=()=>service.get(owner,{loadId:load.id})
 const input=async(changes:IndustryAutomaticUpdateKind[],minimumVersion='1.0.1',maximumVersion='1.9.9')=>{
  const current=await view()
  return {requestId:randomUUID(),loadId:load.id,expectedVersion:current.version,policy:{sourceKey:current.sources[0]!.key,minimumVersion,maximumVersion,changes}}
 }
 const enable=async(changes:IndustryAutomaticUpdateKind[],min?:string,max?:string)=>service.set(owner,await input(changes,min,max))
 const records=new BusinessRecordService(pool,identity,{definitions,warehouse:new BusinessWarehouseService(pool,identity),references:new BusinessSnapshotReferenceService(pool,identity)})
 return {owner,scope,market,baseline,actor,load,loads,store,definitions,configuration,service,ports,handler,seal,head,view,input,enable,publish,board,object,page,drafts,revise,app,records}
}

test('默认提示，浏览器配置授权后只采用范围内的同源版本，并发原请求只产生一条修订',async()=>{
 const f=await fixture(),before=await f.head(),initial=await f.view()
 const record=await f.records.create(f.actor,{requestId:randomUUID(),scope:f.scope,type:'ticket',title:'已有工单',summary:'保留',fields:[{name:'name',value:'已有工单'}]})
 const nextObject={...f.object,version:'1.0.1',fields:[...f.object.fields,{name:'priority',label:'优先级',type:'text',from:'优先级',required:false}]}
 const candidate=await f.publish('1.0.1',{board:readBusinessConfigurationCandidateV2({...f.board,definitions:[{kind:'object-type',definition:nextObject}]})})
 await f.publish('1.2.0',{title:'本地上传',source:'upload'})
 await f.publish('1.3.0',{title:'其他上游',source:'other'})
 await f.publish('1.8.0',{title:'同编号的另一个包',namespace:'another.team'})
 await f.publish('2.0.0',{title:'超出版本范围'})
 assert.equal(initial.policy,null)
 await f.service.pump(f.owner,signal());assert.deepEqual(await f.head(),before)
 const input=await f.input(['optional-fields'])
 await assert.rejects(f.handler('industry-automatic-updates/set',input,undefined as never),{code:'teloa/forbidden'})
 await assert.rejects(f.handler('industry-automatic-updates/set',input,{assertCurrent:(()=>{
  let reads=0;return ()=>{if(++reads===3)throw new WorkError('teloa/forbidden','本人连接已变化')}
 })()}),{code:'teloa/forbidden'})
 assert.equal((await f.view()).policy,null)
 const receipt=await f.handler('industry-automatic-updates/set',input,f.seal)
 assert.deepEqual(await f.handler('industry-automatic-updates/set',input,f.seal),receipt)
 await assert.rejects(f.service.set(f.owner,{...input,requestId:randomUUID()}),{code:'teloa/version-conflict'})
 await Promise.all([f.service.pump(f.owner,signal()),f.service.pump(f.owner,signal())])
 const adopted=await f.head(),result=await f.view(),current=await f.configuration.current(f.actor,{scope:f.scope})
 assert.equal(adopted.version,before.version+1)
 assert.equal(adopted.snapshot.packages[0]!.contentId,candidate.id)
 assert.deepEqual(JSON.parse(current!.leaves[0]!.body),nextObject)
 assert.deepEqual(result.observation,{candidateVersion:'1.0.1',state:'adopted'})
 assert.equal(result.activeLoadId,adopted.snapshot.packages[0]!.loadId)
 assert.deepEqual(await f.records.get(f.actor,{scope:f.scope,type:'ticket',id:record.id}),record)
 await f.publish('1.0.2',{title:'变更类型不在策略内'})
 await f.service.pump(f.owner,signal())
 assert.deepEqual((await f.view()).observation,{candidateVersion:'1.0.2',state:'review',reason:'scope'})
 assert.deepEqual(await f.head(),adopted)
 const restore=new TeamConfigurationRestoreService(pool,identity,new RoleService(pool,identity),new RoleLifecycleService(pool,identity),
  {authorize:async()=>f.seal},new TeamBusinessConfigurationRestore(f.store,f.definitions,identity),
  undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,f.market))
 const preview=await restore.preview(f.actor,{scope:f.scope,version:before.version})
 assert.ok(preview.blockers.some(blocker=>blocker.code==='business-data-incompatible'),'回滚仍沿现有记录兼容检查')
})

test('新应用操作与缺少身份绑定都不静默采用',async()=>{
 const f=await fixture(true),before=await f.head()
 await f.enable(['metadata'])
 await f.publish('1.0.1',{title:'同源安全说明'})
 await f.service.pump(f.owner,signal())
 assert.deepEqual((await f.view()).observation,{candidateVersion:'1.0.1',state:'review',reason:'dependencies'})
 assert.equal(f.app.capabilities.kind,'http')
 if(f.app.capabilities.kind!=='http')throw Error('预期 HTTP 应用')
 const app={...f.app,version:'1.1.0',capabilities:{...f.app.capabilities,operations:[...f.app.capabilities.operations,
  {...f.app.capabilities.operations[0]!,id:'export',title:'新导出',path:'/export'}]}}
 await f.publish('1.0.2',{app})
 await f.service.pump(f.owner,signal())
 assert.deepEqual((await f.view()).observation,{candidateVersion:'1.0.2',state:'review',reason:'permissions'})
 assert.deepEqual(await f.head(),before)
})

test('删除字段、相同版本内容歧义和本地页面冲突保留人工预览',async()=>{
 const f=await fixture(),before=await f.head()
 await f.enable(['presentation','optional-fields'])
 await f.publish('1.0.1',{board:readBusinessConfigurationCandidateV2({...f.board,
  definitions:[{kind:'object-type',definition:{...f.object,version:'1.0.1',fields:f.object.fields.slice(0,1)}}]})})
 await f.service.pump(f.owner,signal())
 assert.equal((await f.view()).observation?.reason,'structure')
 assert.deepEqual(await f.head(),before)
 const draft=await f.drafts.begin(f.actor,{requestId:randomUUID(),scope:f.scope})
 await f.revise(draft.id,draft.revision,{upsertPages:[{...f.page,title:'本地页面'}]})
 const local=await f.head()
 await f.publish('1.0.2',{board:{...f.board,pages:[{...f.page,title:'上游页面'}]}})
 await f.service.pump(f.owner,signal())
 assert.equal((await f.view()).observation?.reason,'conflict')
 await f.publish('1.0.2',{board:{...f.board,pages:[{...f.page,title:'上游页面'}]},trustPublisher:'另一发布方声明'})
 await f.service.pump(f.owner,signal())
 assert.equal((await f.view()).observation?.reason,'ambiguous')
 assert.deepEqual(await f.head(),local)
})

test('调度取到候选后关闭策略会阻止提交；回执失败可重试，恢复后的版本不会被旧策略重新升级',async()=>{
 const f=await fixture(),before=await f.head()
 await f.enable(['metadata'])
 await f.publish('1.0.1',{title:'更新说明'})
 const stopped=new IndustryAutomaticUpdateService(pool,{...f.ports,loads:{source:f.loads.source,getInTransaction:f.loads.getInTransaction.bind(f.loads),
  upgrade:async(...args)=>{
   const view=await f.view()
   await f.service.set(f.owner,{requestId:randomUUID(),loadId:f.load.id,expectedVersion:view.version,policy:null})
   return f.loads.upgrade(...args)
  },
 }})
 await stopped.pump(f.owner,signal());assert.equal((await f.view()).policy,null);assert.deepEqual(await f.head(),before)
 await f.enable(['metadata'])
 await pool.query(`create function test_automatic_receipt_failure() returns trigger language plpgsql as $$
   begin if new.observation->>'state'='adopted' then raise exception '自动采用回执写入失败'; end if; return new; end $$;
   create trigger test_automatic_receipt_failure before update on teloa_industry_automatic_update_policies
   for each row execute function test_automatic_receipt_failure()`)
 try{await assert.rejects(f.service.pump(f.owner,signal()),/回执写入失败/)}
 finally{await pool.query('drop trigger test_automatic_receipt_failure on teloa_industry_automatic_update_policies; drop function test_automatic_receipt_failure()')}
 assert.deepEqual(await f.head(),before)
 assert.equal((await f.view()).observation,null)
 await f.service.pump(f.owner,signal())
 assert.equal((await f.head()).version,before.version+1)
 assert.equal((await f.view()).observation?.state,'adopted')
 const restore=new TeamConfigurationRestoreService(pool,identity,new RoleService(pool,identity),new RoleLifecycleService(pool,identity),
  {authorize:async()=>f.seal},new TeamBusinessConfigurationRestore(f.store,f.definitions,identity),
  undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,f.market))
 const preview=await restore.preview(f.actor,{scope:f.scope,version:before.version})
 assert.deepEqual(preview.blockers,[])
 const restored=await restore.confirm(f.actor,{scope:f.scope,version:before.version,requestId:randomUUID(),previewHash:preview.previewHash})
 assert.equal(restored.result.snapshot.packages[0]!.contentId,f.baseline.id)
 await f.service.pump(f.owner,signal())
 assert.deepEqual(await f.head(),restored.result)
 assert.equal((await f.service.get(f.owner,{loadId:restored.result.snapshot.packages[0]!.loadId})).policy,null)
})

test('市场更新页按需读取自动采用设置，保存后由宿主采用并可打开当前版本',{timeout:60_000},async t=>{
 const f=await fixture(),candidate=await f.publish('1.0.1',{title:'候选团队'})
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url))
 const temporary=await mkdtemp(join(root,'.runtime-automatic-updates-'))
 t.after(()=>rm(temporary,{recursive:true,force:true}))
 const entry=join(temporary,'fixture.tsx')
 await writeFile(entry,`import React from 'react';
 import {createRoot} from 'react-dom/client';
 import {IndustryUpdatePreview} from '${client}IndustryUpdatePreview.tsx';
 import {createIndustryLoadApi} from '${client}industry-load-api.ts';
 import {createMarketContentApi} from '${client}market-content-api.ts';
 import {I18nProvider} from '${client}i18n/provider.tsx';
 import {translateMessage} from '${client}i18n/messages.ts';
 import css from '${client}MarketPage.module.css';
 const call=async(endpoint,payload)=>{const result=await (await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})})).json();if(!result.ok)throw Error(result.message);return result.value};
 const loads=createIndustryLoadApi(call),market=createMarketContentApi(call);
 const item=(id,hash,manifest)=>({id,hash,manifest,version:manifest.version,title:manifest.title,kind:'bundle',contentStorage:{contentId:id,loaded:false,createdAt:new Date().toISOString()}});
 const baseline=item(${JSON.stringify(f.baseline.id)},${JSON.stringify(f.baseline.hash)},${JSON.stringify(f.baseline.metadata)});
 const candidate=item(${JSON.stringify(candidate.id)},${JSON.stringify(candidate.hash)},${JSON.stringify(candidate.metadata)});
 const snapshot={locale:'zh-CN',dshLocale:'zh-CN',revision:1};
 const i18n={subscribe:()=>()=>{},getSnapshot:()=>snapshot,t:(key,params)=>translateMessage('zh-CN',key,params)};
 function App(){const [rows,setRows]=React.useState([${JSON.stringify(f.load)}]);
  return <main className={css.page}><IndustryUpdatePreview item={candidate} items={[baseline,candidate]} spaces={[]} context={{industryRoles:[],tasks:[],plans:[]}}
  open={()=>{}} loads={rows} upgrade={async()=>{}} rolesReady rolesFailed={false} refreshRoles={()=>{}} hydrate={market.hydrate}
  automaticUpdates={loads.automaticUpdates} refreshLoads={async()=>setRows(await loads.list())}/></main>}
 createRoot(document.getElementById('root')).render(<I18nProvider runtime={i18n}><App/></I18nProvider>);
 `)
 const built=await build({root,configFile:false,logLevel:'silent',plugins:[{
  name:'forbid-host-crypto',enforce:'pre',resolveId(id){if(id==='node:crypto')return '\0forbid-host-crypto'},
  load(id){if(id==='\0forbid-host-crypto')return "function blocked(){throw Error('浏览器不允许调用宿主摘要算法')} export {blocked as createHash,blocked as createPublicKey,blocked as verify}"},
 }],define:{'process.env.NODE_ENV':'"development"'},
  build:{write:false,minify:false,lib:{entry,name:'IndustryAutomaticUpdateFixture',formats:['iife']}}})
 const outputs=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output' in bundle?bundle.output:[])
 const script=outputs.flatMap(row=>row.type==='chunk'?[row.code]:[]).join('\n')
 const css=outputs.flatMap(row=>row.type==='asset'&&row.fileName.endsWith('.css')?[String(row.source)]:[]).join('\n')
 const loadHandler=createIndustryLoadsHandler(f.owner,async()=>f.loads)
 const contentHandler=createMarketContentHandler(f.owner,async()=>({
  import:f.market.import.bind(f.market),get:f.market.get.bind(f.market),getImport:f.market.getImport.bind(f.market),list:f.market.list.bind(f.market),
  importGithub:async()=>{throw Error('已有固定候选')},importGithubSkill:async()=>{throw Error('已有固定候选')},
 }))
 const browser=await loadPlaywright().chromium.launch(launchOptions())
 t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:844}}),calls:string[]=[],errors:string[]=[]
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{
  const path=new URL(route.request().url()).pathname
  if(path==='/')return route.fulfill({contentType:'text/html; charset=utf-8',
   body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px}body{margin:0}'+css+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(path==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(path!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON()
  calls.push(endpoint)
  try{
   const value=endpoint.startsWith('industry-automatic-updates/')?await f.handler(endpoint,payload,f.seal):
    endpoint.startsWith('market-content/')?await contentHandler(endpoint,payload):await loadHandler(endpoint,payload)
   return route.fulfill({json:{ok:true,value}})
  }catch(error){return route.fulfill({json:{ok:false,message:(error as Error).message}})}
 })
 await page.goto('http://127.0.0.1/')
 await page.getByRole('combobox',{name:'更新目标业务空间'}).selectOption(f.load.id)
 const panel=page.getByText('自动采用设置',{exact:true})
 await panel.waitFor()
 assert.equal(calls.filter(endpoint=>endpoint==='industry-automatic-updates/get').length,0)
 await panel.click()
 await page.getByText('当前只提示更新',{exact:true}).waitFor()
 await page.getByLabel('最高版本（含）').fill('1.0.5')
 await page.getByRole('checkbox',{name:'发布说明和分类'}).check()
 await page.getByRole('button',{name:'保存并启用'}).click()
 await page.getByText('自动采用已启用',{exact:true}).waitFor()
 assert.equal((await f.view()).policy?.maximumVersion,'1.0.5')
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await f.service.pump(f.owner,signal())
 await page.getByRole('button',{name:'刷新采用状态'}).click()
 await page.getByText('已自动采用 1.0.1。',{exact:true}).waitFor()
 await page.getByRole('button',{name:'查看当前采用版本'}).click()
 const current=(await f.view()).activeLoadId
 await page.waitForFunction((expected:string)=>document.querySelector<HTMLSelectElement>('[aria-label="更新目标业务空间"]')?.value===expected,current)
 assert.equal(calls.filter(endpoint=>endpoint==='industry-loads/list').length,1)
 assert.deepEqual(errors,[])
})
