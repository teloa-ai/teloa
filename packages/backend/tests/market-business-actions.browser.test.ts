import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {build} from 'vite'
import {businessObjectReference,WorkError} from '@teloa/contract'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {businessDashboardRuntime} from './fixtures/business-dashboard-runtime.ts'
import {dashboardBody,dashboardManifestV5} from './fixtures/business-dashboard.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {SkillInstallationService} from '../src/market/skill-installations.ts'
import {SkillInstallSource} from '../src/market/skill-install-source.ts'
import {BusinessRecordService} from '../src/work/business-records.ts'
import {BusinessScopeService} from '../src/work/business-scopes.ts'
import {BusinessSnapshotReferenceService} from '../src/work/business-snapshot-references.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {BusinessTaskService} from '../src/work/business-tasks.ts'
import {BusinessWarehouseService} from '../src/work/business-warehouse.ts'
import {IndustryExecutionToolSource} from '../src/work/industry-execution-tool-source.ts'
import {IndustryExecutionToolService} from '../src/work/industry-execution-tools.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {resolveIndustryRunSkillBindings} from '../src/work/industry-skill-bindings.ts'
import {IndustryWorkSource} from '../src/work/industry-work-source.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {listMarketLibraryAdoptions} from '../src/work/market-configuration-adoptions.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {RoleService} from '../src/work/roles.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {TaskService} from '../src/work/tasks.ts'
import {createBusinessBuilderHandler} from '../../harness-dsh/src/business-builder.ts'
import {createBusinessTaskHandler,readRunBusinessTaskContext} from '../../harness-dsh/src/business-tasks.ts'
import {ManagedSkillFiles} from '../../harness-dsh/src/managed-skill-files.ts'
import {createMarketLibraryHandler} from '../../harness-dsh/src/market-library.ts'
import {buildCompleteBusinessPackage} from '../../client/ui-workbench/src/client/complete-business-package.ts'
import {readIndustryDirectory} from '../../client/ui-workbench/src/client/industry-directory.ts'
// @ts-expect-error 使用本工作树的浏览器驱动。
import {launchOptions,loadPlaywright} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('从市场采用独立业务动作，在正式记录上交给有权员工并领取任务',{timeout:90000},async t=>{
 useLocalContainerRuntime()
 const root=fileURLToPath(new URL('../../../',import.meta.url))
 const client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url))
 const temp=await mkdtemp(join(root,'.runtime-market-business-actions-'))
 t.after(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start()
 const pool=new Pool({connectionString:container.getConnectionUri()})
 t.after(async()=>{await pool.end();await container.stop()})
 await initializeTeloaDatabase(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()}
 const runtime=businessDashboardRuntime(pool,identity),{definitions,market}=runtime
 const actor={ownerId:owner,scopeIds:[] as string[]}
 const publisher={ownerId:owner,kind:'human' as const}
 const file=(path:string,value:unknown)=>({path,bytes:Buffer.from(typeof value==='string'?value:JSON.stringify(value))})
 const importPackage=(name:string,files:ReturnType<typeof file>[])=>market.import(publisher,{
  kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name},manifestPath:'teloa.json',files,references:[],
 })
 const {content:dashboard}=await importPackage('告警看板',[
  file('teloa.json',dashboardManifestV5()),file('configuration.json',dashboardBody()),
 ])
 const draft=await runtime.resource.prepare(actor,{
  requestId:randomUUID(),contentId:dashboard.id,contentHash:dashboard.hash,resourceId:'soc-overview',target:{kind:'new',title:'安全运营'},
 })
 const preview=await runtime.resource.preview(actor,{draftId:draft.id,expectedRevision:draft.revision})
 await runtime.resource.apply(actor,{
  requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,expectedBaseVersion:draft.baseVersion,previewReceipt:preview.receipt,
 })
 const scope=draft.scope,other='operations'
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 await BusinessScopeService.ensure(pool,owner,{scope:other,title:'运维团队',kind:'domain',spaceId:space.id})
 actor.scopeIds=[scope,other]
 const records=new BusinessRecordService(pool,identity,{
  definitions,warehouse:new BusinessWarehouseService(pool,identity),references:new BusinessSnapshotReferenceService(pool,identity),
 })
 const record=await records.create(actor,{requestId:randomUUID(),scope,type:'alert',title:'生产主机告警',summary:'',fields:[{name:'state',value:'待核对'}]})
 const reference=businessObjectReference({scope,type:record.type,id:record.id,version:record.version,snapshotHash:record.snapshotHash})
 const pageId=draft.candidate.pages.find(page=>page.kind==='records')!.id
 const projection=await runtime.pages.read(actor,{scope,pageId})
 const roles=new RoleService(pool,identity)
 const employee=(name:string,team:string,skills:string[])=>roles.create(owner,{requestId:randomUUID(),fields:{
  kind:'employee',name,scopes:[team],duty:'核对告警',dataScope:'团队资料',executionScope:'调查',skills,knowledge:[],
  runtimeConfig:{agentPresetId:'audit-agent'},
  responsibility:{triggers:['收到告警'],autonomousActions:['整理证据'],confirmationPoints:['外部操作前确认'],escalationRules:['无法核对时告知本人'],deliveryChecks:['给出结论']},
 }})
 const reviewer=await employee('告警调查员',scope,['alert-review'])
 const unbound=await employee('待绑定员工',scope,[])
 const outsider=await employee('运维员工',other,[])
 const resource=(id:string,kind:string,title:string,path:string)=>({
  id,identity:{namespace:'example.alert-actions',name:id},kind,title,version:'1.0.0',required:true,source:{kind:'local',path},
 })
 const resources=[
  resource('review','business-action','核查告警','review.json'),
  resource('isolation-review','business-action','评估主机隔离','isolation-review.json'),
  resource('review-work','work-template','告警调查','review-work.json'),
  resource('isolate-tool','execution-tool','主机隔离工具','isolate-tool.json'),
  resource('method','skill','调查方法','method/SKILL.md'),
 ]
 const manifest={format:'teloa.business-package/v5',id:'alert-actions',identity:{namespace:'example',name:'alert-actions'},title:'告警动作包',version:'1.0.0',
  domain:'security',scope:'publisher',description:'告警动作及其固定依赖',resources,relations:[],entrypoints:[]}
 const method='逐项核查告警',body='核对告警状态并记录证据。'
 const skill='---\nname: alert-review\ndescription: '+method+'\n---\n'+body
 const action=(id:string,title:string,target:unknown)=>({format:'teloa.business-action/v1',id,version:'1.0.0',domain:'publisher',title,objectType:'alert',target,
  inputs:[{from:'field',field:'state'},{from:'object',part:'title'}],
 })
 const {content}=await importPackage('告警动作包',[
  file('teloa.json',manifest),
  file('review.json',action('review','核查告警',{kind:'work-template',localId:'review-work'})),
  file('isolation-review.json',action('isolation-review','评估主机隔离',{kind:'execution-tool',localId:'isolate-tool',tool:'security.endpoint.isolate',workTemplate:'review-work',targetFrom:{from:'object',part:'id'}})),
  file('review-work.json',{format:'teloa.work-template/v1',id:'review-work',version:'1.0.0',title:'告警调查',domain:'general',description:method,
   requirements:['状态','告警标题'],output:'调查报告',skills:[{id:'method',title:'调查方法',version:'1.0.0'}]}),
  file('isolate-tool.json',{format:'teloa.execution-tool/v1',adapterId:'security-action-http',tools:['security.endpoint.isolate']}),
  file('method/SKILL.md',skill),
 ])
 const loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market))
 const library=new MarketLibraryService(pool,market,identity,listMarketLibraryAdoptions)
 let ready=false,probes=0
 const executions=new IndustryExecutionToolService(pool,identity,loads,new IndustryExecutionToolSource(market,loads),{
  ready:async tool=>{assert.equal(tool,'security.endpoint.isolate');probes++;return ready?{ready:true}:{ready:false,reason:'测试连接未就绪'}},
 })
 const tasks=new BusinessTaskService(pool,identity,new TaskService(pool,identity),{
  definitions,loads,works:new IndustryWorkSource(market,loads),executions,
 })
 const marketRpc=createMarketLibraryHandler(owner,async()=>library,async()=>loads)
 const taskRpc=createBusinessTaskHandler(owner,async()=>actor.scopeIds,async()=>tasks)
 const recordRpc=createBusinessBuilderHandler(owner,async()=>actor.scopeIds,async()=>({...runtime,records}) as never)
 const target={contentId:content.id,contentHash:content.hash}
 const employees=[reviewer,unbound,outsider].map(role=>({...role,storage:'persistent'}))
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';
import {MarketLibraryProvider,MarketLibraryInstall} from '${client}MarketLibraryInstall.tsx';
import {MarketModuleDirectory} from '${client}MarketModuleDirectory.tsx';
import {createMarketLibraryApi} from '${client}market-library-api.ts';
import {BusinessRecordPage} from '${client}BusinessRecordPage.tsx';
import {BusinessRecordFlow} from '${client}business-record-flow.ts';import {createBusinessRecordApi} from '${client}business-record-api.ts';
import {createBusinessTaskApi} from '${client}business-task-api.ts';import {createBusinessTaskListApi} from '${client}business-task-list-api.ts';
import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const call=async(endpoint,payload)=>{const response=await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})});const result=await response.json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};
const journal=key=>({read:()=>localStorage.getItem(key),write:value=>localStorage.setItem(key,value),clear:()=>localStorage.removeItem(key)});
const library=createMarketLibraryApi(call,journal('install'),undefined,undefined,undefined,journal('adopt')),task=createBusinessTaskApi(call,journal('task'),${JSON.stringify(owner)});
const {work,...records}=createBusinessRecordApi(call),flow=new BusinessRecordFlow(records),list=createBusinessTaskListApi(call,${JSON.stringify(owner)});
const spaces=${JSON.stringify([{scope,title:'安全运营',kind:'domain'},{scope:other,title:'运维团队',kind:'domain'}])};
const snapshot={locale:'zh-CN',dshLocale:'zh',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
function App(){const [show,setShow]=React.useState('package'),[result,setResult]=React.useState(''),[query,setQuery]=React.useState('');
 const finish=async promise=>{const value=await promise;setResult(value.task.id);return value};
 return <I18nProvider runtime={runtime}><MarketLibraryProvider api={library}>
 <button onClick={()=>setShow(show==='record'?'package':'record')}>{show==='record'?'返回市场':'打开告警记录'}</button>
 <button onClick={()=>setShow('actions')}>业务动作目录</button><output data-task>{result}</output>
 {show==='record'?<BusinessRecordPage projection={${JSON.stringify(projection)}} flow={flow} taskList={{api:list,roleName:()=>undefined,openTask:()=>{},openArtifact:()=>{},
 recordActions:{api:task,roles:${JSON.stringify(employees)},create:input=>finish(task.create(input)),recover:()=>finish(task.recover())}}}/>
 :show==='actions'?<MarketModuleDirectory type="business-action" items={[]} query={query} onQueryChange={setQuery} open={()=>{}} teamScopes={spaces}/>
 :<MarketLibraryInstall {...${JSON.stringify(target)}} knowledgeSpaces={spaces}/>}
 </MarketLibraryProvider></I18nProvider>;
}
createRoot(document.getElementById('root')).render(<App/>);`)
 const built=await build({configFile:false,root,logLevel:'silent',define:{'process.env.NODE_ENV':'"development"'},build:{
  write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},
  lib:{entry:join(temp,'fixture.tsx'),name:'MarketBusinessActionsFixture',formats:['iife']},
 }})
 const chunks=(Array.isArray(built)?built:[built]).flatMap(bundle=>'output' in bundle?bundle.output:[])
 const script=chunks.flatMap(chunk=>chunk.type==='chunk'?[chunk.code]:[]).join('\n')
 const styles=chunks.flatMap(chunk=>chunk.type==='asset'&&chunk.fileName.endsWith('.css')?[chunk.source]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:450,height:900}});page.setDefaultTimeout(10000)
 const errors:string[]=[],adoptions:unknown[]=[],creates:unknown[]=[]
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{
  const {pathname}=new URL(route.request().url())
  if(pathname==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><style>'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(pathname==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(pathname!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON()
  try{
   const dispatch=endpoint.startsWith('business-tasks/')?taskRpc:endpoint.startsWith('business-records/')?recordRpc:marketRpc
   const value=await dispatch(endpoint,payload)
   if(endpoint==='market-library/adopt-team-resources'&&adoptions.push(payload)===1)return route.abort()
   if(endpoint==='business-tasks/create'&&creates.push(payload)===1)return route.abort()
   return route.fulfill({json:{ok:true,value}})
  }catch(error){return route.fulfill({json:{ok:false,code:(error as WorkError).code,message:(error as Error).message}})}
 })
 await page.goto('http://127.0.0.1/')
 const panel=page.getByRole('region',{name:'模块安装'})
 await panel.getByRole('checkbox',{name:'选择全部可安装模块'}).check()
 await panel.getByRole('button',{name:'安装所选模块'}).click()
 await panel.getByText('模块已安装到个人资源库。',{exact:true}).waitFor()
 const entries=(await library.list(owner,{})).items.filter(entry=>entry.kind==='business-action')
 assert.equal(entries.length,2)
 assert.deepEqual((await tasks.actions(actor,{scope,type:'alert'})).items,[])
 await assert.rejects(loads.adoptInstalledTeamResources(owner,{requestId:randomUUID(),scope:other,entryIds:entries.map(entry=>entry.id)},()=>{}),{code:'teloa/conflict'})
 const adoption=panel.getByRole('region',{name:'采用到团队'})
 await panel.getByText('采用到团队',{exact:true}).click()
 await adoption.getByLabel('目标业务').selectOption(scope)
 for(const entry of entries)await adoption.getByRole('checkbox',{name:new RegExp(entry.title)}).check()
 await adoption.getByRole('button',{name:'采用所选资源'}).click()
 await adoption.getByRole('alert').waitFor()
 await page.reload()
 await panel.getByText('采用到团队',{exact:true}).click()
 await adoption.getByRole('button',{name:'核对原请求'}).click()
 await adoption.getByText('安全运营 · 2 项资源已采用。',{exact:true}).waitFor()
 assert.equal(adoptions.length,2);assert.deepEqual(adoptions[0],adoptions[1])
 const teamLoads=(await loads.list(owner,{})).items.filter(load=>load.standaloneResourceId)
 assert.equal(teamLoads.length,2);assert.ok(teamLoads.every(load=>load.scope===scope))
 const reviewLoad=teamLoads.find(load=>load.standaloneResourceId==='review')!
 const isolationLoad=teamLoads.find(load=>load.standaloneResourceId==='isolation-review')!
 assert.deepEqual(reviewLoad.items.map(item=>item.kind).sort(),['business-action','skill','work-template'])
 assert.deepEqual(isolationLoad.items.map(item=>item.kind).sort(),['business-action','execution-tool','skill','work-template'])
 assert.deepEqual((await tasks.actions(actor,{scope:other,type:'alert'})).items,[])
 assert.deepEqual(await executions.list(owner,{}),{items:[]})
 assert.deepEqual((await tasks.listForObject(actor,{scope,type:'alert',id:record.id})).items,[])
 await page.getByRole('button',{name:'业务动作目录'}).click()
 await page.getByRole('button',{name:'已安装',exact:true}).click()
 const adopted=page.locator('details[data-module]').filter({hasText:'团队已采用 1.0.0'})
 await adopted.nth(1).waitFor()
 assert.equal(await adopted.count(),2)

 const showRecord=async()=>{
  await page.getByRole('button',{name:'打开告警记录'}).click()
  await page.getByRole('button',{name:/生产主机告警/}).click()
 }
 await showRecord()
 const directory=page.getByRole('region',{name:'业务动作',exact:true})
 const gated=directory.getByRole('button',{name:/评估主机隔离/})
 await gated.waitFor()
 assert.equal(await gated.isDisabled(),true)
 assert.equal(probes,0)
 const actions=(await tasks.actions(actor,{scope,type:'alert'})).items
 const review=actions.find(item=>item.id==='review')!,isolation=actions.find(item=>item.id==='isolation-review')!
 assert.equal(review.available,true);assert.equal(isolation.available,false)
 const goal='核对生产主机告警',assignee={roleId:reviewer.id,expectedVersion:reviewer.version}
 const request={requestId:randomUUID(),reference,goal,actionId:review.id,actionDefinitionHash:review.definitionHash}
 await assert.rejects(tasks.create(actor,{...request,actionDefinitionHash:'0'.repeat(64),assignee}),{code:'teloa/version-conflict'})
 await assert.rejects(tasks.create(actor,request),{code:'teloa/invalid-input'})
 await assert.rejects(tasks.create(actor,{...request,assignee:{roleId:outsider.id,expectedVersion:outsider.version}}),{code:'teloa/forbidden'})
 await assert.rejects(tasks.create(actor,{...request,actionId:isolation.id,actionDefinitionHash:isolation.definitionHash,assignee}),{code:'teloa/dependency-unavailable'})

 await directory.getByRole('button',{name:'核查告警',exact:true}).click()
 const form=directory.getByRole('region',{name:'创建调查任务'})
 await form.getByLabel('调查目标').fill(goal)
 const select=form.getByRole('combobox')
 assert.equal(await select.getByRole('option',{name:'运维员工'}).count(),0)
 assert.equal(await form.getByRole('button',{name:'创建调查任务'}).isDisabled(),true)
 await select.selectOption(reviewer.id)
 await form.getByRole('button',{name:'创建调查任务'}).click()
 await directory.getByRole('button',{name:'恢复上次创建'}).waitFor()
 await page.reload()
 await showRecord()
 await directory.getByRole('button',{name:'恢复上次创建'}).click()
 await page.waitForFunction(()=>document.querySelector('[data-task]')?.textContent)
 assert.equal(creates.length,2);assert.deepEqual(creates[0],creates[1])
 const taskId=(await page.locator('[data-task]').textContent())!
 const context=await tasks.context(actor,{taskId})
 assert.deepEqual(context?.source.reference,reference)
 assert.equal(context?.source.createdAssignee?.roleId,reviewer.id)
 assert.equal(context?.action?.action.definitionHash,review.definitionHash)
 assert.equal(context?.action?.template.contentHash,reviewLoad.contentHash)
 assert.equal(context?.action?.template.fileHash,content.files.find(file=>file.path==='review-work.json')?.hash)
 assert.equal(context?.action?.action.source.fileHash,content.files.find(file=>file.path==='review.json')?.hash)
 assert.deepEqual(context?.action?.inputs,['待核对','生产主机告警'])
 const listed=(await tasks.listForObject(actor,{scope,type:'alert',id:record.id})).items
 assert.equal(listed.length,1);assert.equal(listed[0]?.task.id,taskId)

 const toolItem=isolationLoad.items.find(item=>item.kind==='execution-tool')!
 const tool=await executions.instantiate(owner,{requestId:randomUUID(),loadId:isolationLoad.id,itemInstanceId:toolItem.instanceId})
 assert.equal(tool.state,'needs_authorization')
 const authorize={requestId:randomUUID(),instanceId:tool.id,expectedRevision:tool.revision}
 const signal=new AbortController().signal
 await assert.rejects(executions.authorize(owner,authorize,signal),{code:'teloa/dependency-unavailable'})
 ready=true
 await executions.authorize(owner,authorize,signal)
 await page.reload()
 await showRecord()
 await directory.getByRole('button',{name:'评估主机隔离',exact:true}).click()
 await form.getByLabel('调查目标').fill('调查主机隔离条件')
 await form.getByRole('combobox').selectOption(reviewer.id)
 await form.getByRole('button',{name:'创建调查任务'}).click()
 await form.waitFor({state:'hidden'})
 assert.equal((await tasks.listForObject(actor,{scope,type:'alert',id:record.id})).items.length,2)
 assert.equal(probes,2)

 const hash=(value:string)=>createHash('sha256').update(value).digest('hex')
 const files=new ManagedSkillFiles(join(temp,'skills'),async dir=>{
  assert.equal(await readFile(join(dir,'SKILL.md'),'utf8'),skill)
  return {name:'alert-review',description:method,modelInvocable:true,userInvocable:false,bodyHash:hash(body)}
 },()=>{})
 const skillSource=new SkillInstallSource(market,loads),installer=new SkillInstallationService(pool,identity,skillSource,files)
 const source={kind:'industry' as const,loadId:reviewLoad.id,itemInstanceId:reviewLoad.items.find(item=>item.kind==='skill')!.instanceId}
 const bundle=await skillSource.read(owner,source)
 const {installation}=await installer.install(owner,{requestId:randomUUID(),source,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})
 const runFor=async(task:{id:string;version:number},role:typeof reviewer)=>{
  const sessionId=randomUUID(),id=randomUUID(),inspect=async()=>({id,sessionId,ownerId:owner,status:'ready'})
  await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],
   businessContext:(db,actor,task)=>readRunBusinessTaskContext(actor,task,(principal,input)=>tasks.executionContextInTransaction(db,principal,input)),
   industrySkills:resolveIndustryRunSkillBindings,
  })
  const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1},
   async(_session,_role,_db,ids)=>{
    assert.deepEqual(ids,[installation.id])
    return [{name:installation.native.name,provider:'teloa-market',source:'global',description:method,content:body,sha256:hash(body),managed:{
     installationId:installation.id,bundleHash:bundle.bundleHash,files:bundle.files.map(file=>({path:file.path,hash:file.hash,size:file.bytes.length})),
    }}]
   })
  const claim=await runs.claim(owner,{runId:run.id})
  assert.equal(claim.dispatch,true);assert.equal(claim.target?.scope,scope)
  assert.equal(run.roleId,reviewer.id);assert.equal(run.skills[0]?.managed?.installationId,installation.id)
  return JSON.parse(run.inputText)
 }
 const denied=await tasks.create(actor,{...request,requestId:randomUUID(),assignee:{roleId:unbound.id,expectedVersion:unbound.version}})
 await assert.rejects(runFor(denied.task,unbound),{code:'teloa/forbidden'})
 const dispatched=await runFor(listed[0]!.task,reviewer)
 assert.equal(dispatched.businessContext.action.template.method,method)
 assert.deepEqual(dispatched.businessContext.action.inputs,['待核对','生产主机告警'])
 const packages=await Promise.all(teamLoads.map(async load=>{
  const stored=await market.get(publisher,{contentId:load.contentId})
  const item=await readIndustryDirectory(stored.files.map(file=>({path:file.path,size:file.bytes.length,read:async()=>file.bytes})),stored.manifestPath,load.templateTitle)
  return {item,loadId:load.id,loadScope:load.scope,standaloneResourceId:load.standaloneResourceId!}
 }))
 const {resource:configuration}=await runtime.resource.exportCurrent(actor,{scope,id:'alerts-configuration',version:'1.0.0'})
 const exported=await buildCompleteBusinessPackage({
  scope,packageId:'alert-team',packageVersion:'1.0.0',title:'导出的告警团队',description:'告警记录和业务动作',
  packages,roles:[],configuration,declarations:{objectTypes:[],views:[],actions:[],sources:[],available:{workTemplates:[],executionTools:[]}},
 })
 assert.equal(exported.counts['business-action'],2)
 assert.equal(exported.counts['work-template'],1)
 assert.equal(exported.counts.skill,1)
 const exportedFiles=exported.item.packageContent!.files.map(({path,bytes})=>({path,bytes:Buffer.from(bytes)}))
 const {content:reimported}=await importPackage('重新导入告警团队',exportedFiles)
 assert.equal(reimported.provides.filter(item=>item.kind==='business-action').length,2)

 const updatedVersion='1.1.0',updatedResources=resources.filter(resource=>resource.id!=='review'&&resource.id!=='isolate-tool')
  .map(resource=>resource.id==='isolation-review'?{...resource,version:updatedVersion}:resource)
 const update=await importPackage('更新告警动作',[
  file('teloa.json',{...manifest,version:updatedVersion,resources:updatedResources}),
  file('isolation-review.json',{...action('isolation-review','新版隔离调查',{kind:'work-template',localId:'review-work'}),version:updatedVersion}),
  ...content.files.filter(file=>file.path==='review-work.json'||file.path==='method/SKILL.md').map(({path,bytes})=>({path,bytes:Buffer.from(bytes)})),
 ])
 const installedUpdate=await library.install(owner,{requestId:randomUUID(),contentId:update.content.id,contentHash:update.content.hash,resourceIds:['isolation-review']})
 const switchVersion=async(entryId:string)=>{
  const selection={scope,entryIds:[entryId]},preview=await loads.previewMarketTeamResources(owner,selection,()=>{})
  const receipt=await loads.adoptInstalledTeamResources(owner,{...selection,previewHash:preview.previewHash,requestId:randomUUID()},()=>{})
  return {preview,load:await loads.get(owner,{loadId:receipt.items[0]!.loadId})}
 }
 const switched=await switchVersion(installedUpdate.resources[0]!.entry.id)
 assert.equal(switched.preview.items[0]?.currentVersion,'1.0.0')
 assert.equal(switched.load.upgrade?.loadId,isolationLoad.id)
 assert.equal((await executions.get(owner,{instanceId:tool.id})).state,'detached')
 const updatedAction=(await tasks.actions(actor,{scope,type:'alert'})).items.find(item=>item.id===isolation.id)!
 assert.equal(updatedAction.title,'新版隔离调查');assert.equal(updatedAction.available,true)
 await assert.rejects(tasks.create(actor,{...request,requestId:randomUUID(),actionId:isolation.id,actionDefinitionHash:isolation.definitionHash,assignee}),{code:'teloa/version-conflict'})
 const rolledBack=await switchVersion(entries.find(entry=>entry.source.resourceId===isolation.id)!.id)
 assert.equal(rolledBack.preview.items[0]?.currentVersion,updatedVersion)
 assert.equal(rolledBack.preview.items[0]?.connectionsToPrepare,1)
 assert.equal(rolledBack.load.contentHash,isolationLoad.contentHash)
 assert.equal((await executions.get(owner,{instanceId:tool.id})).state,'detached')
 const isolationAction=async()=>(await tasks.actions(actor,{scope,type:'alert'})).items.find(item=>item.id===isolation.id)!
 assert.equal((await isolationAction()).available,false)
 const toolEntry=(await library.list(owner,{kind:'execution-tool'})).items[0]!
 const authorizeIndependent=async(loadId:string,itemInstanceId:string)=>{
  const instance=await executions.instantiate(owner,{requestId:randomUUID(),loadId,itemInstanceId})
  return executions.authorize(owner,{requestId:randomUUID(),instanceId:instance.id,expectedRevision:instance.revision},signal)
 }
 const outsideAdoption=await loads.adoptInstalledTeamResources(owner,{requestId:randomUUID(),scope:other,entryIds:[toolEntry.id]},()=>{})
 await authorizeIndependent(outsideAdoption.items[0]!.loadId,outsideAdoption.items[0]!.itemInstanceId)
 assert.equal((await isolationAction()).available,false)
 await page.reload()
 await panel.getByText('采用到团队',{exact:true}).click()
 await adoption.getByLabel('目标业务').selectOption(scope)
 await adoption.getByRole('checkbox',{name:/主机隔离工具/}).check()
 await adoption.getByRole('button',{name:'采用所选资源'}).click()
 await adoption.getByText('安全运营 · 1 项资源已采用。',{exact:true}).waitFor()
 const independent=(await loads.list(owner,{})).items.find(load=>load.scope===scope&&load.standaloneResourceId==='isolate-tool')!
 const binding=await authorizeIndependent(independent.id,independent.items[0]!.instanceId)
 const available=await isolationAction()
 assert.equal(available.available,true)
 const independentlyEnabled=await tasks.create(actor,{...request,requestId:randomUUID(),actionId:available.id,actionDefinitionHash:available.definitionHash,assignee})
 assert.equal(independentlyEnabled.task.scope,scope)
 const nextTool=await importPackage('新版执行工具',[
  file('teloa.json',{...manifest,version:'1.2.0',resources:[{...resources.find(item=>item.kind==='execution-tool')!,version:updatedVersion}]}),
  {path:'isolate-tool.json',bytes:Buffer.from(content.files.find(file=>file.path==='isolate-tool.json')!.bytes)},
 ])
 const nextToolEntry=(await library.install(owner,{requestId:randomUUID(),contentId:nextTool.content.id,contentHash:nextTool.content.hash,resourceIds:['isolate-tool']})).resources[0]!.entry
 const switchedTool=await switchVersion(nextToolEntry.id)
 assert.equal(switchedTool.load.items[0]?.carriedFrom,binding.itemInstanceId)
 assert.equal((await isolationAction()).available,false)
 await switchVersion(toolEntry.id)
 assert.equal((await isolationAction()).available,true)
 assert.deepEqual(errors,[])
})
