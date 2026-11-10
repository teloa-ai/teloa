import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {build} from 'vite'
// @ts-expect-error 复用仓库的浏览器加载器。
import {loadPlaywright,launchOptions} from './fixtures/load-playwright.mjs'

test('团队应用准备的固定来源、单项安装和配置刷新',{timeout:90000},async t=>{
 const root=fileURLToPath(new URL('../../../../',import.meta.url)),client=fileURLToPath(new URL('../src/client/',import.meta.url)),temp=await mkdtemp(join(root,'.runtime-team-application-'));t.after(()=>rm(temp,{recursive:true,force:true}))
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';
import {createSkillInstallApi} from ${JSON.stringify(join(client,'skill-install-api.ts'))};
import {SavedIndustryDirectory} from ${JSON.stringify(join(client,'SavedIndustryDirectory.tsx'))};
import {ApplicationAccessProvider} from ${JSON.stringify(join(client,'ApplicationAccessPanel.tsx'))};
import {MarketLibraryProvider} from ${JSON.stringify(join(client,'MarketLibraryInstall.tsx'))};
import {createMarketLibraryApi} from ${JSON.stringify(join(client,'market-library-api.ts'))};
import {createApplicationAccessApi} from ${JSON.stringify(join(client,'application-access-api.ts'))};
import {createApplicationAdoptionApi} from ${JSON.stringify(join(client,'application-adoption-api.ts'))};
import {createIndustryLoadApi} from ${JSON.stringify(join(client,'industry-load-api.ts'))};
import {I18nProvider} from ${JSON.stringify(join(client,'i18n/provider.tsx'))};
import {translateMessage} from ${JSON.stringify(join(client,'i18n/messages.ts'))};
import {applicationDefinitionHash} from ${JSON.stringify(join(root,'packages/contract/src/application-preparation.ts'))};
const id=()=>crypto.randomUUID(),owner='local:teloa-owner',loadId=id(),contentId=id(),hash='a'.repeat(64),at='2026-11-11T00:00:00.000Z',mode=new URLSearchParams(location.search).get('mode');
const definitions=['tickets','logs'].map((name,i)=>({format:'teloa.application/v1',identity:{namespace:'example.apps',name},version:'1.0.0',title:i?'日志应用':'工单应用',description:i?'日志固定定义':'工单固定定义',authentication:{kind:'none'},capabilities:{kind:'http',restrictedHttp:false,operations:[{id:'search',title:'搜索日志',description:'读取日志',effect:'read',method:'GET',path:'/search',parameters:[]}]},companionSkills:[]}));
const items=definitions.map(d=>({localId:d.identity.name,instanceId:id(),kind:'application',title:d.title,version:d.version,required:true,status:'pending-adapter'}));
const load={id:loadId,ownerId:owner,contentId,contentHash:hash,templateId:'investigation',templateVersion:'1.0.0',templateTitle:'调查团队',domain:'SOC',scope:'SOC',description:'调查',targetVersion:1,space:{id:id(),name:'调查团队',version:1,scope:'SOC'},items,relations:[],entrypoints:[],createdAt:at,mappingHash:hash,status:'active'};
const sources=definitions.map(d=>({contentId,contentHash:hash,resourceId:d.identity.name,libraryEntryId:null,definition:d}));
const entries=definitions.map((d,i)=>({id:id(),resourceKey:String(i+1).repeat(64),artifactHash:String(i+3).repeat(64),identity:d.identity,kind:'application',version:d.version,title:d.title,source:{contentId:mode==='shared'?id():contentId,contentHash:hash,resourceId:d.identity.name},installedAt:at}));
const f=window.fixture={calls:[],writes:[],refreshes:0,roleReads:0,loseInstall:false,failAccess:false,holdReadiness:false,release:()=>{},mismatch:mode==='mismatch',installed:mode==='shared'?[entries[1]]:[]};let revision=1;const receipts=new Map(),connections=[],bindings=[],permissions=[];
const view=()=>({connections,credentials:[],bindings,defaults:[],ownerPermissions:permissions,ownerPermissionVersion:permissions.length?1:0,catalogs:[],selections:[],programPermissions:[]});
const call=async(endpoint,payload)=>{
 f.calls.push({endpoint,payload:structuredClone(payload)});
 if(endpoint==='industry-loads/readiness'){
  if(f.holdReadiness)await new Promise(resolve=>{f.release=()=>{f.holdReadiness=false;resolve()}});
  const rows=items.map((item,i)=>{const connection=connections.find(c=>c.libraryEntryId===entries[i].id),binding=connection&&bindings.find(b=>b.connectionId===connection.id),allowed=binding&&permissions.some(p=>p.connectionId===connection.id),state=!connection?'connection':allowed?'ready':'configuration';return {itemInstanceId:item.instanceId,kind:'application',title:item.title,state:allowed?'ready':'needs-user',step:null,entry:allowed?null:'application-preparation',application:{application:'example.apps/'+item.localId,version:'1.0.0',definitionHash:applicationDefinitionHash(definitions[i]),local:false,checks:[{subject:{kind:'owner'},roleItemId:null,state,connections:connection?[{id:connection.id,name:connection.name,selected:true,state:!binding?'binding':allowed?'ready':'operations'}]:[]}]}}});
  return {loadId,status:'active',title:'调查团队',version:'1.0.0',digest:String(revision).padStart(64,'0'),counts:{ready:rows.filter(r=>r.state==='ready').length,auto:0,needsUser:rows.filter(r=>r.state!=='ready').length,optional:0,pending:0},rows};
 }
 if(endpoint==='application-adoptions/directory')return {items:items.map((item,i)=>({loadId,itemInstanceId:item.instanceId,scope:'SOC',teamTitle:'调查团队',title:item.title,revision:0,original:sources[i],current:f.mismatch&&i===1?{...sources[i],definition:{...definitions[i],description:'changed'}}:sources[i]}))};
 if(endpoint==='market-library/inspect')return {contentId,contentHash:hash,items:entries.map((entry,i)=>{const {source,id,installedAt,...fixed}=entry;return {...fixed,localId:items[i].localId,installed:f.installed.find(e=>e.id===id)??null}})};
 if(endpoint==='market-library/list')return {items:f.installed,total:f.installed.length,nextCursor:null};
 if(endpoint==='market-library/install'){
  f.writes.push({endpoint,payload:structuredClone(payload)});let receipt=receipts.get(payload.requestId);
  if(!receipt){const resources=payload.resourceIds.map(localId=>({localId,entry:entries[items.findIndex(i=>i.localId===localId)]}));for(const r of resources)if(!f.installed.some(e=>e.id===r.entry.id))f.installed.push(r.entry);receipt={...payload,resources,createdAt:at};delete receipt.resourceIds;receipts.set(payload.requestId,receipt)}
  if(f.loseInstall){f.loseInstall=false;throw Error('installation response lost')};return structuredClone(receipt);
 }
 if(endpoint==='applications/list'){if(f.failAccess){f.failAccess=false;throw Error('configuration refresh failed')};return structuredClone(view())}
 if(endpoint==='applications/connection'){
  f.writes.push({endpoint,payload:structuredClone(payload)});const {requestId,expectedVersion,...fields}=payload,entry=entries.find(e=>e.id===fields.libraryEntryId);if(!entry||!f.installed.some(e=>e.id===entry.id))throw Error('uninstalled source');
  const old=connections.find(c=>c.id===fields.id),result={...fields,id:old?.id??id(),version:expectedVersion+1,authorizationVersion:old?.authorizationVersion??1,definition:definitions[entries.indexOf(entry)]};if(old)connections.splice(connections.indexOf(old),1,result);else connections.push(result);revision++;return structuredClone(result);
 }
 if(endpoint==='applications/binding'){
  f.writes.push({endpoint,payload:structuredClone(payload)});const {requestId,expectedVersion,...fields}=payload,result={...fields,id:id(),version:expectedVersion+1};bindings.push(result);revision++;return structuredClone(result);
 }
 if(endpoint==='applications/permissions'){f.writes.push({endpoint,payload:structuredClone(payload)});permissions.splice(0,permissions.length,...payload.grants);revision++;return {version:1,grants:structuredClone(permissions)}}
 throw Error('unexpected endpoint '+endpoint);
};
const skills=createSkillInstallApi(call),library=createMarketLibraryApi(call),access=createApplicationAccessApi(call,{list:async()=>{f.roleReads++;return []}},{}),adoptions=createApplicationAdoptionApi(call,owner,{read:()=>null,write:()=>{},clear:()=>{}}),loads=createIndustryLoadApi(call),readiness={read:loads.readiness,prepare:loads.prepare};
const noop=async()=>{},forbidden=async()=>{throw Error('unexpected resource mutation')},empty={items:[],partial:false,refresh:async()=>{f.refreshes++},instantiate:forbidden,recover:forbidden},task={api:{},pending:false,create:forbidden,recover:forbidden},plan={...task,openRole:forbidden},unload={pending:false,run:forbidden,recover:forbidden};
const snapshot={locale:'zh-CN',dshLocale:'zh-CN',revision:1},i18n={t:(key,params)=>translateMessage('zh-CN',key,params),getSnapshot:()=>snapshot,subscribe:()=>()=>{}};
createRoot(document.getElementById('root')).render(<I18nProvider runtime={i18n}><ApplicationAccessProvider api={access}><MarketLibraryProvider api={library}><main><SavedIndustryDirectory loads={[load]} refresh={async()=>{f.refreshes++}} openMarket={noop} nativeSettings={noop} knowledge={empty} dataSources={empty} executionTools={empty} mcpConnections={empty} plugins={empty} roles={{...empty,open:noop}} tasks={task} plans={plan} unload={unload} skillInstallApi={skills} applicationAdoptionApi={adoptions} readiness={readiness}/></main></MarketLibraryProvider></ApplicationAccessProvider></I18nProvider>);
`)
 const built=await build({configFile:false,root,logLevel:'error',plugins:[{name:'no-server-crypto',enforce:'pre',resolveId(id){if(id==='node:crypto')return '\0no-server-crypto'},load(id){if(id==='\0no-server-crypto')return 'function blocked(){throw Error("server crypto invoked")}export {blocked as createHash,blocked as createPublicKey,blocked as verify}'}}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,lib:{entry:join(temp,'fixture.tsx'),name:'TeamApplicationReadiness',formats:['iife']}}})
 const bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle)
 const script=bundle.output.find(item=>item.type==='chunk')!.code,styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n'),browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const mount=async(mode='')=>{
  const page=await browser.newPage({viewport:{width:1100,height:1100}}),errors:string[]=[];page.setDefaultTimeout(6000);page.on('pageerror',(e:Error)=>errors.push(e.message))
  await page.route('**/*',(route:any)=>route.request().url().startsWith('http://127.0.0.1/team-app')?route.fulfill({contentType:'text/html',body:'<!doctype html><html lang="zh-CN"><body><div id="root"></div></body></html>'}):route.abort());await page.goto('http://127.0.0.1/team-app?mode='+mode)
  await page.addStyleTag({content:':root{--teloa-background:#1c1b18;--teloa-text:#e7e4dd;--teloa-muted:#aaa69e;--teloa-border:#49463f;--teloa-surface:#25231f;--teloa-font-body:1rem;--teloa-font-control:.9rem;--teloa-font-caption:.85rem;--teloa-leading-body:1.5}*{box-sizing:border-box}body{margin:0;background:#1c1b18;color:#e7e4dd;font-family:system-ui}main{max-width:1000px;margin:auto;padding:16px}button,input,select,textarea{font:inherit;color:inherit;background:#39362f;border:1px solid #575247}'+styles});await page.addScriptTag({content:script})
  const preparation=page.getByLabel('应用准备',{exact:true}),detail=page.getByRole('region',{name:'团队应用配置',exact:true});try{await preparation.waitFor()}catch(error){assert.fail(JSON.stringify({errors,body:await page.locator('body').innerText(),calls:await page.evaluate(()=>(window as any).fixture?.calls)}))};try{await preparation.getByRole('button',{name:'配置此应用',exact:true}).nth(1).click()}catch{assert.fail(JSON.stringify({errors,body:await page.locator('body').innerText(),calls:await page.evaluate(()=>(window as any).fixture.calls)}))}
  return {page,preparation,detail,errors}
 }
 const counts=(page:any)=>page.evaluate(()=>{const f=(window as any).fixture;return {directory:f.calls.filter((r:any)=>r.endpoint==='application-adoptions/directory').length,library:f.calls.filter((r:any)=>r.endpoint==='market-library/list').length,readiness:f.calls.filter((r:any)=>r.endpoint==='industry-loads/readiness').length,roles:f.roleReads,other:f.refreshes}})
 const connection=async(page:any)=>{const panel=page.getByRole('region',{name:'应用连接与身份',exact:true});try{await panel.getByLabel('连接名称',{exact:true}).fill('生产日志')}catch{assert.fail(JSON.stringify({body:await page.locator('body').innerText(),calls:await page.evaluate(()=>(window as any).fixture.calls)}))};await panel.getByLabel('环境名称（例如生产、测试）',{exact:true}).fill('生产');await panel.getByLabel('服务基础地址',{exact:true}).fill('https://logs.example.com');await panel.getByRole('button',{name:'保存连接',exact:true}).click();await panel.getByLabel('显示名称',{exact:true}).waitFor();return panel}
 await t.test('丢失安装回包重试原单项请求，绑定后只重查清单并保留配置草稿',async()=>{
  const {page,preparation,detail,errors}=await mount();try{
   await detail.getByText('日志固定定义',{exact:true}).waitFor();await page.evaluate(()=>(window as any).fixture.loseInstall=true)
   await detail.getByRole('button',{name:'安装此版本应用',exact:true}).click();await detail.getByRole('button',{name:'核对原安装请求',exact:true}).click()
   const panel=await connection(page);await preparation.getByText(/生产日志.*需要绑定调用账号/).waitFor()
   const writes=await page.evaluate(()=>(window as any).fixture.writes);assert.equal(writes.length,3);assert.deepEqual(writes[0],writes[1]);assert.deepEqual(writes[0].payload.resourceIds,['logs'])
   await panel.getByLabel('显示名称',{exact:true}).fill('未提交的名称');const before=await counts(page)
   await page.evaluate(()=>{const f=(window as any).fixture;f.holdReadiness=true;f.failAccess=true})
   await panel.getByRole('button',{name:'保存身份绑定',exact:true}).click();await panel.getByRole('alert').waitFor()
   assert.equal(await panel.getByLabel('显示名称',{exact:true}).inputValue(),'未提交的名称')
   await page.evaluate(()=>(window as any).fixture.release());await preparation.getByText(/生产日志.*需要核对并授予操作权限/).waitFor();assert.equal(await page.getByText(/当前不可执行/).count(),0)
   assert.deepEqual(await counts(page),{...before,readiness:before.readiness+1});assert.equal(await panel.getByLabel('显示名称',{exact:true}).inputValue(),'未提交的名称')
   for(const width of [390,1100]){await page.setViewportSize({width,height:1100});assert.ok(await preparation.evaluate((e:HTMLElement)=>e.scrollWidth<=e.clientWidth+1));assert.ok(await detail.evaluate((e:HTMLElement)=>e.scrollWidth<=e.clientWidth+1))}
   await preparation.scrollIntoViewIfNeeded();await page.screenshot({path:'/tmp/teloa-team-application-readiness.png'});assert.deepEqual(errors,[])
  }finally{await page.close()}
 })
 await t.test('相同固定发行从其他包安装也可配置，反复入口定位目标；采用摘要不符则停止配置',async()=>{
  const {page,preparation,detail,errors}=await mount('shared');try{
   await detail.getByText('日志固定定义',{exact:true}).waitFor();assert.equal(await detail.getByRole('button',{name:'安装此版本应用',exact:true}).count(),0)
   await page.getByRole('option',{name:/工单应用/}).click();await detail.getByText('工单固定定义',{exact:true}).waitFor()
   await preparation.getByRole('button',{name:'配置此应用',exact:true}).nth(1).click();await detail.getByText('日志固定定义',{exact:true}).waitFor();await connection(page)
   assert.deepEqual(await page.evaluate(()=>(window as any).fixture.writes.map((r:any)=>r.endpoint)),['applications/connection']);assert.deepEqual(errors,[])
  }finally{await page.close()}
  const mismatch=await mount('mismatch');try{await mismatch.detail.getByRole('alert').waitFor();assert.equal(await mismatch.detail.getByRole('button',{name:'安装此版本应用',exact:true}).count(),0);assert.deepEqual(await mismatch.page.evaluate(()=>(window as any).fixture.writes),[]);assert.deepEqual(mismatch.errors,[])}finally{await mismatch.page.close()}
 })
})
