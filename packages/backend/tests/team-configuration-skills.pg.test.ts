import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtemp,readFile,writeFile,rm,realpath} from 'node:fs/promises'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import type {PoolClient} from 'pg'
import {WorkError,applicationCallAllowed,applicationCallToolName,applicationGrantRule,compareTeamConfiguration,readIndustrySkillUpgradePreview,skillApplicationHttpToolName,type DigitalRole,type SkillAdoptionChoice,type IndustryUpdateChoices} from '@teloa/contract'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {IndustryLoadService} from '../src/work/industry-loads.ts'
import {createIndustryLoadSource} from '../src/work/industry-load-source.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {IndustryRoleService} from '../src/work/industry-roles.ts'
import {IndustryRoleSource} from '../src/work/industry-role-source.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {SkillInstallationService,readEnabledSkillInstallation,readInstalledSkillInstallation,type SkillInstallation} from '../src/market/skill-installations.ts'
import {SkillInstallSource,type SkillInstallSourceInput} from '../src/market/skill-install-source.ts'
import {SkillAdoptionService,type SkillRestorationVerification} from '../src/market/skill-adoptions.ts'
import {SkillAvailabilityService,readSkillAvailabilityByName} from '../src/market/skill-availability.ts'
import {SkillSelectionService} from '../src/market/skill-selection-changes.ts'
import {resolveRoleIndustryRunSkillBindings} from '../src/work/industry-skill-bindings.ts'
import {TeamConfigurationRevisionService,beginTeamConfigurationChange,finishTeamConfigurationChange} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {TeamPackageRestorationPlanner} from '../src/work/team-configuration-package-restore.ts'
import {TeamPurgeImpactService} from '../src/work/team-purge-impact.ts'
import {TeamPurgeService} from '../src/work/team-purge.ts'
import {ManagedSkillFiles} from '../../harness-dsh/src/managed-skill-files.ts'
import {verifySkillAdoptionTarget} from '../../harness-dsh/src/skill-adoptions.ts'
import {createTeamConfigurationRestoreHandler} from '../../harness-dsh/src/team-configuration-restore.ts'
import {createTeamConfigurationRestoreApi} from '../../client/ui-workbench/src/client/team-configuration-restore-api.ts'
import {ApplicationAccessService,validateApplicationGrants} from '../src/work/application-access.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {readRoleSkillHttpSources} from '../src/work/role-skill-http-readiness.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {loopWorkFixture} from '../../harness-dsh/tests/fixtures/native-loop-work-admission.ts'
import {createManagedRunSkillVerifier,resolveManagedRunSkillsByInstallation} from '../../harness-dsh/src/managed-run-skills.ts'
import {createManagedRunSkillScope} from '../../harness-dsh/src/managed-run-skill-scope.ts'
import {createSkillHttpAuthorizer} from '../../harness-dsh/src/skill-http-authorization.ts'
import {registerSkillHttpApplicationTool} from '../../harness-dsh/src/application-skill-http.ts'
import {isManagedSkillWinner} from '../../harness-dsh/src/skill-secrets.ts'
import {createMarketContentHandler} from '../../harness-dsh/src/market-content.ts'
import {createMarketContentApi} from '../../client/ui-workbench/src/client/market-content-api.ts'
import {createCompleteBusinessSource} from '../../client/ui-workbench/src/client/complete-business-source.ts'
import {resolveCompleteBusinessShareSkills} from '../../client/ui-workbench/src/client/template-share-skill-sources.ts'
import {createBusinessShareApi} from '../../client/ui-workbench/src/client/business-share-flow.ts'
import {readIndustryArchive} from '../../client/ui-workbench/src/client/industry-archive.ts'
import {isIndustryManifest} from '../../client/ui-workbench/src/client/industry-manifest.ts'
let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},bytes=(s:string)=>new TextEncoder().encode(s),hash=(s:string)=>createHash('sha256').update(s).digest('hex')
const fields=(role:DigitalRole)=>{const {id,ownerId,state,version,createdAt,updatedAt,...value}=role;return value}
const signal=()=>{let resolve!:()=>void;const promise=new Promise<void>(done=>{resolve=done});return {promise,resolve}}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
async function fixture(t:TestContext,count=2,declared=false,scope='SOC',needsModel=false,withNative=false,newFormat=false){
 let modelReady=true;const models=async()=>modelReady?'ready' as const:'unavailable' as const
 const owner=randomUUID(),actor={ownerId:owner,scopeIds:[scope]},market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),history=new TeamConfigurationRevisionService(pool)
 const methodIdentity={namespace:'example.methods',name:'restore-method'}
 const atomic=async(version:string)=>(await market.import({ownerId:owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'分析方法'},metadata:{id:'restore-method',...(newFormat?{identity:methodIdentity}:{}),title:'分析方法',version,categories:[],...needsModel?{modelDependencies:[{catalogId:'example.reader',version:'1.0.0',usage:'extraction',required:true}]}:{}},files:[{path:'SKILL.md',bytes:bytes('---\nname: restore-method\ndescription: 分析方法\nlicense: MIT\n---\n方法正文 '+version)}]})).content
 const first=await atomic('1.0.0'),second=await atomic('2.0.0'),aliases=Array.from({length:count},(_,i)=>'method-'+String(i).padStart(3,'0'))
 const manifest={format:'teloa.business-package/v2',id:'restore-team',title:'研究工作',version:'1.0.0',domain:scope,description:'研究工作',resources:[{id:'analyst',kind:'role',title:'分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},...aliases.map(id=>({id,kind:'skill',title:'分析方法 '+id,version:'1.0.0',required:true,source:{kind:'public',id:'restore-method',version:'1.0.0'}})),...withNative?[{id:'connection',kind:'mcp',title:'资料连接',version:'1.0.0',required:true,source:{kind:'local',path:'connection.json'}}]:[]],relations:aliases.map(to=>({kind:'role-skill',from:'analyst',to})),entrypoints:[aliases[0]]}
 const packageDefinition=newFormat?{...manifest,format:'teloa.business-package/v5',identity:{namespace:'example.teams',name:manifest.id},scope,purpose:'team',resources:manifest.resources.map(item=>({...item,identity:item.kind==='skill'?methodIdentity:{namespace:'example.teams',name:item.id}}))}:manifest
 const content=(await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'研究工作'},manifestPath:'teloa.json',files:[{path:'teloa.json',bytes:bytes(JSON.stringify(packageDefinition))},{path:'role.json',bytes:bytes(JSON.stringify({format:'teloa.role/v1',name:'分析员',kind:'employee',duty:'原职责',dataScope:'资料',executionScope:'代拟'}))},...withNative?[{path:'connection.json',bytes:bytes(JSON.stringify({format:'teloa.mcp-connection/v1',serverName:'teloa_reference',tools:['read_reference']}))}]:[]],references:aliases.map(resourceId=>({resourceId,sourceContentId:first.id,sourceItemId:'atomic-'+first.hash,sourceResourceId:'restore-method',sourceHash:first.hash}))})).content
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner),load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 let role=(await new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>{throw Error('没有知识依赖')}},roles).instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(i=>i.kind==='role')!.instanceId})).role!
 if(declared)role=await roles.edit(owner,{roleId:role.id,expectedVersion:role.version,fields:{...fields(role),skills:['restore-method']}})
 const root=await realpath(await mkdtemp(join(tmpdir(),'teloa-team-skills-')));t.after(()=>rm(root,{recursive:true,force:true}))
 const files=new ManagedSkillFiles(join(root,'skills'),async directory=>{const text=await readFile(join(directory,'SKILL.md'),'utf8');return {name:'restore-method',description:'分析方法',modelInvocable:true,userInvocable:true,bodyHash:hash(text.slice(text.indexOf('\n---\n')+5))}},()=>{})
 const unprepared=(await history.current(actor,{scope})).revision!,reader=new SkillInstallSource(market,loads,models),installer=new SkillInstallationService(pool,identity,reader,files)
 const install=async(source:SkillInstallSourceInput)=>{const bundle=await reader.read(owner,source);return (await installer.install(owner,{requestId:randomUUID(),source,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})).installation}
 let old:SkillInstallation|undefined
 for(const item of load.items.filter(i=>i.kind==='skill')){const value=await install({kind:'industry',loadId:load.id,itemInstanceId:item.instanceId});if(old)assert.equal(value.id,old.id);old=value}
 const latest=await install({kind:'atomic',contentId:second.id}),verified:string[]=[],verify=async(db:PoolClient,actor:string,installation:SkillInstallation,options?:SkillRestorationVerification)=>{verified.push(installation.id);return verifySkillAdoptionTarget(actor,installation,new SkillInstallSource({get:(owner,input)=>market.getInTransaction(db,owner,input)},{get:(owner,input)=>loads.getInTransaction(db,owner,input)},models),files,options)}
 const skills=new SkillAdoptionService(pool,identity,verify,models),seal={assertCurrent:()=>{}},service=new TeamConfigurationRestoreService(pool,identity,roles,lifecycle,{authorize:async()=>seal},undefined,skills,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(loads,market,skills)),target=(await history.current(actor,{scope})).revision!
 const choices=(installation:SkillInstallation):SkillAdoptionChoice[]=>load.items.filter(i=>i.kind==='skill').map(item=>({loadId:load.id,itemInstanceId:item.instanceId,targetInstallationId:installation.id}))
 const change=async(installation:SkillInstallation)=>{const changes=choices(installation);if(changes.length<=100){const source={kind:'select' as const,changes},preview=await skills.preview(owner,{source});await skills.change(owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest});return}
  const db=await pool.connect();try{await db.query('begin');const outer=await beginTeamConfigurationChange(db,owner,[scope]),plan=await skills.prepareTeamRestorationInTransaction(db,owner,scope,changes,true,outer),requestId=randomUUID();await skills.applyTeamRestorationInTransaction(db,owner,requestId,plan);await finishTeamConfigurationChange(db,outer,{kind:'skill-adoption',requestId},identity.now());await db.query('commit')}catch(error){await db.query('rollback');throw error}finally{db.release()}}
 await change(latest)
 const current=()=>history.current(actor,{scope}),preview=()=>service.preview(actor,{scope,version:target.version}),command=async()=>({scope,version:target.version,requestId:randomUUID(),previewHash:(await preview()).previewHash}),availability=new SkillAvailabilityService(pool,identity)
 const disable=async(installation:SkillInstallation)=>{const p=await availability.preview(owner,{installationId:installation.id});return availability.change(owner,{requestId:randomUUID(),installationId:installation.id,expectedVersion:p.availability.version,expectedBundleHash:installation.bundleHash,expectedImpactDigest:p.impactDigest,action:'disable'})}
 return {owner,scope,actor,market,loads,load,role,roles,lifecycle,history,files,installer,manifest,content,first,install,unprepared,setModelReady:(ready:boolean)=>{modelReady=ready},old:old!,latest,verify,verified,skills,seal,service,target,choices,change,current,preview,command,availability,disable}
}

async function reviewedUpgrade(f:Awaited<ReturnType<typeof fixture>>,choices:Partial<IndustryUpdateChoices>={},candidateSkills=false,version='2.0.0',candidateRole=false){
 const source=candidateSkills?await f.market.get({ownerId:f.owner,kind:'human'},{contentId:f.latest.source.contentId}):f.first,removed=new Set(Object.entries(choices.resources??{}).filter(([,choice])=>choice==='detach'||choice==='skip').map(([id])=>id))
 const manifest={...f.manifest,version,resources:f.manifest.resources.filter(item=>!removed.has(item.id)).map(item=>candidateSkills&&item.kind==='skill'?{...item,version:'2.0.0',source:{kind:'public',id:'restore-method',version:'2.0.0'}}:item),relations:f.manifest.relations.filter(link=>!removed.has(link.to)),entrypoints:f.manifest.entrypoints.filter((id):id is string=>id!==undefined&&!removed.has(id))},references=f.content.references.filter(item=>!removed.has(item.resourceId)).map(item=>candidateSkills?{...item,sourceContentId:source.id,sourceItemId:'atomic-'+source.hash,sourceHash:source.hash}:item)
 const content=(await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'研究工作'},manifestPath:'teloa.json',files:f.content.files.map(file=>({path:file.path,bytes:file.path==='teloa.json'?bytes(JSON.stringify(manifest)):candidateRole&&file.path==='role.json'?bytes(JSON.stringify({...JSON.parse(new TextDecoder().decode(file.bytes)),duty:'新员工职责'})):file.bytes})),references})).content
 const command={requestId:randomUUID(),loadId:f.load.id,candidateContentId:content.id,expectedMappingHash:f.load.mappingHash,choices:{resources:{},roles:{},relations:'keep' as const,entrypoints:'keep' as const,positioning:'candidate' as const,...choices}}
 try{await f.loads.upgrade(f.owner,command);assert.fail('必须先核对实际技能采用')}catch(error){if(!(error instanceof WorkError)||error.details?.reason!=='industry-skill-adoption-review')throw error;return {...command,skillAdoptionDigest:readIndustrySkillUpgradePreview(error.details!.skillAdoptions).digest}}
}
async function upgrade(f:Awaited<ReturnType<typeof fixture>>){return (await f.loads.upgrade(f.owner,await reviewedUpgrade(f))).successor}

test('确认清除已采用技能的归档团队，原市场安装可脱离团队加载复核及使用',async t=>{
 const f=await fixture(t,1,true,'skill-purge',false,false,true),{owner,scope,actor,load,loads,old,latest,files}=f
 const archiveRequestId=randomUUID(),signal=new AbortController().signal
 await loads.unload(owner,{requestId:archiveRequestId,loadId:load.id,expectedMappingHash:load.mappingHash})
 const impacts=new TeamPurgeImpactService(pool,async({references})=>{
  assert.deepEqual(references,[])
  return {state:'observed',direct:0,descendants:0,shared:0,unresolved:0,stored:0,attached:0,missing:0,unsupported:0,bytes:0,unknownBytes:0,independentForks:0,evidenceHash:'a'.repeat(64)}
 })
 const purge=new TeamPurgeService(pool,identity,impacts,{prepare:async()=>({evidenceHash:'b'.repeat(64),blockedBy:[],sessions:[]}),purge:async()=>assert.fail('无原生会话')})
 const {impactHash}=await impacts.inspect(actor,{scope})
 assert.equal((await purge.execute(actor,{scope,requestId:randomUUID(),archiveRequestId,impactHash},f.seal,signal)).state,'completed')
 await assert.rejects(loads.get(owner,{loadId:load.id}),{code:'teloa/forbidden'})
 assert.equal((await pool.query('select 1 from teloa_skill_adoption_requests where owner_id=$1',[owner])).rowCount,0)
 const reader=new SkillInstallSource(f.market,loads)
 for(const expected of [old,latest]){
  const installation=await f.installer.get(owner,{installationId:expected.id})
  assert.equal(installation.bundleHash,expected.bundleHash)
  await verifySkillAdoptionTarget(owner,installation,reader,files)
 }
})

test('团队完整 ZIP 随实际采用的 Skill 版本导出，默认工作区同名安装仍保持原版',async t=>{
 const f=await fixture(t,1,true,'export-scope',false,false,true),{owner,scope}=f
 assert.notEqual(f.old.id,f.latest.id)
 const client=await pool.connect()
 try{assert.equal((await readSkillAvailabilityByName(client,owner,'restore-method'))?.installationId,f.old.id)}finally{client.release()}
 const market=createMarketContentApi(createMarketContentHandler(owner,async()=>({
  import:(actor,input)=>f.market.import(actor,input),get:(actor,input)=>f.market.get(actor,input),getImport:(actor,input)=>f.market.getImport(actor,input),list:(actor,input)=>f.market.list(actor,input),
  importGithub:async()=>assert.fail('测试不访问外网'),importGithubSkill:async()=>assert.fail('测试不访问外网'),
 })))
 const roles=new IndustryRoleService(pool,identity,f.loads,new IndustryRoleSource(f.market,f.loads),{get:async()=>assert.fail()},f.roles)
 const loads={get:(loadId:string)=>f.loads.get(owner,{loadId}),list:async()=>(await f.loads.list(owner,{})).items}
 const declarations={read:async()=>({objectTypes:[],views:[],actions:[],sources:[],available:{workTemplates:[],executionTools:[]}})}
 const source=createCompleteBusinessSource({declarations,loads,roles:{list:()=>f.roles.list(owner,{})},industryRoles:{list:async()=>(await roles.list(owner,{})).items},industryKnowledge:{list:async()=>[]},market,resources:{directory:async()=>({drafts:[],resources:[]}),sources:async()=>[],listKnowledgeVersions:async()=>[],readKnowledgeVersion:async()=>assert.fail()},skills:targets=>resolveCompleteBusinessShareSkills(targets,{contents:market,loads,skills:{list:()=>f.installer.list(owner,{}),preview:source=>f.installer.preview(owner,{source}),observe:async()=>assert.fail('有采用项时不能查全局同名安装')}})})
 const share=createBusinessShareApi(declarations,market,source).complete!,description='当前采用的分析方法'
 const preview=await share.plan({...await source.read(scope),packageId:'export-team',packageVersion:'1.0.0',title:'团队导出',description})
 const archive=await share.download(preview.item,preview.inspection.digest,description),[entry]=await readIndustryArchive(archive.bytes,archive.name)
 assert.ok(entry?.item);const manifest=entry.item.manifest
 assert.ok(isIndustryManifest(manifest));const method=manifest.resources.find(row=>row.id==='method-000')!
 assert.equal(method.version,'2.0.0');assert.deepEqual(method.identity,{namespace:'example.methods',name:'restore-method'})
 assert.ok(manifest.relations.some(row=>row.kind==='role-skill'&&row.from==='analyst'&&row.to===method.id))
 const imported=await market.importIndustry(entry.item),fixed=await f.market.get({ownerId:owner,kind:'human'},{contentId:imported.contentStorage!.contentId})
 const provided=fixed.provides.find(row=>row.resourceId===method.id)!,entryText=new TextDecoder().decode(fixed.files.find(row=>row.path===provided.path)!.bytes)
 assert.match(entryText,/方法正文 2\.0\.0/)
 const after=await pool.connect()
 try{assert.equal((await readSkillAvailabilityByName(after,owner,'restore-method'))?.installationId,f.old.id)}finally{after.release()}
})

async function skillWork(f:Awaited<ReturnType<typeof fixture>>,installation=f.latest,beforeBindings?:()=>Promise<void>){
 const {TaskService}=await import('../src/work/tasks.ts'),{TaskRunService}=await import('../src/work/task-runs.ts'),{ObjectConversationService}=await import('../src/work/object-conversations.ts')
 let role=(await f.roles.get(f.owner,f.role.id))!
 if(role.state!=='active')role=(await new RoleLifecycleService(pool,identity,undefined,undefined,undefined,{verify:async(db,owner,installation)=>{await f.verify(db,owner,installation)}}).change(f.owner,{roleId:role.id,expectedVersion:role.version,action:'resume',reason:'准备完成'})).role
 const task=await new TaskService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'保持原方法',goal:'核对资料',scope:f.scope},assignee:{roleId:role.id,expectedVersion:role.version}})
 const sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({ownerId:f.owner,id:conversationId,sessionId,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleSkillBindings:async(db,owner,scope,role,names)=>{await beforeBindings?.();return resolveRoleIndustryRunSkillBindings(db,owner,scope,role,names)}})
 const source=installation.source.kind==='industry-local'?{kind:'industry' as const,loadId:installation.source.loadId,itemInstanceId:installation.source.itemInstanceId}:{kind:'atomic' as const,contentId:installation.source.kind==='industry-public'?installation.source.sourceContentId:installation.source.contentId}
 const bundle=await new SkillInstallSource(f.market,f.loads).read(f.owner,source),entry=new TextDecoder().decode(bundle.files.find(file=>file.path==='SKILL.md')!.bytes),content=entry.slice(entry.indexOf('\n---\n')+5)
 const command={requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1}
 const prepare=()=>runs.prepare(f.owner,command,async(_session,_role,_db,_industry,_previous,bindings)=>{assert.deepEqual(bindings,[{name:'restore-method',installationId:installation.id}]);return [{name:'restore-method',provider:'teloa-market',source:'global',description:'分析方法',content,sha256:installation.native.bodyHash,managed:{installationId:installation.id,bundleHash:bundle.bundleHash,files:bundle.files.map(file=>({path:file.path,hash:file.hash,size:file.bytes.byteLength}))}}]},undefined,undefined,async()=>'default-agent')
 return {runs,role,task,prepare}
}

test('Skill HTTP 随业务包实际采用及固定 Run 调用，停用旧安装后拒绝继续',{timeout:90000},async t=>{
 const f=await fixture(t,1,true,'skill-application',false,false,true),{owner,role,market}=f,skill='restore-method'
 const scoped=async<T>(work:(db:PoolClient)=>Promise<T>)=>{const db=await pool.connect();try{return await work(db)}finally{db.release()}}
 const sourceFor=(installation:SkillInstallation)=>({skill,installationId:installation.id,bundleHash:installation.bundleHash})
 const sources=()=>scoped(db=>readRoleSkillHttpSources(db,owner,role,[skill]))
 assert.equal((await scoped(db=>readSkillAvailabilityByName(db,owner,skill)))?.installationId,f.old.id)
 assert.deepEqual(await sources(),[sourceFor(f.latest)])
 const key='test-skill-http-'+randomUUID(),received:string[]=[]
 const upstream=createServer((req,res)=>{received.push(req.headers.authorization??'');req.resume();res.setHeader('content-type','application/json');res.end('{"result":"adopted-skill"}')})
 await new Promise<void>(resolve=>upstream.listen(0,'127.0.0.1',resolve))
 t.after(async()=>{upstream.closeAllConnections();await new Promise<void>(resolve=>upstream.close(()=>resolve()))})
 const app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),pack=applicationPackage({skill:false})
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'受限查询应用'},manifestPath:'teloa.json',files:pack.files,references:[]})
 const entry=(await new MarketLibraryService(pool,market,identity).install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'只读查询',environment:'验收',baseUrl:'http://127.0.0.1:'+(upstream.address() as {port:number}).port,network:'private',state:'active'})
 const credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'员工账号',upstreamSubject:'staff-reader',action:'replace',accountConfirmed:true,material:{token:key}})
 const subject={kind:'employee' as const,id:role.id}
 await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:connection.id,credentialId:credential.id,state:'active'})
 const grants=new RoleToolGrantService(pool,identity.now,async(db,actor,role,rules)=>{
  assert.deepEqual(await readRoleSkillHttpSources(db,actor,role,[skill]),[sourceFor(f.latest)])
  await validateApplicationGrants(db,actor,subject,rules)
 })
 const application='example.apps/logs',rules=[{name:skillApplicationHttpToolName,allowed:[{skill}]},applicationGrantRule([{application,connectionId:connection.id,operation:'search',parameterLimits:'{"query":["allowed"]}',confirmation:'never'}])]
 const saved=await grants.change(owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules})
 const lifecycle=new RoleLifecycleService(pool,identity,undefined,readRoleSkillHttpSources,undefined,{verify:async(db,owner,installation)=>{await f.verify(db,owner,installation)}})
 const active=(await lifecycle.change(owner,{roleId:role.id,expectedVersion:saved.roleVersion,action:'resume',reason:'启用团队采用方法及应用授权'})).role

 const native=await loopWorkFixture(t,true),{agent,ctx}=native,sessionId=agent.session.id
 const require=createRequire(new URL('../../harness-dsh/package.json',import.meta.url)),{SkillRegistry}=await import(pathToFileURL(require.resolve('@deepseek-ai/dsh-skill')).href)
 await ctx.plugin(SkillRegistry)
 const {TaskService}=await import('../src/work/tasks.ts'),{TaskRunService}=await import('../src/work/task-runs.ts'),{ObjectConversationService}=await import('../src/work/object-conversations.ts')
 const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'按固定方法查询',goal:'读取已授权日志',scope:f.scope},assignee:{roleId:active.id,expectedVersion:active.version}})
 const conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:async(rule,_knowledge,{db})=>validateApplicationGrants(db,owner,subject,rule),recheck:async()=>{}},roleSkillBindings:resolveRoleIndustryRunSkillBindings})
 const reader=new SkillInstallSource(market,f.loads),files={managedFiles:f.files,getInstallation:(id:string,db?:PoolClient)=>db?readInstalledSkillInstallation(db,owner,id):scoped(client=>readInstalledSkillInstallation(client,owner,id)),readSource:(input:SkillInstallSourceInput,db?:PoolClient)=>db?new SkillInstallSource({get:(actor,input)=>market.getInTransaction(db,actor,input)},{get:(actor,input)=>f.loads.getInTransaction(db,actor,input)}).read(owner,input):reader.read(owner,input)}
 const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:active.id,expectedRoleVersion:active.version,sessionId,expectedLinkVersion:1},async(_session,_role,db,_industry,_previous,bindings)=>resolveManagedRunSkillsByInstallation(owner,agent,bindings!.map(item=>item.installationId),AbortSignal.timeout(15000),files,db),undefined,undefined,async()=> 'default-agent')
 assert.equal(run.skills[0]?.managed?.installationId,f.latest.id)
 await f.change(f.old)
 assert.deepEqual(await sources(),[sourceFor(f.old)])
 assert.equal((await runs.claim(owner,{runId:run.id})).dispatch,true)
 const scope=createManagedRunSkillScope(ctx,{managedRoot:f.files.root,verify:createManagedRunSkillVerifier(owner,files)})
 await scope.ensure(agent,run,AbortSignal.timeout(10000))
 const policy=(id:string)=>runs.toolPolicy(owner,{sessionId:id}),runFor=(id:string)=>runs.skillScope(owner,{sessionId:id})
 registerSkillHttpApplicationTool(ctx,{owner,service:async()=>app,source:async()=>assert.fail('员工不能读取全局同名 Skill'),approvalPolicy:()=> 'never',
  skillCaller:createSkillHttpAuthorizer({agents:ctx.agents,isRouting:()=>false,policy,run:runFor,ordinary:async()=>assert.fail('员工任务不能以本人身份执行')}),
  caller:async(_exec,args)=>{const current=await policy(sessionId);if(!current?.allowedTools.includes(applicationCallToolName)||!applicationCallAllowed(current.argumentRules,args))throw new WorkError('teloa/forbidden','应用操作未获准');return {id:run.id,roleId:run.roleId,sessionId}},
  visible:async(exec,source)=>{
   const installed=await scoped(db=>readEnabledSkillInstallation(db,owner,source.installationId))
   return installed.bundleHash===source.bundleHash&&isManagedSkillWinner(await ctx.skills.get(source.skill,{cwd:agent.session.header.cwd,scope:agent,signal:exec.signal}),f.files.path(installed.id))
  },
 })
 const call=(query:string)=>native.callTool(skillApplicationHttpToolName,{skill,application,operation:'search',parameters:JSON.stringify({query})},AbortSignal.timeout(10000))
 const result=await call('allowed');assert.notEqual(result.isError,true,JSON.stringify(result.content));assert.match(JSON.stringify(result.content),/adopted-skill/)
 assert.equal((await call('outside')).isError,true)
 assert.deepEqual(received,['Bearer '+key]);assert.ok(!JSON.stringify(result).includes(key))
 const audit=(await pool.query('select credential_id,request_metadata from teloa_application_call_audit where owner_id=$1 and run_id=$2',[owner,run.id])).rows
 assert.deepEqual(audit,[{credential_id:credential.id,request_metadata:{method:'POST',path:'/search',source:sourceFor(f.latest)}}])
 await f.disable(f.latest);assert.equal((await call('allowed')).isError,true);assert.equal(received.length,1)
})

for(const state of ['prepared','submitting','accepted','active'] as const)test('整包兼容升级保留 '+state+' 工作的原 Skill，采用切换只影响新工作',async t=>{
 const f=await fixture(t,2,true),work=await skillWork(f),run=await work.prepare()
 if(state!=='prepared')await work.runs.claim(f.owner,{runId:run.id})
 if(state==='accepted'||state==='active')await work.runs.record(f.owner,{runId:run.id,sessionId:run.sessionId,nativeRequestId:run.nativeRequestId,evidence:state==='accepted'?{state}:{state,turn:0,messageSeq:1}})
 const before=await work.runs.get(f.owner,{runId:run.id}),lease=await work.runs.executionAdmission(f.owner,run.id),command=await reviewedUpgrade(f)
 const receipt=await f.loads.upgrade(f.owner,command);assert.deepEqual(await f.loads.upgrade(f.owner,command),receipt);lease.assertCurrent();assert.deepEqual(await work.runs.get(f.owner,{runId:run.id}),before)
 const changes=receipt.successor.items.filter(item=>item.kind==='skill').map(item=>({loadId:receipt.successor.id,itemInstanceId:item.instanceId,targetInstallationId:f.old.id})),source={kind:'select' as const,changes},preview=await f.skills.preview(f.owner,{source})
 await f.skills.change(f.owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest})
 const next=await skillWork(f,f.old),nextRun=await next.prepare();assert.equal(nextRun.skills[0]!.managed!.installationId,f.old.id)
 const old=await work.runs.claim(f.owner,{runId:run.id});assert.equal(old.dispatch,state==='prepared');assert.deepEqual(old.run.skills,run.skills);assert.equal(old.run.inputText,run.inputText);assert.equal(old.run.stopRequestedAt,null)
 await f.disable(f.latest);await assert.rejects(work.runs.toolPolicy(f.owner,{sessionId:run.sessionId}),{code:'teloa/conflict'});await assert.rejects(work.runs.executionAdmission(f.owner,run.id),{code:'teloa/conflict'});await assert.rejects(work.runs.executionScope(f.owner,{runId:run.id}),{code:'teloa/conflict'});assert.equal((await next.runs.claim(f.owner,{runId:nextRun.id})).dispatch,true)
})

test('候选 Skill 换版先对新工作显示未就绪，安装完成后新旧任务分别读取自己的版本',async t=>{
 const f=await fixture(t,1,true);await f.change(f.old);const work=await skillWork(f,f.old),run=await work.prepare(),command=await reviewedUpgrade(f,{resources:{'method-000':'candidate'}},true)
 const {successor}=await f.loads.upgrade(f.owner,command),db=await pool.connect()
 try{await assert.rejects(resolveRoleIndustryRunSkillBindings(db,f.owner,f.scope,f.role.id,['restore-method']),{code:'teloa/dependency-unavailable'})}finally{db.release()}
 const installed=await f.install({kind:'industry',loadId:successor.id,itemInstanceId:successor.items.find(item=>item.kind==='skill')!.instanceId}),next=await skillWork(f,installed),nextRun=await next.prepare()
 assert.notEqual(nextRun.skills[0]!.sha256,run.skills[0]!.sha256);assert.match(nextRun.skills[0]!.content,/2\.0\.0/);assert.match(run.skills[0]!.content,/1\.0\.0/)
 assert.equal((await work.runs.claim(f.owner,{runId:run.id})).run.inputText,run.inputText);assert.equal((await next.runs.claim(f.owner,{runId:nextRun.id})).dispatch,true)
})

test('升级不暂停仍有在途工作的员工来调整技能绑定，拒绝后不留下部分采用',async t=>{
 const f=await fixture(t,1,true),work=await skillWork(f),run=await work.prepare(),before=await f.current(),command=await reviewedUpgrade(f,{resources:{'method-000':'skip'}})
 await assert.rejects(f.loads.upgrade(f.owner,command),(error:unknown)=>{assert.ok(error instanceof WorkError);assert.equal(error.code,'teloa/conflict');assert.deepEqual(error.details,{blockers:[{kind:'task-run',id:run.id}]});return true})
 assert.deepEqual(await f.current(),before);assert.equal((await f.roles.get(f.owner,f.role.id))!.state,'active');assert.equal((await work.runs.claim(f.owner,{runId:run.id})).dispatch,true)
})

test('连续升级不遗漏已不沿用的原员工，原生连接等待旧工作结束后才解除实例',async t=>{
 const {IndustryMcpConnectionService}=await import('../src/work/industry-mcp-connections.ts'),{IndustryMcpConnectionSource}=await import('../src/work/industry-mcp-connection-source.ts')
 const f=await fixture(t,1,true,'SOC',false,true),mcp=new IndustryMcpConnectionService(pool,identity,f.loads,new IndustryMcpConnectionSource(f.market,f.loads),{ready:async()=>({ready:true as const,observedAt:identity.now(),tools:['read_reference']})})
 const instance=await mcp.instantiate(f.owner,{requestId:randomUUID(),loadId:f.load.id,itemInstanceId:f.load.items.find(item=>item.kind==='mcp')!.instanceId})
 const work=await skillWork(f),run=await work.prepare(),first=await reviewedUpgrade(f,{resources:{analyst:'candidate'}},false,'2.0.0',true),{successor}=await f.loads.upgrade(f.owner,first)
 assert.equal(successor.items.find(item=>item.kind==='role')!.carriedFrom,undefined)
 const source={kind:'select' as const,changes:successor.items.filter(item=>item.kind==='skill').map(item=>({loadId:successor.id,itemInstanceId:item.instanceId,targetInstallationId:f.old.id}))},preview=await f.skills.preview(f.owner,{source});await f.skills.change(f.owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest})
 const current={...f,load:successor,content:await f.market.get({ownerId:f.owner,kind:'human'},{contentId:successor.contentId})},command=await reviewedUpgrade(current,{resources:{connection:'detach'}},false,'3.0.0'),before=await f.current()
 await assert.rejects(f.loads.upgrade(f.owner,command),(error:unknown)=>{assert.ok(error instanceof WorkError);assert.equal(error.code,'teloa/conflict');assert.deepEqual(error.details,{blockers:[{kind:'task-run',id:run.id}]});return true});assert.deepEqual(await f.current(),before)
 await work.runs.claim(f.owner,{runId:run.id});await work.runs.record(f.owner,{runId:run.id,sessionId:run.sessionId,nativeRequestId:run.nativeRequestId,evidence:{state:'ended',turn:0,messageSeq:1,endSeq:2,reason:'completed'}})
 await f.loads.upgrade(f.owner,command);assert.equal((await pool.query('select state from teloa_industry_mcp_instances where id=$1',[instance.id])).rows[0].state,'detached')
})

test('同一员工的多项在途工作共享安装时，升级批量核验固定引用与安装',async t=>{
 const f=await fixture(t,1,true),works=[]
 for(let i=0;i<12;i++){const work=await skillWork(f);works.push({work,run:await work.prepare()})}
 const command=await reviewedUpgrade(f),queries:string[]=[]
 const measured=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(db,key){if(key==='query')return (...args:unknown[])=>{queries.push(String(args[0]));return Reflect.apply(db.query,db,args)};const value=Reflect.get(db,key);return typeof value==='function'?value.bind(db):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 await new IndustryLoadService(measured,identity,createIndustryLoadSource(f.market)).upgrade(f.owner,command)
 assert.equal(queries.filter(sql=>sql.startsWith('select owner_id,run_id,installation_id,name,bundle_hash,files,ref_digest')).length,1)
 assert.equal(queries.filter(sql=>sql.startsWith('select * from teloa_skill_installations where')).length,1)
 for(const {work,run} of works)assert.equal((await work.runs.claim(f.owner,{runId:run.id})).run.inputText,run.inputText)
})

for(const damage of ['legacy','ref','installation'] as const)test('整包升级核对在途工作 '+damage+' 证据，失败不修改加载与员工',async t=>{
 const f=await fixture(t,1,true),work=await skillWork(f),run=await work.prepare(),command=await reviewedUpgrade(f),before=await f.current()
 if(damage==='legacy'){
  const input=JSON.parse(run.inputText),role=input.role;delete input.schema;delete input.lineage;input.role={id:role.id,version:role.version,name:role.name,duty:role.duty,dataScope:role.dataScope,executionScope:role.executionScope,runtimeConfig:role.runtimeConfig}
  await pool.query('update teloa_task_runs set input_text=$2 where id=$1',[run.id,JSON.stringify(input)])
  assert.equal((await work.runs.get(f.owner,{runId:run.id})).roleSnapshot,undefined)
 }else if(damage==='ref')await pool.query('delete from teloa_task_run_skill_refs where run_id=$1',[run.id])
 else await pool.query('update teloa_skill_installations set record_hash=$2 where id=$1',[f.latest.id,'0'.repeat(64)])
 await assert.rejects(f.loads.upgrade(f.owner,command),{code:damage==='legacy'?'teloa/conflict':'teloa/storage-corrupt'})
 if(damage!=='installation')assert.deepEqual(await f.current(),before)
 assert.equal((await f.loads.get(f.owner,{loadId:f.load.id})).status,'active');assert.equal((await f.roles.get(f.owner,f.role.id))!.state,'active')
})

test('任务准备与整包升级并发遵循员工再加载的顺序，旧准备提交后升级继续', {timeout:30000},async t=>{
 const f=await fixture(t,1,true),command=await reviewedUpgrade(f),entered=signal(),release=signal(),locking=signal()
 t.after(()=>release.resolve())
 const work=await skillWork(f,f.latest,async()=>{entered.resolve();await release.promise}),preparing=work.prepare();await entered.promise
 const measured=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(db,key){if(key==='query')return (...args:unknown[])=>{const value=Reflect.apply(db.query,db,args);if(String(args[0]).includes('select p.id from teloa_roles'))locking.resolve();return value};const value=Reflect.get(db,key);return typeof value==='function'?value.bind(db):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 const loads=new IndustryLoadService(measured,identity,createIndustryLoadSource(f.market)),upgrading=loads.upgrade(f.owner,command)
 try{await locking.promise;const db=await pool.connect();try{await db.query('begin');await db.query('select id from teloa_industry_loads where id=$1 for share nowait',[f.load.id]);await db.query('commit')}finally{db.release()}}finally{release.resolve()}
 const [run,receipt]=await Promise.all([preparing,upgrading]);assert.equal(receipt.superseded.status,'superseded');assert.equal((await work.runs.claim(f.owner,{runId:run.id})).run.inputText,run.inputText)
})

test('跨升级恢复精确采用历史 Skill，原员工和安装保留，新采用代次与旧批次隔离',async t=>{
 const f=await fixture(t,2,true),oldBatch=(await f.skills.history(f.owner,{targetInstallationId:f.latest.id})).items[0]!,latest=(await f.current()).revision!,successor=await upgrade(f),before=await f.current(),preview=await f.preview()
 assert.deepEqual(preview.blockers,[]);assert.deepEqual(await f.current(),before);assert.equal(preview.packageLayout!.skillVersions!.before.length,2);assert.equal(preview.packageLayout!.skillVersions!.after.length,2);assert.ok(preview.packageLayout!.skillVersions!.after.every(v=>v.version.installationId===f.old.id&&v.ready&&v.employees[0]!.id===f.role.id))
 const command={scope:f.scope,version:f.target.version,requestId:randomUUID(),previewHash:preview.previewHash},[receipt,replayed]=await Promise.all([f.service.confirm(f.actor,command),f.service.confirm(f.actor,command)]);assert.deepEqual(receipt,replayed)
 await assert.rejects(f.skills.preview(f.owner,{source:{kind:'restore',requestId:oldBatch.requestId}}),{code:'teloa/version-conflict'})
 assert.ok(receipt.result.snapshot.skills.every(s=>s.installationId===f.old.id&&!f.target.snapshot.skills.some(old=>old.revision===s.revision)));assert.equal((await pool.query('select count(*)::int n from teloa_skill_install_usages where owner_id=$1 and load_id=$2',[f.owner,successor.id])).rows[0].n,0)
 const db=await pool.connect();try{assert.deepEqual((await resolveRoleIndustryRunSkillBindings(db,f.owner,f.scope,f.role.id,['restore-method'])).bindings,[{name:'restore-method',installationId:f.old.id}])}finally{db.release()}
 for(const target of [latest,f.target]){const preview=await f.service.preview(f.actor,{scope:f.scope,version:target.version});assert.deepEqual(preview.blockers,[]);const result=await f.service.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash});assert.ok(result.result.snapshot.skills.every(s=>s.installationId===(target===latest?f.latest.id:f.old.id)))}
 assert.equal((await f.roles.get(f.owner,f.role.id))!.id,f.role.id);const current=await f.current();assert.deepEqual(await f.service.confirm(f.actor,command),receipt);assert.deepEqual(await f.current(),current)
})

test('跨布局恢复已停用的 Skill 只恢复配置，保留当前停用并阻止新工作读取',async t=>{
 const f=await fixture(t,1,true);await f.disable(f.old);await f.loads.unload(f.owner,{loadId:f.load.id,requestId:randomUUID(),expectedMappingHash:f.load.mappingHash});const preview=await f.preview()
 assert.deepEqual(preview.blockers,[]);assert.equal(preview.packageLayout!.skillVersions!.after[0]!.ready,false);assert.equal(preview.packageLayout!.skillVersions!.after[0]!.version.availability,'disabled')
 await f.service.confirm(f.actor,{scope:f.scope,version:f.target.version,requestId:randomUUID(),previewHash:preview.previewHash})
 const db=await pool.connect();try{await assert.rejects(resolveRoleIndustryRunSkillBindings(db,f.owner,f.scope,f.role.id,['restore-method']),{code:'teloa/conflict'})}finally{db.release()}
 assert.equal((await f.availability.preview(f.owner,{installationId:f.old.id})).availability.availability,'disabled')
})

test('跨布局恢复的模型缺失可保存为未就绪，仍核验实际工件且新执行不能绕过模型检查',async t=>{
 const f=await fixture(t,1,true,'SOC',true);await f.loads.unload(f.owner,{loadId:f.load.id,requestId:randomUUID(),expectedMappingHash:f.load.mappingHash});f.setModelReady(false);f.verified.length=0
 const preview=await f.preview();assert.deepEqual(preview.blockers,[]);assert.deepEqual(f.verified,[f.old.id]);assert.equal(preview.packageLayout!.skillVersions!.after[0]!.ready,false)
 await f.service.confirm(f.actor,{scope:f.scope,version:f.target.version,requestId:randomUUID(),previewHash:preview.previewHash});assert.equal((await f.current()).revision!.snapshot.skills[0]!.installationId,f.old.id)
 const db=await pool.connect();try{await assert.rejects(f.verify(db,f.owner,f.old),{code:'teloa/dependency-unavailable'})}finally{db.release()}
})

test('技能采用与员工定义同事务恢复，只追加完整组合修订，采用版本递增且原请求重放不覆盖后来配置',async t=>{
 const f=await fixture(t),changed=await f.roles.edit(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,fields:{...fields(f.role),duty:'新的职责'}}),before=(await f.current()).revision!,preview=await f.preview();assert.deepEqual(preview.blockers,[]);assert.equal(preview.skillAdoptions!.flatMap(p=>p.changes).length,2);assert.deepEqual((await f.current()).revision,before)
 f.verified.length=0;const command=await f.command(),[a,b]=await Promise.all([f.service.confirm(f.actor,command),f.service.confirm(f.actor,command)]);assert.deepEqual(a,b);assert.equal(a.result.version,before.version+1);assert.deepEqual(compareTeamConfiguration(a.result.snapshot,f.target.snapshot).differences,[])
 assert.equal((await f.roles.get(f.owner,f.role.id))!.duty,f.role.duty);assert.equal((await f.roles.get(f.owner,f.role.id))!.version,changed.version+1)
 assert.ok(a.result.snapshot.skills.every((s,i)=>s.revision!==f.target.snapshot.skills[i]!.revision&&s.revision!==before.snapshot.skills[i]!.revision));assert.deepEqual(f.verified,[f.old.id,f.old.id],'预览与确认各核验一次共享工件')
 const oldRequest=a;await f.change(f.latest);const after=await f.current();assert.deepEqual(await f.service.confirm(f.actor,command),oldRequest);assert.deepEqual(await f.current(),after)
 const previewAgain=await f.preview(),again=await f.service.confirm(f.actor,{...command,requestId:randomUUID(),previewHash:previewAgain.previewHash});assert.equal(again.result.snapshot.skills[0]!.installationId,f.old.id)
 assert.equal((await f.skills.history(f.owner,{targetInstallationId:f.old.id})).items.length,4)
})
test('恢复停用技能只恢复采用，已撤权、员工暂停、全局选择保持原状，执行检查继续拒绝',async t=>{
 const f=await fixture(t),grants=new RoleToolGrantService(pool,identity.now,async()=>{}),saved=await grants.change(f.owner,{roleId:f.role.id,expectedRoleVersion:f.role.version,action:'save',rules:[{name:'search',allowed:[{}]}]});await grants.change(f.owner,{roleId:f.role.id,expectedRoleVersion:saved.roleVersion,action:'revoke',rules:[]})
 await f.disable(f.old);const oldAvailability=await f.availability.get(f.owner,{installationId:f.old.id}),selections=new SkillSelectionService(pool,identity),selection=await selections.get(f.owner,{nativeName:'restore-method'}),grant=await grants.get(f.owner,{roleId:f.role.id}),role=await f.roles.get(f.owner,f.role.id)
 const preview=await f.preview();assert.deepEqual(preview.blockers,[]);assert.ok(preview.skillAdoptions![0]!.changes.every(c=>c.target.availability==='disabled'))
 await f.service.confirm(f.actor,{...await f.command(),previewHash:preview.previewHash});assert.deepEqual(await f.availability.get(f.owner,{installationId:f.old.id}),oldAvailability);assert.deepEqual(await selections.get(f.owner,{nativeName:'restore-method'}),selection);assert.deepEqual(await grants.get(f.owner,{roleId:f.role.id}),grant);assert.deepEqual(await f.roles.get(f.owner,f.role.id),role)
 const db=await pool.connect();try{await assert.rejects(resolveRoleIndustryRunSkillBindings(db,f.owner,f.scope,f.role.id,['restore-method']),error=>error instanceof WorkError&&['teloa/dependency-unavailable','teloa/conflict'].includes(error.code))}finally{db.release()}
})
test('预览后停用或采用代次变化使原确认失效；来源文件被改写拒绝整体恢复',async t=>{
 const f=await fixture(t),command=await f.command();await f.disable(f.old);const before=await f.current();await assert.rejects(f.service.confirm(f.actor,command),{code:'teloa/version-conflict'});assert.deepEqual(await f.current(),before)
 const g=await fixture(t),old=await g.command();await g.change(g.old);await g.change(g.latest);await assert.rejects(g.service.confirm(g.actor,old),{code:'teloa/version-conflict'})
 const valid=await g.command(),original=await g.current();await writeFile(g.files.path(g.old.id),'被修改的技能文件');await assert.rejects(g.service.confirm(g.actor,valid),{code:'teloa/storage-corrupt'});assert.deepEqual(await g.current(),original)
})
test('固定来源未就绪或恢复端口缺失阻止整个请求，不能跳过员工或技能层',async t=>{
 const f=await fixture(t),bad=new SkillAdoptionService(pool,identity,async()=>{throw new WorkError('teloa/source-unavailable','来源不可用')}),service=new TeamConfigurationRestoreService(pool,identity,f.roles,f.lifecycle,{authorize:async()=>f.seal},undefined,bad),before=await f.current(),preview=await service.preview(f.actor,{scope:f.scope,version:f.target.version});assert.equal(preview.blockers.length,2);assert.ok(preview.blockers.every(b=>b.code==='skill-dependency-unavailable'))
 await assert.rejects(service.confirm(f.actor,{...await f.command(),previewHash:preview.previewHash}),{code:'teloa/conflict'});assert.deepEqual(await f.current(),before)
 const unsupported=await new TeamConfigurationRestoreService(pool,identity,f.roles,f.lifecycle,{authorize:async()=>f.seal}).preview(f.actor,{scope:f.scope,version:f.target.version});assert.ok(unsupported.blockers.every(b=>b.code==='unsupported-change'))
})
test('技能批次回执、员工写入、团队回执失败或最终撤权均回滚全部采用及关联记录',async t=>{
 for(const failAt of ['skill-receipt','role-write','team-receipt','authorization']){
  const f=await fixture(t),role=await f.roles.edit(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,fields:{...fields(f.role),duty:'新职责'}}),command=await f.command(),before=await f.current(),adoptions=await f.skills.history(f.owner,{targetInstallationId:f.old.id});let valid=true,reached=false
  const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(db,key){if(key==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(db.query,db,args),sql=String(args[0]),hit=failAt==='skill-receipt'?sql.startsWith('insert into teloa_skill_adoption_requests'):failAt==='role-write'?sql.startsWith('insert into teloa_role_edits'):sql.startsWith('insert into teloa_team_configuration_restores');if(hit){reached=true;if(failAt==='authorization')valid=false;else throw Error('injected restore failure')}return result};const value=Reflect.get(db,key);return typeof value==='function'?value.bind(db):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
  const service=new TeamConfigurationRestoreService(wrapped,identity,f.roles,f.lifecycle,{authorize:async()=>({assertCurrent(){if(!valid)throw Error('revoked confirmation')}})},undefined,f.skills)
  await assert.rejects(service.confirm(f.actor,command),/injected restore failure|revoked confirmation/);assert.equal(reached,true,failAt);assert.deepEqual(await f.current(),before);assert.deepEqual(await f.roles.get(f.owner,f.role.id),role);assert.deepEqual(await f.skills.history(f.owner,{targetInstallationId:f.old.id}),adoptions)
  await f.service.confirm(f.actor,command);assert.equal((await f.current()).revision!.version,before.revision!.version+1)
 }
})
test('只读准备、伪造外层或跨业务准备不可作为写入凭据，准备结果被修改也不能应用',async t=>{
 const f=await fixture(t),db=await pool.connect(),before=await f.current();try{
  await db.query('begin');const read=await f.skills.prepareTeamRestorationInTransaction(db,f.owner,f.scope,f.choices(f.old));await assert.rejects(f.skills.applyTeamRestorationInTransaction(db,f.owner,randomUUID(),read),{code:'teloa/forbidden'})
  await assert.rejects(f.skills.prepareTeamRestorationInTransaction(db,f.owner,'AppSec',f.choices(f.old)),{code:'teloa/forbidden'})
  await assert.rejects(f.skills.prepareTeamRestorationInTransaction(db,f.owner,f.scope,f.choices(f.old),true),{code:'teloa/forbidden'})
  const outer=await beginTeamConfigurationChange(db,f.owner,[f.scope]),prepared=await f.skills.prepareTeamRestorationInTransaction(db,f.owner,f.scope,f.choices(f.old),true,outer);prepared.previews[0]!.changes[0]!.target.bundleHash='a'.repeat(64);await assert.rejects(f.skills.applyTeamRestorationInTransaction(db,f.owner,randomUUID(),prepared),{code:'teloa/forbidden'})
 }finally{await db.query('rollback');db.release()}assert.deepEqual(await f.current(),before)
 const reused=await pool.connect();try{await reused.query('begin');const outer=await beginTeamConfigurationChange(reused,f.owner,[f.scope]),prepared=await f.skills.prepareTeamRestorationInTransaction(reused,f.owner,f.scope,f.choices(f.old),true,outer);await reused.query('rollback');await reused.query('begin');await assert.rejects(f.skills.applyTeamRestorationInTransaction(reused,f.owner,randomUUID(),prepared),{code:'teloa/forbidden'})}finally{await reused.query('rollback');reused.release()}
})
test('101 项关联技能跨批核对最终组合，一次恢复只追加一条团队修订和两个有界采用回执',{timeout:120000},async t=>{
 const f=await fixture(t,101),before=(await f.current()).revision!,preview=await f.preview();assert.deepEqual(preview.blockers,[]);assert.deepEqual(preview.skillAdoptions!.map(p=>p.changes.length),[100,1]);const command=await f.command(),writes:string[]=[]
 const measured=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(db,key){if(key==='query')return async(...args:unknown[])=>{if(String(args[0]).startsWith('update teloa_skill_install_usages'))writes.push(String(args[0]));return Reflect.apply(db.query,db,args)};const value=Reflect.get(db,key);return typeof value==='function'?value.bind(db):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 f.verified.length=0;const result=await new TeamConfigurationRestoreService(measured,identity,f.roles,f.lifecycle,{authorize:async()=>f.seal},undefined,f.skills).confirm(f.actor,command);assert.equal(writes.length,2,'每批一次数据库采用写入');assert.deepEqual(f.verified,[f.old.id],'跨批共享工件只核验一次')
 assert.equal(result.result.version,before.version+1);assert.equal(result.result.snapshot.skills.length,101);assert.ok(result.result.snapshot.skills.every(s=>s.installationId===f.old.id));assert.equal((await pool.query('select count(*)::int n from teloa_skill_adoption_requests where owner_id=$1',[f.owner])).rows[0].n,4)
})
test('页面 API 经真实宿主和数据库恢复技能，丢回包后的原请求不重复采用',async t=>{
 const f=await fixture(t),handler=createTeamConfigurationRestoreHandler(f.owner,async()=>[f.scope],async()=>f.service);let raw:string|null=null,lose=true
 const journal={read:()=>raw,write:(v:string)=>{raw=v},clear:()=>{raw=null}},call=async(endpoint:string,input:unknown)=>{const result=await handler(endpoint,input,f.seal);if(endpoint.endsWith('/confirm')&&lose){lose=false;throw Error('lost response')}return result}
 const api=createTeamConfigurationRestoreApi(call,f.owner,journal),preview=await api.preview(f.scope,f.target.version);assert.equal(preview.skillAdoptions!.length,1);await assert.rejects(api.confirm(preview),/lost response/);assert.ok(raw);const before=await f.current(),history=await f.skills.history(f.owner,{targetInstallationId:f.old.id})
 const receipt=await createTeamConfigurationRestoreApi(call,f.owner,journal).recover(f.scope,f.target.version);assert.equal(receipt.result.hash,before.revision!.hash);assert.deepEqual(await f.current(),before);assert.deepEqual(await f.skills.history(f.owner,{targetInstallationId:f.old.id}),history);assert.equal(raw,null)
})

for(const crossLayout of [false,true])test((crossLayout?'跨升级':'同布局')+'整包技能恢复保留真实在途任务的固定方法，新工作读取恢复后的采用版本',async t=>{
 const {TaskService}=await import('../src/work/tasks.ts'),{TaskRunService}=await import('../src/work/task-runs.ts'),{ObjectConversationService}=await import('../src/work/object-conversations.ts')
 const f=await fixture(t,2,true);if(crossLayout)await upgrade(f);const role=(await new RoleLifecycleService(pool,identity,undefined,undefined,undefined,{verify:async(db,owner,installation)=>{await f.verify(db,owner,installation)}}).change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'resume',reason:'准备完成'})).role
 const task=await new TaskService(pool,identity).create(f.owner,{requestId:randomUUID(),fields:{title:'保持原方法',goal:'核对资料',scope:f.scope},assignee:{roleId:role.id,expectedVersion:role.version}})
 const sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({ownerId:f.owner,id:conversationId,sessionId,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(f.owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleSkillBindings:(db,owner,scope,role,names)=>resolveRoleIndustryRunSkillBindings(db,owner,scope,role,names)})
 const bundle=await new SkillInstallSource(f.market,f.loads).read(f.owner,{kind:'atomic',contentId:f.latest.source.contentId}),entry=new TextDecoder().decode(bundle.files.find(file=>file.path==='SKILL.md')!.bytes),content=entry.slice(entry.indexOf('\n---\n')+5)
 const run=await runs.prepare(f.owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1},async(_session,_role,_db,_industry,_previous,bindings)=>{assert.deepEqual(bindings,[{name:'restore-method',installationId:f.latest.id}]);return [{name:'restore-method',provider:'teloa-market',source:'global',description:'分析方法',content,sha256:f.latest.native.bodyHash,managed:{installationId:f.latest.id,bundleHash:bundle.bundleHash,files:bundle.files.map(file=>({path:file.path,hash:file.hash,size:file.bytes.byteLength}))}}]},undefined,undefined,async()=>'default-agent')
 const lease=await runs.executionAdmission(f.owner,run.id);await f.service.confirm(f.actor,await f.command());lease.assertCurrent()
 const db=await pool.connect();try{assert.deepEqual((await resolveRoleIndustryRunSkillBindings(db,f.owner,f.scope,role.id,['restore-method'])).bindings,[{name:'restore-method',installationId:f.old.id}])}finally{db.release()}
 const claimed=await runs.claim(f.owner,{runId:run.id});assert.equal(claimed.dispatch,true);assert.deepEqual(claimed.run.skills,run.skills);assert.equal(claimed.run.skills[0]!.managed!.installationId,f.latest.id);assert.equal(claimed.run.inputText,run.inputText)
})

test('旧通用范围加载可恢复自身技能，不借此跨域采用',async t=>{
 const f=await fixture(t,1,false,'general'),preview=await f.preview();assert.deepEqual(preview.blockers,[])
 await f.service.confirm(f.actor,{...await f.command(),previewHash:preview.previewHash});assert.equal((await f.current()).revision!.snapshot.skills[0]!.installationId,f.old.id)
 const db=await pool.connect();try{await assert.rejects(f.skills.prepareTeamRestorationInTransaction(db,f.owner,'SOC',f.choices(f.latest)),{code:'teloa/forbidden'})}finally{db.release()}
})

test('跨布局技能恢复的写入失败和最终撤权回滚包布局、采用和整包回执',async t=>{
 for(const failAt of ['skill-write','team-receipt','authorization']){
  const f=await fixture(t);await upgrade(f);const command=await f.command(),before=await f.current();let valid=true,reached=false
  const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(db,key){if(key==='query')return async(...args:unknown[])=>{const result=await Reflect.apply(db.query,db,args),sql=String(args[0]),hit=failAt==='skill-write'?sql.startsWith('insert into teloa_skill_install_usages'):sql.startsWith('insert into teloa_team_configuration_restores');if(hit){reached=true;if(failAt==='authorization')valid=false;else throw Error('injected package skill failure')}return result};const value=Reflect.get(db,key);return typeof value==='function'?value.bind(db):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
  const service=new TeamConfigurationRestoreService(wrapped,identity,f.roles,f.lifecycle,{authorize:async()=>({assertCurrent(){if(!valid)throw Error('revoked package confirmation')}})},undefined,f.skills,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,f.market,f.skills))
  await assert.rejects(service.confirm(f.actor,command),/injected package skill failure|revoked package confirmation/);assert.equal(reached,true,failAt);assert.deepEqual(await f.current(),before);assert.equal((await pool.query('select count(*)::int n from teloa_team_configuration_restores where owner_id=$1',[f.owner])).rows[0].n,0)
  await f.service.confirm(f.actor,command);assert.equal((await f.current()).revision!.version,before.revision!.version+1)
 }
})
test('跨布局恢复复核当前启停和真实工件，缺模型不能掩盖损坏',async t=>{
 const f=await fixture(t,1,true,'SOC',true);await upgrade(f);const command=await f.command();await f.disable(f.old);const before=await f.current();await assert.rejects(f.service.confirm(f.actor,command),{code:'teloa/version-conflict'});assert.deepEqual(await f.current(),before)
 f.setModelReady(false);const valid=await f.command();await writeFile(f.files.path(f.old.id),'被修改的历史技能');await assert.rejects(f.service.confirm(f.actor,valid),{code:'teloa/storage-corrupt'});assert.deepEqual(await f.current(),before)
})
test('跨布局恢复可回到未准备技能的历史，去除采用而不删除固定安装',async t=>{
 const f=await fixture(t,1,true);await upgrade(f);const preview=await f.service.preview(f.actor,{scope:f.scope,version:f.unprepared.version});assert.deepEqual(preview.blockers,[]);assert.equal(preview.packageLayout!.skillVersions!.after.length,0)
 const result=await f.service.confirm(f.actor,{scope:f.scope,version:f.unprepared.version,requestId:randomUUID(),previewHash:preview.previewHash});assert.equal(result.result.snapshot.skills.length,0);assert.equal((await pool.query("select count(*)::int n from teloa_skill_installations where owner_id=$1 and state='installed'",[f.owner])).rows[0].n,2)
 const db=await pool.connect();try{await assert.rejects(resolveRoleIndustryRunSkillBindings(db,f.owner,f.scope,f.role.id,['restore-method']),{code:'teloa/dependency-unavailable'})}finally{db.release()}
})

test('同一包版本恢复到技能准备前后，保留同团队其他包的采用和原安装，原回执可跨后来恢复核对',async t=>{
 const f=await fixture(t,1,true,'SOC',false,false,true)
 const peerManifest={...f.manifest,format:'teloa.business-package/v5',purpose:'team',id:'peer-skills',
  identity:{namespace:'example.teams',name:'peer-skills'},scope:f.scope,
  resources:[{...f.manifest.resources.find(item=>item.kind==='skill')!,identity:{namespace:'example.methods',name:'restore-method'}}],relations:[]}
 const peer=(await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),
  source:{kind:'upload',name:'共享方法'},manifestPath:'teloa.json',files:[{path:'teloa.json',bytes:bytes(JSON.stringify(peerManifest))}],references:f.content.references})).content
 const other=await f.loads.create(f.owner,{requestId:randomUUID(),contentId:peer.id,contentHash:peer.hash,
  target:{kind:'existing',spaceId:f.load.space.id,expectedVersion:f.load.space.version}})
 await f.install({kind:'industry',loadId:other.id,itemInstanceId:other.items[0]!.instanceId})
 const item=f.load.items.find(item=>item.kind==='skill')!,selection=['skill-adoptions:'+f.load.id+':'+item.instanceId]
 const before=(await f.current()).revision!,otherUsage=before.snapshot.skills.find(usage=>usage.loadId===other.id)!
 const handler=createTeamConfigurationRestoreHandler(f.owner,async()=>[f.scope],async()=>f.service)
 let raw:string|null=null,drop=false
 const journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}}
 const call=async(endpoint:string,input:unknown)=>{
  const result=await handler(endpoint,input,f.seal)
  if(endpoint.endsWith('/confirm')&&drop){drop=false;throw Error('lost response')}
  return result
 }
 const api=createTeamConfigurationRestoreApi(call,f.owner,journal)
 const stale=await api.preview(f.scope,f.unprepared.version,selection)
 assert.deepEqual(stale.blockers,[])
 assert.equal(stale.skillVersions!.before[0]!.version.installationId,f.latest.id)
 assert.deepEqual(stale.skillVersions!.after,[])
 await f.change(f.old)
 await assert.rejects(f.service.confirm(f.actor,{scope:f.scope,version:f.unprepared.version,selection,
  requestId:randomUUID(),previewHash:stale.previewHash}),{code:'teloa/version-conflict'})

 const remove=await api.preview(f.scope,f.unprepared.version,selection)
 const revisionBeforeRemove=(await f.current()).revision!
 drop=true
 await assert.rejects(api.confirm(remove),/lost response/)
 assert.ok(raw)
 const removed=(await f.current()).revision!
 assert.equal(removed.version,revisionBeforeRemove.version+1)
 assert.deepEqual(removed.snapshot.packages,before.snapshot.packages)
 assert.deepEqual(removed.snapshot.skills,[otherUsage])
 assert.equal((await f.installer.get(f.owner,{installationId:f.old.id})).id,f.old.id)
 const db=await pool.connect()
 try{await assert.rejects(resolveRoleIndustryRunSkillBindings(db,f.owner,f.scope,f.role.id,['restore-method']),{code:'teloa/dependency-unavailable'})}
 finally{db.release()}

 let laterRaw:string|null=null
 const later=createTeamConfigurationRestoreApi((endpoint,input)=>handler(endpoint,input,f.seal),f.owner,{
  read:()=>laterRaw,write:value=>{laterRaw=value},clear:()=>{laterRaw=null},
 })
 const add=await later.preview(f.scope,f.target.version,selection)
 assert.deepEqual(add.blockers,[])
 assert.equal(add.skillVersions!.after[0]!.version.installationId,f.old.id)
 assert.equal(add.skillVersions!.after[0]!.ready,true)
 const restored=await later.confirm(add)
 assert.equal(restored.result.version,removed.version+1)
 assert.deepEqual(restored.result.snapshot.packages,before.snapshot.packages)
 assert.deepEqual(restored.result.snapshot.skills.find(usage=>usage.loadId===other.id),otherUsage)
 const adoption=restored.result.snapshot.skills.find(usage=>usage.loadId===f.load.id)!
 assert.equal(adoption.installationId,f.old.id)
 assert.notEqual(adoption.revision,f.target.snapshot.skills[0]!.revision)
 assert.deepEqual(await f.roles.get(f.owner,f.role.id),f.role)
 const replay=await createTeamConfigurationRestoreApi(call,f.owner,journal).recover(f.scope,f.unprepared.version)
 assert.equal(replay.result.hash,removed.hash)
 assert.equal((await f.current()).revision!.hash,restored.result.hash)
 assert.equal(raw,null)
})

test('跨布局恢复同时更新未更换加载的技能，并支持恢复其未采用和已采用状态',async t=>{
 const f=await fixture(t,1,true),manifest={...f.manifest,id:'retained-skills',resources:f.manifest.resources.filter(r=>r.kind==='skill'),relations:[]},content=(await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'保留加载'},manifestPath:'teloa.json',files:[{path:'teloa.json',bytes:bytes(JSON.stringify(manifest))}],references:f.content.references})).content
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(f.owner),load=await f.loads.create(f.owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}}),empty=(await f.current()).revision!,item=load.items[0]!
 await f.install({kind:'industry',loadId:load.id,itemInstanceId:item.instanceId});const prepared=(await f.current()).revision!,source={kind:'select' as const,changes:[{loadId:load.id,itemInstanceId:item.instanceId,targetInstallationId:f.latest.id}]},change=await f.skills.preview(f.owner,{source});await f.skills.change(f.owner,{source,requestId:randomUUID(),expectedImpactDigest:change.impactDigest});await upgrade(f)
 for(const target of [prepared,empty,prepared]){
  const preview=await f.service.preview(f.actor,{scope:f.scope,version:target.version});assert.deepEqual(preview.blockers,[])
  const result=await f.service.confirm(f.actor,{scope:f.scope,version:target.version,requestId:randomUUID(),previewHash:preview.previewHash}),adoption=result.result.snapshot.skills.find(s=>s.loadId===load.id)
  assert.ok(result.result.snapshot.packages.some(p=>p.loadId===load.id));if(target===empty)assert.equal(adoption,undefined);else assert.equal(adoption!.installationId,f.old.id)
 }
})
test('101 项跨布局技能恢复按批写入并复用固定工件核验，不逐项访问安装', {timeout:180000},async t=>{
 const f=await fixture(t,101);await upgrade(f);const before=(await f.current()).revision!;f.verified.length=0
 const preview=await f.preview();assert.deepEqual(preview.blockers,[]);assert.deepEqual(f.verified,[f.old.id]);assert.equal(preview.packageLayout!.skillVersions!.after.length,101)
 const writes:string[]=[],wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(db,key){if(key==='query')return async(...args:unknown[])=>{const sql=String(args[0]);if(sql.startsWith('insert into teloa_skill_install_usages'))writes.push(sql);return Reflect.apply(db.query,db,args)};const value=Reflect.get(db,key);return typeof value==='function'?value.bind(db):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 f.verified.length=0;const service=new TeamConfigurationRestoreService(wrapped,identity,f.roles,f.lifecycle,{authorize:async()=>f.seal},undefined,f.skills,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(f.loads,f.market,f.skills)),result=await service.confirm(f.actor,{scope:f.scope,version:f.target.version,requestId:randomUUID(),previewHash:preview.previewHash})
 assert.equal(writes.length,2);assert.deepEqual(f.verified,[f.old.id,f.old.id]);assert.equal(result.result.version,before.version+1);assert.equal(result.result.snapshot.skills.length,101);assert.ok(result.result.snapshot.skills.every(s=>s.installationId===f.old.id));assert.equal(new Set(result.result.snapshot.skills.map(s=>s.revision)).size,101)
})
