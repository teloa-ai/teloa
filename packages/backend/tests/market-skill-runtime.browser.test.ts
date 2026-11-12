import test from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,writeFile,readFile,rm,realpath} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {randomUUID,createHash} from 'node:crypto'
import {WorkError} from '@teloa/contract'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import type {PoolClient} from 'pg'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {SkillInstallationService} from '../src/market/skill-installations.ts'
import {SkillInstallSource,type SkillInstallSourceInput} from '../src/market/skill-install-source.ts'
import {SkillAdoptionService} from '../src/market/skill-adoptions.ts'
import {ManagedSkillFiles} from '../../harness-dsh/src/managed-skill-files.ts'
import {verifySkillAdoptionTarget} from '../../harness-dsh/src/skill-adoptions.ts'
import {createSkillInstallationsHandler} from '../../harness-dsh/src/skill-installations.ts'
import {createMarketContentHandler} from '../../harness-dsh/src/market-content.ts'
import {createMarketLibraryHandler} from '../../harness-dsh/src/market-library.ts'
import {createIndustryLoadsHandler} from '../../harness-dsh/src/industry-loads.ts'
import {readSkillInstallDirectory} from '../../harness-dsh/src/skill-install-directory.ts'
// @ts-expect-error 工作树内真实浏览器驱动。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('完整市场技能页：真实原生安装、多团队实际采用版本、来源去重、共享读取及失败保留',{timeout:90000},async t=>{
 useLocalContainerRuntime()
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),temp=await realpath(await mkdtemp(join(root,'.runtime-market-skills-')))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start(),pool=new Pool({connectionString:container.getConnectionUri()})
 t.after(async()=>{await pool.end();await container.stop()});await initializeTeloaDatabase(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),library=new MarketLibraryService(pool,market,identity)
 const file=(path:string,text:string)=>({path,bytes:new TextEncoder().encode(text)}),sha=(value:string)=>createHash('sha256').update(value).digest('hex')
 const atomic=async(version:string,namespace='example')=>(await market.import({ownerId:owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'同名方法'},metadata:{id:'method',identity:{namespace,name:'method'},title:'同名方法',version,categories:[]},files:[file('SKILL.md','---\nname: method\ndescription: 固定方法\n---\n方法 '+namespace+' '+version)]})).content
 const first=await atomic('1.0.0'),second=await atomic('2.0.0'),other=await atomic('1.0.0','other')
 const team=async(id:string,title:string)=>{
  const manifest={format:'teloa.business-package/v5',id,identity:{namespace:'example',name:id},title,version:'9.0.0',domain:id,scope:id,description:'采用固定公共方法',resources:[{id:'alias',identity:{namespace:'example',name:'method'},kind:'skill',title:'包内方法',version:'1.0.0',required:true,source:{kind:'public',id:'method',version:'1.0.0'}}],relations:[],entrypoints:['alias']}
  const content=(await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:title},manifestPath:'teloa.json',files:[file('teloa.json',JSON.stringify(manifest))],references:[{resourceId:'alias',sourceContentId:first.id,sourceItemId:'atomic-'+first.hash,sourceResourceId:'method',sourceHash:first.hash}]})).content
  const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
  return loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 }
 const a=await team('research','研究团队'),b=await team('operations','运营团队')
 const files=new ManagedSkillFiles(join(temp,'skills'),async path=>{const text=await readFile(join(path,'SKILL.md'),'utf8');assert.match(text,/name: method/);return {name:'method',description:'固定方法',modelInvocable:true,userInvocable:true,bodyHash:sha(text.slice(text.indexOf('\n---\n')+5))}},()=>{})
 const reader=new SkillInstallSource(market,loads),installer=new SkillInstallationService(pool,identity,reader,files)
 const skillHandler=createSkillInstallationsHandler(owner,async()=>installer),libraryHandler=createMarketLibraryHandler(owner,async()=>library),loadHandler=createIndustryLoadsHandler(owner,async()=>loads)
 const install=async(source:SkillInstallSourceInput)=>{const preview=await installer.preview(owner,{source});return (await installer.install(owner,{requestId:randomUUID(),source,expectedBundleHash:preview.bundleHash,expectedTrustHash:preview.trustHash})).installation}
 const teamSource=(load:typeof a)=>({kind:'industry' as const,loadId:load.id,itemInstanceId:load.items[0]!.instanceId})
 const scoped={sessionId:'research-chat',scope:a.scope,fingerprint:'research',assertCurrent:async()=>{}}
 await assert.rejects(skillHandler('skill-installations/preview',{source:teamSource(b)},undefined,scoped),{code:'teloa/forbidden'})
 const fixed=await installer.preview(owner,{source:teamSource(a)},a.scope)
 const command={requestId:randomUUID(),source:teamSource(a),expectedBundleHash:fixed.bundleHash,expectedTrustHash:fixed.trustHash}
 const expired=()=>new WorkError('teloa/forbidden','审批后的业务授权已变化')
 await assert.rejects(skillHandler('skill-installations/install',command,undefined,{...scoped,assertCurrent:async(db?:unknown)=>{if(db)throw expired()}}),{code:'teloa/forbidden'})
 assert.deepEqual(await installer.list(owner,{},a.scope),{items:[],usages:[]})
 assert.equal((await pool.query('select 1 from teloa_skill_install_requests where owner_id=$1',[owner])).rowCount,0)
 await assert.rejects(skillHandler('skill-installations/install',command,undefined,{...scoped,assertCurrent:async db=>{
  if(db&&(await (db as PoolClient).query("select 1 from teloa_skill_installations where owner_id=$1 and state='installed'",[owner])).rowCount)throw expired()
 }}),{code:'teloa/forbidden'})
 const interrupted=await installer.list(owner,{},a.scope)
 assert.equal(interrupted.items.length,1);assert.equal(interrupted.items[0]?.state,'preparing')
 assert.equal((await pool.query('select 1 from teloa_skill_selections where owner_id=$1',[owner])).rowCount,0)
 const {installation:old}=await installer.install(owner,command,undefined,scoped)
 assert.equal(old.id,interrupted.items[0]?.id);assert.equal(old.state,'installed')
 assert.equal((await install(teamSource(b))).id,old.id)
 const latest=await install({kind:'atomic',contentId:second.id}),different=await install({kind:'atomic',contentId:other.id})
 const adoptions=new SkillAdoptionService(pool,identity,(db,who,record,options)=>verifySkillAdoptionTarget(who,record,new SkillInstallSource({get:(actor,input)=>market.getInTransaction(db,actor,input)},{get:(actor,input)=>loads.getInTransaction(db,actor,input)}),files,options))
 const adopt=async(loadId:string,itemInstanceId:string,installationId:string)=>{const source={kind:'select' as const,changes:[{loadId,itemInstanceId,targetInstallationId:installationId}]},preview=await adoptions.preview(owner,{source});return adoptions.change(owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest})}
 await adopt(b.id,b.items[0]!.instanceId,latest.id)
 const contentHandler=createMarketContentHandler(owner,async()=>({import:(actor,input)=>market.import(actor,input),get:(actor,input)=>market.get(actor,input),getImport:(actor,input)=>market.getImport(actor,input),list:(actor,input)=>market.list(actor,input),importGithub:async()=>assert.fail('不访问外网'),importGithubSkill:async()=>assert.fail('不访问外网')}))
 const directory=await readSkillInstallDirectory({owner,marketContentHandler:async()=>assert.fail('业务只读自身目录'),industryLoadsHandler:(endpoint,payload)=>loadHandler(endpoint,payload,undefined,scoped),skillInstallationsHandler:(endpoint,payload)=>skillHandler(endpoint,payload,undefined,scoped)},a.scope)
 assert.deepEqual(directory.industry.map(item=>item.source.loadId),[a.id])
 assert.deepEqual(directory.installations.map(item=>(item as {id:string}).id),[old.id])
 await assert.rejects(skillHandler('skill-installations/get',{installationId:latest.id},undefined,scoped),{code:'teloa/forbidden'})
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';
import {MarketPage} from '${client}MarketPage.tsx';import {MarketLibraryProvider} from '${client}MarketLibraryInstall.tsx';import {createMarketLibraryApi} from '${client}market-library-api.ts';
import {createMarketContentApi} from '${client}market-content-api.ts';import {createSkillInstallApi} from '${client}skill-install-api.ts';import {createIndustryLoadApi} from '${client}industry-load-api.ts';
import {BusinessScopeProvider} from '${client}business-scope-context.tsx';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const call=async(endpoint,payload)=>{const response=await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})});const result=await response.json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};
const library=createMarketLibraryApi(call),content=createMarketContentApi(call),skills=createSkillInstallApi(call),loads=createIndustryLoadApi(call),snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot},noWrite=()=>{throw Error('本夹具不执行其他业务修改')};
function App(){const [state,setState]=React.useState({items:[],intents:[]}),[records,setRecords]=React.useState([]),[known,setKnown]=React.useState(false),[selected,setSelected]=React.useState(null),[installation,setInstallation]=React.useState(null),[team,setTeam]=React.useState(null);
React.useEffect(()=>{void Promise.all([content.list(),loads.list()]).then(([items,result])=>{setState({items,intents:[]});setRecords(result);setKnown(true)})},[]);
return <I18nProvider runtime={runtime}><BusinessScopeProvider labels={[]}><MarketLibraryProvider api={library}>{team&&<aside role="status">管理团队：{team}<button onClick={()=>setTeam(null)}>关闭团队管理</button></aside>}<MarketPage visible navigationState={{category:'skill'}} state={state} change={setState} itemId={selected} intentId={null} open={id=>setSelected(id??null)} seed={null} clearSeed={()=>{}} contentApi={content} skillInstallApi={skills} githubSourceApi={{pending:()=>undefined,recoveryMessage:()=>undefined}} marketPluginInstallApi={{pending:()=>undefined}} installations={{visible:!!installation,selected:installation,open:setInstallation,market:()=>setInstallation(null)}} industryLoads={{api:loads,loads:records,error:undefined,save:noWrite,recover:noWrite}} industryReview={{loads:records,upgrade:noWrite,rolesReady:true,rolesFailed:false,refreshRoles:()=>{},context:{industryRoles:[],tasks:[],plans:[]},open:()=>{}}} mine={{industryLoadsReady:known}} saveResolved={()=>{}} spaces={[]} targets={[]} planFromTemplate={noWrite} manageIndustryLoad={setTeam} update={noWrite} prepare={noWrite} capabilities={()=>{}} nativeSettings={()=>{}} nativeModels={()=>{}} openRole={noWrite} configureBinding={()=>{}} openTarget={()=>{}}/></MarketLibraryProvider></BusinessScopeProvider></I18nProvider>}
createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:join(temp,'fixture.tsx'),name:'MarketSkillRuntimeFixture',formats:['iife']}}})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output'in bundle?bundle.output:[]),script=chunks.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n'),styles=chunks.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(8000)
 const errors:string[]=[],calls:string[]=[];let failRead=false;page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{
  const path=new URL(route.request().url()).pathname
  if(path==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px;--teloa-font-caption:.85rem;--teloa-text:#ddd;--teloa-muted:#aaa;--teloa-border:#555;--teloa-background:#222;--teloa-surface:#333;--teloa-focus:#e9c56b;--teloa-leading-body:1.5}body{margin:16px;background:#222;color:#ddd;font-family:system-ui}button{font:inherit}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(path==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(path==='/rpc'){
   const {endpoint,payload}=route.request().postDataJSON();calls.push(endpoint)
   if(endpoint==='skill-installations/list'&&failRead)return route.fulfill({json:{ok:false,code:'teloa/storage-unavailable',message:'安装目录暂时离线'}})
   try{const value=endpoint.startsWith('skill-installations/')?await skillHandler(endpoint,payload):endpoint.startsWith('market-library/')?await libraryHandler(endpoint,payload):endpoint.startsWith('industry-loads/')?await loadHandler(endpoint,payload):await contentHandler(endpoint,payload);return route.fulfill({json:{ok:true,value}})}catch(error){return route.fulfill({json:{ok:false,code:(error as any).code,message:(error as Error).message}})}
  }
  return route.abort()
 })
 await page.goto('http://127.0.0.1/')
 const panel=page.getByRole('region',{name:'技能',exact:true}),cards=panel.locator('[data-module]'),search=panel.getByRole('textbox',{name:'搜索模块'})
 await panel.getByText('2 项资源',{exact:true}).waitFor();assert.equal(await cards.count(),2)
 assert.equal(calls.filter(endpoint=>endpoint==='skill-installations/list').length,1)
 await panel.getByRole('button',{name:'已安装',exact:true}).click();await panel.getByText(/2 项资源/).waitFor()
 const card=cards.filter({hasText:'example/method'});await card.locator('summary').click()
 const oldRow=card.locator('[data-skill-installation="'+old.id+'"]'),newRow=card.locator('[data-skill-installation="'+latest.id+'"]')
 await oldRow.getByText('研究团队 · 采用版本 1.0.0',{exact:false}).waitFor();await newRow.getByText('运营团队 · 采用版本 2.0.0',{exact:false}).waitFor()
 assert.equal(await oldRow.getByText(/运营团队/).count(),0);assert.equal((await library.list(owner,{})).total,0,'原生安装展示不能伪造资源库安装或复制工件')
 assert.equal(await card.locator('[data-skill-installation]').count(),2)
 await newRow.getByRole('button',{name:'管理团队'}).click();await page.getByText('管理团队：'+b.id,{exact:false}).waitFor();await page.getByRole('button',{name:'关闭团队管理'}).click()
 await newRow.getByRole('button',{name:'管理技能安装'}).click();await page.getByRole('heading',{name:'method',exact:true}).waitFor()
 assert.equal(calls.filter(endpoint=>endpoint==='skill-installations/list').length,1,'安装详情共用已读目录')
 assert.equal(calls.filter(endpoint=>endpoint==='skill-installations/observe').length,0,'浏览与打开详情不逐项运行诊断')
 await page.getByRole('button',{name:'返回市场',exact:true}).first().click();await panel.waitFor();await newRow.getByRole('button',{name:'管理技能安装'}).waitFor()
 assert.equal(calls.filter(endpoint=>endpoint==='skill-installations/list').length,1,'返回类型页复用同一安装快照')
 await page.getByRole('combobox',{name:'资源类型'}).selectOption('all');const all=page.getByRole('region',{name:'全部',exact:true});await all.getByText('4 项资源',{exact:true}).waitFor()
 await all.getByRole('button',{name:'已安装',exact:true}).click();await all.getByText(/4 项资源/).waitFor();assert.equal(await all.locator('[data-resource-type="skill"]').count(),2)
 await page.getByRole('combobox',{name:'资源类型'}).selectOption('skill');await panel.waitFor()
 await adopt(a.id,a.items[0]!.instanceId,latest.id);await panel.getByRole('button',{name:'刷新安装记录'}).click()
 await newRow.getByText('研究团队 · 采用版本 2.0.0',{exact:false}).waitFor();assert.equal(await oldRow.getByText(/研究团队/).count(),0);assert.equal(await cards.count(),2)
 failRead=true;await panel.getByRole('button',{name:'刷新安装记录'}).click();await panel.getByRole('alert').filter({hasText:'保留上次记录'}).waitFor()
 assert.equal(await cards.count(),2);await search.fill('运营团队');assert.equal(await cards.count(),1,'失败后仍保留完整采用集合供筛选')
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);await page.evaluate(()=>window.scrollTo(0,0));await page.screenshot({path:'/tmp/teloa-market-skill-runtime-acceptance.png'})
 assert.deepEqual(errors,[]);assert.equal(calls.filter(endpoint=>endpoint==='skill-installations/observe').length,0)
 assert.equal((await installer.list(owner,{})).items.length,3);assert.equal((await installer.list(randomUUID(),{})).items.length,0)
 assert.notEqual(different.id,old.id);assert.equal((await library.list(owner,{})).total,0)
})
