import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {pathToFileURL} from 'node:url'
import {mkdtemp,realpath,readFile,rm} from 'node:fs/promises'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from '../../backend/tests/postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {Context} from '@deepseek-ai/cordis'
import {SkillRegistry} from '@deepseek-ai/dsh-skill'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {LlmRuntime,ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import type {FileSystem} from '@deepseek-ai/dsh-fs'
import {WorkError} from '@teloa/contract'
import {MarketContentStore,initializeMarketContents,normalizeMarketSourceTrust,IndustryLoadService,initializeIndustryLoads,createIndustryLoadSource,BusinessSpaceService,initializeRoles,initializeIndustryRoles,BusinessSkillEditService,SkillAdoptionService,SkillInstallSource,SkillInstallationService,initializeSkillInstallations} from '@teloa/backend'
import {SkillSelectionService} from '../../backend/src/market/skill-selection-changes.ts'
import {SkillAvailabilityService} from '../../backend/src/market/skill-availability.ts'
import {ManagedSkillFiles} from '../src/managed-skill-files.ts'
import {inspectNativeSkillDirectory} from '../src/managed-skills-native.ts'
import {verifySkillAdoptionTarget} from '../src/skill-adoptions.ts'
import {skillMarkdownPort,registerSkillEditTools} from '../src/skill-edit-tools.ts'
import {businessManagementFixture} from './business-management-fixture.ts'
import {createBusinessSkillEditHandler} from '../src/business-skill-edits.ts'
import {groupMessageSecretGate} from '../src/prompt-secret-gate.ts'

const hostRequire=createRequire(import.meta.resolve('@deepseek-ai/dsh/package.json'))
const {LocalFileSystem}=await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/dsh-fs-local')).href) as {LocalFileSystem:new(ctx:Context,config:{cwd:string})=>FileSystem}
let container:StartedPostgreSqlContainer,pool:Pool
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeMarketContents(pool);await initializeRoles(pool);await initializeIndustryLoads(pool);await initializeIndustryRoles(pool);await initializeSkillInstallations(pool)},{timeout:180_000})
after(async()=>{await pool?.end();await container?.stop()})
const identity={id:randomUUID,now:()=>new Date().toISOString()},encoder=new TextEncoder()
const authority=(scope='SOC')=>({scope,assertCurrent:async()=>{}})
async function fixture(t:TestContext,local=false){
 const owner=randomUUID(),ctx=new Context(),root=await realpath(await mkdtemp(join(tmpdir(),'teloa-business-skill-')))
 t.after(async()=>{await ctx.fiber.dispose();await rm(root,{recursive:true,force:true})});await ctx.plugin(SkillRegistry);await ctx.plugin(LocalFileSystem,{cwd:root})
 const market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),source=new SkillInstallSource(market,loads),files=new ManagedSkillFiles(join(root,'skills'),directory=>inspectNativeSkillDirectory(ctx,directory),()=>{}),installations=new SkillInstallationService(pool,identity,source,files)
 const adoptions=new SkillAdoptionService(pool,identity,async(_db,actor,installation)=>verifySkillAdoptionTarget(actor,installation,source,files)),edits=new BusinessSkillEditService(pool,identity,{market,installations,source,files,adoptions,markdown:skillMarkdownPort})
 const selection=new SkillSelectionService(pool,identity),availability=new SkillAvailabilityService(pool,identity,{verify:async()=>{}}),handler=createBusinessSkillEditHandler({owner,service:async()=>edits,selection:(_endpoint,input)=>selection.get(owner,input),availability:(_endpoint,input)=>availability.get(owner,input),admitText:groupMessageSecretGate(()=>['stored-private-value'])})
 const original='---\nname: original-flow\ndescription: 原流程说明\ndisable-model-invocation: true\nversion: 1.0.0\n---\n原流程正文',modelDependencies=[{catalogId:'teloa.model.sensevoice',version:'1.0.0',usage:'speech-to-text',required:false}]
 const trust={...normalizeMarketSourceTrust(undefined,'原发布者'),license:{status:'declared',value:'MIT'},permissions:[{id:'read:references',description:'读取原资料',required:true}],signature:{status:'verified',signer:'fixture'},review:{conclusion:'approved',summary:'原内容审核'}}
 const atomic=await market.import({ownerId:owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'原流程'},metadata:{id:'original-flow',title:'原流程',version:'1.0.0',categories:[],modelDependencies},trust,files:[{path:'SKILL.md',bytes:encoder.encode(original)},{path:'references/guide.txt',bytes:encoder.encode('原附件')}]})
 const atomicInput={kind:'atomic' as const,contentId:atomic.content.id},atomicPreview=await installations.preview(owner,{source:atomicInput}),initial=(await installations.install(owner,{requestId:randomUUID(),source:atomicInput,expectedBundleHash:atomicPreview.bundleHash,expectedTrustHash:atomicPreview.trustHash})).installation
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 const usages=[]
 for(const scope of ['SOC','AppSec']){
  const manifest={format:'teloa.business-package/v3',id:'team-'+scope.toLowerCase(),version:'1.0.0',title:scope+'团队',domain:scope,description:'测试团队',resources:[{id:'flow',kind:'skill',title:'流程',version:'1.0.0',required:true,source:local?{kind:'local',path:'skills/flow/SKILL.md'}:{kind:'public',id:'original-flow',version:'1.0.0'},modelDependencies}],relations:[],entrypoints:[]}
  const content=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:scope},manifestPath:'teloa.json',trust,files:[{path:'teloa.json',bytes:encoder.encode(JSON.stringify(manifest))},...(local?[{path:'skills/flow/SKILL.md',bytes:encoder.encode(original)},{path:'skills/flow/references/guide.txt',bytes:encoder.encode('原附件')}]:[])],references:local?[]:[{resourceId:'flow',sourceContentId:atomic.content.id,sourceItemId:'atomic-'+atomic.content.hash,sourceResourceId:'original-flow',sourceHash:atomic.content.hash}]})
  const load=await loads.create(owner,{requestId:randomUUID(),contentId:content.content.id,contentHash:content.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:(await new BusinessSpaceService(pool,identity).current(owner)).version}}),item=load.items.find(i=>i.localId==='flow')!,input={kind:'industry' as const,loadId:load.id,itemInstanceId:item.instanceId},preview=await installations.preview(owner,{source:input}),installed=await installations.install(owner,{requestId:randomUUID(),source:input,expectedBundleHash:preview.bundleHash,expectedTrustHash:preview.trustHash})
  usages.push({scope,loadId:load.id,itemInstanceId:item.instanceId,installationId:installed.installation.id})
 }
 const id=usages[0]!.installationId,read=await edits.read(owner,{installationId:id},authority()),input={requestId:randomUUID(),installationId:id,expectedBundleHash:read.installation.bundleHash,expectedAdoptionDigest:read.business.expectedAdoptionDigest,title:'新流程',description:'新说明',body:'核对输入后形成结果。'}
 return {owner,ctx,root,market,loads,source,files,installations,adoptions,edits,selection,handler,original,modelDependencies,initial,usages,id,read,input}
}
async function count(owner:string,table='teloa_market_contents'){return Number((await pool.query(`select count(*) n from ${table} where owner_id=$1`,[owner])).rows[0].n)}

test('共享公共技能：仅保存私有修订，保留附件、来源要求与调用政策；业务采用和全局选择不变，跨业务不能读修订',async t=>{
 const e=await fixture(t),saved=await e.edits.save(e.owner,e.input,authority()),again=await e.edits.save(e.owner,e.input,authority())
 assert.equal(e.usages[0]!.installationId,e.initial.id);assert.equal(e.usages[1]!.installationId,e.initial.id)
 assert.deepEqual(saved,again);assert.equal(saved.business.adopted,false);assert.equal(saved.installation.native.name,'original-flow');assert.equal(saved.installation.native.modelInvocable,false);assert.notEqual(saved.installation.source.resourceId,'original-flow')
 assert.equal((await e.selection.get(e.owner,{nativeName:'original-flow'})).installationId,e.initial.id)
 assert.ok((await e.adoptions.directory(e.owner,{targetInstallationId:saved.installation.id})).items.every(s=>s.current.installationId===e.initial.id))
 assert.equal(await readFile(e.files.path(e.id),'utf8'),e.original);assert.equal(await readFile(join(e.root,'skills',saved.installation.id,'references/guide.txt'),'utf8'),'原附件')
 const content=await e.market.get({ownerId:e.owner,kind:'human'},{contentId:saved.installation.source.contentId});assert.deepEqual(content.metadata.modelDependencies,e.modelDependencies);assert.deepEqual(content.trust.license,{status:'declared',value:'MIT'});assert.equal(content.trust.permissions.length,1);assert.equal(content.trust.signature.status,'unverified');assert.equal(content.trust.review.conclusion,'needs-review')
 await assert.rejects(e.edits.read(e.owner,{installationId:saved.installation.id},authority('AppSec')),{code:'teloa/forbidden'})
 await assert.rejects(e.edits.save(e.owner,e.input,authority('AppSec')),{code:'teloa/conflict'})
 await assert.rejects(e.installations.uninstall(e.owner,{requestId:randomUUID(),installationId:saved.installation.id,expectedVersion:saved.installation.version,expectedBundleHash:saved.installation.bundleHash,confirm:true}),(error:any)=>error.details?.blockers.includes('edit-history'))
 assert.equal(await count(e.owner),4)
})

test('明确采用只切换当前业务；恢复旧采用后原编辑请求重放不再改写，继续编辑沿同一私有身份递增版本',async t=>{
 const e=await fixture(t),input={...e.input,apply:true},saved=await e.edits.save(e.owner,input,authority())
 assert.equal(saved.business.adopted,true);assert.equal(saved.business.usages,1)
 const directory=await e.adoptions.directory(e.owner,{targetInstallationId:saved.installation.id});assert.equal(directory.items.find(s=>s.scope==='SOC')!.current.installationId,saved.installation.id);assert.equal(directory.items.find(s=>s.scope==='AppSec')!.current.installationId,e.initial.id)
 const next=await e.edits.save(e.owner,{...input,requestId:randomUUID(),installationId:saved.installation.id,expectedBundleHash:saved.installation.bundleHash,expectedAdoptionDigest:saved.business.expectedAdoptionDigest,apply:false,body:'第二次修订'},authority())
 assert.equal(next.installation.source.resourceId,saved.installation.source.resourceId);assert.equal(next.installation.source.resourceVersion,'1.0.2')
 const change=(await e.adoptions.history(e.owner,{targetInstallationId:saved.installation.id})).items[0]!,source={kind:'restore',requestId:change.requestId},preview=await e.adoptions.preview(e.owner,{source},authority())
 await e.adoptions.change(e.owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest},authority())
 const replay=await e.edits.save(e.owner,input,authority());assert.equal(replay.business.adopted,false);assert.equal(replay.installation.id,saved.installation.id)
 assert.equal((await e.selection.get(e.owner,{nativeName:'original-flow'})).installationId,e.initial.id)
})

test('包内技能也可派生，保留原包和未选择的另一业务；旧摘要和无关安装拒绝',async t=>{
 const e=await fixture(t,true),saved=await e.edits.save(e.owner,{...e.input,apply:true},authority())
 assert.equal(saved.installation.source.kind,'atomic');assert.equal(saved.business.adopted,true)
 assert.equal((await e.edits.read(e.owner,{installationId:e.usages[1]!.installationId},authority('AppSec'))).body,e.read.body)
 await assert.rejects(e.edits.save(e.owner,{...e.input,requestId:randomUUID()},authority()),{code:'teloa/forbidden'})
 await assert.rejects(e.edits.read(e.owner,{installationId:e.initial.id},authority()),{code:'teloa/forbidden'})
})

test('宿主拒绝密钥、伪造范围与过期摘要；提交导入时授权失效回滚新内容，原请求可恢复',async t=>{
 const e=await fixture(t),signal=new AbortController().signal
 for(const input of [{...e.input,body:'stored-private-value'},{...e.input,scope:'AppSec'},{...e.input,expectedAdoptionDigest:'a'.repeat(64)}])await assert.rejects(e.handler('skill-edits/save',input,signal,authority()))
 assert.equal(await count(e.owner),3)
 const original=e.market.import.bind(e.market);e.market.import=async(actor,input,beforeCommit)=>original(actor,input,async()=>{await beforeCommit?.();throw new WorkError('teloa/forbidden','授权已撤销')})
 await assert.rejects(e.edits.save(e.owner,e.input,authority()),{code:'teloa/forbidden'});assert.equal(await count(e.owner),3)
 e.market.import=original
 const saved=await e.handler('skill-edits/save',e.input,signal,authority());assert.equal(saved.business?.adopted,false);assert.equal(saved.skill.state,'saved');assert.equal(await count(e.owner),4)
})

test('采用已提交而回执落定失败，重试沿已存命令恢复；跨业务采用与撤权提交拒绝且不改变采用',async t=>{
 const e=await fixture(t),original=e.adoptions.change.bind(e.adoptions);let once=true
 e.adoptions.change=async(owner,input,management)=>{const result=await original(owner,input,management);if(once){once=false;throw new WorkError('teloa/storage-unavailable','提交后断线')}return result}
 const input={...e.input,apply:true};await assert.rejects(e.edits.save(e.owner,input,authority()),{code:'teloa/storage-unavailable'})
 const saved=await e.edits.save(e.owner,input,authority());assert.equal(saved.business.adopted,true);assert.equal(await count(e.owner),4);assert.equal(await count(e.owner,'teloa_skill_adoption_requests'),1)
 const other=e.usages[1]!,source={kind:'select',changes:[{loadId:other.loadId,itemInstanceId:other.itemInstanceId,targetInstallationId:saved.installation.id}]}
 await assert.rejects(e.adoptions.preview(e.owner,{source},authority()),{code:'teloa/forbidden'})
 const preview=await e.adoptions.preview(e.owner,{source},authority('AppSec'));let checks=0
 await assert.rejects(e.adoptions.change(e.owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest},{scope:'AppSec',assertCurrent:async()=>{if(++checks>1)throw new WorkError('teloa/forbidden','撤权')}}),{code:'teloa/forbidden'})
 assert.equal((await e.adoptions.directory(e.owner,{targetInstallationId:e.initial.id},authority('AppSec'))).items[0]!.current.installationId,e.initial.id)
})

test('原生文件写出后撤权不提交安装或采用；重新授权后同请求恢复，文件和新版本不重复',async t=>{
 const e=await fixture(t),publish=e.files.publish.bind(e.files);let active=true
 const management={scope:'SOC',assertCurrent:async()=>{if(!active)throw new WorkError('teloa/forbidden','业务授权失效')}}
 e.files.publish=async(...args)=>{await publish(...args);active=false}
 await assert.rejects(e.edits.save(e.owner,{...e.input,apply:true},management),{code:'teloa/forbidden'})
 assert.equal((await pool.query("select count(*)::int n from teloa_skill_installations where owner_id=$1 and state='preparing'",[e.owner])).rows[0].n,1)
 assert.ok((await e.adoptions.directory(e.owner,{targetInstallationId:e.initial.id})).items.every(s=>s.current.installationId===e.initial.id))
 active=true;e.files.publish=publish
 const result=await e.edits.save(e.owner,{...e.input,apply:true},management);assert.equal(result.business.adopted,true);assert.equal(await count(e.owner,'teloa_skill_installations'),2);assert.equal(await count(e.owner),4)
})

test('真实 ToolRuntime：仅所选业务平台身份可读写；审批中换业务拒绝；明确采用贯通存储和回执',async t=>{
 const e=await fixture(t),ctx=e.ctx
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]});const {agent}=await ctx.agents.create({sessionId:SessionId('business-skill-edit'),agentOptions:{provider:'test',model:'test'}})
 agent.session.append('turn/start',{turn:1});agent.session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:'修改当前业务的流程并生效'}]}),{surfaceOp:'append'})
 const state={scope:'SOC',version:1,role:false,task:false,requested:null as string|null},business=businessManagementFixture(e.owner,{context:async sessionId=>({sessionId,scopeId:state.scope,roleId:null,version:state.version,locked:true}),isRoleConversation:async()=>state.role,isTaskConversation:async()=>state.task,requestedRoleId:async()=>state.requested})
 registerSkillEditTools(ctx,{owner:e.owner,conversation:business.conversation,readTaskPolicy:business.readTaskPolicy,businessAuthorization:business,handler:e.handler,admitText:groupMessageSecretGate(()=>[])})
 const call=(name:string,args:Record<string,unknown>,id=randomUUID())=>ctx.tools.execute({agent,name,arguments:args,callId:ToolCallId(id),signal:AbortSignal.timeout(10000)})
 const {requestId:_,...args}=e.input
 for(const kind of ['general','employee','task','mention']){state.scope=kind==='general'?'general':'SOC';state.role=kind==='employee';state.task=kind==='task';state.requested=kind==='mention'?'employee':null;assert.equal((await call('teloa_skill_get',{installationId:e.id})).isError,true,kind);assert.equal((await call('teloa_skill_edit',args)).isError,true,kind)}
 state.scope='SOC';state.role=false;state.task=false;state.requested=null
 assert.equal((await call('teloa_skill_get',{installationId:e.id})).isError,false)
 const stop=ctx.on('tools/pre-execute',async(exec,next)=>{if(exec.name==='teloa_skill_edit'){state.scope='AppSec';state.version++}return next()})
 assert.equal((await call('teloa_skill_edit',{...args,apply:true})).isError,true);stop();assert.equal(await count(e.owner),3)
 state.scope='SOC';state.version++
 const result=await call('teloa_skill_edit',{...args,apply:true});assert.equal(result.isError,false,JSON.stringify(result));const receipt=JSON.parse((result.content[0] as {text:string}).text);assert.equal(receipt.business.scope,'SOC');assert.equal(receipt.business.adopted,true);assert.equal(receipt.skill.selected,false);assert.equal(receipt.sessionId,agent.id)
 assert.equal((await e.adoptions.directory(e.owner,{targetInstallationId:e.initial.id},authority('AppSec'))).items[0]!.current.installationId,e.initial.id)
})

test('超过连接池容量的同请求并发可完成且只生成一次；独立修订沿相同身份分配唯一版本，损坏账本拒绝重放',{timeout:15000},async t=>{
 const e=await fixture(t),results=await Promise.all(Array.from({length:12},()=>new BusinessSkillEditService(pool,identity,e.edits.ports).save(e.owner,e.input,authority())))
 assert.equal(new Set(results.map(r=>r.installation.id)).size,1);assert.equal(await count(e.owner),4)
 const revisions=await Promise.all(['甲','乙'].map(body=>e.edits.save(e.owner,{...e.input,requestId:randomUUID(),body},authority())))
 assert.deepEqual(revisions.map(r=>r.installation.source.resourceVersion).sort(),['1.0.2','1.0.3']);assert.equal(new Set(revisions.map(r=>r.installation.source.resourceId)).size,1)
 await pool.query("update teloa_business_skill_edits set request_spec=jsonb_set(request_spec,'{body}',to_jsonb('tampered'::text)) where owner_id=$1 and request_id=$2",[e.owner,e.input.requestId])
 await assert.rejects(e.edits.save(e.owner,e.input,authority()),{code:'teloa/storage-corrupt'});assert.equal(await count(e.owner),6)
})
