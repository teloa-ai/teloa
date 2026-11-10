import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {build} from 'vite'
// @ts-expect-error 复用仓库的无头浏览器加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'

test('真实团队目录定位程序许可，保存与原请求恢复重核清单，不安装、不运行、不改员工权限',{timeout:90000},async t=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-team-program-'));t.after(()=>rm(temp,{recursive:true,force:true}))
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';
import {SavedIndustryDirectory} from ${JSON.stringify(join(client,'SavedIndustryDirectory.tsx'))};
import {createSkillInstallApi} from ${JSON.stringify(join(client,'skill-install-api.ts'))};
import {createSkillProgramPermissionApi} from ${JSON.stringify(join(client,'skill-program-permission-api.ts'))};
import {createIndustryLoadApi} from ${JSON.stringify(join(client,'industry-load-api.ts'))};
import {skillProgramDigest} from ${JSON.stringify(join(root,'packages/contract/src/skill-program.ts'))};
import {I18nProvider} from ${JSON.stringify(join(client,'i18n/provider.tsx'))};import {translateMessage} from ${JSON.stringify(join(client,'i18n/messages.ts'))};
const id=()=>crypto.randomUUID(),owner='local:teloa-owner',at='2026-11-11T08:00:00.000Z',hash='a'.repeat(64),loadId=id(),contentId=id(),plainId=id(),programId=id();
const items=[plainId,programId].map((instanceId,index)=>({localId:index?'logs':'plain',instanceId,kind:'skill',title:index?'日志查询':'普通方法',version:'1.0.0',required:true,status:'pending-adapter'}));
const load={id:loadId,ownerId:owner,contentId,contentHash:hash,templateId:'investigation',templateVersion:'1.0.0',templateTitle:'调查团队',domain:'SOC',scope:'SOC',description:'调查',targetVersion:1,space:{id:id(),name:'调查团队',version:1,scope:'SOC'},items,relations:[],entrypoints:[],createdAt:at,mappingHash:hash,status:'active'};
const records=items.map((item,index)=>({id:id(),ownerId:owner,source:{kind:'industry-local',loadId,itemInstanceId:item.instanceId,contentId,contentHash:hash,resourceId:item.localId,resourceVersion:'1.0.0'},bundleHash:hash,native:{name:index?'logs':'plain',description:item.title,modelInvocable:true,userInvocable:true,bodyHash:hash},state:'installed',version:1,createdAt:at,updatedAt:at}));
const source={skill:'logs',installationId:records[1].id,bundleHash:hash},digest=skillProgramDigest(source),definition={source,digest,manifest:{format:'teloa.skill-program/v1',runtime:'node',scripts:[{id:'search',entry:'scripts/search.mjs',applications:[{application:'example.apps/logs',operation:'search'}]}]}},views=records.map((row,index)=>({installationId:row.id,availability:'enabled',availabilityVersion:1,definition:index?definition:null,permission:null})),receipts=new Map();
const f=window.fixture={calls:[],commands:[],refreshes:0,node:'ready',lose:false,failGet:false,failReadiness:false,programId,programInstallation:records[1].id};
const ready=()=>{const view=views[1],allowed=view.permission?.state==='granted'&&f.node==='ready';return {loadId,status:'active',title:load.templateTitle,version:'1.0.0',digest:hash,counts:{ready:allowed?2:1,auto:0,needsUser:allowed?0:1,optional:0,pending:0},executor:{state:f.node},rows:items.map((item,index)=>({itemInstanceId:item.instanceId,kind:'skill',title:item.title,state:!index||allowed?'ready':'needs-user',entry:!index||allowed?null:'skill-program',step:null,...index?{program:{source,digest,availability:view.availability,availabilityVersion:view.availabilityVersion,permission:view.permission,scripts:1}}:{}}))}};
const call=async(endpoint,payload)=>{
 f.calls.push({endpoint,payload:structuredClone(payload)});
 if(endpoint==='industry-loads/readiness'){if(f.failReadiness)throw Error('readiness unavailable');return structuredClone(ready())}
 if(endpoint==='applications/executor')return {state:f.node};
 if(endpoint==='skill-installations/list')return {items:records,usages:records.map(row=>({loadId,itemInstanceId:row.source.itemInstanceId,installationId:row.id}))};
 if(endpoint==='skill-installations/preview'){const row=records.find(row=>row.source.itemInstanceId===payload.source.itemInstanceId);return {source:row.source,bundleHash:hash,native:row.native,files:[{path:'SKILL.md',hash,size:30}]}}
 if(endpoint==='skill-programs/get'){if(f.failGet){f.failGet=false;throw Error('read interrupted')};return structuredClone(views.find(row=>row.installationId===payload.installationId))}
 if(endpoint==='skill-programs/change'){
  f.commands.push(structuredClone(payload));const view=views[1];let receipt=receipts.get(payload.requestId);
  if(!receipt){if(payload.installationId!==source.installationId||payload.expectedVersion!==(view.permission?.version??0))throw Object.assign(Error('conflict'),{rejected:true,code:'teloa/version-conflict'});view.permission={installationId:source.installationId,digest,version:payload.expectedVersion+1,state:payload.action==='grant'?'granted':'revoked'};receipt={requestId:payload.requestId,permission:structuredClone(view.permission),createdAt:at};receipts.set(payload.requestId,receipt)}
  if(f.lose){f.lose=false;throw Error('response lost')};return {receipt,current:view.permission};
 }
 throw Error('unexpected endpoint '+endpoint);
};
const installs=createSkillInstallApi(call),programs=createSkillProgramPermissionApi(call,owner),loads=createIndustryLoadApi(call),readiness={read:loads.readiness,prepare:loads.prepare},noop=async()=>{},forbidden=async()=>{throw Error('unexpected resource mutation')},empty={items:[],partial:false,refresh:async()=>{f.refreshes++},instantiate:forbidden,recover:forbidden},task={api:{},pending:false,create:forbidden,recover:forbidden},plan={...task,openRole:forbidden},unload={pending:false,run:forbidden,recover:forbidden};
const snapshot={locale:'zh-CN',dshLocale:'zh-CN',revision:1},i18n={t:(key,params)=>translateMessage('zh-CN',key,params),getSnapshot:()=>snapshot,subscribe:()=>()=>{}};
createRoot(document.getElementById('root')).render(<I18nProvider runtime={i18n}><main><SavedIndustryDirectory loads={[load]} refresh={async()=>{f.refreshes++}} openMarket={noop} nativeSettings={noop} knowledge={empty} dataSources={empty} executionTools={empty} mcpConnections={empty} plugins={empty} roles={{...empty,open:noop}} tasks={task} plans={plan} unload={unload} skillInstallApi={installs} skillProgramPermissionApi={programs} readiness={readiness}/></main></I18nProvider>);
`)
 const built=await build({configFile:false,root,logLevel:'error',plugins:[{name:'no-server-crypto',enforce:'pre',resolveId(id){if(id==='node:crypto')return '\0no-server-crypto'},load(id){if(id==='\0no-server-crypto')return 'function blocked(){throw Error("server crypto invoked")}export {blocked as createHash,blocked as createPublicKey,blocked as verify}'}}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,lib:{entry:join(temp,'fixture.tsx'),name:'TeamProgramReadiness',formats:['iife']}}})
 const bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle)
 const script=bundle.output.find(item=>item.type==='chunk')!.code,styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n'),browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const mount=async()=>{
  const page=await browser.newPage({viewport:{width:1100,height:1100}}),errors:string[]=[];page.setDefaultTimeout(6000);page.on('pageerror',(error:Error)=>errors.push(error.message))
  await page.route('**/*',(route:any)=>route.request().url()==='http://127.0.0.1/team-program'?route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><body><div id="root"></div></body></html>'}):route.abort());await page.goto('http://127.0.0.1/team-program')
  await page.addStyleTag({content:':root{--teloa-background:#1c1b18;--teloa-text:#e7e4dd;--teloa-muted:#aaa69e;--teloa-border:#49463f;--teloa-surface:#25231f;--teloa-font-body:1rem;--teloa-font-control:.9rem;--teloa-font-caption:.85rem;--teloa-leading-body:1.5}*{box-sizing:border-box}body{margin:0;background:#1c1b18;color:#e7e4dd;font-family:system-ui}main{max-width:1000px;margin:auto;padding:16px}button,input{font:inherit;color:inherit;background:#39362f;border:1px solid #575247}'+styles});await page.addScriptTag({content:script})
  const permission=page.getByRole('region',{name:'技能程序运行许可',exact:true}),preparation=page.getByLabel('技能程序准备',{exact:true});await preparation.waitFor();await permission.getByText('此技能没有声明受管脚本。',{exact:true}).waitFor()
  return {page,permission,preparation,errors}
 }
 await t.test('定向进入指定程序，许可成功后只重核清单；切换资源后重复入口仍定位正确',async()=>{
  const {page,permission,preparation,errors}=await mount();try{
   await preparation.getByRole('button',{name:'核对程序许可',exact:true}).click();await permission.getByText('尚未允许此版本的程序运行。',{exact:true}).waitFor()
   const selected=page.getByRole('option',{selected:true});assert.match(await selected.innerText(),/日志查询/)
   await page.getByRole('option',{name:/普通方法/}).click();await permission.getByText('此技能没有声明受管脚本。',{exact:true}).waitFor()
   await preparation.getByRole('button',{name:'核对程序许可',exact:true}).click();await permission.getByText('尚未允许此版本的程序运行。',{exact:true}).waitFor();assert.match(await selected.innerText(),/日志查询/)
   const before=await page.evaluate(()=>(window as any).fixture.calls.filter((row:any)=>row.endpoint==='industry-loads/readiness').length)
   await permission.getByRole('button',{name:'允许此版本的程序运行',exact:true}).click();await preparation.getByText(/程序运行已允许/).waitFor();await permission.getByText('已允许此版本的程序运行。',{exact:true}).waitFor()
   assert.equal(await page.evaluate(()=>(window as any).fixture.calls.filter((row:any)=>row.endpoint==='industry-loads/readiness').length),before+1)
   assert.equal(await page.evaluate(()=>(window as any).fixture.refreshes),0)
   await permission.getByRole('button',{name:'撤销程序运行许可',exact:true}).click();await preparation.getByText(/程序许可已撤销/).waitFor()
   assert.deepEqual(await page.evaluate(()=>(window as any).fixture.commands.map((row:any)=>[row.action,row.expectedVersion])),[['grant',0],['revoke',1]])
   for(const width of [390,1100]){await page.setViewportSize({width,height:1100});assert.ok(await preparation.evaluate((el:HTMLElement)=>el.scrollWidth<=el.clientWidth+1));assert.ok(await permission.evaluate((el:HTMLElement)=>el.scrollWidth<=el.clientWidth+1))}
   await preparation.scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/teloa-team-program-readiness.png'});assert.deepEqual(errors,[])
   const allowed=['industry-loads/readiness','applications/executor','skill-installations/list','skill-installations/preview','skill-programs/get','skill-programs/change']
   assert.ok((await page.evaluate(()=>(window as any).fixture.calls)).every((row:any)=>allowed.includes(row.endpoint)))
  }finally{await page.close()}
 })
 await t.test('成功回执后的详情读取失败仍重核团队；丢失回包恢复同一请求且不重复授予',async()=>{
  const {page,permission,preparation,errors}=await mount();try{
   await preparation.getByRole('button',{name:'核对程序许可',exact:true}).click();await permission.getByText('尚未允许此版本的程序运行。',{exact:true}).waitFor()
   await page.evaluate(()=>(window as any).fixture.failGet=true);await permission.getByRole('button',{name:'允许此版本的程序运行',exact:true}).click();await permission.getByRole('alert').waitFor();await preparation.getByText(/程序运行已允许/).waitFor()
   await permission.getByRole('button',{name:'刷新程序许可',exact:true}).click();await permission.getByText('已允许此版本的程序运行。',{exact:true}).waitFor()
   await page.evaluate(()=>(window as any).fixture.lose=true);await permission.getByRole('button',{name:'撤销程序运行许可',exact:true}).click();await permission.getByRole('alert').waitFor()
   await permission.getByRole('button',{name:'核对原程序许可请求',exact:true}).click();await preparation.getByText(/程序许可已撤销/).waitFor()
   const commands=await page.evaluate(()=>(window as any).fixture.commands);assert.equal(commands.length,3);assert.deepEqual(commands[1],commands[2]);assert.equal(await page.evaluate(()=>(window as any).fixture.refreshes),0);assert.deepEqual(errors,[])
  }finally{await page.close()}
 })
})
