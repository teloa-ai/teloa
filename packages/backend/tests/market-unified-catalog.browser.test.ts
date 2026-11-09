import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {randomUUID} from 'node:crypto'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {MarketContentStore,initializeMarketContents} from '../src/market/content-store.ts'
import {OfficialCatalogService} from '../src/market/official-catalog.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {createMarketLibraryHandler} from '../../harness-dsh/src/market-library.ts'
import {createMarketContentHandler,encodeReceipt} from '../../harness-dsh/src/market-content.ts'
import {createMarketCatalogHandler} from '../../harness-dsh/src/market-catalog.ts'
import {createMarketModuleCatalogHandler} from '../../harness-dsh/src/market-module-catalog.ts'
import {unifiedMarketSnapshot,unifiedUpstreamEntry} from './fixtures/unified-market-snapshot.ts'
import {adoptRemoteUpstreamEntries} from '../src/market/official-upstream.ts'
// @ts-expect-error 本工作树的真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('统一市场：独立目录与包模块去重，全量筛选、详情返回缓存、安装隔离、窄屏及刷新失败',{timeout:90000},async t=>{
 useLocalContainerRuntime();adoptRemoteUpstreamEntries([unifiedUpstreamEntry()])
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-remote-modules-'))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:container.getConnectionUri()})
 t.after(async()=>{await pool.end();await container.stop()});await initializeMarketContents(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),catalog=new OfficialCatalogService(market,unifiedMarketSnapshot())
 const libraryHandler=createMarketLibraryHandler(owner,async()=>library),moduleHandler=createMarketModuleCatalogHandler(owner,async()=>catalog)
 const catalogHandler=createMarketCatalogHandler(owner,async()=>({list:(actor,input)=>catalog.list(actor,input),add:(actor,input)=>catalog.add(actor,input),addRole:async()=>assert.fail('取得定义不能创建员工')}),encodeReceipt)
 const contentHandler=createMarketContentHandler(owner,async()=>({import:(actor,input)=>market.import(actor,input),get:(actor,input)=>market.get(actor,input),getImport:(actor,input)=>market.getImport(actor,input),list:(actor,input)=>market.list(actor,input),importGithub:async()=>assert.fail('不访问外网'),importGithubSkill:async()=>assert.fail('不访问外网')}))
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';
import {MarketLibraryProvider} from '${client}MarketLibraryInstall.tsx';import {createMarketLibraryApi} from '${client}market-library-api.ts';
import {MarketModuleCatalogProvider} from '${client}market-module-catalog-context.tsx';import {createMarketModuleCatalogApi} from '${client}market-module-catalog-api.ts';
import {createMarketCatalogApi} from '${client}market-catalog-api.ts';import {createMarketContentApi} from '${client}market-content-api.ts';
import {MarketCatalogSection} from '${client}MarketCatalogSection.tsx';import {MarketModuleDirectory} from '${client}MarketModuleDirectory.tsx';import {MarketModuleNavigation} from '${client}MarketModuleNavigation.tsx';import {marketModuleType} from '${client}market-module-index.ts';
import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const call=async(endpoint,payload)=>{const response=await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})});const result=await response.json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};
const library=createMarketLibraryApi(call,{read:()=>localStorage.getItem('install'),write:value=>localStorage.setItem('install',value),clear:()=>localStorage.removeItem('install')}),modules=createMarketModuleCatalogApi(call),catalog=createMarketCatalogApi(call),content=createMarketContentApi(call);
const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
function App(){const [kind,setKind]=React.useState('skill'),[query,setQuery]=React.useState(''),[selected,setSelected]=React.useState(''),[items,setItems]=React.useState([]);const type=marketModuleType(kind);return <I18nProvider runtime={runtime}><MarketLibraryProvider api={library}><MarketModuleCatalogProvider api={modules}><MarketModuleNavigation kind={kind} select={value=>{setKind(value);setQuery('')}}/>{selected?<><button onClick={()=>setSelected('')}>返回模块</button><MarketCatalogSection api={catalog} query="" initialEntryId={selected} onBack={()=>setSelected('')} openContent={async()=>{}}/></>:type&&<MarketModuleDirectory catalogApi={catalog} type={type} items={items} query={query} onQueryChange={setQuery} open={()=>{}} openContent={async()=>{}} openCatalog={setSelected} importCatalog={async source=>{await catalog.add(source.entryId,{version:source.version,treeHash:source.treeHash});setItems(await content.list())}}/>}</MarketModuleCatalogProvider></MarketLibraryProvider></I18nProvider>}
createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'RemoteModulesFixture',formats:['iife']}}})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output' in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(8000)
 const errors:string[]=[],calls:{endpoint:string;payload:any}[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message))
 let failRead=false
 await page.route('**/*',async(route:any)=>{
  const url=new URL(route.request().url())
  if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px;--teloa-font-caption:.85rem;--teloa-text:#ddd;--teloa-muted:#aaa;--teloa-border:#555;--teloa-background:#222;--teloa-surface:#333;--teloa-focus:#e9c56b;--teloa-leading-body:1.5}body{margin:16px;background:#222;color:#ddd;font-family:system-ui}button{font:inherit}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(url.pathname==='/rpc'){
   const {endpoint,payload}=route.request().postDataJSON();calls.push({endpoint,payload})
   if((endpoint==='market-modules/list'||endpoint==='market-catalog/list')&&failRead)return route.fulfill({json:{ok:false,code:'teloa/storage-unavailable',message:'暂时离线'}})
   try{
    const value=endpoint==='market-catalog/ranking'?{asOf:new Date().toISOString(),entries:[]}:endpoint==='market-modules/list'?await moduleHandler(payload):endpoint.startsWith('market-library/')?await libraryHandler(endpoint,payload):endpoint.startsWith('market-catalog/')?await catalogHandler(endpoint,payload):await contentHandler(endpoint,payload)
    return route.fulfill({json:{ok:true,value}})
   }catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
  }
  return route.abort()
 })
 await page.goto('http://127.0.0.1/')
 const panel=page.getByRole('region',{name:'技能',exact:true}),cards=panel.locator('[data-module]'),search=panel.getByRole('textbox',{name:'搜索模块'})
 await panel.getByText('58 项资源',{exact:true}).waitFor();assert.equal(await cards.count(),50)
 assert.equal(calls.filter(row=>row.endpoint==='market-catalog/list').length,2)
 assert.equal(calls.filter(row=>row.endpoint==='market-modules/list').length,2)
 assert.equal(await page.getByRole('region',{name:'发现更多资源'}).count(),0)
 await panel.getByRole('button',{name:'再显示 50 项'}).click();assert.equal(await cards.count(),58)
 await search.fill('独立方法 054');assert.equal(await cards.count(),1,'搜索覆盖尚未展示的完整目录')
 await search.fill('独立方法 000');assert.equal(await cards.count(),1,'公共模块两次引用与独立目录只有一张卡片')
 await cards.first().locator('summary').click()
 assert.equal(await panel.getByRole('button',{name:'取得来源内容',exact:true}).count(),1)
 await panel.getByRole('button',{name:'查看来源与详情'}).last().click()
 await page.getByRole('dialog').getByText('独立方法 000',{exact:true}).first().waitFor()
 assert.equal(calls.filter(row=>row.endpoint==='market-catalog/list').length,2,'详情复用同一份目录')
 await page.keyboard.press('Escape');await cards.first().waitFor()
 assert.equal(await search.inputValue(),'独立方法 000');assert.equal(calls.filter(row=>row.endpoint==='market-catalog/list').length,2)
 await cards.first().locator('summary').click();await panel.getByRole('button',{name:'取得来源内容',exact:true}).click()
 await panel.getByRole('button',{name:'安装此版本',exact:true}).waitFor()
 assert.equal(await cards.count(),1);assert.equal((await library.list(owner,{})).total,0)
 await panel.getByText('资源库未安装',{exact:true}).waitFor()
 await panel.getByRole('button',{name:'安装此版本',exact:true}).click();await panel.getByText('模块已安装到个人资源库。',{exact:true}).waitFor()
 assert.equal((await library.list(owner,{})).total,1)
 await panel.getByRole('button',{name:'已安装',exact:true}).click();await search.fill('');assert.equal(await cards.count(),1)
 await panel.getByRole('button',{name:'目录',exact:true}).click();await panel.getByText('58 项资源',{exact:true}).waitFor()
 await page.getByRole('combobox',{name:'资源类型'}).selectOption('employees')
 const employees=page.getByRole('region',{name:'员工',exact:true});await employees.getByText('1 项资源',{exact:true}).waitFor()
 assert.equal(await employees.locator('[data-module]').count(),1,'派生员工与所属团队里的同一员工只显示一次')
 await page.getByRole('combobox',{name:'资源类型'}).selectOption('apps')
 const apps=page.getByRole('region',{name:'应用模块',exact:true});await apps.getByText('1 项资源',{exact:true}).waitFor()
 await page.getByRole('combobox',{name:'资源类型'}).selectOption('skill')
 failRead=true;await panel.getByRole('button',{name:'刷新远程目录'}).click()
 await panel.getByRole('alert').filter({hasText:'独立资源目录读取失败'}).waitFor()
 await panel.getByRole('alert').filter({hasText:'远程模块目录读取失败'}).waitFor()
 await panel.getByText('58 项资源',{exact:true}).waitFor();await search.fill('独立方法 054');assert.equal(await cards.count(),1)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'/tmp/teloa-unified-catalog-acceptance.png'})
 assert.deepEqual(errors,[])
})
