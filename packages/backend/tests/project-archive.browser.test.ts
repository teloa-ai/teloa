import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {ProjectService} from '../src/work/projects.ts'
import {TaskService} from '../src/work/tasks.ts'
import {RoleService} from '../src/work/roles.ts'
import {PlanService} from '../src/work/plans.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import {createProjectHandler} from '../../harness-dsh/src/projects.ts'
import {createProjectEmployeeHandler} from '../../harness-dsh/src/project-employees.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
// @ts-expect-error 复用工作台浏览器加载器。
import {launchOptions,loadPlaywright} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('真实项目页面与 PG：归档确认、回包丢失重试及刷新恢复保留原任务、自动化和手动成员',{timeout:120000},async t=>{
 const cleanup:Array<()=>Promise<unknown>>=[];t.after(async()=>{for(const close of cleanup.reverse())await close()})
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=join(root,'packages/client/ui-workbench/src/client/'),temp=await mkdtemp(join(root,'.runtime-project-archive-'));cleanup.push(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres:17-alpine').start();cleanup.push(()=>stopTestContainer(container))
 const pool=new Pool({connectionString:container.getConnectionUri()});cleanup.push(()=>pool.end());await initializeTeloaDatabase(pool)
 const owner=randomUUID(),clock={id:randomUUID,now:()=>new Date().toISOString()},projects=new ProjectService(pool,clock),tasks=new TaskService(pool,clock),plans=new PlanService(pool,clock),members=new ProjectEmployeeService(pool),handler=createProjectHandler(owner,async()=>projects)
 const memberHandler=createProjectEmployeeHandler(owner,async()=>members)
 const role=await new RoleService(pool,clock).create(owner,{requestId:randomUUID(),fields:{name:'项目核对员',kind:'employee',scopes:['general'],duty:'核对资料',dataScope:'项目资料',executionScope:'已授权能力',skills:[],knowledge:[],responsibility:testRoleResponsibility}})
 const task=await tasks.create(owner,{requestId:randomUUID(),fields:{title:'核对交付资料',goal:'整理原始证据',scope:'general'}})
 const created=await plans.create(owner,{requestId:randomUUID(),source:{kind:'manual'},fields:{title:'每天核对进展',goal:'核对项目资料',scope:'general',dataScope:'项目资料',delivery:'进展报告',roleId:role.id,expectedRoleVersion:role.version,trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'},notificationPolicy:'attention'}})
 const plan=await plans.change(owner,{planId:created.id,requestId:randomUUID(),expectedVersion:created.version,action:'enable'})
 const project=await projects.create(owner,{requestId:randomUUID(),fields:{scope:'general',title:'客户交付核验项目',goal:'保留原始资料与处理记录，完成本次交付核验。',dueDate:null,state:'planning',links:[{kind:'task',id:task.id},{kind:'plan',id:plan.id}],references:[]}})
 await members.change(owner,{requestId:randomUUID(),projectId:project.id,expectedRevision:0,changes:[{roleId:role.id,state:'active'}]})
 const roster=await members.list(owner,{projectId:project.id}),writes:Array<{projectId:string;expectedVersion:number;fields:{state:string}}>=[];let loseResponse=true
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';import {ProjectWorkspace} from '${client}ProjectWorkspace.tsx';import {createProjectApi} from '${client}project-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';import tokens from '${client}theme-tokens.module.css';import {ThemePresenter} from '${client}theme-presenter.ts';new ThemePresenter().apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20}});
 const snapshot={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
 const api=createProjectApi(async(endpoint,input)=>{const response=await fetch('/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint,input})});const result=await response.json();if(!response.ok)throw Object.assign(Error(result.message),{code:result.code,details:result.details});return result});
 createRoot(document.getElementById('root')).render(<I18nProvider runtime={runtime}><main className={tokens.tokens}><ProjectWorkspace api={api} scope="general" selectedId="${project.id}" typeName="项目" select={()=>{}} back={()=>{}} openItem={()=>{}}/></main></I18nProvider>);`)
 const built=await build({configFile:false,plugins:[{name:'browser-crypto-guard',enforce:'pre',resolveId(id){if(id==='node:crypto')return '\0browser-crypto-guard'},load(id){if(id==='\0browser-crypto-guard')return "function blocked(){throw Error('host crypto called in browser')} export {blocked as createHash,blocked as createPublicKey,blocked as verify}";}}],root,logLevel:'error',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,lib:{entry:join(temp,'fixture.tsx'),name:'ProjectArchiveTest',formats:['iife']}}})
 const bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle)
 const script=bundle.output.find(item=>item.type==='chunk')!.code,styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')
 const server=createServer(async(req,res)=>{
  if(req.url==='/rpc')try{
   let body='';for await(const chunk of req)body+=chunk;const {endpoint,input}=JSON.parse(body)
   if(endpoint==='projects/edit')writes.push(input)
   const result=await (endpoint.startsWith('project-employees/')?memberHandler:handler)(endpoint,input)
   if(endpoint==='projects/edit'&&loseResponse){loseResponse=false;throw Object.assign(Error('response lost after commit'),{code:'teloa/host-unavailable'})}
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result))
  }catch(error:any){res.statusCode=503;res.end(JSON.stringify({code:error.code??'teloa/host-unavailable',message:error.message,details:error.details}))}
  else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<html lang="zh-CN"><head><style>'+styles+'</style></head><body><div id="root"></div><script>'+script+'</script></body></html>')}
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));cleanup.push(()=>new Promise<void>(resolve=>server.close(()=>resolve())))
 const address=server.address();assert.ok(address&&typeof address!=='string')
 const browser=await loadPlaywright().chromium.launch(launchOptions());cleanup.push(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:844}}),errors:string[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message));page.on('console',(message:{text:()=>string})=>{if(/Encountered two children|Each child in a list/.test(message.text()))errors.push(message.text())});page.setDefaultTimeout(10000)
 await page.goto('http://127.0.0.1:'+address.port);await page.getByRole('heading',{name:project.title,exact:true}).waitFor();await page.getByText('有效成员',{exact:true}).waitFor()
 assert.equal(await page.getByRole('region',{name:'项目成员',exact:true}).count(),1)
 await page.getByRole('button',{name:'归档项目',exact:true}).click()
 const dialog=page.getByRole('dialog',{name:'归档项目',exact:true});await dialog.waitFor()
 assert.match(await dialog.innerText(),/不再接受新工作/);assert.match(await dialog.innerText(),/已受理的工作继续处理/)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 if(process.env.TELOA_PROJECT_ARCHIVE_SCREENSHOT)await page.screenshot({path:process.env.TELOA_PROJECT_ARCHIVE_SCREENSHOT,fullPage:true})
 await dialog.getByRole('button',{name:'取消',exact:true}).click();assert.equal(writes.length,0)
 await page.getByRole('button',{name:'归档项目',exact:true}).click();await dialog.getByRole('button',{name:'归档项目',exact:true}).click();await dialog.getByRole('alert').waitFor()
 assert.equal((await projects.get(owner,{projectId:project.id})).project.state,'archived')
 await dialog.getByRole('button',{name:'归档项目',exact:true}).click();await dialog.waitFor({state:'hidden'});await page.getByRole('button',{name:'恢复项目',exact:true}).waitFor()
 assert.equal(await page.getByRole('button',{name:'添加成员',exact:true}).count(),0)
 assert.equal(await page.getByRole('region',{name:'项目成员',exact:true}).count(),1)
 assert.equal(writes.length,2);assert.deepEqual(writes[0],writes[1]);assert.equal((await projects.get(owner,{projectId:project.id})).project.version,2)
 await page.reload();await page.getByRole('button',{name:'恢复项目',exact:true}).click();await page.getByRole('button',{name:'归档项目',exact:true}).waitFor()
 const restored=(await projects.get(owner,{projectId:project.id})).project
 assert.equal(restored.id,project.id);assert.equal(restored.version,3);assert.deepEqual(restored.links,project.links);assert.notEqual(restored.state,'archived')
 assert.deepEqual(await tasks.list(owner,{}),[task]);assert.deepEqual(await members.list(owner,{projectId:project.id}),roster)
 assert.deepEqual((await pool.query('select state,version from teloa_plans where id=$1',[plan.id])).rows[0],{state:'active',version:plan.version})
 assert.equal((await pool.query('select count(*)::int n from teloa_plan_occurrences where owner_id=$1',[owner])).rows[0].n,0)
 assert.equal(await page.getByRole('alert').count(),0)
 assert.equal(await page.getByRole('region',{name:'项目成员',exact:true}).count(),1)
 assert.deepEqual(errors,[])
})
