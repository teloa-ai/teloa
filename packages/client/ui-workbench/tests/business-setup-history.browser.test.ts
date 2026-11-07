import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {build} from 'vite'
// @ts-expect-error 本工作树浏览器夹具。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'
const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),hash='a'.repeat(64)
let browser:any,temp:string,script:string,css:string
before(async()=>{
 temp=await mkdtemp(join(root,'.runtime-setup-history-'))
 await writeFile(join(temp,'entry.tsx'),`
 import React from 'react';import {createRoot} from 'react-dom/client';import {BusinessSetupHistoryPanel} from '${client}BusinessSetupHistoryPanel.tsx';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
 const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(k,p)=>translateMessage('zh-CN',k,p),subscribe:()=>()=>{},getSnapshot:()=>snapshot},f=window.historyFixture={history:[],details:[],restores:[]};
 const api={setupHistory:input=>new Promise((resolve,reject)=>f.history.push({input,resolve,reject})),setupHistoryVersion:input=>new Promise((resolve,reject)=>f.details.push({input,resolve,reject}))};
 function App(){const [scope,setScope]=React.useState('support');f.scope=setScope;return <I18nProvider runtime={runtime}><BusinessSetupHistoryPanel api={api} scope={scope} onRestore={async(version,hash,selection)=>{f.restores.push({version,hash,selection});if(f.failRestore)throw Error('丢回包')}}/></I18nProvider>};createRoot(document.getElementById('root')).render(<App/>);
 `)
 const result=await build({configFile:false,root,logLevel:'error',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'entry.tsx'),name:'SetupHistory',formats:['iife']}}})
 const bundle=Array.isArray(result)?result[0]:result;assert.ok(bundle&&'output'in bundle)
 script=bundle.output.find(item=>item.type==='chunk')!.code;css=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[item.source]:[]).join('\n')
 browser=await loadPlaywright().chromium.launch(launchOptions())
})
after(async()=>{await browser?.close();if(temp)await rm(temp,{recursive:true,force:true})})
const history=(scope='support')=>({scope,currentVersion:3,beforeVersion:null,items:[{version:3,hash,title:'当前配置',pages:1,createdAt:'2026-11-08T00:00:00Z',restoration:{sourceVersion:1,sourceHash:hash,selection:{kind:'resources',resources:[{kind:'object-type',localId:'ticket'}]},status:'customized'}},{version:1,hash,title:'原配置',pages:1,createdAt:'2026-11-07T00:00:00Z'}]})
const detail=(scope='support')=>({scope,version:1,hash,currentVersion:3,currentHash:hash,resources:[{kind:'object-type',localId:'ticket',title:'工单',inTarget:true,inCurrent:true},{kind:'page',localId:'tickets',title:'工单页面',inTarget:true,inCurrent:true},{kind:'page',localId:'new-page',title:'后来新增页面',inTarget:false,inCurrent:true}]})
async function mount(t:any){const page=await browser.newPage();page.setDefaultTimeout(5000);t.after(()=>page.close());await page.route('**/*',(route:any)=>route.abort());await page.setContent('<html lang="zh-CN"><div id="root" style="max-width:540px;margin:20px"></div></html>');await page.addStyleTag({content:css});await page.addScriptTag({content:script});await page.waitForFunction(()=>(window as any).historyFixture.history.length===1);await page.evaluate((data:any)=>(window as any).historyFixture.history[0].resolve(data),history());await page.getByText('当前配置 · v3',{exact:true}).waitFor();return page}
test('浏览历史不预取资源正文；展开后缓存详情，明确选择单项或批量才准备恢复',async t=>{
 const page=await mount(t)
 await page.getByText('定制组合（来源 v1）',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>(window as any).historyFixture.details.length),0)
 await page.getByRole('button',{name:'选择恢复资源',exact:true}).click();await page.waitForFunction(()=>(window as any).historyFixture.details.length===1)
 await page.evaluate((value:any)=>(window as any).historyFixture.details[0].resolve(value),detail())
 await page.getByRole('checkbox',{name:'工单 · 对象类型',exact:true}).check()
 assert.equal(await page.getByRole('checkbox',{name:/工单页面/}).isChecked(),false)
 await page.getByRole('button',{name:'恢复所选资源并复核',exact:true}).click()
 assert.deepEqual(await page.evaluate(()=>(window as any).historyFixture.restores),[{version:1,hash,selection:{kind:'resources',resources:[{kind:'object-type',localId:'ticket'}]}}])
})
test('详情失败保留版本列表，重试与重复展开复用缓存；恢复丢回包保留批次选择',async t=>{
 const page=await mount(t)
 await page.getByRole('button',{name:'选择恢复资源',exact:true}).click();await page.evaluate(()=>(window as any).historyFixture.details[0].reject(Error('离线')));await page.getByRole('alert').waitFor()
 await page.getByText('原配置 · v1',{exact:true}).waitFor();await page.getByRole('button',{name:'选择恢复资源',exact:true}).click()
 await page.waitForFunction(()=>(window as any).historyFixture.details.length===2);await page.evaluate((data:any)=>(window as any).historyFixture.details[1].resolve(data),detail())
 await page.getByRole('button',{name:'全选',exact:true}).waitFor();await page.getByRole('button',{name:'选择恢复资源',exact:true}).click()
 assert.equal(await page.evaluate(()=>(window as any).historyFixture.details.length),2)
 await page.getByRole('button',{name:'全选',exact:true}).click();assert.equal(await page.getByRole('checkbox',{checked:true}).count(),3)
 await page.getByText(/此版本中不存在，将移除当前定义/).waitFor()
 await page.evaluate(()=>(window as any).historyFixture.failRestore=true)
 await page.getByRole('button',{name:'恢复所选资源并复核',exact:true}).click();await page.getByRole('alert').waitFor()
 assert.equal(await page.getByRole('checkbox',{checked:true}).count(),3);assert.equal(await page.getByRole('checkbox').first().isDisabled(),true)
 await page.getByRole('button',{name:'恢复所选资源并复核',exact:true}).click()
 const restores=await page.evaluate(()=>(window as any).historyFixture.restores);assert.equal(restores.length,2);assert.deepEqual(restores[0],restores[1])
 await page.screenshot({path:'/tmp/teloa-config-restore-history.png',fullPage:true})
})
test('切换业务使旧资源详情迟答失效，不能泄漏到新业务选择中',async t=>{
 const page=await mount(t)
 await page.getByRole('button',{name:'选择恢复资源',exact:true}).click();await page.evaluate(()=>(window as any).historyFixture.scope('other'))
 await page.waitForFunction(()=>(window as any).historyFixture.history.length===2);await page.evaluate((data:any)=>(window as any).historyFixture.history[1].resolve(data),{scope:'other',currentVersion:1,beforeVersion:null,items:[]})
 await page.evaluate((data:any)=>(window as any).historyFixture.details[0].resolve(data),detail())
 await page.waitForTimeout(50);assert.equal(await page.getByRole('checkbox').count(),0);assert.equal(await page.evaluate(()=>(window as any).historyFixture.restores.length),0)
})
