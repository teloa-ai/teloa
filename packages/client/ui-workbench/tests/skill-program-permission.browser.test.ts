import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {build} from 'vite'
// @ts-expect-error 复用仓库的无头浏览器加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'

test('已安装 Skill 的程序许可经真实 React 和客户端 API 核对，恢复和页面切换不会运行程序',{timeout:60000},async t=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-skill-program-permission-'))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 await writeFile(join(temp,'fixture.tsx'),`import React,{useMemo,useState} from 'react';import {createRoot} from 'react-dom/client';
import {RealSkillInstallations} from ${JSON.stringify(join(client,'RealSkillInstallations.tsx'))};
import {createSkillInstallApi} from ${JSON.stringify(join(client,'skill-install-api.ts'))};
import {createSkillProgramPermissionApi} from ${JSON.stringify(join(client,'skill-program-permission-api.ts'))};
import {skillProgramDigest} from ${JSON.stringify(join(root,'packages/contract/src/skill-program.ts'))};
import {I18nProvider} from ${JSON.stringify(join(client,'i18n/provider.tsx'))};import {translateMessage} from ${JSON.stringify(join(client,'i18n/messages.ts'))};
const a='11111111-1111-4111-8111-111111111111',b='22222222-2222-4222-8222-222222222222',owner='local:teloa-owner',at='2026-11-10T08:00:00.000Z',hash='a'.repeat(64);
const records=[a,b].map((id,index)=>({id,ownerId:owner,source:{kind:'atomic',contentId:id,contentHash:hash,resourceId:index?'plain-skill':'log-search',resourceVersion:'1.0.0'},bundleHash:hash,native:{name:index?'plain-skill':'log-search',description:'测试技能',modelInvocable:true,userInvocable:true,bodyHash:hash},state:'installed',version:2,createdAt:at,updatedAt:at}));
const source={skill:'log-search',installationId:a,bundleHash:hash},digest=skillProgramDigest(source),definition={source,digest,manifest:{format:'teloa.skill-program/v1',runtime:'node',scripts:[{id:'main',entry:'scripts/main.mjs',applications:[{application:'example.apps/logs',operation:'search'}]},{id:'long-'+ 's'.repeat(59),entry:'scripts/main.mjs',applications:[]}]}},views=new Map([[a,{installationId:a,availability:'enabled',availabilityVersion:1,definition,permission:null}],[b,{installationId:b,availability:'enabled',availabilityVersion:1,definition:null,permission:null}]]),receipts=new Map();
const fixture=window.fixture={a,b,calls:[],commands:[],nodeState:'unconfigured',nodeMalformed:false,lose:false,holdGet:window.testMode==='hold-get',holdChange:false,release:undefined,failGet:false,revoke:()=>{const view=views.get(a);view.permission={...view.permission,version:view.permission.version+1,state:'revoked'}},disable:()=>{views.get(a).availability='disabled';views.get(a).availabilityVersion++},uninstall:()=>{records.splice(0,1);views.delete(a)}};
const call=async(endpoint,payload)=>{
 fixture.calls.push({endpoint,payload:structuredClone(payload)});
 if(endpoint==='applications/executor')return {state:fixture.nodeState,...(fixture.nodeMalformed?{token:'synthetic-private-token'}:{})};
 if(endpoint==='skill-installations/get')return records.find(row=>row.id===payload.installationId);
 if(endpoint==='skill-installations/list')return {items:records,usages:[]};
 if(endpoint==='skill-programs/get'){
  if(fixture.failGet){fixture.failGet=false;throw Error('synthetic read failure')};const value=structuredClone(views.get(payload.installationId));
  if(fixture.holdGet&&payload.installationId===a){fixture.holdGet=false;return new Promise(resolve=>{fixture.release=()=>resolve(value)})};return value;
 }
 if(endpoint==='skill-programs/change'){
  fixture.commands.push(structuredClone(payload));const view=views.get(payload.installationId);let receipt=receipts.get(payload.requestId);
  if(!receipt){if(payload.expectedVersion!==(view.permission?.version??0))throw Object.assign(Error('conflict'),{rejected:true,code:'teloa/version-conflict'});view.permission={installationId:payload.installationId,digest,version:payload.expectedVersion+1,state:payload.action==='grant'?'granted':'revoked'};receipt={requestId:payload.requestId,permission:structuredClone(view.permission),createdAt:at};receipts.set(payload.requestId,receipt)};
  const result=structuredClone({receipt,current:view?.permission??null});if(fixture.lose){fixture.lose=false;throw Error('synthetic response lost')};if(fixture.holdChange){fixture.holdChange=false;return new Promise(resolve=>{fixture.release=()=>resolve(result)})};return result;
 }
 throw Error('unexpected endpoint '+endpoint);
};
const journal={read:()=>localStorage.getItem('skill-program-journal'),write:value=>localStorage.setItem('skill-program-journal',value),clear:()=>localStorage.removeItem('skill-program-journal')},snapshot={locale:'zh-CN',dshLocale:'zh-CN',revision:1},i18n={t:(key,params)=>translateMessage('zh-CN',key,params),getSnapshot:()=>snapshot,subscribe:()=>()=>{}};
function App(){const [epoch,setEpoch]=useState(0),[selected,setSelected]=useState(window.testMode==='plain'?b:a),api=useMemo(()=>createSkillInstallApi(call),[]),program=useMemo(()=>createSkillProgramPermissionApi(call,owner,journal),[epoch]);fixture.remount=()=>setEpoch(value=>value+1);fixture.select=setSelected;return <I18nProvider runtime={i18n}><RealSkillInstallations key={epoch} api={api} programPermissionApi={program} selected={selected} select={setSelected}/></I18nProvider>};createRoot(document.getElementById('root')).render(<App/>);
`)
 const built=await build({configFile:false,root,logLevel:'error',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:')},lib:{entry:join(temp,'fixture.tsx'),name:'SkillProgramPermissionFixture',formats:['iife']}}})
 const bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle)
 const script=bundle.output.find(item=>item.type==='chunk')!.code,styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n'),browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const mount=async(mode='normal')=>{
  const page=await browser.newPage({viewport:{width:1100,height:900}}),errors:string[]=[];page.setDefaultTimeout(6000);page.on('pageerror',(error:Error)=>errors.push(error.message))
  await page.route('**/*',(route:any)=>route.request().url()==='http://127.0.0.1/skill-program'?route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><body><div id="root"></div></body></html>'}):route.abort());await page.goto('http://127.0.0.1/skill-program');await page.evaluate((value:string)=>{(window as any).testMode=value},mode)
  if(styles)await page.addStyleTag({content:styles});await page.addScriptTag({content:script});const panel=page.getByRole('region',{name:'技能程序运行许可',exact:true});await panel.waitFor();return {page,panel,errors}
 }
 await t.test('仅详情加载声明，明确允许及撤销各发一次命令，不刷新目录或启动脚本',async()=>{
  const {page,panel,errors}=await mount();try{
   await panel.getByText('尚未允许此版本的程序运行。',{exact:true}).waitFor();await panel.getByText('example.apps/logs · search',{exact:true}).waitFor()
   assert.equal(await page.evaluate(()=>(window as any).fixture.commands.length),0)
   const before=await page.evaluate(()=>(window as any).fixture.calls.filter((row:any)=>row.endpoint==='skill-installations/list').length);assert.equal(before,1)
   assert.equal(await page.evaluate(()=>(window as any).fixture.calls.filter((row:any)=>row.endpoint==='skill-programs/get').length),1)
   await panel.getByRole('button',{name:'允许此版本的程序运行',exact:true}).click();await panel.getByText('已允许此版本的程序运行。',{exact:true}).waitFor()
   await panel.getByRole('button',{name:'撤销程序运行许可',exact:true}).click();await panel.getByText('已撤销此版本的程序运行许可。',{exact:true}).waitFor()
   const commands=await page.evaluate(()=>(window as any).fixture.commands);assert.equal(commands.length,2);assert.deepEqual(commands.map((row:any)=>row.action),['grant','revoke']);assert.deepEqual(commands.map((row:any)=>row.expectedVersion),[0,1])
   assert.deepEqual(Object.keys(commands[0]).sort(),['action','digest','expectedVersion','installationId','requestId'])
   assert.equal(await page.evaluate(()=>(window as any).fixture.calls.filter((row:any)=>row.endpoint==='skill-installations/list').length),before)
   assert.ok((await page.evaluate(()=>(window as any).fixture.calls)).every((row:any)=>['skill-installations/get','skill-installations/list','skill-programs/get','skill-programs/change','applications/executor'].includes(row.endpoint)))
   assert.equal(await page.evaluate(()=>(window as any).fixture.calls.filter((row:any)=>row.endpoint==='applications/executor').length),1,'许可刷新复用运行节点状态')
   await page.setViewportSize({width:390,height:844});await panel.getByText('查看固定版本',{exact:true}).click();assert.ok(await panel.evaluate((element:HTMLElement)=>element.scrollWidth<=element.clientWidth+1));assert.deepEqual(errors,[])
  }finally{await page.close()}
 })
 await t.test('运行节点与程序许可分别展示，只对声明程序的详情检查，重查不改授权',async()=>{
  const {page,panel,errors}=await mount('plain');try{
   await panel.getByText('此技能没有声明受管脚本。',{exact:true}).waitFor();assert.equal(await page.evaluate(()=>(window as any).fixture.calls.some((row:any)=>row.endpoint==='applications/executor')),false)
   await page.evaluate(()=>(window as any).fixture.select((window as any).fixture.a));await panel.getByText('运行节点尚未配置，请联系管理员完成隔离执行器准备。',{exact:true}).waitFor()
   await panel.getByRole('button',{name:'允许此版本的程序运行',exact:true}).click();await panel.getByText('已允许此版本的程序运行。',{exact:true}).waitFor()
   await panel.getByText('运行节点尚未配置，请联系管理员完成隔离执行器准备。',{exact:true}).waitFor()
   await page.evaluate(()=>(window as any).fixture.nodeState='unavailable');await panel.getByRole('button',{name:'重新检查运行节点',exact:true}).click();await panel.getByText('运行节点暂不可用，请联系管理员检查执行器后重试。',{exact:true}).waitFor()
   await page.evaluate(()=>(window as any).fixture.nodeState='ready');await panel.getByRole('button',{name:'重新检查运行节点',exact:true}).click();await panel.getByText('运行节点已就绪。',{exact:true}).waitFor()
   for(const width of [320,390,1100]){await page.setViewportSize({width,height:900});assert.ok(await panel.evaluate((element:HTMLElement)=>element.scrollWidth<=element.clientWidth+1))}
   await panel.evaluate((element:HTMLElement)=>element.scrollIntoView({block:'start'}));await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));await page.screenshot({path:'/tmp/teloa-skill-execution-node.png'})
   await page.evaluate(()=>(window as any).fixture.nodeMalformed=true);await panel.getByRole('button',{name:'重新检查运行节点',exact:true}).click();await panel.getByText('未能读取运行节点状态，请重新检查。',{exact:true}).waitFor()
   assert.equal((await panel.innerText()).includes('synthetic-private-token'),false);assert.equal(await panel.getByText('运行节点已就绪。',{exact:true}).count(),0)
   assert.equal(await page.evaluate(()=>(window as any).fixture.commands.length),1)
   await panel.getByRole('button',{name:'撤销程序运行许可',exact:true}).click();await panel.getByText('已撤销此版本的程序运行许可。',{exact:true}).waitFor();assert.deepEqual(errors,[])
  }finally{await page.close()}
 })
 await t.test('丢回包后重建 API 恢复同一请求，历史允许回执不能覆盖后来撤销',async()=>{
  const {page,panel,errors}=await mount();try{
   await page.evaluate(()=>(window as any).fixture.lose=true);await panel.getByRole('button',{name:'允许此版本的程序运行',exact:true}).click();await panel.getByRole('button',{name:'核对原程序许可请求',exact:true}).waitFor()
   const original=await page.evaluate(()=>(window as any).fixture.commands[0]);assert.ok(await page.evaluate(()=>localStorage.getItem('skill-program-journal')))
   await page.evaluate(()=>{(window as any).fixture.revoke();(window as any).fixture.remount()});await panel.getByText('已撤销此版本的程序运行许可。',{exact:true}).waitFor()
   await panel.getByRole('button',{name:'核对原程序许可请求',exact:true}).click();await panel.getByText(/原请求已确认；当前许可以上方最新状态为准/).waitFor();await panel.getByText('已撤销此版本的程序运行许可。',{exact:true}).waitFor()
   const commands=await page.evaluate(()=>(window as any).fixture.commands);assert.equal(commands.length,2);assert.deepEqual(commands[1],original);assert.equal(await page.evaluate(()=>localStorage.getItem('skill-program-journal')),null);assert.deepEqual(errors,[])
  }finally{await page.close()}
 })
 await t.test('切换安装后迟到的声明或授权回包不能显示在另一安装',async()=>{
  const {page,panel,errors}=await mount('hold-get');try{
   await page.waitForFunction(()=>typeof (window as any).fixture.release==='function');await page.evaluate(()=>(window as any).fixture.select((window as any).fixture.b));await panel.getByText('此技能没有声明受管脚本。',{exact:true}).waitFor();await page.evaluate(()=>(window as any).fixture.release())
   assert.equal(await panel.getByRole('button',{name:'允许此版本的程序运行',exact:true}).count(),0)
   await page.evaluate(()=>{(window as any).fixture.select((window as any).fixture.a);(window as any).fixture.holdChange=true;(window as any).fixture.release=undefined});await panel.getByRole('button',{name:'允许此版本的程序运行',exact:true}).click();await page.waitForFunction(()=>typeof (window as any).fixture.release==='function')
   await page.evaluate(()=>(window as any).fixture.select((window as any).fixture.b));await panel.getByText('此技能没有声明受管脚本。',{exact:true}).waitFor();await page.evaluate(()=>(window as any).fixture.release());await page.waitForFunction(()=>localStorage.getItem('skill-program-journal')===null)
   assert.equal(await panel.getByText('已允许此版本的程序运行。',{exact:true}).count(),0);assert.equal(await panel.getByText(/原请求已确认/).count(),0);assert.equal(await page.evaluate(()=>(window as any).fixture.commands.length),1);assert.deepEqual(errors,[])
  }finally{await page.close()}
 })
 await t.test('停用阻止新允许但保留撤销入口；损坏恢复记录可明确丢弃再核对',async()=>{
  const {page,panel,errors}=await mount();try{
   await panel.getByRole('button',{name:'允许此版本的程序运行',exact:true}).click();await panel.getByText('已允许此版本的程序运行。',{exact:true}).waitFor()
   await page.evaluate(()=>(window as any).fixture.disable());await panel.getByRole('button',{name:'刷新程序许可',exact:true}).click();await panel.getByText('技能已停用。启用后才能允许程序运行。',{exact:true}).waitFor()
   await panel.getByRole('button',{name:'撤销程序运行许可',exact:true}).click();await panel.getByText('已撤销此版本的程序运行许可。',{exact:true}).waitFor();assert.equal(await panel.getByRole('button',{name:'允许此版本的程序运行',exact:true}).isDisabled(),true)
   await page.evaluate(()=>{localStorage.setItem('skill-program-journal','{broken');(window as any).fixture.remount()});await panel.getByRole('button',{name:'丢弃这条恢复记录',exact:true}).click();await panel.getByText('已丢弃本地恢复记录；如果上一次请求已经生效，请到目录里核对。',{exact:true}).waitFor()
   assert.equal(await page.evaluate(()=>localStorage.getItem('skill-program-journal')),null);assert.equal(await page.evaluate(()=>(window as any).fixture.commands.length),2);assert.deepEqual(errors,[])
  }finally{await page.close()}
 })
 await t.test('原安装已经卸载，安装目录仍能恢复原回执，不重装也不重新授权',async()=>{
  const {page,panel,errors}=await mount();try{
   await page.evaluate(()=>(window as any).fixture.lose=true);await panel.getByRole('button',{name:'允许此版本的程序运行',exact:true}).click();await panel.getByRole('button',{name:'核对原程序许可请求',exact:true}).waitFor()
   const original=await page.evaluate(()=>(window as any).fixture.commands[0]);await page.evaluate(()=>{(window as any).fixture.uninstall();(window as any).fixture.select(undefined)})
   const recovery=page.getByRole('region',{name:'待核对的程序许可',exact:true});await recovery.getByRole('button',{name:'核对原程序许可请求',exact:true}).click();await recovery.getByText('原请求已确认。 原安装已卸载，当前没有运行许可。',{exact:true}).waitFor()
   const commands=await page.evaluate(()=>(window as any).fixture.commands);assert.equal(commands.length,2);assert.deepEqual(commands[1],original);assert.equal(await page.evaluate(()=>localStorage.getItem('skill-program-journal')),null)
   assert.equal(await page.evaluate(()=>(window as any).fixture.calls.some((row:any)=>row.endpoint==='skill-installations/install')),false);assert.deepEqual(errors,[])
  }finally{await page.close()}
 })
})
