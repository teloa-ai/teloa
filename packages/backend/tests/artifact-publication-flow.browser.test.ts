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
import {ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {ArtifactMessageStore} from '../src/work/artifact-messages.ts'
import {ProjectService} from '../src/work/projects.ts'
import {ProjectRuntimeService} from '../src/work/project-runtime.ts'
import {registerProjectArtifactAccess} from '../src/work/project-artifact-access.ts'
import {ResourceService} from '../src/capabilities/resources.ts'
import {ArtifactAvailabilityService} from '../src/work/artifact-availability.ts'
import {createArtifactHandler} from '../../harness-dsh/src/artifacts.ts'
// @ts-expect-error 工作台浏览器加载器。
import {launchOptions,loadPlaywright} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('真实发布页面：按需加载、固定版本核对、关闭迟到预览、原请求恢复与独立撤回',{timeout:120000},async t=>{
 const cleanup:Array<()=>Promise<unknown>>=[];t.after(async()=>{for(const close of cleanup.reverse())await close()})
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=join(root,'packages/client/ui-workbench/src/client/'),temp=await mkdtemp(join(root,'.runtime-publication-flow-'));cleanup.push(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres:17-alpine').start();cleanup.push(()=>stopTestContainer(container));const pool=new Pool({connectionString:container.getConnectionUri()});cleanup.push(()=>pool.end());await initializeTeloaDatabase(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},source={kind:'session' as const,id:randomUUID(),scope:'SOC',version:'original-v1',title:'来源会话'},artifacts=new ArtifactService(pool,identity,async(_owner,fixed)=>({source:fixed,sessionIds:[fixed.id]})),publications=new ArtifactPublicationService(pool,identity),projects=new ProjectService(pool,identity)
 const project=await projects.create(owner,{requestId:randomUUID(),fields:{scope:'SOC',title:'调查项目',goal:'核对发布',state:'planning',dueDate:null,links:[],references:[]}})
 const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAUAAAAC0CAIAAABqhmJGAAAACXBIWXMAAAABAAAAAQBPJcTWAAACKElEQVR4nO3TQQ3AIADAwJFMEqLQgXI88CFN7hT00zHX/oCm/3UAcM/AEGZgCDMwhBkYwgwMYQaGMANDmIEhzMAQZmAIMzCEGRjCDAxhBoYwA0OYgSHMwBBmYAgzMIQZGMIMDGEGhjADQ5iBIczAEGZgCDMwhBkYwgwMYQaGMANDmIEhzMAQZmAIMzCEGRjCDAxhBoYwA0OYgSHMwBBmYAgzMIQZGMIMDGEGhjADQ5iBIczAEGZgCDMwhBkYwgwMYQaGMANDmIEhzMAQZmAIMzCEGRjCDAxhBoYwA0OYgSHMwBBmYAgzMIQZGMIMDGEGhjADQ5iBIczAEGZgCDMwhBkYwgwMYQaGMANDmIEhzMAQZmAIMzCEGRjCDAxhBoYwA0OYgSHMwBBmYAgzMIQZGMIMDGEGhjADQ5iBIczAEGZgCDMwhBkYwgwMYQaGMANDmIEhzMAQZmAIMzCEGRjCDAxhBoYwA0OYgSHMwBBmYAgzMIQZGMIMDGEGhjADQ5iBIczAEGZgCDMwhBkYwgwMYQaGMANDmIEhzMAQZmAIMzCEGRjCDAxhBoYwA0OYgSHMwBBmYAgzMIQZGMIMDGEGhjADQ5iBIczAEGZgCDMwhBkYwgwMYQaGMANDmIEhzMAQZmAIMzCEGRjCDAxhBoYwA0OYgSHMwBBmYAgzMIQZGMIMDGEGhjADQ5iBIczAEGZgCDMwhBkYwgwMYQaGMANDmIEhzMAQZmAIO3mVA+y5m6PGAAAAAElFTkSuQmCC','base64')
 const message=await new ArtifactMessageStore(pool).save(owner,{sessionId:source.id,messageId:randomUUID(),seq:1,role:'assistant',at:identity.now(),text:'这是原消息中的证据图。',images:[{blockIndex:0,attachment:{attachmentId:'native-evidence',mediaType:'image/png',bytes:png.length,width:320,height:180,name:'证据.png'}}],interrupted:false,omittedBlocks:0})
 let nativeAvailable=true,imageReads=0
 const content={messageSnapshotIds:[message],title:'待发布的调查结论',sections:[{id:'body',title:'结论',text:'这是第一版，发布不能偷偷换成第二版。'}],snapshotIds:[],note:'第一版说明'},original=await artifacts.create(owner,{requestId:randomUUID(),source,content}),other=await artifacts.create(owner,{requestId:randomUUID(),source:{...source,id:randomUUID(),title:'另一个会话'},content:{...content,messageSnapshotIds:[],title:'另一个成果'}})
 const forbidden=async():Promise<never>=>{throw Error('本测试不重取会话来源')},handler=createArtifactHandler(owner,{pool:async()=>pool,conversation:forbidden,readFile:forbidden,readMessageImage:async()=>{imageReads++;assert.equal(nativeAvailable,true,'发布后不能重取原附件');return png},...identity}),calls:{endpoint:string;input:any}[]=[]
 let losePublication=true,previewGate:Promise<void>|undefined,previewSeen:(()=>void)|undefined,versionGate:Promise<void>|undefined,versionSeen:(()=>void)|undefined,heldArtifact:string|undefined
 await writeFile(join(temp,'fixture.tsx'),`import React,{useState}from'react';import{createRoot}from'react-dom/client';import{ArtifactPanel}from'${client}ArtifactPanel.tsx';import{createArtifactApi}from'${client}artifact-api.ts';import{createArtifactPublicationJournal,createArtifactSaveJournal}from'${client}artifact-save-journal.ts';import{createProjectApi}from'${client}project-api.ts';import{emptyTaskPreview}from'${client}task-preview.ts';import{I18nProvider}from'${client}i18n/provider.tsx';import{translateMessage}from'${client}i18n/messages.ts';import tokens from'${client}theme-tokens.module.css';import{ThemePresenter}from'${client}theme-presenter.ts';new ThemePresenter().apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20}});
 const snapshot={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot};
 const call=async(endpoint,input)=>{const response=await fetch('/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint,input})});const result=await response.json();if(!response.ok)throw Object.assign(Error(result.message),{code:result.code,details:result.details,rejected:result.rejected});return result};
 const api=createArtifactApi(call,createArtifactSaveJournal(localStorage,navigator.locks),createArtifactPublicationJournal(localStorage,navigator.locks)),projects=createProjectApi(call),scopes=[{scope:'SOC',title:'安全运营'},{scope:'general',title:'通用工作'}];
 function App(){const[state,setState]=useState(emptyTaskPreview()),[target,setTarget]=useState(null),[tick,setTick]=useState(0);const show=async(id,current=()=>true)=>{const artifact=await api.get(id);if(!current())return;setState(old=>({...old,artifacts:[...old.artifacts.filter(row=>row.id!==id),artifact]}));setTarget({source:artifact.source,artifact:{id,version:artifact.versions.at(-1).number}})};window.__publication={show,rerender:()=>setTick(value=>value+1)};React.useEffect(()=>{void show('${original.artifactId}')},[]);return <main className={tokens.tokens} data-tick={tick}><ArtifactPanel inline publication={{api:api.publications,projects,scopes,withdrawal:api,open:show}} target={target} state={state} artifactAvailability={api} conversation={undefined} taskSources={{list:async()=>[]}} nativeArtifacts={{}} artifactFileApi={{}} close={()=>setTarget(null)} change={async()=>{throw Error('不用普通保存发布')}} openSource={()=>{}} openTask={()=>{}}/></main>};createRoot(document.getElementById('root')).render(<I18nProvider runtime={runtime}><App/></I18nProvider>);`)
 const built=await build({configFile:false,plugins:[{name:'browser-crypto-guard',enforce:'pre',resolveId(id){if(id==='node:crypto')return '\0browser-crypto-guard'},load(id){if(id==='\0browser-crypto-guard')return "function blocked(){throw Error('host crypto called in browser')} export {blocked as createHash,blocked as createPublicKey,blocked as verify}"}}],root,logLevel:'error',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,lib:{entry:join(temp,'fixture.tsx'),name:'PublicationFlowTest',formats:['iife']}}})
 const bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle);const script=bundle.output.find(item=>item.type==='chunk')!.code,styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')
 const server=createServer(async(req,res)=>{
  if(req.url==='/rpc')try{
   let body='';for await(const chunk of req)body+=chunk;const {endpoint,input}=JSON.parse(body);calls.push({endpoint,input})
   const result=endpoint==='projects/list'?await projects.list(owner,input):await handler(endpoint,input,AbortSignal.timeout(10000))
   if(endpoint==='artifacts/publication/preview'&&previewGate){previewSeen?.();await previewGate}
   if(endpoint==='artifacts/versions'&&input.artifactId===heldArtifact&&versionGate){versionSeen?.();await versionGate}
   if(endpoint==='artifacts/publication/publish'&&losePublication){losePublication=false;throw Object.assign(Error('response lost after commit'),{code:'teloa/host-unavailable'})}
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result))
  }catch(error:any){res.statusCode=503;res.end(JSON.stringify({code:error.code??'teloa/host-unavailable',message:error.message,details:error.details,rejected:error.code&&error.code!=='teloa/host-unavailable'}))}
  else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<html lang="zh-CN"><head><style>*{box-sizing:border-box}body{margin:0}'+styles+'</style></head><body><div id="root"></div><script>'+script+'</script></body></html>')}
 });await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));cleanup.push(()=>new Promise<void>(resolve=>server.close(()=>resolve())))
 const address=server.address();assert.ok(address&&typeof address!=='string');const browser=await loadPlaywright().chromium.launch(launchOptions());cleanup.push(()=>browser.close());const page=await browser.newPage({viewport:{width:390,height:844}}),errors:string[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message));page.setDefaultTimeout(10000)
 await page.goto('http://127.0.0.1:'+address.port);const reader=page.locator('[data-artifact-reader]');await reader.getByRole('heading',{name:content.title,exact:true}).waitFor()
 assert.equal(calls.filter(row=>row.endpoint.startsWith('artifacts/publication/')).length,0,'普通阅读不拉取发布目录或预览')
 const open=async()=>{await reader.getByRole('button',{name:'更多',exact:true}).click();await reader.getByRole('menuitem',{name:'发布与发布记录',exact:true}).click();const drawer=page.getByRole('dialog',{name:'发布与发布记录',exact:true});await drawer.getByText('还没有发布记录。',{exact:true}).waitFor();return drawer}
 let drawer=await open();assert.equal(calls.filter(row=>row.endpoint==='projects/list').length,0)
 await drawer.getByLabel('发布到',{exact:true}).selectOption('project');await drawer.getByLabel('业务范围',{exact:true}).selectOption('SOC');await drawer.getByLabel('目标项目',{exact:true}).selectOption(project.id)
 let releasePreview!:()=>void;previewGate=new Promise<void>(resolve=>releasePreview=resolve);const previewStarted=new Promise<void>(resolve=>previewSeen=resolve)
 await drawer.getByRole('button',{name:'核对发布内容',exact:true}).click();await previewStarted;await drawer.getByRole('button',{name:'关闭',exact:true}).click();await page.evaluate((id:string)=>(window as any).__publication.show(id),other.artifactId);releasePreview();previewGate=undefined
 await reader.getByRole('heading',{name:'另一个成果',exact:true}).waitFor();assert.equal(await page.getByRole('button',{name:'确认发布',exact:true}).count(),0)
 assert.equal(calls.filter(row=>row.endpoint==='artifacts/publication/publish').length,0)
 await page.evaluate((id:string)=>(window as any).__publication.show(id),original.artifactId);drawer=await open()
 await drawer.getByLabel('发布到',{exact:true}).selectOption('project');await drawer.getByLabel('业务范围',{exact:true}).selectOption('SOC');await drawer.getByLabel('目标项目',{exact:true}).selectOption(project.id)
 await drawer.getByRole('button',{name:'核对发布内容',exact:true}).click();const review=drawer.getByRole('region',{name:'核对本次发布',exact:true});await review.getByText(content.sections[0]!.text,{exact:true}).waitFor()
 await review.locator('img').evaluate(async(image:HTMLImageElement)=>{await image.decode();if(image.naturalWidth!==320)throw Error('原图未正确显示')})
 assert.equal(calls.filter(row=>row.endpoint==='artifacts/publication/publish').length,0,'核对尚未确认时不写入')
 const fixedImageReads=imageReads;nativeAvailable=false
 const before=calls.filter(row=>['artifacts/publication/list','projects/list','artifacts/publication/preview'].includes(row.endpoint)).length;await page.evaluate(()=>(window as any).__publication.rerender());assert.equal(calls.filter(row=>['artifacts/publication/list','projects/list','artifacts/publication/preview'].includes(row.endpoint)).length,before)
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 if(process.env.TELOA_PUBLICATION_FLOW_SCREENSHOT)await page.screenshot({path:process.env.TELOA_PUBLICATION_FLOW_SCREENSHOT,fullPage:true})
 const revised=await artifacts.revise(owner,{artifactId:original.artifactId,expectedVersion:1,source,content:{...content,sections:[{id:'body',title:'结论',text:'这是第二版，不应进入第一次发布。'}],note:'第二版说明'}})
 await drawer.getByRole('button',{name:'确认发布',exact:true}).click();await drawer.getByRole('button',{name:'核对原发布请求',exact:true}).waitFor()
 assert.equal(imageReads,fixedImageReads);assert.equal(await page.evaluate(()=>JSON.stringify(localStorage).includes('contentBase64')),false)
 const sent=calls.filter(row=>row.endpoint==='artifacts/publication/publish');assert.equal(sent.length,1);assert.equal(sent[0]!.input.source.version,1);assert.deepEqual(sent[0]!.input.target,{kind:'project',scope:'SOC',projectId:project.id})
 assert.equal(sent[0]!.input.messageImages.length,1)
 const publication=(await publications.list(owner,{artifactId:original.artifactId}))[0]!;assert.equal((await artifacts.list(owner,{artifactId:publication.artifactId}))[0]!.content.sections[0]!.text,content.sections[0]!.text)
 await artifacts.withdraw(owner,{requestId:randomUUID(),artifactId:original.artifactId,expectedVersion:revised.number,source})
 const previewCount=calls.filter(row=>row.endpoint==='artifacts/publication/preview').length
 await page.reload();await reader.getByRole('button',{name:'核对原发布请求',exact:true}).click();drawer=page.getByRole('dialog',{name:'发布与发布记录',exact:true});await drawer.getByRole('button',{name:'核对原发布请求',exact:true}).click();await drawer.getByText(/^已发布 ·/).waitFor()
 assert.equal(calls.filter(row=>row.endpoint==='artifacts/publication/preview').length,previewCount);assert.deepEqual(calls.filter(row=>row.endpoint==='artifacts/publication/publish')[1]!.input,sent[0]!.input);assert.equal((await publications.list(owner,{artifactId:original.artifactId})).length,1)
 let releaseVersion!:()=>void;heldArtifact=publication.artifactId;versionGate=new Promise<void>(resolve=>releaseVersion=resolve);const versionStarted=new Promise<void>(resolve=>versionSeen=resolve)
 await drawer.getByRole('button',{name:'打开发布副本',exact:true}).click();await versionStarted;await page.evaluate((id:string)=>(window as any).__publication.show(id),other.artifactId);releaseVersion();versionGate=undefined
 await reader.getByRole('heading',{name:'另一个成果',exact:true}).waitFor();assert.equal(await page.getByRole('dialog',{name:'发布与发布记录',exact:true}).count(),0)
 await page.evaluate((id:string)=>(window as any).__publication.show(id),original.artifactId);await reader.getByRole('button',{name:'更多',exact:true}).click();await reader.getByRole('menuitem',{name:'发布与发布记录',exact:true}).click();drawer=page.getByRole('dialog',{name:'发布与发布记录',exact:true})
 const copySession='copy-session',runtime=new ProjectRuntimeService(pool,identity,{inspect:async(_owner,id)=>{assert.equal(_owner,owner);assert.equal(id,copySession);return {sessionId:id,title:'后续分析',scope:'SOC',scopes:['SOC'],kind:'ordinary',submitted:false,running:false}}}),resources=new ResourceService(pool,{list:async()=>({schema:'teloa.reference-list/v1',references:[]}),current:forbidden,read:forbidden},identity)
 cleanup.push(async()=>runtime.dispose());const disposeAuthority=registerProjectArtifactAccess(owner,runtime,resources);cleanup.push(async()=>disposeAuthority())
 await runtime.bind(owner,{requestId:randomUUID(),sessionId:copySession,projectId:project.id,expectedVersion:0,memoryMode:'off'})
 const inputs=new ArtifactAvailabilityService(pool,identity.now),lease=await inputs.admitInput(owner,{sessionId:copySession,references:[{artifactId:publication.artifactId,version:1}]});await lease.release()
 const publishedVersion=(await artifacts.list(owner,{artifactId:publication.artifactId}))[0]!,copied=await artifacts.create(owner,{requestId:randomUUID(),source:{...source,id:copySession,version:'copy-v1',title:'后续分析'},content:{...publishedVersion.content,title:'后续分析保留的图片',note:'普通复制，保留发布来源'}})
 await page.evaluate((id:string)=>(window as any).__publication.show(id),copied.artifactId);await reader.getByRole('heading',{name:'后续分析保留的图片',exact:true}).waitFor();await reader.locator('img').evaluate((image:HTMLImageElement)=>image.decode());assert.equal(imageReads,fixedImageReads)
 await page.evaluate((id:string)=>(window as any).__publication.show(id),original.artifactId);await reader.getByRole('button',{name:'更多',exact:true}).click();await reader.getByRole('menuitem',{name:'发布与发布记录',exact:true}).click();drawer=page.getByRole('dialog',{name:'发布与发布记录',exact:true})
 const withdraw=drawer.getByRole('button',{name:'撤回这份发布副本',exact:true});await withdraw.click();await drawer.getByRole('button',{name:'取消',exact:true}).click();assert.equal(calls.filter(row=>row.endpoint==='artifacts/withdraw').length,0)
 await withdraw.click();await drawer.getByRole('button',{name:'确认撤回发布副本',exact:true}).click();await drawer.getByText('已撤回',{exact:true}).waitFor();assert.equal((await artifacts.availability(owner,{artifactId:publication.artifactId})).state,'withdrawn')
 await assert.rejects(inputs.admitInput(owner,{sessionId:copySession,references:[{artifactId:copied.artifactId,version:1}]}),{code:'teloa/source-unavailable'})
 await drawer.getByRole('button',{name:'打开发布副本',exact:true}).click();await reader.getByText('这是已发布的副本。修改内容请返回原成果，修改后重新发布。',{exact:true}).waitFor();assert.equal(await reader.getByRole('button',{name:'修改',exact:true}).isDisabled(),true)
 await reader.locator('img').evaluate(async(image:HTMLImageElement)=>{await image.decode();if(image.naturalWidth!==320)throw Error('独立发布图未显示')});assert.equal(imageReads,fixedImageReads)
 const download=await reader.getByRole('link',{name:'下载原件',exact:true}).getAttribute('href');assert.ok(download);assert.deepEqual(await page.evaluate(async(url:string)=>Array.from(new Uint8Array(await(await fetch(url)).arrayBuffer())),download),Array.from(png))
 await reader.getByRole('button',{name:'更多',exact:true}).click();await reader.getByRole('menuitem',{name:'文档详情',exact:true}).click();const details=page.getByRole('dialog',{name:'文档详情',exact:true});await details.locator('img').evaluate((image:HTMLImageElement)=>image.decode());assert.equal(await details.getByText(/原图.*不可用/).count(),0);await details.getByRole('button',{name:'关闭',exact:true}).click()
 if(process.env.TELOA_PUBLICATION_IMAGES_SCREENSHOT)await page.screenshot({path:process.env.TELOA_PUBLICATION_IMAGES_SCREENSHOT,fullPage:true})
 // 预览后目标归档：服务端拒绝旧选择，页面保留内容，不把失败显示为已发布。
 await page.evaluate((id:string)=>(window as any).__publication.show(id),other.artifactId);drawer=await open();await drawer.getByLabel('发布到',{exact:true}).selectOption('project');await drawer.getByLabel('业务范围',{exact:true}).selectOption('SOC');await drawer.getByLabel('目标项目',{exact:true}).selectOption(project.id);await drawer.getByRole('button',{name:'核对发布内容',exact:true}).click();await drawer.getByRole('region',{name:'核对本次发布',exact:true}).waitFor()
 await projects.edit(owner,{projectId:project.id,expectedVersion:1,fields:{scope:project.scope,title:project.title,goal:project.goal,state:'archived',dueDate:null,links:[],references:[]}})
 await drawer.getByRole('button',{name:'确认发布',exact:true}).click();await drawer.getByRole('alert').waitFor();assert.equal((await publications.list(owner,{artifactId:other.artifactId})).length,0);assert.equal(await drawer.getByRole('button',{name:'核对原发布请求',exact:true}).count(),0)
 await drawer.getByRole('button',{name:'重新选择',exact:true}).click();await drawer.getByLabel('发布到',{exact:true}).selectOption('team');await drawer.getByRole('button',{name:'核对发布内容',exact:true}).click();await drawer.getByRole('button',{name:'确认发布',exact:true}).click();await drawer.getByText(/^已发布 ·/).waitFor()
 const teamCopies=await publications.list(owner,{artifactId:other.artifactId});assert.equal(teamCopies.length,1);assert.deepEqual(teamCopies[0]!.target,{kind:'team',scope:'SOC'});assert.deepEqual(errors,[])
})
