import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,createHash} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {MarketContentStore,initializeMarketContents,atomicContentIdentity,readMarketApplicationProgram,type MarketActor,type MarketFileInput} from '../src/market/content-store.ts'
import {createMarketContentHandler} from '../../harness-dsh/src/market-content.ts'
import {createMarketContentApi} from '../../client/ui-workbench/src/client/market-content-api.ts'
import {readAtomicSkill} from '../../client/ui-workbench/src/client/atomic-skill.ts'
import {readIndustryDirectory} from '../../client/ui-workbench/src/client/industry-directory.ts'
import {readIndustryArchive} from '../../client/ui-workbench/src/client/industry-archive.ts'
import {isIndustryManifest} from '../../client/ui-workbench/src/client/industry-manifest.ts'
import {createBusinessShareApi} from '../../client/ui-workbench/src/client/business-share-flow.ts'
import {applicationPackage} from './fixtures/application-package.ts'

let container:StartedPostgreSqlContainer,pool:Pool,store:MarketContentStore
const file=(path:string,text:string):MarketFileInput=>({path,bytes:new TextEncoder().encode(text)})
const identity={id:randomUUID,now:()=>new Date().toISOString()}
const actor=():MarketActor=>({ownerId:randomUUID(),kind:'human'})
const resourceIdentity={namespace:'example.soc',name:'triage'}
const body='---\nname: triage\ndescription: 核对线索\n---\n# 核对线索'
const atomic=(overrides:Record<string,unknown>={})=>({kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'单独导入.zip'},metadata:{id:'triage',title:'核对线索',version:'1.0.0',categories:[],identity:resourceIdentity},files:[file('standalone/SKILL.md',body),file('standalone/notes.md','固定参考')],...overrides})
const manifest=(overrides:Record<string,unknown>={})=>({format:'teloa.business-package/v5',id:'soc',identity:{namespace:'example.soc',name:'team'},title:'安全运营',version:'1.0.0',domain:'security',scope:'soc',description:'分析安全事件',resources:[{id:'method',identity:resourceIdentity,kind:'skill',title:'核对线索',version:'1.0.0',required:true,source:{kind:'local',path:'methods/SKILL.md'}}],relations:[],entrypoints:['method'],...overrides})
const packaged=(definition=manifest(),prefix='wrapped/')=>({kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'安全运营.zip'},manifestPath:prefix+'teloa.json',files:[file(prefix+'teloa.json',JSON.stringify(definition)),file(prefix+'methods/SKILL.md',body),file(prefix+'methods/notes.md','固定参考')],references:[]})

test('包分发用途随不可变发行保存，目录摘要保留原子资源身份及可用模块，不下载全部文件',async()=>{
 const who=actor(),source=await store.import(who,packaged(manifest({purpose:'application'})))
 const atomicContent=await store.import(who,atomic())
 const handler=createMarketContentHandler(who.ownerId,async()=>({import:(actor,input)=>store.import(actor,input),get:(actor,input)=>store.get(actor,input),getImport:(actor,input)=>store.getImport(actor,input),list:(actor,input)=>store.list(actor,input),importGithub:async()=>assert.fail('不访问外网'),importGithubSkill:async()=>assert.fail('不访问外网')})),api=createMarketContentApi((endpoint,payload)=>handler(endpoint,payload))
 const rows=await api.list(),pack=rows.find(row=>row.contentStorage?.contentId===source.content.id)!,skill=rows.find(row=>row.contentStorage?.contentId===atomicContent.content.id)!
 assert.equal((pack.manifest as any).purpose,'application');assert.deepEqual(pack.contentStorage?.resourceIds,['method'])
 assert.deepEqual(skill.contentStorage?.identity,resourceIdentity);assert.deepEqual(skill.contentStorage?.resourceIds,['triage'])
 assert.equal(skill.contentStorage?.loaded,false);assert.equal(pack.packageContent,undefined)
 await assert.rejects(store.import(who,packaged(manifest({purpose:'team'}))),error=>(error as any).code==='teloa/conflict')
})
async function facts(ownerId:string){return (await pool.query(`select
 (select count(*)::int from teloa_market_resource_identities where owner_id=$1) identities,
 (select count(*)::int from teloa_market_resource_releases where owner_id=$1) releases,
 (select count(*)::int from teloa_market_resource_sources where owner_id=$1) sources,
 (select count(*)::int from teloa_market_contents where owner_id=$1) contents,
 (select count(*)::int from teloa_market_imports where owner_id=$1) receipts`,[ownerId])).rows[0]}

before(async()=>{
 useLocalContainerRuntime()
 container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start()
 pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeMarketContents(pool)
 store=new MarketContentStore(pool,identity)
},{timeout:180_000})
after(async()=>{await pool?.end();await container?.stop()})

test('随包、独立导入和改变外层目录复用同一资源发行，不产生团队、员工或安装',async()=>{
 const self=actor(),first=await store.import(self,packaged()),second=await store.import(self,atomic()),third=await store.import(self,packaged(manifest(),''))
 assert.notEqual(first.content.id,third.content.id,'导入来源字节路径仍各自固定')
 assert.notEqual(first.content.id,second.content.id)
 assert.deepEqual(await facts(self.ownerId),{identities:2,releases:2,sources:5,contents:3,receipts:3})
 const skill=(await pool.query("select s.content_id,s.local_id,r.artifact_hash from teloa_market_resource_sources s join teloa_market_resource_releases r using(owner_id,namespace,name,version) where owner_id=$1 and name='triage'",[self.ownerId])).rows
 assert.equal(new Set(skill.map(row=>row.artifact_hash)).size,1)
 assert.deepEqual(new Set(skill.map(row=>row.local_id)),new Set(['method','triage']))
 assert.deepEqual((await pool.query("select to_regclass('teloa_roles') roles,to_regclass('teloa_business_spaces') spaces,to_regclass('teloa_skill_installations') installations")).rows[0],{roles:null,spaces:null,installations:null})
 await initializeMarketContents(pool)
 assert.equal((await store.get(self,{contentId:first.content.id})).hash,first.content.hash)
})

test('并发不同内容争用同版本只有一个导入成功，失败不留下内容、身份或回执',async()=>{
 const self=actor(),a=atomic(),b=atomic({files:[file('standalone/SKILL.md',body+'\n已变更'),file('standalone/notes.md','固定参考')]})
 const result=await Promise.allSettled([store.import(self,a),store.import(self,b)])
 assert.equal(result.filter(row=>row.status==='fulfilled').length,1)
 const rejected=result.find(row=>row.status==='rejected') as PromiseRejectedResult
 assert.equal(rejected.reason.code,'teloa/conflict');assert.equal(rejected.reason.details.reason,'resource-release-conflict')
 assert.deepEqual(await facts(self.ownerId),{identities:1,releases:1,sources:1,contents:1,receipts:1})
 const winner=result.find(row=>row.status==='fulfilled') as PromiseFulfilledResult<Awaited<ReturnType<MarketContentStore['import']>>>
 const request=winner.value.receipt.requestId===a.requestId?a:b
 assert.equal((await store.import(self,request)).content.id,winner.value.content.id)
 assert.deepEqual(await facts(self.ownerId),{identities:1,releases:1,sources:1,contents:1,receipts:1})
})

test('包整体同版本改动冲突；升级包版本不能掩盖内部资源未升版的内容变化',async()=>{
 const self=actor(),original=await store.import(self,packaged()),before=await facts(self.ownerId)
 await assert.rejects(store.import(self,packaged(manifest({title:'另一个标题'}))),{code:'teloa/conflict'})
 const changed=packaged(manifest({version:'1.1.0'}));changed.files[1]=file('wrapped/methods/SKILL.md',body+'\n新方法')
 await assert.rejects(store.import(self,changed),{code:'teloa/conflict'})
 assert.deepEqual(await facts(self.ownerId),before)
 const updated=manifest({version:'1.1.0'});updated.resources[0]!.version='1.1.0'
 const accepted=packaged(updated);accepted.files[1]=changed.files[1]!
 await store.import(self,accepted)
 assert.equal((await store.get(self,{contentId:original.content.id})).hash,original.content.hash)
 assert.deepEqual(await facts(self.ownerId),{identities:2,releases:4,sources:4,contents:2,receipts:2})
})

test('资源类型固定于稳定身份；同名不同命名空间、不同本人各自独立',async()=>{
 const self=actor(),other=actor()
 await store.import(self,atomic())
 const old=manifest(),definition=manifest({resources:[{...old.resources[0],kind:'knowledge',version:'2.0.0',source:{kind:'local',path:'notes.md'}}],entrypoints:[]})
 const input=packaged(definition);input.files=[file('wrapped/teloa.json',JSON.stringify(definition)),file('wrapped/notes.md','一份知识')]
 await assert.rejects(store.import(self,input),{code:'teloa/conflict'})
 const {metadata}=atomic()
 await store.import(self,atomic({metadata:{...metadata,identity:{namespace:'other.soc',name:'triage'}}}))
 const owned=await store.import(other,atomic({files:[file('SKILL.md',body+'\n独立空间')]}))
 await assert.rejects(store.get(self,{contentId:owned.content.id}),{code:'teloa/forbidden'})
 assert.equal((await facts(self.ownerId)).identities,2)
 assert.equal((await facts(other.ownerId)).identities,1)
})

test('v5 公共引用使用来源的稳定身份；包内别名不会另建资源，也不接受旧来源冒充',async()=>{
 const self=actor(),source=await store.import(self,atomic())
 const declaration=manifest({resources:[{...manifest().resources[0],source:{kind:'public',id:'triage',version:'1.0.0'}}]})
 const input={...packaged(declaration),files:[file('wrapped/teloa.json',JSON.stringify(declaration))],references:[{resourceId:'method',sourceContentId:source.content.id.toUpperCase(),sourceItemId:'atomic-'+source.content.hash,sourceResourceId:'triage',sourceHash:source.content.hash}]}
 const imported=await store.import(self,input)
 assert.deepEqual(await facts(self.ownerId),{identities:2,releases:2,sources:3,contents:2,receipts:2})
 assert.equal((await store.get(self,{contentId:imported.content.id})).references[0]?.sourceContentId.toLowerCase(),source.content.id)
 const wrong=structuredClone(declaration);wrong.resources[0]!.identity={namespace:'wrong.publisher',name:'triage'}
 await assert.rejects(store.import(self,{...input,requestId:randomUUID(),files:[file('wrapped/teloa.json',JSON.stringify(wrong))]}),{code:'teloa/source-unavailable'})
 const {identity:_identity,...legacyMetadata}=atomic().metadata
 const legacy=await store.import(self,atomic({metadata:legacyMetadata}))
 await assert.rejects(store.import(self,{...input,requestId:randomUUID(),references:[{...input.references[0],sourceContentId:legacy.content.id,sourceItemId:'atomic-'+legacy.content.hash,sourceHash:legacy.content.hash}]}),{code:'teloa/source-unavailable'})
})

test('材料与模型依赖影响发行内容；展示名、包内编号和导入审查不会改写发行',async()=>{
 const self=actor(),input=atomic(),first=await store.import(self,input)
 await store.import(self,atomic({metadata:{...input.metadata,id:'another-local-id',title:'展示名称',categories:['other']},trust:{...first.content.trust,review:{conclusion:'approved',summary:'本人已核对'}}}))
 assert.equal((await facts(self.ownerId)).releases,1)
 await assert.rejects(store.import(self,atomic({files:[file('standalone/SKILL.md',body),file('standalone/notes.md','修改参考')]})),{code:'teloa/conflict'})
 await assert.rejects(store.import(self,atomic({metadata:{...input.metadata,modelDependencies:[{catalogId:'example.embedding',version:'1.0.0',usage:'embedding',required:true}]}})),{code:'teloa/conflict'})
})

test('旧格式保留固定来源且不自动认领新身份；v5 缺失或重复身份在写库前拒绝',async()=>{
 const self=actor(),old=manifest(),{identity:_package,...rest}=old,{identity:_resource,...member}=old.resources[0]!
 const legacy={...rest,format:'teloa.business-package/v4',resources:[member]}
 await store.import(self,packaged(legacy as never))
 assert.deepEqual(await facts(self.ownerId),{identities:0,releases:0,sources:0,contents:1,receipts:1})
 await assert.rejects(store.import(self,packaged({...old,identity:undefined} as never)),{code:'teloa/invalid-input'})
 await assert.rejects(store.import(self,packaged({...old,resources:[member]} as never)),{code:'teloa/invalid-input'})
 await assert.rejects(store.import(self,packaged({...old,identity:resourceIdentity})),{code:'teloa/invalid-input'})
 await assert.rejects(store.import(self,packaged({...old,format:'teloa.business-package/v4'})),{code:'teloa/invalid-input'})
})

test('发行和来源映射不可修改删除；即使缓存字节及自身摘要同时被改写，读取仍对照固定发行',async()=>{
 const self=actor(),input=atomic(),created=await store.import(self,input)
 for(const table of ['teloa_market_resource_identities','teloa_market_resource_releases','teloa_market_resource_sources']){
  await assert.rejects(pool.query(`delete from ${table} where owner_id=$1`,[self.ownerId]),{code:'23514'})
  await assert.rejects(pool.query(`update ${table} set name='changed' where owner_id=$1`,[self.ownerId]),{code:'23514'})
 }
 const files=[file('standalone/SKILL.md',body+'\n篡改缓存'),file('standalone/notes.md','固定参考')]
 const rebuilt=atomicContentIdentity({metadata:input.metadata,files,trust:created.content.trust,sourceLabel:'本人导入'})
 await pool.query('update teloa_market_files set bytes=$2,file_hash=$3 where content_id=$1 and path=$4',[created.content.id,Buffer.from(files[0]!.bytes),createHash('sha256').update(files[0]!.bytes).digest('hex'),'standalone/SKILL.md'])
 await pool.query('update teloa_market_contents set content_hash=$2,base_hash=$2 where id=$1',[created.content.id,rebuilt.contentHash])
 await assert.rejects(store.get(self,{contentId:created.content.id}),{code:'teloa/storage-corrupt'})
})

test('真实客户端上传、宿主 wire、PG 和目录重载保留稳定身份；远程固定来源复用发行但保留出处',async()=>{
 const self=actor(),handler=createMarketContentHandler(self.ownerId,async()=>({
  import:(actor,input)=>store.import(actor,input),get:(actor,input)=>store.get(actor,input),getImport:(actor,input)=>store.getImport(actor,input),list:(actor,input)=>store.list(actor,input),
  importGithub:async()=>assert.fail('测试不访问外网'),importGithubSkill:async()=>assert.fail('测试不访问外网'),
 })),api=createMarketContentApi(handler)
 const input=atomic(),files=input.files.map(({path,bytes})=>({path,size:bytes.length,read:async()=>bytes}))
 const imported=await api.importAtomic(await readAtomicSkill(files,input.metadata),'本地 Skill')
 assert.deepEqual(imported.atomicSkill?.identity,resourceIdentity)
 const pkg=packaged(),team=await readIndustryDirectory(pkg.files.map(({path,bytes})=>({path,size:bytes.length,read:async()=>bytes})),pkg.manifestPath,'本地业务包')
 await api.importIndustry(team)
 const reloaded=await Promise.all((await api.list()).map(row=>api.hydrate(row)))
 assert.equal(reloaded.length,2)
 assert.deepEqual(reloaded.find(row=>row.atomicSkill)?.atomicSkill?.identity,resourceIdentity)
 const remote={kind:'github',owner:'example',repo:'soc',requestedRef:'v1.0.0',resolvedCommit:'a'.repeat(40),archiveHash:'b'.repeat(64)}
 const downloaded=await store.import(self,{...pkg,requestId:randomUUID(),source:remote})
 assert.deepEqual(downloaded.receipt.source,remote)
 assert.equal((await facts(self.ownerId)).releases,2)
})

test('已登记发行不能通过移除 identity 并重算缓存摘要退回旧身份路径',async()=>{
 const self=actor(),input=atomic(),created=await store.import(self,input),{identity:_identity,...metadata}=input.metadata
 const rebuilt=atomicContentIdentity({metadata,files:input.files,trust:created.content.trust,sourceLabel:'本人导入'})
 await pool.query('update teloa_market_contents set metadata=$2,content_hash=$3,base_hash=$3 where id=$1',[created.content.id,JSON.stringify(metadata),rebuilt.contentHash])
 await assert.rejects(store.get(self,{contentId:created.content.id}),{code:'teloa/storage-corrupt'})
 await assert.rejects(store.import(self,atomic({metadata})),{code:'teloa/storage-corrupt'})
 assert.equal((await facts(self.ownerId)).receipts,1)
})

test('完整团队 ZIP 重新上传时保留公开应用的发行和固定锁，并随团队版本更新当前员工配置',async()=>{
 const self=actor(),app=applicationPackage({stdio:true,skill:false}),appSource=await store.import(self,{...packaged(),files:app.files,manifestPath:'teloa.json'})
 const input=manifest(),employee={id:'analyst',kind:'role',identity:{namespace:'example.soc',name:'analyst'},title:'分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}}
 const application={...app.manifest.resources[0]!,id:'logs',source:{kind:'public',id:'app',version:app.definition.version}}
 const preset={role:employee.id,application:application.id,credentialSlot:'logs',operations:[{operation:'search_logs',confirmation:'always'}]}
 const definition={...input,purpose:'team',resources:[...input.resources,employee,application],relations:[{kind:'role-connection',from:employee.id,to:application.id}],applicationPresets:[preset]}
 const {content}=await store.import(self,{...packaged(),files:[file('teloa.json',JSON.stringify(definition)),file('methods/SKILL.md',body),file('methods/notes.md','固定参考'),file('role.json',JSON.stringify({format:'teloa.role/v1',kind:'employee',name:'分析员',duty:'原职责',dataScope:'固定资料',executionScope:'只读'}))],manifestPath:'teloa.json',references:[{resourceId:'logs',sourceContentId:appSource.content.id,sourceItemId:'directory-'+appSource.content.hash,sourceResourceId:'app',sourceHash:appSource.content.hash}]})
 const api=createMarketContentApi(createMarketContentHandler(self.ownerId,async()=>({
  import:(actor,input)=>store.import(actor,input),get:(actor,input)=>store.get(actor,input),getImport:(actor,input)=>store.getImport(actor,input),list:(actor,input)=>store.list(actor,input),
  importGithub:async()=>assert.fail('测试不访问外网'),importGithubSkill:async()=>assert.fail('测试不访问外网'),
 })))
 const item=await api.hydrate((await api.list()).find(row=>row.contentStorage?.contentId===content.id)!)
 const declarations={objectTypes:[],views:[],actions:[],sources:[],available:{workTemplates:[],executionTools:[]}},at=identity.now()
 const role={id:randomUUID(),ownerId:self.ownerId,version:2,createdAt:at,updatedAt:at,state:'paused' as const,kind:'employee' as const,name:'分析员',scopes:['soc'],duty:'当前职责',dataScope:'固定资料',executionScope:'只读',knowledge:[],skills:[]}
 const loadId=randomUUID(),snapshot={scope:'soc',packages:[{loadId,item}],roles:[{role,origin:{loadId,localId:employee.id},documents:[],skills:[]}],declarations}
 const share=createBusinessShareApi({read:async()=>declarations},api,{read:async()=>snapshot}).complete!
 const exportTeam=async(packageVersion:string,duty:string)=>{
  const description='固定应用配置和已核对的员工职责'
  const preview=await share.plan({...snapshot,roles:[{...snapshot.roles[0]!,role:{...role,duty}}],packageId:'soc-export',packageVersion,title:'SOC 团队快照',description})
  const archive=await share.download(preview.item,preview.inspection.digest,description),[entry]=await readIndustryArchive(archive.bytes,archive.name)
  assert.ok(entry?.item);assert.ok(isIndustryManifest(entry.item.manifest));assert.equal(entry.item.manifest.format,'teloa.business-package/v5');assert.equal(entry.item.manifest.purpose,'team')
  const installed=await api.importIndustry(entry.item),fixed=await store.get(self,{contentId:installed.contentStorage!.contentId})
  assert.deepEqual(fixed.references,[]);assert.deepEqual(readMarketApplicationProgram(fixed,'logs').lockBytes,app.files.find(row=>row.path==='package-lock.json')!.bytes)
  assert.deepEqual(entry.item.manifest.applicationPresets,[preset])
  const releases=entry.item.manifest.resources
  assert.deepEqual(releases.find(row=>row.id==='logs')!.identity,app.definition.identity)
  assert.deepEqual(releases.find(row=>row.id==='method')!.identity,resourceIdentity)
  const newEmployee=releases.find(row=>row.id===employee.id)!
  assert.notDeepEqual(newEmployee.identity,employee.identity);assert.equal(newEmployee.version,packageVersion)
  assert.ok(newEmployee.source.kind==='local');const path=newEmployee.source.path
  const employeeBytes=fixed.files.find(row=>row.path===path)!.bytes
  assert.equal(JSON.parse(new TextDecoder().decode(employeeBytes)).duty,duty)
  return {team:entry.item.manifest.identity,employee:newEmployee.identity}
 }
 assert.deepEqual(await exportTeam('1.0.0','当前职责'),await exportTeam('2.0.0','修改后的职责'))
})
