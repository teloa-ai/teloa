import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {Context} from '@deepseek-ai/cordis'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {createManagedMcpConnectionHandler,type ManagedConnectorEntry,type ManagedMcpConnectionRecord} from '../src/managed-mcp-connections.ts'
// @ts-expect-error 共用本工作树的浏览器加载器。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

const root=fileURLToPath(new URL('../../../',import.meta.url)),client=join(root,'packages/client/ui-workbench/src/client/'),label={'zh-CN':'本地资料',en:'Local references'}
const entry:ManagedConnectorEntry={format:'teloa.market-catalog-entry/v1',id:'test.local-references',kind:'connector',delivery:'managed',version:'1.0.0',taxonomy:{functions:['automation'],industries:['general']},upstream:null,connector:{serverName:'local_references',title:label,summary:label,auth:{kind:'none'},recipe:{transport:'stdio',package:'@teloa/mcp-reference',version:'1.0.0',integrity:'sha512-'+'A'.repeat(86)+'==',bin:'lib/main.js',args:[]},tools:[{name:'list_references',description:label,readOnly:true}],upstreamUrl:'https://example.test'},modifications:[],license:{spdx:'MIT',files:['LICENSE']},compatibility:{status:'verified',teloa:'>=0.2.0',dsh:'0.1.7-rc.1',conditions:[]},requires:{tools:[],network:false,runtimes:[]},review:{status:'approved',reviewedAt:'2026-09-25',reviewer:'Teloa'},packageLock:{lockfileVersion:3,packages:{}}}

test('实际连接页面与宿主：一次明确许可运行真实 stdio；撤销停止进程；旧程序摘要不能启动新版',{timeout:90000},async t=>{
 const runtime=await mkdtemp(join(tmpdir(),'teloa-program-browser-')),ctx=new Context(),current=structuredClone(entry)
 t.after(async()=>{await ctx.fiber.dispose();await rm(runtime,{recursive:true,force:true})})
 await ctx.plugin(SystemPrompt);await ctx.plugin(ToolRuntime)
 let installs=0
 const managed=createManagedMcpConnectionHandler(ctx,runtime,()=>current,async()=>{installs++;return join(root,'packages/mcp-reference/lib/main.js')});t.after(()=>managed.dispose())
 const source=`import React from 'react';import {createRoot} from 'react-dom/client';import {McpConnectionView} from '${client}McpConnectionView.tsx';import {createManagedMcpConnectionApi} from '${client}mcp-connections-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';import {ThemePresenter} from '${client}theme-presenter.ts';import tokens from '${client}theme-tokens.module.css';
 new ThemePresenter().apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20}});document.getElementById('root').className=tokens.tokens;document.body.style.background='var(--teloa-background)';document.body.style.color='var(--teloa-text)';
 const api=createManagedMcpConnectionApi(async(endpoint,payload)=>{const response=await fetch('/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint,payload})}),result=await response.json();if(!response.ok)throw Object.assign(Error(result.message),result);return result});
 const state={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={getSnapshot:()=>state,subscribe:()=>()=>{},t:(key,params)=>translateMessage('zh-CN',key,params)};
 createRoot(document.getElementById('root')).render(<I18nProvider runtime={runtime}><McpConnectionView entry={${JSON.stringify(entry)}} catalogId='${entry.id}' api={api} onBack={()=>{}}/></I18nProvider>);`
 const id=root+'__local_program_browser.tsx',built=await build({configFile:false,root,logLevel:'error',resolve:{alias:{'@teloa/contract':join(root,'packages/contract/src/index.ts')}},plugins:[{name:'local-program-browser',enforce:'pre',resolveId:value=>value.endsWith('local-program-browser')?id:null,load:value=>value===id?source:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(value:string)=>value.startsWith('node:')},lib:{entry:'local-program-browser',name:'LocalProgram',formats:['iife']}}})
 const bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle)
 const script=bundle.output.find(item=>item.type==='chunk')!.code,styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:844},colorScheme:'dark'}),errors:string[]=[],calls:{endpoint:string;payload:Record<string,unknown>}[]=[]
 page.setDefaultTimeout(10000);page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('https://program.test/**',async(route:any)=>{
  const request=route.request()
  if(request.method()==='POST'){
   const input=request.postDataJSON();calls.push(input)
   try{await route.fulfill({contentType:'application/json',body:JSON.stringify(await managed.handler(input.endpoint,input.payload))})}
   catch(error){const e=error as {message:string;code?:string;details?:unknown};await route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({message:e.message,code:e.code,details:e.details})})}
  }else await route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><body style="font-size:20px"><div id="root"></div></body></html>'})
 })
 const mount=async()=>{await page.goto('https://program.test/');await page.addStyleTag({content:styles});await page.addScriptTag({content:script});await page.getByRole('region',{name:'本地程序运行许可'}).waitFor()}
 await mount()
 assert.equal(installs,0);assert.ok(calls.every(call=>['mcp-connections/list','mcp-connections/program'].includes(call.endpoint)))
 await page.getByRole('button',{name:'允许运行并连接',exact:true}).waitFor()
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await page.screenshot({path:'/tmp/teloa-mcp-program-permission.png',fullPage:true})
 await page.getByRole('button',{name:'允许运行并连接',exact:true}).click();await page.getByText('list_references',{exact:true}).waitFor()
 assert.equal(installs,1);assert.equal(managed.isConnected('local_references'),true)
 const sent=calls.filter(call=>['mcp-connections/add','mcp-connections/connect'].includes(call.endpoint));assert.equal(sent.length,2);assert.match(String(sent[0]!.payload.expectedProgramDigest),/^[a-f0-9]{64}$/);assert.equal(sent[1]!.payload.expectedProgramDigest,sent[0]!.payload.expectedProgramDigest)
 const record=(await managed.handler('mcp-connections/list',{}) as {items:ManagedMcpConnectionRecord[]}).items[0]!
 assert.equal(record.program?.permission,'granted')
 await page.getByRole('button',{name:'撤销运行许可并停止程序',exact:true}).click();await page.getByRole('button',{name:'允许运行并连接',exact:true}).waitFor()
 assert.equal(managed.isConnected('local_references'),false);assert.ok(!ctx.tools.schemas().some(schema=>schema.name.startsWith('mcp__local_references__')))
 await managed.restoreConnections();assert.equal(installs,1)
 await mount();await page.getByRole('button',{name:'允许运行并连接',exact:true}).click();await page.getByText('list_references',{exact:true}).waitFor();assert.equal(installs,2);assert.equal(calls.filter(call=>call.endpoint==='mcp-connections/add').length,1)
 await page.getByRole('button',{name:'撤销运行许可并停止程序',exact:true}).click();await page.getByRole('button',{name:'允许运行并连接',exact:true}).waitFor()
 current.packageLock={lockfileVersion:3,packages:{changed:{version:'2.0.0'}}}
 await page.getByRole('button',{name:'允许运行并连接',exact:true}).click();await page.getByRole('alert').waitFor()
 assert.equal(installs,2);assert.equal(managed.isConnected('local_references'),false);assert.deepEqual(errors,[])
})
