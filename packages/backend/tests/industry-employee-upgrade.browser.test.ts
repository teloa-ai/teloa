import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {WorkError} from '@teloa/contract'
import {createPublicReferenceCatalog} from '@teloa/mcp-reference/local'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
// @ts-expect-error 复用当前工作树浏览器加载器。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'
import {createIndustryLoadsHandler} from '../../harness-dsh/src/industry-loads.ts'
import {EmployeeKnowledgeService,resolveRuntimeEmployeeKnowledge} from '../src/capabilities/employee-knowledge.ts'
import {combineReferenceCatalogs,IndustryReferenceCatalog} from '../src/capabilities/industry-reference-catalog.ts'
import {MarkdownKnowledgeService} from '../src/capabilities/markdown-knowledge.ts'
import {MarkdownKnowledgeCatalog} from '../src/capabilities/markdown-knowledge-catalog.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {IndustryKnowledgeService} from '../src/work/industry-knowledge.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryPlanSource} from '../src/work/industry-plan-source.ts'
import {IndustryWorkSource} from '../src/work/industry-work-source.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {RoleService} from '../src/work/roles.ts'
import {TeamConfigurationRevisionService} from '../src/work/team-configuration-revisions.ts'

test('市场整包升级比较实际采用，处理依赖与并发后沿用员工并接入新版资料',{timeout:120_000},async t=>{
 useLocalContainerRuntime()
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url))
 const temp=await mkdtemp(join(root,'.runtime-industry-employee-upgrade-'));t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres:17-alpine').start()
 const pool=new Pool({connectionString:container.getConnectionUri()});t.after(async()=>{await pool.end();await container.stop()})
 await initializeTeloaDatabase(pool)
 const owner=randomUUID(),scope='audit',identity={id:randomUUID,now:()=>new Date().toISOString()},actor={ownerId:owner,kind:'human' as const,scopeIds:[scope]}
 const market=new MarketContentStore(pool,identity),roles=new RoleService(pool,identity)
 const loads:IndustryLoadService=new IndustryLoadService(pool,identity,createIndustryLoadSource(market),undefined,{
  applyTemplateInTransaction:(db,owner,input,outer)=>employees.applyTemplateInTransaction(db,owner,input,outer),
  applyEmployeeTemplateInTransaction:(db,owner,change,outer)=>employees.applyEmployeeTemplateInTransaction(db,owner,change,lifecycle,outer),
 })
 const markdown=new MarkdownKnowledgeService(pool,temp,'default',identity)
 const catalog=combineReferenceCatalogs(createPublicReferenceCatalog(),new IndustryReferenceCatalog(pool,market,loads),new MarkdownKnowledgeCatalog(markdown))
 const resources=new ResourceService(pool,catalog,identity),knowledge=new IndustryKnowledgeService(pool,identity,loads,catalog,resources)
 const employees=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),knowledge,roles)
 const employeeKnowledge=new EmployeeKnowledgeService(pool,markdown,resources,identity)
 const lifecycle=new RoleLifecycleService(pool,identity,undefined,undefined,undefined,undefined,{
  verify:async(db,_owner,_role,ids)=>{for(const id of ids)await resources.readFixedInTransaction(db,actor,id)},
 })
 const roleFile=(name:string,duty:string,dataScope:string)=>({format:'teloa.role/v1',kind:'employee',name,duty,dataScope,executionScope:'核对日志',runtimeConfig:{agentPresetId:'security-analyst'}})
 const file=(path:string,value:unknown)=>({path,text:typeof value==='string'?value:JSON.stringify(value)})
 async function publish(version:string,stage:'original'|'retained'|'next',includeGuide=true){
  const changed=stage==='next',resourceVersion=changed?'2.0.0':'1.0.0',reviewer=changed?'reviewer':'coordinator'
  const resource=(id:string,kind:string,title:string,path:string,name=id)=>({id,kind,title,identity:{namespace:'test.audit-team',name},
   version:stage==='retained'&&id==='analyst'?'1.1.0':resourceVersion,required:true,source:{kind:'local',path}})
  const manifest={format:'teloa.business-package/v5',purpose:'team',id:'audit-team',identity:{namespace:'test.teams',name:'audit-team'},
   title:'日志核对团队',version,domain:'security',scope,description:'核对日志与事件证据',
   resources:[resource('analyst','role','审计员','analyst.json'),resource(reviewer,'role','复核员','reviewer.json','coordinator'),
    resource('work','work-template','日志核对方法','work.json'),resource('daily','plan','每日核对模板','daily.json'),
    ...(changed?[{...resource('new-work','work-template','候选核对方法','new-work.json'),required:false}]:[]),
    ...(includeGuide?[resource('guide','knowledge','核对手册','guide.md')]:[])],
   relations:[{kind:'role-work',from:'analyst',to:'work'},{kind:'role-work',from:'analyst',to:'daily'},
    ...(includeGuide?['analyst',reviewer].map(from=>({kind:'role-knowledge',from,to:'guide'})):[])],entrypoints:[changed?'new-work':'work'],
  }
  const files=[file('teloa.json',manifest),
   file('analyst.json',roleFile('审计员',changed?'新版要求复核操作者与访问路径':'核对日志',changed?'已复核的日志':stage==='retained'?'前一版提出的资料范围':'全部授权日志')),
   file('reviewer.json',roleFile('复核员',changed?'新版要求复核异常记录':'复核日志','授权日志')),
   file('work.json',{format:'teloa.work-template/v1',id:'work',title:'日志核对方法',version:resourceVersion,domain:'general',
    description:changed?'新版逐项核对':'原版逐项核对',requirements:['日志'],output:'核对结论',skills:[]}),
   ...(changed?[file('new-work.json',{format:'teloa.work-template/v1',id:'new-work',title:'候选核对方法',version:resourceVersion,domain:'general',
    description:'候选核对流程',requirements:['日志'],output:'候选核对结论',skills:[]})]:[]),
   file('daily.json',{format:'teloa.plan/v1',title:'每日核对模板',version:resourceVersion,workTemplate:changed?'new-work':'work',
    dataScope:'业务内日志',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'}}),
   ...(includeGuide?[file('guide.md',changed?'# 新版核对手册\n核对操作者和访问路径。':'# 原核对手册\n核对时间戳。')]:[])]
  const {content}=await market.import(actor,{requestId:randomUUID(),kind:'industry-template',source:{kind:'upload',name:manifest.title},manifestPath:'teloa.json',
   files:files.map(({path,text})=>({path,bytes:Buffer.from(text)}))})
  return {content,files}
 }
 const before=await publish('1.0.0','original'),retained=await publish('1.1.0','retained')
 const after=await publish('2.0.0','next'),withoutGuide=await publish('3.0.0','next',false)
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 const firstLoad=await loads.create(owner,{requestId:randomUUID(),contentId:before.content.id,contentHash:before.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const item=(record:typeof firstLoad,localId:string)=>record.items.find(row=>row.localId===localId)!
 const guide=(await knowledge.instantiate(owner,{requestId:randomUUID(),loadId:firstLoad.id,itemInstanceId:item(firstLoad,'guide').instanceId})).resource!
 const configure=async(localId:string,name:string,duty:string)=>{
  const prepared=(await employees.instantiate(owner,{requestId:randomUUID(),loadId:firstLoad.id,itemInstanceId:item(firstLoad,localId).instanceId})).role!
  const {id,ownerId:_owner,version,state:_state,createdAt:_createdAt,updatedAt:_updatedAt,...fields}=prepared
  const saved=await roles.edit(owner,{roleId:id,expectedVersion:version,expectedProfile:{name:prepared.name},fields:{...fields,name,duty}})
  return (await lifecycle.change(owner,{roleId:id,expectedVersion:saved.version,action:'resume',reason:'核对原版资料'})).role
 }
 const analyst=await configure('analyst','本地审计员','按本地流程核对'),coordinator=await configure('coordinator','复核员','保留本地复核规则')
 const copy=await employeeKnowledge.read(actor,{roleId:analyst.id,resourceId:guide.id})
 await employeeKnowledge.revise(actor,{requestId:randomUUID(),roleId:analyst.id,resourceId:guide.id,
  expectedBodyVersion:copy.bodyVersion,expectedContentHash:copy.contentHash,markdown:'# 本地核对手册\n保留这一版。'})
 const {successor:load}=await loads.upgrade(owner,{requestId:randomUUID(),loadId:firstLoad.id,expectedMappingHash:firstLoad.mappingHash,candidateContentId:retained.content.id,
  choices:{resources:{analyst:'keep'},roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'}})
 assert.equal((await roles.get(owner,analyst.id))!.dataScope,'全部授权日志')
 const history=new TeamConfigurationRevisionService(pool),current=()=>history.current(actor,{scope}),initial=await current()
 const command={requestId:randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash,candidateContentId:withoutGuide.content.id,
  choices:{resources:{analyst:'candidate',coordinator:'skip',reviewer:'candidate',guide:'skip',work:'keep',daily:'keep','new-work':'skip'},roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'}}
 await assert.rejects(loads.upgrade(owner,command),{code:'teloa/conflict',message:'保留的员工关系仍引用将移出的资源，请调整关系选择。'})
 assert.deepEqual(await current(),initial)

 const browserContent=(source:typeof before)=>({id:source.content.id,files:source.files})
 await writeFile(join(temp,'fixture.tsx'),`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';
import {IndustryUpdatePreview} from '${client}IndustryUpdatePreview.tsx';import {createIndustryLoadApi} from '${client}industry-load-api.ts';
import {IndustryUpgradeRecovery} from '${client}IndustryUpgradeRecovery.tsx';
import {readIndustryDirectory} from '${client}industry-directory.ts';
import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const record=${JSON.stringify(load)},context={industryRoles:${JSON.stringify((await employees.list(owner,{})).items)},tasks:[],plans:[]};
const sources=${JSON.stringify([browserContent(retained),browserContent(after)])};
async function parse(source){const parsed=await readIndustryDirectory(source.files.map(({path,text})=>{
 const bytes=new TextEncoder().encode(text);return {path,size:bytes.length,read:async()=>bytes};
}),'teloa.json','日志核对');return {...parsed,contentStorage:{contentId:source.id,loaded:true,createdAt:record.createdAt}}}
const journal={read:()=>localStorage.getItem('upgrade'),write:value=>localStorage.setItem('upgrade',value),clear:()=>localStorage.removeItem('upgrade')};
const call=async(endpoint,payload)=>{const result=await(await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})})).json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,details:result.details,rejected:true});return result.value};
const api=createIndustryLoadApi(call,undefined,undefined,journal),snapshot={locale:'zh-CN',dshLocale:'zh',revision:1};
const i18n={t:(key,params)=>translateMessage('zh-CN',key,params),getSnapshot:()=>snapshot,subscribe:()=>()=>{}};
Promise.all(sources.map(parse)).then(([baseline,candidate])=>{
 function App(){const [records,setRecords]=useState([record]),[,refresh]=useState(0);return <I18nProvider runtime={i18n}><main>
  <IndustryUpgradeRecovery api={api} onRecovered={async receipt=>setRecords([receipt.successor])}/>
  <IndustryUpdatePreview item={candidate} items={[baseline,candidate]} spaces={[]} context={context} loads={records}
   previewUpgrade={api.previewUpgrade} rolesReady={true} rolesFailed={false} refreshRoles={()=>{}} open={()=>{}}
   upgrade={async input=>{try{setRecords([(await api.upgrade(input)).successor])}finally{refresh(value=>value+1)}}}/>
 </main></I18nProvider>}
 createRoot(document.getElementById('root')).render(<App/>);
}).catch(error=>{document.body.textContent=error.message;throw error});`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,
  rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},
  lib:{entry:join(temp,'fixture.tsx'),name:'EmployeeTemplateUpgradeFixture',formats:['iife']}}})
 const outputs=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output'in bundle?bundle.output:[])
 const script=outputs.flatMap(file=>file.type==='chunk'?[file.code]:[]).join('\n')
 const styles=outputs.flatMap(file=>file.type==='asset'&&file.fileName.endsWith('.css')?[file.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(10_000)
 const handler=createIndustryLoadsHandler(owner,async()=>loads,undefined,true),requests:unknown[]=[],rejections:unknown[]=[],pageErrors:string[]=[]
 await assert.rejects(handler('industry-loads/upgrade',command),error=>{
  assert.ok(error instanceof WorkError);assert.equal(error.details?.reason,'industry-upgrade-preview-required');return true
 })
 let previews=0
 let drop=true
 page.on('pageerror',(error:Error)=>pageErrors.push(error.message))
 await page.route('**/*',async(route:any)=>{
  const {pathname}=new URL(route.request().url())
  if(pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px}body{margin:12px}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(pathname!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON()
  try{
   const value=await handler(endpoint,payload)
   if(endpoint==='industry-loads/upgrade-preview'){
    previews++
    return route.fulfill({json:{ok:true,value}})
   }
   requests.push(payload)
   if(drop){drop=false;return route.abort()}
   return route.fulfill({json:{ok:true,value}})
  }catch(error){
   const failure=error as WorkError
   const result={ok:false,code:failure.code,message:failure.message,details:failure.details}
   rejections.push(result)
   return route.fulfill({json:result})
  }
 })
 await page.goto('http://127.0.0.1/')
 const workspace=page.getByLabel('更新目标业务空间',{exact:true})
 await workspace.selectOption(load.id)
 await page.getByText('团队与候选均有变更 · 包基线 1.1.0 · 当前采用 1.0.0 · 候选 2.0.0',{exact:true}).waitFor()
 const analystChoice=page.getByLabel('处理：审计员',{exact:true})
 assert.equal(await analystChoice.inputValue(),'')
 assert.equal(await page.getByLabel('处理：每日核对模板',{exact:true}).inputValue(),'candidate')
 const chooseResources=async()=>{
  await analystChoice.selectOption('candidate')
  await page.getByLabel('处理：日志核对方法',{exact:true}).selectOption({label:'保留当前资源 · 1.0.0'})
  await page.getByLabel('处理：候选核对方法',{exact:true}).selectOption('skip')
 }
 await chooseResources()
 await page.getByLabel('处理：每日核对模板',{exact:true}).selectOption('candidate')
 await page.getByRole('checkbox',{name:/我已核对资源/}).check()
 await page.getByRole('button',{name:'确认应用更新',exact:true}).click()
 await page.getByRole('alert').filter({hasText:'每日核对模板」和「候选核对方法」无法按所选版本一起使用'}).waitFor()
 assert.equal(previews,1)
 await page.getByLabel('处理：每日核对模板',{exact:true}).selectOption({label:'保留当前资源 · 1.0.0'})
 await page.getByRole('checkbox',{name:/我已核对资源/}).check()
 await page.getByRole('button',{name:'确认应用更新',exact:true}).click()
 const review=page.getByRole('region',{name:'核对员工模板变更',exact:true})
 await review.getByText('按本地流程核对',{exact:true}).waitFor()
 await review.getByText('新版要求复核操作者与访问路径',{exact:true}).waitFor()
 await review.getByText('资料范围 · 随模板更新',{exact:true}).waitFor()
 assert.equal(await review.getByRole('button',{name:'确认员工模板变更',exact:true}).isDisabled(),true)
 const choose=async(name:string)=>{await review.getByLabel('处理 '+name+' 的冲突字段').selectOption('use-template');await review.getByLabel('处理 复核员 的冲突字段').selectOption('keep-local')}
 await choose('本地审计员')
 const renamed=await roles.updateProfile(owner,{roleId:analyst.id,expectedVersion:analyst.version,expectedProfile:{name:analyst.name},profile:{name:'并发调整后的审计员'}})
 assert.equal(renamed.version,analyst.version)
 await review.getByRole('button',{name:'确认员工模板变更',exact:true}).click()
 await Promise.all([page.waitForResponse((response:any)=>response.request().postDataJSON()?.endpoint==='industry-loads/upgrade-preview'),
  page.getByRole('button',{name:'重新比较团队采用',exact:true}).click()])
 assert.equal(await analystChoice.inputValue(),'')
 await chooseResources()
 await page.getByLabel('处理：每日核对模板',{exact:true}).selectOption({label:'保留当前资源 · 1.0.0'})
 await page.getByRole('checkbox',{name:/我已核对资源/}).check()
 await page.getByRole('button',{name:'确认应用更新',exact:true}).click()
 await review.getByLabel('处理 '+renamed.name+' 的冲突字段').waitFor()
 assert.equal(previews,2)
 assert.equal(await review.getByLabel('处理 '+renamed.name+' 的冲突字段').inputValue(),'')
 assert.equal(requests.length,0)
 await choose(renamed.name)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 await review.getByRole('button',{name:'确认员工模板变更',exact:true}).click()
 const knowledgeReview=page.getByRole('region',{name:'确认知识采用变更',exact:true})
 await knowledgeReview.getByText('核对手册',{exact:true}).waitFor()
 await knowledgeReview.getByRole('button',{name:'确认归档并继续',exact:true}).click()
 await page.getByRole('alert').waitFor()
 assert.equal(requests.length,1,JSON.stringify(rejections))
 await page.getByRole('region',{name:'上次整包升级待核对'}).waitFor()
 await page.reload()
 const [ack]=await Promise.all([page.waitForResponse((response:any)=>response.request().postDataJSON()?.endpoint==='industry-loads/upgrade'),
  page.getByRole('button',{name:'核对原升级请求',exact:true}).click()])
 const receipt=await ack.json();assert.equal(receipt.ok,true,JSON.stringify(receipt))
 await page.getByText('已核对「日志核对团队」2.0.0 的升级结果。',{exact:true}).waitFor()
 await workspace.selectOption(receipt.value.successor.id)
 await page.getByText('模板版本已更新，请核对准备清单',{exact:true}).waitFor()
 assert.deepEqual(requests[0],requests[1])
 const successor=await loads.get(owner,{loadId:receipt.value.successor.id}),saved=(await roles.get(owner,analyst.id))!
 const plan=await new IndustryPlanSource(market,loads,new IndustryWorkSource(market,loads)).read(owner,successor.id,item(successor,'daily').instanceId)
 assert.deepEqual([plan.planVersion,plan.work.method,plan.contentId,plan.work.contentId],['1.0.0','原版逐项核对',before.content.id,before.content.id])
 assert.equal(item(successor,'analyst').carriedFrom,item(firstLoad,'analyst').instanceId)
 assert.equal(item(successor,'reviewer').carriedFrom,item(firstLoad,'coordinator').instanceId)
 assert.ok(successor.relations.some(link=>link.from===item(successor,'reviewer').instanceId&&link.to===item(successor,'guide').instanceId))
 assert.deepEqual(successor.entrypoints,[item(successor,'work').instanceId])
 assert.deepEqual([saved.name,saved.duty,saved.dataScope,saved.state],[renamed.name,'新版要求复核操作者与访问路径','已复核的日志','paused'])
 assert.equal((await roles.get(owner,coordinator.id))!.duty,coordinator.duty)
 assert.equal((await roles.list(owner,{})).length,2)
 assert.equal((await pool.query('select count(*)::int n from teloa_employee_knowledge_archives where owner_id=$1',[owner])).rows[0].n,1)
 const newGuide=(await knowledge.instantiate(owner,{requestId:randomUUID(),loadId:successor.id,itemInstanceId:item(successor,'guide').instanceId})).resource!
 const db=await pool.connect()
 try{
  const {ids,fixedKnowledgeRead}=await resolveRuntimeEmployeeKnowledge(db,owner,saved)
  assert.deepEqual(ids,[newGuide.id])
  const texts=await resources.executionKnowledgeInTransaction(db,{...actor,kind:'agent'},[scope],ids,undefined,fixedKnowledgeRead)
  assert.match(texts[0]!.text,/核对操作者和访问路径/)
 }finally{db.release()}
 assert.equal((await pool.query("select count(*)::int n from teloa_team_configuration_revisions where owner_id=$1 and scope=$2 and change->>'kind'='package-upgrade'",[owner,scope])).rows[0].n,2)
 assert.deepEqual(pageErrors,[])
})
