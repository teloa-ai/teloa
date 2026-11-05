import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer,type ServerResponse} from 'node:http'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import type {Conversation} from '@teloa/contract'
// @ts-expect-error 使用仓库固定的浏览器加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'

const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url))
const row=(id:string):Conversation=>({id:'work-'+id,ownerId:'owner',title:'工作 '+id,scopeIds:['general'],version:1,status:'ready',sessionId:id,requestedSessionId:id,createdAt:'2026-11-01T00:00:00Z'})

test('真实目录与最近工作在新建回执、慢分页和身份重验期间稳定；重复请求受限',{timeout:45000},async t=>{
 const rows=Array.from({length:34},(_,i)=>row(String(i)))
 const entry=`import React,{useEffect,useSyncExternalStore} from 'react';import {createRoot} from 'react-dom/client';
 import {BindingClient} from '${client}binding-client.ts';import {WorkDirectory} from '${client}WorkDirectory.tsx';import {WorkNavigation} from '${client}WorkNavigation.tsx';
 import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';import {createDialogueOrganization} from '${client}dialogue-organization.ts';
 import {readNativeSessionForOpening} from '${client}native-session-opening.ts';import tokens from '${client}theme-tokens.module.css';import {prototypeThemes} from '${client}../brand/prototype-theme.ts';
 Object.entries(prototypeThemes.dark).forEach(([key,value])=>document.body.style.setProperty(key,value));document.body.classList.add(tokens.tokens);
 const noop=()=>{},listeners=new Set(),initial=${JSON.stringify(rows)},memory=new Map(),organization=createDialogueOrganization({getItem:key=>memory.get(key)??null,setItem:(key,value)=>memory.set(key,value)});
 let native={phase:'ready',byId:Object.fromEntries(initial.map((row,i)=>[row.sessionId,{id:row.sessionId,title:row.title,blank:false,running:false,updatedAt:100+i}])),ids:initial.map(row=>row.sessionId)};
 const audit=window.loadingAudit={nativeReads:0,identityReads:0,opened:undefined,roleHeld:false,releaseRole:noop};
 const sessions={list:{getSnapshot:()=>native},refresh:async()=>{audit.nativeReads++},binding:()=>undefined,subagentAddress:()=>undefined};
 const useSessions=select=>select(useSyncExternalStore(listener=>{listeners.add(listener);return()=>listeners.delete(listener)},()=>native));
 const work=new BindingClient({listPage:async(input,signal)=>{const response=await fetch('/page?offset='+(input.cursor??0),{signal});if(!response.ok)throw Error('目录读取失败');return response.json()},
 create:async input=>{const response=await fetch('/create',{method:'POST',body:JSON.stringify(input)}),row=await response.json();native={...native,byId:{...native.byId,[row.sessionId]:{id:row.sessionId,title:row.title,blank:true,running:false,updatedAt:200}},ids:[...native.ids,row.sessionId]};for(const listener of listeners)listener();void work.refreshDirectory();return row},
 adopt:id=>readNativeSessionForOpening(sessions,id),current:()=>audit.opened,open:id=>{audit.opened=id},isNativeChild:()=>false,block:noop});
 const managed={ready:true,baseline:true,archived:[],workspaces:[],pending:{}},management={subscribe:()=>noop,getSnapshot:()=>managed};
 const searchState={status:'ready',items:[],hasMore:false},search={subscribe:()=>noop,getSnapshot:()=>searchState,clear:noop,run:async()=>{}};
 const groupSnapshot={status:'ready',items:[]},groups={subscribe:()=>noop,getSnapshot:()=>groupSnapshot,refresh:async()=>{}};
 const roles=[{id:'employee',name:'小林',kind:'employee',avatarKey:'general'}],objectApi={bySession:async id=>{audit.identityReads++;if(audit.roleHeld&&id==='0')await new Promise(resolve=>audit.releaseRole=resolve);return id==='0'?[{kind:'role',sessionId:id,objectId:'employee',active:true}]:[]}};
 const snapshot={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={getSnapshot:()=>snapshot,subscribe:()=>noop,t:(key,params)=>translateMessage('zh-CN',key,params)},actions=new Proxy({},{get:()=>noop});
 Object.assign(audit,{snapshot:()=>work.getDirectorySnapshot(),refresh:()=>work.refreshDirectory()});
 function App(){useEffect(()=>{void work.refreshDirectory()},[]);return <I18nProvider runtime={runtime}><button id="create" onClick={()=>work.create()}>新建任务对话</button><div id="layout">
 <div id="navigation"><WorkNavigation work={work} management={management} useSessions={useSessions} view="tasks" colorScheme="dark" actions={actions} create={noop} creating={false} needCount={0} createTask={noop} createGroup={noop} openTwin={async()=>{}} setTheme={noop}/></div>
 <WorkDirectory organization={organization} work={work} management={management} search={search} groups={groups} roles={roles} objectApi={objectApi} useSessions={useSessions} current={undefined} onOpened={noop} focusRequest={0} onClose={noop} openGroup={noop} createGroup={noop}/></div></I18nProvider>};createRoot(document.getElementById('root')).render(<App/>);`
 const virtual=root+'__conversation_loading_fixture.tsx'
 const result=await build({configFile:false,root,logLevel:'error',plugins:[{name:'conversation-loading',resolveId:id=>id.endsWith('conversation-loading')?virtual:null,load:id=>id===virtual?entry:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:')},lib:{entry:'conversation-loading',name:'ConversationLoading',formats:['iife']}}})
 const output=Array.isArray(result)?result[0]:result;assert.ok(output&&'output'in output)
 const js=output.output.find(item=>item.type==='chunk')!.code,css=output.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')
 let hold=false,fail=false,held:ServerResponse|undefined,pageReads=0,creates=0
 const reply=(res:ServerResponse,offset:number)=>{res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({items:rows.slice(offset,offset+16),...(offset+16<rows.length?{nextCursor:String(offset+16)}:{})}))}
 const server=createServer(async(req,res)=>{
  if(req.url?.startsWith('/page?')){pageReads++;const offset=Number(new URL(req.url,'http://fixture').searchParams.get('offset'));if(hold&&offset===16){held=res;return}if(fail){res.writeHead(503).end();return}reply(res,offset);return}
  if(req.url==='/create'){creates++;let body='';for await(const chunk of req)body+=chunk;const created={...row('new'),requestId:JSON.parse(body).requestId};rows.push(created);res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify(created));return}
  res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><html lang="zh-CN"><body><div id="root"></div></body></html>')
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>{held?.destroy();server.closeAllConnections();server.close()})
 const address=server.address();assert.ok(address&&typeof address==='object');const origin='http://127.0.0.1:'+address.port
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close());const page=await browser.newPage({viewport:{width:1440,height:800}});t.after(()=>page.close());page.setDefaultTimeout(5000)
 const errors:string[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message));await page.route('**/*',(route:any)=>new URL(route.request().url()).origin===origin?route.continue():route.abort())
 await page.goto(origin);await page.addStyleTag({content:css+'\nbody{font:14px var(--teloa-design-font);background:var(--teloa-background);color:var(--teloa-text)}#layout{display:flex;height:730px}#navigation{width:240px;display:flex}#navigation>aside{width:240px}[data-teloa-pane=directory]{width:340px;height:730px}'});await page.addScriptTag({content:js})
 const directory=page.locator('[data-teloa-pane=directory]'),recent=page.locator('#navigation [class*=recentOpen]')
 await page.waitForFunction(()=>(window as any).loadingAudit?.identityReads===34)
 await directory.getByRole('button',{name:'员工',exact:true}).click();await directory.locator('[data-session-id="0"]').waitFor()
 assert.deepEqual(await recent.allTextContents(),['工作 33','工作 32','工作 31']);assert.equal(await recent.first().isVisible(),true);assert.equal(pageReads,3)
 const baseline=await directory.locator('[data-session-id="0"]').boundingBox()
 await page.evaluate(()=>{const audit=(window as any).loadingAudit;audit.flickers=[];audit.roleHeld=true;const sample=()=>{const recent=Array.from(document.querySelectorAll('#navigation [class*=recentOpen]')).map(node=>node.textContent).join('|');if(recent!=='工作 33|工作 32|工作 31'||!document.querySelector('[data-session-id="0"]'))audit.flickers.push(recent)};audit.observer=new MutationObserver(sample);audit.observer.observe(document.getElementById('layout')!,{childList:true,subtree:true,characterData:true})})
 hold=true;await page.locator('#create').click();await page.waitForFunction(()=>(window as any).loadingAudit.opened==='new');await page.waitForTimeout(80)
 assert.ok(held);assert.equal(pageReads,5,'订阅与创建共用一轮，慢后页不被取消并重启')
 assert.equal(await page.evaluate(()=>(window as any).loadingAudit.identityReads),34,'整轮目录尚未完成时不重新扫描员工关联')
 assert.deepEqual(await recent.allTextContents(),['工作 33','工作 32','工作 31']);assert.deepEqual(await directory.locator('[data-session-id="0"]').boundingBox(),baseline)
 hold=false;reply(held!,16);held=undefined
 await page.waitForFunction(()=>(window as any).loadingAudit.snapshot().refreshing===false&&(window as any).loadingAudit.identityReads===68)
 assert.equal(pageReads,6);assert.equal(await page.evaluate(()=>(window as any).loadingAudit.nativeReads),0)
 assert.equal(await directory.locator('[data-session-id="0"]').isVisible(),true,'慢员工关联不撤下已确认条目')
 await page.evaluate(()=>{const audit=(window as any).loadingAudit;audit.roleHeld=false;audit.releaseRole()})
 await page.evaluate(()=>new Promise<void>(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))))
 assert.deepEqual(await page.evaluate(()=>(window as any).loadingAudit.flickers),[])
 await page.evaluate(()=>(window as any).loadingAudit.observer.disconnect())
 if(process.env.TELOA_TEST_CAPTURE_DIR)await page.screenshot({path:process.env.TELOA_TEST_CAPTURE_DIR+'/conversation-loading-stable.png'})
 fail=true;await page.evaluate(()=>(window as any).loadingAudit.refresh());await directory.getByRole('alert').waitFor()
 assert.deepEqual(await recent.allTextContents(),['工作 33','工作 32','工作 31']);assert.equal(await directory.locator('[data-session-id="0"]').isVisible(),true)
 fail=false;rows.splice(0);await page.evaluate(()=>(window as any).loadingAudit.refresh());assert.equal(await recent.count(),0);assert.equal(await directory.locator('[data-session-id]').count(),0)
 assert.equal(creates,1);assert.deepEqual(errors,[])
})
