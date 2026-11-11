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
import {MarketLibraryService} from '../src/market/library.ts'
import {createMarketLibraryHandler} from '../../harness-dsh/src/market-library.ts'
import {createMarketContentHandler} from '../../harness-dsh/src/market-content.ts'
import {createMarketContentApi} from '../../client/ui-workbench/src/client/market-content-api.ts'
// @ts-expect-error 本工作树的真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('真实模块目录：PG 跨页安装事实、窄屏导航、全量筛选、返回缓存、重试及来源追溯',{timeout:90000},async t=>{
 useLocalContainerRuntime()
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-market-modules-'))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:container.getConnectionUri()})
 t.after(async()=>{await pool.end();await container.stop()});await initializeMarketContents(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),handler=createMarketLibraryHandler(owner,async()=>library)
 const resources=Array.from({length:106},(_,i)=>({id:'manual-'+i,identity:{namespace:'example.soc',name:'manual-'+i},kind:'knowledge',title:'运营参考资料 '+String(i).padStart(3,'0'),version:'1.0.0',required:true,taxonomy:{functions:['future-docs'],industries:['security']},source:{kind:'local',path:'manual-'+i+'.md'}}))
 const manifest={format:'teloa.business-package/v5',id:'team',identity:{namespace:'example',name:'team'},purpose:'team',title:'安全团队',version:'1.0.0',domain:'soc',scope:'soc',description:'参考资料',resources,relations:[],entrypoints:[]},file=(path:string,text:string)=>({path,bytes:new TextEncoder().encode(text)})
 const content=(await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'团队'},manifestPath:'teloa.json',files:[file('teloa.json',JSON.stringify(manifest)),...resources.map(resource=>file(resource.source.path,'# '+resource.title))],references:[]})).content
 await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:resources.slice(0,105).map(row=>row.id)})
 const contentHandler=createMarketContentHandler(owner,async()=>({import:(actor,input)=>market.import(actor,input),get:(actor,input)=>market.get(actor,input),getImport:(actor,input)=>market.getImport(actor,input),list:(actor,input)=>market.list(actor,input),importGithub:async()=>assert.fail('不访问外网'),importGithubSkill:async()=>assert.fail('不访问外网')}))
 const items=await createMarketContentApi(contentHandler).list();assert.equal(items[0]!.contentStorage?.loaded,false)
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';
import {MarketLibraryProvider} from '${client}MarketLibraryInstall.tsx';import {createMarketLibraryApi} from '${client}market-library-api.ts';
import {MarketModuleDirectory} from '${client}MarketModuleDirectory.tsx';import {MarketModuleNavigation} from '${client}MarketModuleNavigation.tsx';import {marketModuleType} from '${client}market-module-index.ts';
import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const api=createMarketLibraryApi(async(endpoint,payload)=>{const response=await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})});const result=await response.json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value},{read:()=>localStorage.getItem('install'),write:value=>localStorage.setItem('install',value),clear:()=>localStorage.removeItem('install')});
const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
function App(){const [kind,setKind]=React.useState('teams'),[query,setQuery]=React.useState(''),[shown,setShown]=React.useState(true),[source,setSource]=React.useState('');const type=marketModuleType(kind);return <I18nProvider runtime={runtime}><MarketLibraryProvider api={api}><MarketModuleNavigation kind={kind} select={value=>{setKind(value);setQuery('')}}/><button onClick={()=>setShown(value=>!value)}>{shown?'离开目录':'返回目录'}</button>{source&&<p role="note">来源：{source}</p>}{shown&&type&&<MarketModuleDirectory type={type} items={${JSON.stringify(items)}} query={query} onQueryChange={setQuery} open={setSource} openContent={async id=>setSource(id)}/>}</MarketLibraryProvider></I18nProvider>}
createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'MarketModulesFixture',formats:['iife']}}})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output' in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(8000)
 const errors:string[]=[],calls:{endpoint:string;payload:any}[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message))
 let failRead=true,dropWrite=true
 await page.route('**/*',async(route:any)=>{
  const url=new URL(route.request().url())
  if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px;--teloa-font-caption:.85rem;--teloa-text:#ddd;--teloa-muted:#aaa;--teloa-border:#555;--teloa-background:#222;--teloa-surface:#333;--teloa-focus:#e9c56b;--teloa-leading-body:1.5}body{margin:16px;background:#222;color:#ddd;font-family:system-ui}button{font:inherit}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(url.pathname==='/rpc'){
   const {endpoint,payload}=route.request().postDataJSON();calls.push({endpoint,payload})
   if(endpoint==='market-library/list'&&failRead)return route.fulfill({json:{ok:false,code:'teloa/storage-unavailable',message:'暂时离线'}})
   try{const value=await handler(endpoint,payload);if(endpoint==='market-library/install'&&dropWrite){dropWrite=false;return route.abort()}return route.fulfill({json:{ok:true,value}})}catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
  }
  return route.abort()
 })
 await page.goto('http://127.0.0.1/')
 assert.equal(await page.getByRole('combobox',{name:'资源类型'}).inputValue(),'teams')
 assert.equal(await page.getByRole('combobox',{name:'资源类型'}).locator('option').count(),15)
 await page.getByRole('combobox',{name:'资源类型'}).selectOption('knowledge')
 const panel=page.getByRole('region',{name:'知识',exact:true}),cards=panel.locator('[data-module]')
 await panel.getByText('安装状态未知',{exact:true}).first().waitFor();await panel.getByRole('button',{name:'已安装',exact:true}).click();assert.equal(await cards.count(),0)
 failRead=false;await panel.getByRole('button',{name:'刷新安装记录'}).click();await cards.first().waitFor();assert.equal(await cards.count(),50)
 assert.equal(calls.filter(row=>row.endpoint==='market-library/list').length,3,'首次失败一次；完整安装记录分两页读取')
 const search=panel.getByRole('textbox',{name:'搜索模块'})
 await search.fill('104');await panel.getByText('运营参考资料 104',{exact:true}).waitFor();assert.equal(await cards.count(),1)
 await search.fill('');await panel.getByRole('button',{name:'再显示 50 项'}).click();assert.equal(await cards.count(),100)
 await panel.getByRole('button',{name:'再显示 50 项'}).click();assert.equal(await cards.count(),105)
 await page.getByRole('combobox',{name:'资源类型'}).selectOption('skill');await page.getByRole('combobox',{name:'资源类型'}).selectOption('knowledge')
 await page.getByRole('button',{name:'离开目录'}).click();await page.getByRole('button',{name:'返回目录'}).click();await cards.first().waitFor()
 assert.equal(calls.filter(row=>row.endpoint==='market-library/list').length,3)
 await search.fill('105')
 await cards.first().getByText('资源库未安装',{exact:true}).waitFor()
 failRead=true;await panel.getByRole('button',{name:'刷新安装记录'}).click()
 await panel.getByRole('alert').waitFor()
 await cards.first().getByText('安装状态未知',{exact:true}).waitFor({timeout:3000})
 failRead=false;await panel.getByRole('button',{name:'刷新安装记录'}).click()
 await cards.first().getByText('资源库未安装',{exact:true}).waitFor()
 await cards.first().locator('summary').click();await panel.getByRole('button',{name:'查看来源与详情'}).click()
 assert.match(await page.getByRole('note').textContent(),new RegExp(content.id))
 await panel.getByRole('button',{name:'安装此版本'}).click();await panel.getByRole('button',{name:'重试原安装请求'}).click();await panel.getByText('模块已安装到个人资源库。',{exact:true}).waitFor()
 const writes=calls.filter(row=>row.endpoint==='market-library/install');assert.equal(writes.length,2);assert.equal(writes[0]!.payload.requestId,writes[1]!.payload.requestId)
 await panel.getByRole('button',{name:'已安装',exact:true}).click();assert.equal(await cards.count(),1)
 assert.equal((await library.list(owner,{})).total,106)
 await search.fill('');failRead=true;await panel.getByRole('button',{name:'刷新安装记录'}).click();await panel.getByRole('alert').waitFor();assert.equal(await cards.count(),50)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'/tmp/teloa-market-modules-acceptance.png'})
 await page.setViewportSize({width:1280,height:900});assert.equal(await page.getByRole('navigation').getByRole('button').first().textContent(),'AI 团队')
 assert.deepEqual(errors,[]);assert.ok(calls.every(row=>row.endpoint.startsWith('market-library/')))
})
