import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {initializeRoles,RoleService} from '../src/work/roles.ts'
import {initializeBusinessSpaces} from '../src/work/business-spaces.ts'
import {initializeProjects,ProjectService} from '../src/work/projects.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import {createProjectEmployeeHandler} from '../../harness-dsh/src/project-employees.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
// @ts-expect-error 复用工作台无头浏览器加载器。
import {launchOptions,loadPlaywright} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('真实 PG 与成员面板：手动批量添加、响应丢失后原请求恢复、移出与刷新均不自动加人',{timeout:90000},async t=>{
 const cleanup:Array<()=>Promise<unknown>>=[];t.after(async()=>{for(const close of cleanup.reverse())await close()})
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=join(root,'packages/client/ui-workbench/src/client/'),temp=await mkdtemp(join(root,'.runtime-project-members-'));cleanup.push(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres:17-alpine').start();cleanup.push(()=>container.stop())
 const pool=new Pool({connectionString:container.getConnectionUri()});cleanup.push(()=>pool.end())
 await initializeBusinessSpaces(pool);await initializeRoles(pool);await initializeProjects(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},roles=new RoleService(pool,identity),projects=new ProjectService(pool,identity),members=new ProjectEmployeeService(pool),handler=createProjectEmployeeHandler(owner,async()=>members)
 const names=['证据调查员','跨部门基础设施与系统可用性调查协调负责人'],employees:Array<Awaited<ReturnType<RoleService['create']>>>=[]
 for(const name of names)employees.push(await roles.create(owner,{requestId:randomUUID(),fields:{name,kind:'employee',scopes:['general'],duty:'核对资料',dataScope:'项目资料',executionScope:'已授权能力',skills:[],knowledge:[],responsibility:testRoleResponsibility}}))
 const project=await projects.create(owner,{requestId:randomUUID(),fields:{scope:'general',title:'事件复盘',goal:'整理结论',state:'planning',dueDate:null,links:employees.map(role=>({kind:'role',id:role.id})),references:[]}})
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import {createRoot} from 'react-dom/client';import {ProjectEmployees} from '${client}ProjectEmployees.tsx';import {createProjectApi} from '${client}project-api.ts';import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';import tokens from '${client}theme-tokens.module.css';import {ThemePresenter} from '${client}theme-presenter.ts';new ThemePresenter().apply({active:{colorScheme:'light',tokens:{}},fontSizes:{text:20}});
 const project=${JSON.stringify(project)},snapshot={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
 const api=createProjectApi(async(endpoint,input)=>{const response=await fetch('/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint,input})});const result=await response.json();if(!response.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:response.status===400});return result},undefined,undefined,undefined,undefined,{read:()=>localStorage.getItem('members'),write:value=>localStorage.setItem('members',value),clear:()=>localStorage.removeItem('members')});
 createRoot(document.getElementById('root')).render(<I18nProvider runtime={runtime}><main className={tokens.tokens}><ProjectEmployees api={api} project={project}/></main></I18nProvider>);`)
 const built=await build({configFile:false,plugins:[{name:'browser-crypto-guard',enforce:'pre',resolveId(id){if(id==='node:crypto')return '\0browser-crypto-guard'},load(id){if(id==='\0browser-crypto-guard')return "function blocked(){throw Error('host crypto called in browser')} export {blocked as createHash,blocked as createPublicKey,blocked as verify}"}}],root,logLevel:'error',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,lib:{entry:join(temp,'fixture.tsx'),name:'ProjectMembersTest',formats:['iife']}}})
 const bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle)
 const script=bundle.output.find(item=>item.type==='chunk')!.code,styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')
 let loseResponse=true,failRead=false;const writes:string[]=[]
 const server=createServer(async(req,res)=>{
  if(req.url==='/rpc'){
   try{let body='';for await(const chunk of req)body+=chunk;const {endpoint,input}=JSON.parse(body)
    if(endpoint==='project-employees/list'&&failRead)throw Error('temporary read failure')
    const result=endpoint==='projects/candidates'?await projects.candidates(owner,input):await handler(endpoint,input)
    if(endpoint==='project-employees/change'){writes.push(input.requestId);if(loseResponse){loseResponse=false;throw Error('response lost after commit')}}
    res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result))
   }catch(error:any){res.statusCode=error.code?400:503;res.end(JSON.stringify({code:error.code??'teloa/host-unavailable',message:error.message}))}
  }else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<html lang="zh-CN"><head><style>'+styles+'</style></head><body><div id="root"></div><script>'+script+'</script></body></html>')}
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));cleanup.push(()=>new Promise<void>(resolve=>server.close(()=>resolve())))
 const address=server.address();assert.ok(address&&typeof address!=='string')
 const browser=await loadPlaywright().chromium.launch(launchOptions());cleanup.push(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:844}}),errors:string[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message));page.setDefaultTimeout(7000)
 await page.goto('http://127.0.0.1:'+address.port)
 try{await page.getByText('尚未设置成员，请先手动添加。',{exact:true}).waitFor()}catch(error){throw new Error(JSON.stringify({errors,body:await page.locator('body').innerText()}),{cause:error})}assert.equal(writes.length,0)
 await page.getByRole('button',{name:'添加成员',exact:true}).click()
 for(const name of names)await page.getByRole('checkbox',{name,exact:true}).check()
 await page.getByRole('button',{name:'添加所选成员',exact:true}).click();await page.getByRole('button',{name:'重试原请求',exact:true}).waitFor()
 assert.equal((await members.list(owner,{projectId:project.id})).rows.length,2)
 await page.reload();await page.getByRole('button',{name:'重试原请求',exact:true}).click();await page.getByText('有效成员',{exact:true}).first().waitFor();await page.waitForFunction(()=>Array.from(document.querySelectorAll('button')).some(button=>button.textContent==='添加成员'&&!button.disabled))
 assert.equal(writes.length,2);assert.equal(writes[0],writes[1]);assert.equal((await members.list(owner,{projectId:project.id})).revision,1)
 failRead=true;await page.getByRole('button',{name:'刷新',exact:true}).click();await page.getByRole('alert').waitFor();assert.equal(await page.getByText('有效成员',{exact:true}).count(),2,'读失败保留已有名单')
 failRead=false;await page.getByRole('button',{name:'刷新',exact:true}).click();await page.getByRole('alert').waitFor({state:'hidden'})
 const first=page.locator('li').filter({has:page.getByText(names[0]!,{exact:true})});await first.getByRole('button',{name:'移出',exact:true}).click();await first.getByText('已移出',{exact:true}).waitFor()
 const removedWrites=writes.length;await page.reload();await page.getByText('已移出',{exact:true}).waitFor();assert.equal(writes.length,removedWrites)
 assert.equal((await members.list(owner,{projectId:project.id})).rows.find(row=>row.roleId===employees[0]!.id)?.state,'removed')
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true,'窄屏大字号不能水平溢出')
 if(process.env.TELOA_PROJECT_MEMBERS_SCREENSHOT)await page.screenshot({path:process.env.TELOA_PROJECT_MEMBERS_SCREENSHOT,fullPage:true})
 await first.getByRole('button',{name:'重新添加',exact:true}).click();await first.getByText('有效成员',{exact:true}).waitFor();assert.equal((await members.list(owner,{projectId:project.id})).revision,3)
 assert.deepEqual(errors,[])
})
