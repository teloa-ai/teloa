import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {build} from 'vite'
import {Context} from '@deepseek-ai/cordis'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {createManagedMcpConnectionHandler,type ManagedConnectorEntry,type ManagedMcpConnectionRecord} from '../src/managed-mcp-connections.ts'
import {memoryCredentialPort} from '../src/managed-mcp-credentials.ts'
// @ts-expect-error 共用本工作树的浏览器加载器。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

const root=fileURLToPath(new URL('../../../',import.meta.url)),client=join(root,'packages/client/ui-workbench/src/client/'),label={'zh-CN':'本地资料',en:'Local references'}
const entry:ManagedConnectorEntry={format:'teloa.market-catalog-entry/v1',id:'test.local-references',kind:'connector',delivery:'managed',version:'1.0.0',taxonomy:{functions:['automation'],industries:['general']},upstream:null,connector:{serverName:'local_references',title:label,summary:label,auth:{kind:'secret',vars:[{target:'env',envVarName:'TOKEN',label:{'zh-CN':'测试密钥',en:'Test key'},required:true}]},recipe:{transport:'stdio',package:'@teloa/mcp-reference',version:'1.0.0',integrity:'sha512-'+'A'.repeat(86)+'==',bin:'lib/main.js',args:[]},tools:[{name:'list_references',description:label,readOnly:true}],upstreamUrl:'https://example.test'},modifications:[],license:{spdx:'MIT',files:['LICENSE']},compatibility:{status:'verified',teloa:'>=0.2.0',dsh:'0.1.7-rc.1',conditions:[]},requires:{tools:[],network:false,runtimes:[]},review:{status:'approved',reviewedAt:'2026-09-25',reviewer:'Teloa'},packageLock:{lockfileVersion:3,packages:{}}}

test('实际页面补填与更新认证：真实子进程使用新值，旧许可复用，失败／关闭／并发撤销不自动继续',{timeout:120000},async t=>{
 const runtime=await mkdtemp(join(tmpdir(),'teloa-credential-browser-')),ctx=new Context(),current=structuredClone(entry)
 t.after(async()=>{await ctx.fiber.dispose();await rm(runtime,{recursive:true,force:true})})
 Object.assign(ctx,{credentials:memoryCredentialPort()})
 await ctx.plugin(SystemPrompt);await ctx.plugin(ToolRuntime)
 const marker=join(runtime,'started.txt'),runner=join(runtime,'server.mjs')
 await writeFile(runner,`import {appendFile} from 'node:fs/promises';const marker=process.env.TOKEN==='alpha-test-token'?'A':process.env.TOKEN==='beta-test-token'?'B':null;if(!marker)throw Error('unexpected test credential');await appendFile(${JSON.stringify(marker)},marker);await import(${JSON.stringify(pathToFileURL(join(root,'packages/mcp-reference/lib/main.js')).href)});`)
 const usages:{serverName:string;kind:'run';id:string;scope:string;title:string;state:string;revision:string}[]=[]
 let installs=0
 const managed=createManagedMcpConnectionHandler(ctx,runtime,()=>current,async()=>{installs++;return runner},undefined,{list:async()=>usages});t.after(()=>managed.dispose())
 const preview=await managed.handler('mcp-connections/program',{catalogId:entry.id}) as {program:{digest:string}}
 const registered=await managed.handler('mcp-connections/add',{catalogId:entry.id,expectedProgramDigest:preview.program.digest}) as ManagedMcpConnectionRecord
 const beforePermission=JSON.parse(await readFile(join(runtime,'mcp','connections.json'),'utf8')).connections[0]._programPermission
 const source=`import React from 'react';import {createRoot} from 'react-dom/client';import {McpConnectionView} from '${client}McpConnectionView.tsx';import {createManagedMcpConnectionApi} from '${client}mcp-connections-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';import {ThemePresenter} from '${client}theme-presenter.ts';import tokens from '${client}theme-tokens.module.css';
 new ThemePresenter().apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20}});document.getElementById('root').className=tokens.tokens;document.body.style.background='var(--teloa-background)';document.body.style.color='var(--teloa-text)';
 const api=createManagedMcpConnectionApi(async(endpoint,payload)=>{const response=await fetch('/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint,payload})}),result=await response.json();if(!response.ok)throw Object.assign(Error(result.message),result);return result});
 const state={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={getSnapshot:()=>state,subscribe:()=>()=>{},t:(key,params)=>translateMessage('zh-CN',key,params)};
 const root=createRoot(document.getElementById('root'));window.credentialFixture={close:()=>root.render(<p>已关闭连接设置</p>)};root.render(<I18nProvider runtime={runtime}><McpConnectionView entry={${JSON.stringify(entry)}} catalogId='${entry.id}' api={api} onBack={()=>{}}/></I18nProvider>);`
 const id=root+'__local_program_browser.tsx',built=await build({configFile:false,root,logLevel:'error',resolve:{alias:{'@teloa/contract':join(root,'packages/contract/src/index.ts')}},plugins:[{name:'local-program-browser',enforce:'pre',resolveId:value=>value.endsWith('local-program-browser')?id:null,load:value=>value===id?source:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(value:string)=>value.startsWith('node:')},lib:{entry:'local-program-browser',name:'LocalProgram',formats:['iife']}}})
 const bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle)
 const script=bundle.output.find(item=>item.type==='chunk')!.code,styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 let mode:'normal'|'fail-response'|'revoke'|'hold'='normal',release:(()=>void)|undefined,arrived:(()=>void)|undefined
 const page=await browser.newPage({viewport:{width:390,height:844},colorScheme:'dark'}),errors:string[]=[],calls:{endpoint:string;payload:Record<string,unknown>}[]=[]
 page.setDefaultTimeout(10000);page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('https://program.test/**',async(route:any)=>{
  const request=route.request()
  if(request.method()==='POST'){
   const input=request.postDataJSON();calls.push(input)
   try{
    let result=await managed.handler(input.endpoint,input.payload)
    if(input.endpoint==='mcp-connections/update-credentials'){
     if(mode==='fail-response'){await route.fulfill({status:503,contentType:'application/json',body:JSON.stringify({code:'teloa/source-unavailable',message:'测试模拟回包丢失'})});return}
     if(mode==='revoke'){const saved=result as ManagedMcpConnectionRecord;await managed.handler('mcp-connections/revoke-program',{id:saved.id,expectedImpactDigest:saved.impact!.digest});result=await managed.handler('mcp-connections/get',{id:saved.id})}
     if(mode==='hold')await new Promise<void>(resolve=>{release=resolve;arrived?.()})
    }
    await route.fulfill({contentType:'application/json',body:JSON.stringify(result)})
   }
   catch(error){const e=error as {message:string;code?:string;details?:unknown};await route.fulfill({status:400,contentType:'application/json',body:JSON.stringify({message:e.message,code:e.code,details:e.details})})}
  }else await route.fulfill({contentType:'text/html',body:'<html lang="zh-CN"><body style="font-size:20px"><div id="root"></div></body></html>'})
 })
 const mount=async()=>{await page.goto('https://program.test/');await page.addStyleTag({content:styles});await page.addScriptTag({content:script});await page.getByRole('region',{name:'本地程序运行许可'}).waitFor()}
 let observed='';const assertIdentity=async(identity:'A'|'B')=>{const actual=await readFile(marker,'utf8');assert.equal(actual.slice(0,observed.length),observed);assert.match(actual.slice(observed.length),new RegExp('^'+identity+'+$'));observed=actual}
 await mount()
 assert.equal(installs,0);assert.equal(await page.getByLabel('测试密钥',{exact:true}).inputValue(),'')
 await page.getByLabel('测试密钥',{exact:true}).fill('alpha-test-token');await page.getByRole('button',{name:'测试连接',exact:true}).click();await page.getByText('list_references',{exact:true}).waitFor()
 assert.equal(installs,1);assert.equal(calls.filter(call=>call.endpoint==='mcp-connections/connect').length,1);await assertIdentity('A');assert.equal(calls.filter(call=>call.endpoint==='mcp-connections/add').length,0)
 const firstConnect=calls.find(call=>call.endpoint==='mcp-connections/connect')!;assert.equal(firstConnect.payload.expectedProgramDigest,undefined)
 usages.push({serverName:'local_references',kind:'run',id:'ongoing-run',scope:'sales',title:'进行中的工作',state:'active',revision:'1'});await mount()
 await page.getByRole('button',{name:'修改认证信息',exact:true}).click();await page.getByLabel('测试密钥',{exact:true}).fill('beta-test-token');await page.getByRole('button',{name:'测试连接',exact:true}).click()
 await page.getByText('仍有进行中的工作使用此连接。请等待完成，或手动结束这些工作后再更换认证信息。',{exact:true}).waitFor()
 assert.equal(managed.isConnected('local_references'),true);assert.equal(await readFile(marker,'utf8'),observed);assert.equal(installs,1)
 usages.length=0;await mount()
 await page.getByRole('button',{name:'修改认证信息',exact:true}).click();assert.equal(await page.getByLabel('测试密钥',{exact:true}).inputValue(),'')
 await page.getByLabel('测试密钥',{exact:true}).fill('beta-test-token');await page.getByRole('button',{name:'测试连接',exact:true}).click();await page.getByText('list_references',{exact:true}).waitFor()
 await assertIdentity('B');assert.equal(installs,2)
 assert.deepEqual(JSON.parse(await readFile(join(runtime,'mcp','connections.json'),'utf8')).connections[0]._programPermission,beforePermission)
 await mount();assert.equal(await page.getByLabel('测试密钥',{exact:true}).count(),0)
 await page.getByRole('button',{name:'修改认证信息',exact:true}).click();mode='fail-response';const priorConnects=calls.filter(call=>call.endpoint==='mcp-connections/connect').length
 await page.getByLabel('测试密钥',{exact:true}).fill('alpha-test-token');await page.getByRole('button',{name:'测试连接',exact:true}).click();await page.getByRole('alert').waitFor()
 assert.equal(calls.filter(call=>call.endpoint==='mcp-connections/connect').length,priorConnects);assert.equal(managed.isConnected('local_references'),false);assert.equal(await page.getByLabel('测试密钥',{exact:true}).inputValue(),'')
 mode='normal';await mount();assert.equal(await page.getByLabel('测试密钥',{exact:true}).count(),0)
 await page.getByRole('button',{name:'测试连接',exact:true}).click();await page.getByText('list_references',{exact:true}).waitFor();await assertIdentity('A')
 await page.getByRole('button',{name:'修改认证信息',exact:true}).click();mode='revoke'
 await page.getByLabel('测试密钥',{exact:true}).fill('beta-test-token');await page.getByRole('button',{name:'测试连接',exact:true}).click();await page.getByRole('alert').waitFor()
 assert.equal(managed.isConnected('local_references'),false);assert.equal(await readFile(marker,'utf8'),observed)
 assert.equal(calls.filter(call=>call.endpoint==='mcp-connections/connect').at(-1)!.payload.expectedProgramDigest,undefined)
 mode='normal';await mount();await page.getByRole('button',{name:'允许运行并连接',exact:true}).click();await page.getByText('list_references',{exact:true}).waitFor();await assertIdentity('B')
 await page.getByRole('button',{name:'修改认证信息',exact:true}).click();mode='hold';const held=new Promise<void>(resolve=>{arrived=resolve})
 await page.getByLabel('测试密钥',{exact:true}).fill('alpha-test-token');await page.getByRole('button',{name:'测试连接',exact:true}).click();await held
 const countBeforeClose=calls.length;await page.evaluate(()=>(window as any).credentialFixture.close());release!()
 await page.getByText('已关闭连接设置',{exact:true}).waitFor();await page.waitForTimeout(150)
 assert.equal(calls.length,countBeforeClose,'关闭后迟到的保存回包不再连接或读取旧配置');assert.equal(managed.isConnected('local_references'),false)
 assert.doesNotMatch(await page.evaluate(()=>JSON.stringify({...localStorage})),/alpha-test-token|beta-test-token/)
 const latest=await managed.handler('mcp-connections/get',{id:registered.id}) as ManagedMcpConnectionRecord
 assert.equal(latest.credentialState?.stored,true);assert.equal(latest.credentialState?.pending,false);assert.deepEqual(errors,[])
 await mount();await page.getByRole('button',{name:'修改认证信息',exact:true}).click()
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.screenshot({path:'/tmp/teloa-mcp-credentials.png',fullPage:true})
 assert.doesNotMatch(await readFile(join(runtime,'mcp','connections.json'),'utf8'),/alpha-test-token|beta-test-token/)
})
