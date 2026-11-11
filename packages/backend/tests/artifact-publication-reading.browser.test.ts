import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises'
import {fileURLToPath} from 'node:url'
import {join} from 'node:path'
import {createServer} from 'node:http'
import {build} from 'vite'
import {PostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {ArtifactService} from '../src/work/artifacts.ts'
import {ArtifactPublicationService} from '../src/work/artifact-publications.ts'
import {ArtifactSnapshotStore} from '../src/work/artifact-snapshots.ts'
import {createArtifactHandler} from '../../harness-dsh/src/artifacts.ts'
// @ts-expect-error 复用工作台浏览器加载器。
import {launchOptions,loadPlaywright} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'

test('真实已发布成果阅读页：固定版不原地修改，文件可读，独立撤回丢回包刷新后恢复同一请求',{timeout:120000},async t=>{
 const cleanup:Array<()=>Promise<unknown>>=[];t.after(async()=>{for(const close of cleanup.reverse())await close()})
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=join(root,'packages/client/ui-workbench/src/client/'),temp=await mkdtemp(join(root,'.runtime-artifact-publication-'));cleanup.push(()=>rm(temp,{recursive:true,force:true}))
 const container=await new PostgreSqlContainer('postgres:17-alpine').start();cleanup.push(()=>stopTestContainer(container))
 const pool=new Pool({connectionString:container.getConnectionUri()});cleanup.push(()=>pool.end());await initializeTeloaDatabase(pool)
 const owner=randomUUID(),identity={id:randomUUID,now:()=>new Date().toISOString()},source={kind:'session' as const,id:randomUUID(),scope:'general',version:'source-v1',title:'原会话'},artifacts=new ArtifactService(pool,identity,async()=>({source,sessionIds:[source.id]}))
 const bytes=Buffer.from('发布文件固定字节'),snapshotId=await new ArtifactSnapshotStore(pool).save(owner,{schema:'teloa.file-snapshot/v1',sessionId:source.id,id:'a'.repeat(64),path:'report.txt',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),capturedAt:identity.now(),contentBase64:bytes.toString('base64')})
 const original=await artifacts.create(owner,{requestId:randomUUID(),source,content:{title:'已发布的调查报告',sections:[{id:'body',title:'结论',text:'经本人明确发布的固定结论。'}],snapshotIds:[snapshotId],note:'固定版本'}})
 const publications=new ArtifactPublicationService(pool,identity),preview=await publications.preview(owner,{artifactId:original.artifactId,version:1}),publication=await publications.publish(owner,{requestId:randomUUID(),source:preview.source,contentHash:preview.contentHash,target:{kind:'team',scope:'general'}})
 await artifacts.withdraw(owner,{requestId:randomUUID(),artifactId:original.artifactId,expectedVersion:1,source})
 const forbidden=async():Promise<never>=>{throw Error('已发布副本不重新读取原会话或文件')},handler=createArtifactHandler(owner,{pool:async()=>pool,conversation:forbidden,readFile:forbidden,...identity}),writes:unknown[]=[];let lost=true
 await writeFile(join(temp,'fixture.tsx'),`import React from 'react';import{createRoot}from'react-dom/client';import{ArtifactPanel}from'${client}ArtifactPanel.tsx';import{createArtifactApi}from'${client}artifact-api.ts';import{emptyTaskPreview}from'${client}task-preview.ts';import{I18nProvider}from'${client}i18n/provider.tsx';import{translateMessage}from'${client}i18n/messages.ts';import tokens from'${client}theme-tokens.module.css';import{ThemePresenter}from'${client}theme-presenter.ts';new ThemePresenter().apply({active:{colorScheme:'dark',tokens:{}},fontSizes:{text:20}});
 const snapshot={locale:'zh-CN',dshLocale:'zh-CN',revision:1},runtime={t:(key,params)=>translateMessage('zh-CN',key,params),subscribe:()=>()=>{},getSnapshot:()=>snapshot},journal={read:()=>localStorage.getItem('publication-withdraw'),write:value=>localStorage.setItem('publication-withdraw',value),clear:()=>localStorage.removeItem('publication-withdraw')};
 const api=createArtifactApi(async(endpoint,input)=>{const response=await fetch('/rpc',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({endpoint,input})});const result=await response.json();if(!response.ok)throw Object.assign(Error(result.message),{code:result.code});return result},journal);
 api.get('${publication.artifactId}').then(artifact=>createRoot(document.getElementById('root')).render(<I18nProvider runtime={runtime}><main className={tokens.tokens}><ArtifactPanel inline target={{source:artifact.source,artifact:{id:artifact.id,version:1}}} state={{...emptyTaskPreview(),artifacts:[artifact]}} artifactAvailability={api} conversation={undefined} taskSources={{list:async()=>[]}} nativeArtifacts={{}} artifactFileApi={{}} close={()=>{}} change={async()=>{throw Error('固定版不能修改')}} prepareModification={async()=>{throw Error('固定版不能交回修改')}} openSource={()=>{}} openTask={()=>{}}/></main></I18nProvider>));`)
 const built=await build({configFile:false,plugins:[{name:'browser-crypto-guard',enforce:'pre',resolveId(id){if(id==='node:crypto')return '\0browser-crypto-guard'},load(id){if(id==='\0browser-crypto-guard')return "function blocked(){throw Error('host crypto called in browser')} export {blocked as createHash,blocked as createPublicKey,blocked as verify}"}}],root,logLevel:'error',define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,lib:{entry:join(temp,'fixture.tsx'),name:'PublishedArtifactTest',formats:['iife']}}})
 const bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle)
 const script=bundle.output.find(item=>item.type==='chunk')!.code,styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')
 const server=createServer(async(req,res)=>{
  if(req.url==='/rpc')try{
   let body='';for await(const chunk of req)body+=chunk;const {endpoint,input}=JSON.parse(body)
   if(endpoint==='artifacts/withdraw')writes.push(input)
   const result=await handler(endpoint,input,AbortSignal.timeout(10000))
   if(endpoint==='artifacts/withdraw'&&lost){lost=false;throw Object.assign(Error('response lost after commit'),{code:'teloa/host-unavailable'})}
   res.setHeader('Content-Type','application/json');res.end(JSON.stringify(result))
  }catch(error:any){res.statusCode=503;res.end(JSON.stringify({code:error.code??'teloa/host-unavailable',message:error.message}))}
  else{res.setHeader('Content-Type','text/html; charset=utf-8');res.end('<html lang="zh-CN"><head><style>*{box-sizing:border-box}body{margin:0}'+styles+'</style></head><body><div id="root"></div><script>'+script+'</script></body></html>')}
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));cleanup.push(()=>new Promise<void>(resolve=>server.close(()=>resolve())))
 const address=server.address();assert.ok(address&&typeof address!=='string')
 const browser=await loadPlaywright().chromium.launch(launchOptions());cleanup.push(()=>browser.close());const page=await browser.newPage({acceptDownloads:true,viewport:{width:390,height:844}}),errors:string[]=[];page.on('pageerror',(error:Error)=>errors.push(error.message));page.setDefaultTimeout(10000)
 await page.goto('http://127.0.0.1:'+address.port);const reader=page.locator('[data-artifact-reader]');await reader.getByRole('heading',{name:'已发布的调查报告'}).waitFor()
 assert.equal(await reader.getByRole('button',{name:'修改',exact:true}).isDisabled(),true)
 const fixed=reader.getByText('这是已发布的副本。修改内容请返回原成果，修改后重新发布。',{exact:true});await fixed.waitFor()
 assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)
 if(process.env.TELOA_ARTIFACT_PUBLICATION_SCREENSHOT)await page.screenshot({path:process.env.TELOA_ARTIFACT_PUBLICATION_SCREENSHOT,fullPage:true})
 await reader.getByRole('button',{name:'更多',exact:true}).click();await reader.getByRole('menuitem',{name:'文件',exact:true}).click()
 const files=page.getByRole('dialog',{name:'文件',exact:true}),file=files.getByRole('link',{name:'下载原件',exact:true}),downloaded=page.waitForEvent('download')
 await file.click()
 const download=await downloaded,external=join(temp,'downloaded-report.txt');assert.equal(download.suggestedFilename(),'report.txt')
 await download.saveAs(external);assert.deepEqual(await readFile(external),bytes)
 await files.getByRole('button',{name:/关闭/}).click()
 const openWithdrawal=async()=>{await reader.getByRole('button',{name:'更多',exact:true}).click();await reader.getByRole('menuitem',{name:'撤回成果',exact:true}).click();return page.getByRole('dialog',{name:'撤回成果？',exact:true})}
 let dialog=await openWithdrawal();await dialog.getByText(/已下载到平台之外的副本无法追回/).waitFor();await dialog.getByRole('button',{name:'取消',exact:true}).click();assert.equal(writes.length,0)
 dialog=await openWithdrawal();await dialog.getByRole('button',{name:'撤回成果',exact:true}).click();await reader.getByRole('button',{name:'核对撤回结果',exact:true}).waitFor();assert.equal(writes.length,1)
 await page.reload();await reader.getByRole('button',{name:'核对撤回结果',exact:true}).click();await reader.getByText(/^已撤回/).first().waitFor()
 assert.equal(writes.length,2);assert.deepEqual(writes[0],writes[1]);assert.equal((await artifacts.availability(owner,{artifactId:publication.artifactId})).state,'withdrawn')
 assert.deepEqual(await readFile(external),bytes)
 assert.equal((await publications.list(owner,{artifactId:original.artifactId})).length,1);assert.deepEqual(errors,[])
})
