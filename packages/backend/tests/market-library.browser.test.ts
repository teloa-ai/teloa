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
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {BusinessScopeService} from '../src/work/business-scopes.ts'
import {createMarketLibraryHandler} from '../../harness-dsh/src/market-library.ts'
// @ts-expect-error 使用工作树内真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('真实浏览器及 PG：窄屏安装和批量加入业务资料，断线后核对原请求',{timeout:60000},async t=>{
 useLocalContainerRuntime()
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-market-library-'))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:container.getConnectionUri()})
 t.after(async()=>{await pool.end();await container.stop()})
 await initializeTeloaDatabase(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),handler=createMarketLibraryHandler(owner,async()=>library)
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 await BusinessScopeService.ensure(pool,owner,{scope:'soc',title:'安全运营',kind:'domain',spaceId:space.id})
 const resources=Array.from({length:52},(_,i)=>({id:'manual-'+i,identity:{namespace:'example.security-operations',name:'manual-'+i},kind:'knowledge',title:(i===0?'包含长名称的安全运营参考资料与事件处理规则':'参考资料')+' '+i,version:'1.0.0',required:true,source:{kind:'local',path:'manual-'+i+'.md'}}))
 const manifest={format:'teloa.business-package/v5',id:'team',identity:{namespace:'example',name:'team'},title:'安全团队',version:'1.0.0',domain:'soc',scope:'soc',description:'参考资料',resources,relations:[],entrypoints:[]},file=(path:string,text:string)=>({path,bytes:new TextEncoder().encode(text)})
 const content=(await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'团队'},manifestPath:'teloa.json',files:[file('teloa.json',JSON.stringify(manifest)),...resources.map(resource=>file(resource.source.path,'# '+resource.title))],references:[]})).content
 const target={contentId:content.id,contentHash:content.hash}
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';
import {MarketLibraryProvider,MarketLibraryInstall} from '${client}MarketLibraryInstall.tsx';import {createMarketLibraryApi} from '${client}market-library-api.ts';
import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const journal=key=>({read:()=>localStorage.getItem(key),write:value=>localStorage.setItem(key,value),clear:()=>localStorage.removeItem(key)});
const api=createMarketLibraryApi(async(endpoint,payload)=>{const response=await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})});const result=await response.json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value},journal('install'),undefined,journal('knowledge'));
const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
function App(){const [shown,setShown]=React.useState(true),[resource,setResource]=React.useState('');return <I18nProvider runtime={runtime}><MarketLibraryProvider api={api}><button onClick={()=>setShown(value=>!value)}>{shown?'离开详情':'返回详情'}</button>{shown&&<MarketLibraryInstall {...${JSON.stringify(target)}} knowledgeSpaces={[{scope:'soc',title:'安全运营'}]} openResource={setResource}/>}<output data-resource>{resource}</output></MarketLibraryProvider></I18nProvider>}
createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'MarketLibraryFixture',formats:['iife']}}})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output' in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(8000)
 const errors:string[]=[],calls:{endpoint:string;payload:any}[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message))
 let failRead=true,dropWrite=true,dropKnowledge=true
 await page.route('**/*',async(route:any)=>{
  const url=new URL(route.request().url())
  if(url.pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px;--teloa-font-caption:.85rem;--teloa-text:#ddd;--teloa-muted:#aaa;--teloa-border:#555;--teloa-background:#222;--teloa-surface:#333;--teloa-focus:#e9c56b;--teloa-leading-body:1.5}body{margin:16px;background:#222;color:#ddd;font-family:system-ui}button{font:inherit}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(url.pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(url.pathname==='/rpc'){
   const {endpoint,payload}=route.request().postDataJSON();calls.push({endpoint,payload})
   if(endpoint==='market-library/inspect'&&failRead)return route.fulfill({json:{ok:false,code:'teloa/storage-unavailable',message:'暂时离线'}})
   try{
    const value=await handler(endpoint,payload)
    if(endpoint==='market-library/install'&&dropWrite){dropWrite=false;return route.abort()}
    if(endpoint==='market-library/prepare-knowledge'&&dropKnowledge){dropKnowledge=false;return route.abort()}
    return route.fulfill({json:{ok:true,value}})
   }catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
  }
  return route.abort()
 })
 await page.goto('http://127.0.0.1/')
 const panel=page.getByRole('region',{name:'模块安装'})
 await panel.getByText('安装状态未知',{exact:true}).waitFor();assert.equal(await panel.getByRole('checkbox').count(),0)
 failRead=false;await panel.getByRole('button',{name:'刷新状态'}).click();await panel.getByRole('checkbox',{name:'选择全部可安装模块'}).waitFor()
 assert.equal(await panel.getByRole('listitem').count(),50)
 await panel.getByRole('checkbox',{name:'选择全部可安装模块'}).check();await panel.getByRole('button',{name:'安装所选模块'}).click()
 await panel.getByRole('button',{name:'重试原安装请求'}).waitFor()
 assert.equal((await library.list(owner,{})).total,52)
 await panel.getByRole('button',{name:'重试原安装请求'}).click();await panel.getByText('模块已安装到个人资源库。',{exact:true}).waitFor()
 assert.equal(await panel.getByText('已安装到资源库',{exact:true}).count(),50)
 const writes=calls.filter(row=>row.endpoint==='market-library/install');assert.equal(writes.length,2);assert.equal(writes[0]!.payload.requestId,writes[1]!.payload.requestId);assert.equal(writes[0]!.payload.resourceIds.length,52)
 const reads=calls.filter(row=>row.endpoint==='market-library/inspect').length
 await page.getByRole('button',{name:'离开详情'}).click();await page.getByRole('button',{name:'返回详情'}).click();await panel.getByText('已安装到资源库',{exact:true}).first().waitFor()
 assert.equal(calls.filter(row=>row.endpoint==='market-library/inspect').length,reads)
 await panel.getByRole('button',{name:'再显示 50 项'}).click();assert.equal(await panel.getByRole('listitem').count(),52)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'/tmp/teloa-market-library-acceptance.png'})
 await page.reload();await panel.getByText('已安装到资源库',{exact:true}).first().waitFor()
 await panel.getByText('加入业务资料',{exact:true}).click()
 const knowledge=panel.getByRole('region',{name:'加入业务资料'})
 await knowledge.getByLabel('目标业务').selectOption('soc')
 await knowledge.getByRole('checkbox').nth(0).check()
 await knowledge.getByRole('checkbox').nth(1).check()
 await knowledge.getByRole('button',{name:'加入所选资料'}).click()
 await knowledge.getByRole('alert').waitFor()
 assert.equal((await pool.query('select 1 from teloa_market_knowledge_versions where owner_id=$1 and scope=$2',[owner,'soc'])).rowCount,2)
 await page.reload()
 await panel.getByText('加入业务资料',{exact:true}).click()
 await knowledge.getByRole('button',{name:'核对原请求'}).click()
 await knowledge.getByText('安全运营 · 2 项知识的加入记录已确认。',{exact:true}).waitFor()
 await knowledge.getByRole('button',{name:/查看资料/}).first().click()
 const selected=await page.locator('[data-resource]').textContent()
 assert.equal((await pool.query('select 1 from teloa_market_knowledge_versions where owner_id=$1 and resource_id=$2',[owner,selected])).rowCount,1)
 const preparations=calls.filter(row=>row.endpoint==='market-library/prepare-knowledge')
 assert.equal(preparations.length,2)
 assert.deepEqual(preparations[0]?.payload,preparations[1]?.payload)
 assert.equal((await pool.query('select 1 from teloa_industry_loads where owner_id=$1',[owner])).rowCount,0)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await panel.getByText('加入业务资料',{exact:true}).click()
 failRead=true;await panel.getByRole('button',{name:'刷新状态'}).click();await panel.getByRole('alert').waitFor()
 assert.equal(await panel.getByText('已安装到资源库',{exact:true}).count(),50,'失败保留已确认事实，不重置为未安装')
 assert.equal((await library.list(owner,{})).total,52);assert.deepEqual(errors,[])
 assert.ok(calls.every(row=>row.endpoint.startsWith('market-library/')))
})
