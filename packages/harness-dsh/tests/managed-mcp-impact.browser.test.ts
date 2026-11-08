import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import type {ManagedMcpUsage} from '@teloa/contract'
import {customMcpAuthorizationFixture} from './fixtures/custom-mcp-authorization.ts'
// @ts-expect-error 复用工作树无头浏览器加载器。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'
const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url))
let browser:Awaited<ReturnType<ReturnType<typeof loadPlaywright>['chromium']['launch']>>,script:string
const entry=`import React from'react';import{createRoot}from'react-dom/client';import{CustomMcpConnectionRoute}from'${client}CustomMcpConnectionRoute.tsx';import{McpConnectionView}from'${client}McpConnectionView.tsx';import{createManagedMcpConnectionApi}from'${client}mcp-connections-api.ts';import{I18nProvider}from'${client}i18n/provider.tsx';import{translateMessage}from'${client}i18n/messages.ts';
const api=createManagedMcpConnectionApi((method,payload)=>window.realHandler(method,payload)),snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(k,p)=>translateMessage('zh-CN',k,p),getSnapshot:()=>snapshot,subscribe:()=>()=>{}},catalog={id:'custom.reuse_source',version:'1',compatibility:{status:'verified'},connector:{serverName:'reuse_source',title:{'zh-CN':'原只读来源',en:'Source'},auth:{kind:'none'}}};createRoot(document.getElementById('root')).render(<I18nProvider runtime={runtime}>{window.catalogMode?<McpConnectionView catalogId='custom.reuse_source' entry={catalog} api={api} onBack={()=>{}}/>:<CustomMcpConnectionRoute catalogId='custom.reuse_source' api={api} close={()=>{window.closedByApp=true}}/>}</I18nProvider>);`
before(async()=>{
 const virtual=root+'__managed_mcp_impact.tsx',result=await build({root,configFile:false,logLevel:'error',plugins:[{name:'mcp-impact',resolveId:id=>id.endsWith('mcp-impact')?virtual:null,load:id=>id===virtual?entry:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,lib:{entry:'mcp-impact',formats:['iife'],name:'McpImpact'},rollupOptions:{external:(id:string)=>id.startsWith('node:')}}})
 const bundle=Array.isArray(result)?result[0]:result;assert.ok(bundle&&'output'in bundle);script=bundle.output.find(row=>row.type==='chunk')!.code;browser=await loadPlaywright().chromium.launch(launchOptions())
})
after(async()=>{await browser?.close()})
const use=(scope:string):ManagedMcpUsage=>({serverName:'reuse_source',kind:'team',id:scope,scope,title:scope+' 团队',state:'active',revision:'1'})
async function mount(handler:(method:string,payload:unknown)=>Promise<unknown>,catalog=false){
 const page=await browser.newPage(),errors:string[]=[];page.setDefaultTimeout(6000);page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',(route:{abort:()=>Promise<void>})=>route.abort());await page.setContent('<!doctype html><html><body><div id="root"></div></body></html>')
 await page.exposeFunction('realHandler',handler);await page.evaluate((catalog:boolean)=>Reflect.set(window,'catalogMode',catalog),catalog);await page.addScriptTag({content:script});return {page,errors}
}
test('自定义连接显示跨团队影响；新增使用方时原点击零写入，重新核对后能修改',async t=>{
 const usages=[use('SOC'),use('AppSec')],f=await customMcpAuthorizationFixture(t,'none',{list:async()=>usages})
 const {page,errors}=await mount(f.managed.handler);t.after(()=>page.close())
 const usage=page.getByRole('region',{name:'连接使用范围'});await usage.getByText('SOC 团队',{exact:true}).waitFor();await usage.getByText('AppSec 团队',{exact:true}).waitFor()
 const before=await f.state(),writes=f.writes();usages.push(use('Finance'))
 await page.getByRole('checkbox',{name:'read_b',exact:true}).uncheck();await page.getByRole('button',{name:'添加并连接 / 更新连接',exact:true}).click()
 const alert=page.getByRole('alert');await alert.waitFor();assert.equal(f.writes(),writes);assert.deepEqual(await f.state(),before);assert.equal(f.managed.isConnected('reuse_source'),true)
 await alert.getByRole('button').click();await usage.getByText('Finance 团队',{exact:true}).waitFor()
 await page.getByRole('checkbox',{name:'read_b',exact:true}).uncheck();await page.getByRole('button',{name:'添加并连接 / 更新连接',exact:true}).click()
 await page.waitForFunction(()=>{const button=document.querySelector('form button[type=submit]');return button instanceof HTMLButtonElement&&!button.disabled})
 assert.deepEqual((await f.state())._customAuthorization.readOnlyTools,['read_a']);assert.equal(f.managed.isConnected('reuse_source'),true);assert.deepEqual(errors,[])
})
test('自定义连接按展示摘要断开并重连；删除确认使用新的实际摘要',async t=>{
 const usages=[use('SOC'),use('AppSec')],f=await customMcpAuthorizationFixture(t,'none',{list:async()=>usages}),{page,errors}=await mount(f.managed.handler);t.after(()=>page.close())
 await page.getByRole('region',{name:'连接使用范围'}).getByText('AppSec 团队',{exact:true}).waitFor()
 await page.getByRole('button',{name:'断开连接',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('[role=status]')?.textContent?.includes('已连接'));assert.equal(f.managed.isConnected('reuse_source'),false)
 await page.getByRole('button',{name:'添加并连接 / 更新连接',exact:true}).click();await page.getByText('已连接，发现 2 个工具',{exact:true}).waitFor()
 await page.getByRole('button',{name:'删除连接',exact:true}).click();await page.getByRole('button',{name:'确认删除连接与认证',exact:true}).click()
 await page.waitForFunction(()=>Reflect.get(window,'closedByApp')===true);assert.deepEqual(await f.managed.handler('mcp-connections/list',{}),{items:[]});assert.deepEqual(errors,[])
})
test('目录连接页面也保留影响预览，断开后的重连使用更新后的摘要',async t=>{
 const usages=[use('SOC'),use('AppSec')],f=await customMcpAuthorizationFixture(t,'none',{list:async()=>usages}),{page,errors}=await mount(f.managed.handler,true);t.after(()=>page.close())
 await page.getByRole('region',{name:'连接使用范围'}).getByText('AppSec 团队',{exact:true}).waitFor()
 await page.getByRole('button',{name:'断开',exact:true}).click();await page.getByRole('button',{name:'测试连接',exact:true}).waitFor();assert.equal(f.managed.isConnected('reuse_source'),false)
 await page.getByRole('button',{name:'测试连接',exact:true}).click();await page.getByRole('button',{name:'断开',exact:true}).waitFor();assert.equal(f.managed.isConnected('reuse_source'),true);assert.deepEqual(errors,[])
})
