import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {createRequire} from 'node:module'
import {createServer} from 'node:http'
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
import {WorkError,applicationGrantRule,applicationCallAllowed,applicationCallToolName,industryConnectorAdoptionChoices,readIndustryApplicationUpgradePreview} from '@teloa/contract'
import {
 MarketContentStore,normalizeMarketSourceTrust,IndustryLoadService,createIndustryLoadSource,BusinessSpaceService,BusinessScopeService,
 BusinessSkillEditService,SkillAdoptionService,SkillInstallSource,SkillInstallationService,initializeTeloaDatabase,IndustryRoleService,IndustryRoleSource,RoleService,
 BusinessConfigurationDraftService,BusinessConfigurationStore,BusinessConfigurationService,BusinessConfigurationPreviewService,BusinessDefinitionSourceReader,BusinessRuntimeService,
 BusinessResourceDraftService,ConversationWorkService,ProjectRuntimeService,ProjectService,TeamConfigurationRevisionService,resolveRoleIndustryRunSkillBindings,
 ApplicationAdoptionService,KnowledgeAdoptionService,ResourceService,IndustryReferenceCatalog,
 MarketLibraryService,IndustryKnowledgeService,ApplicationAccessService,RoleLifecycleService,RoleToolGrantService,
 TeamConfigurationRestoreService,TeamPackageRestorationPlanner,type TeamConfigurationRestoreAuthority,
 BusinessTaskService,IndustryPlanSource,IndustryWorkSource,TaskService,TaskRunService,ObjectConversationService,validateApplicationGrants,
} from '@teloa/backend'
import {EmployeeKnowledgeService} from '../../backend/src/capabilities/employee-knowledge.ts'
import {MarkdownKnowledgeService} from '../../backend/src/capabilities/markdown-knowledge.ts'
import {TeamKnowledgeConfigurationRestore} from '../../backend/src/work/team-configuration-knowledge-restore.ts'
import {SkillSelectionService} from '../../backend/src/market/skill-selection-changes.ts'
import {SkillAvailabilityService} from '../../backend/src/market/skill-availability.ts'
import {ManagedSkillFiles} from '../src/managed-skill-files.ts'
import {inspectNativeSkillDirectory} from '../src/managed-skills-native.ts'
import {verifySkillAdoptionTarget} from '../src/skill-adoptions.ts'
import {skillMarkdownPort,registerSkillEditTools} from '../src/skill-edit-tools.ts'
import {businessManagementFixture} from './business-management-fixture.ts'
import {createBusinessSkillEditHandler} from '../src/business-skill-edits.ts'
import {groupMessageSecretGate} from '../src/prompt-secret-gate.ts'
import {businessResourceDraftToolNames,registerBusinessResourceDraftTools} from '../src/business-resource-draft-tools.ts'
import {registerPlatformConfigurationGuard} from '../src/platform-configuration-guard.ts'
import {registerResourceManagementProjection} from '../src/conversation-resource-management.ts'
import {registerTeamConfigurationChat,teamConfigurationChatToolName} from '../src/team-configuration-chat.ts'
import {createTeamConfigurationHandler} from '../src/team-configuration.ts'
import {createTeamConfigurationRestoreHandler} from '../src/team-configuration-restore.ts'
import {createTeamConfigurationApi} from '../../client/ui-workbench/src/client/team-configuration-api.ts'
import {createTeamConfigurationRestoreApi} from '../../client/ui-workbench/src/client/team-configuration-restore-api.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {applicationDefinition} from '../../backend/tests/fixtures/application-package.ts'
import {createApplicationAdoptionApi} from '../../client/ui-workbench/src/client/application-adoption-api.ts'
import {createKnowledgeAdoptionApi} from '../../client/ui-workbench/src/client/knowledge-adoption-api.ts'
import {createApplicationAdoptionHandler} from '../src/application-adoptions.ts'
import {createKnowledgeAdoptionHandler} from '../src/knowledge-adoptions.ts'
import {createMarketLibraryHandler} from '../src/market-library.ts'
import {createIndustryLoadsHandler} from '../src/industry-loads.ts'
import {createIndustryLoadApi} from '../../client/ui-workbench/src/client/industry-load-api.ts'
import {createMarketLibraryApi} from '../../client/ui-workbench/src/client/market-library-api.ts'
import {applicationMaterialStore} from '../src/application-credentials.ts'
import {memoryCredentialPort} from '../src/managed-mcp-credentials.ts'
import {executeApplicationCall} from '../src/application-tool.ts'
import {createApplicationHttpTransport} from '../src/application-http.ts'

const hostRequire=createRequire(import.meta.resolve('@deepseek-ai/dsh/package.json'))
const {LocalFileSystem}=await import(pathToFileURL(hostRequire.resolve('@deepseek-ai/dsh-fs-local')).href) as {LocalFileSystem:new(ctx:Context,config:{cwd:string})=>FileSystem}
let container:StartedPostgreSqlContainer,pool:Pool
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:180_000})
after(async()=>{await pool?.end();await container?.stop()})
const identity={id:randomUUID,now:()=>new Date().toISOString()},encoder=new TextEncoder()
const authority=(scope='SOC')=>({scope,assertCurrent:async()=>{}})
async function seedConfiguration(ownerId:string,market:MarketContentStore,loads:IndustryLoadService){
 const drafts=new BusinessConfigurationDraftService(pool,identity),store=new BusinessConfigurationStore(pool)
 const definitions=new BusinessDefinitionSourceReader(market,loads,{activeSourceIds:async()=>new Set()},undefined,store)
 const configuration=new BusinessConfigurationService(pool,identity,{drafts,store,definitions,runtime:new BusinessRuntimeService(pool,identity),spaces:new BusinessSpaceService(pool,identity)})
 const preview=new BusinessConfigurationPreviewService(pool,drafts,definitions,identity),actor={ownerId,scopeIds:[] as string[]}
 const initial=await drafts.begin(actor,{requestId:randomUUID(),title:'业务运营',format:'teloa.business-configuration/v2'}),scope=initial.scope
 const object={format:'teloa.business-object-type/v2',domain:scope,id:'ticket',version:'1.0.0',title:'工单',unit:'条',lead:'跟进处理',sourceId:initial.candidate.sources[0]!.sourceId,
  fields:[{name:'subject',label:'主题',from:'主题',type:'text',required:true},{name:'amount',label:'金额',from:'金额',type:'number',required:false}]}
 const view={format:'teloa.business-view/v2',domain:scope,id:'total-amount',version:'1.0.0',title:'工单金额',kind:'board-card',objectType:'ticket',filters:[],chart:'number',limit:1,
  measures:[{id:'value',label:'金额',aggregation:'sum',field:'amount'}]}
 const patch={upsertDefinitions:[{kind:'object-type',definition:object},{kind:'view',definition:view}],
  upsertPages:[{id:'tickets',title:'工单',kind:'records',objectType:'ticket',fields:['subject'],allowCreate:true,allowEdit:true,allowArchive:true}],homePageId:'tickets'}
 const draft=await drafts.revise(actor,{requestId:randomUUID(),draftId:initial.id,expectedRevision:initial.revision,patch})
 const approved=await preview.preview(actor,{draftId:draft.id,expectedRevision:draft.revision})
 const applied=await configuration.apply(actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,expectedBaseVersion:0,previewReceipt:approved.receipt})
 actor.scopeIds=[scope]
 return {scope,object,view,store,configuration,definitions,draft,applied,actor}
}

async function fixture(t:TestContext,local=false,versioned=false){
 const owner=randomUUID(),ctx=new Context(),root=await realpath(await mkdtemp(join(tmpdir(),'teloa-business-skill-')))
 t.after(async()=>{await ctx.fiber.dispose();await rm(root,{recursive:true,force:true})});await ctx.plugin(SkillRegistry);await ctx.plugin(LocalFileSystem,{cwd:root})
 const market=new MarketContentStore(pool,identity),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity)
 const loads:IndustryLoadService=new IndustryLoadService(pool,identity,createIndustryLoadSource(market),undefined,{
  applyTemplateInTransaction:(db,actor,input,outer)=>employees.applyTemplateInTransaction(db,actor,input,outer),
  applyEmployeeTemplateInTransaction:(db,actor,change,outer)=>employees.applyEmployeeTemplateInTransaction(db,actor,change,lifecycle,outer),
 })
 const employees:IndustryRoleService=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>{throw Error('该团队没有知识来源')}},roles)
 const source=new SkillInstallSource(market,loads),files=new ManagedSkillFiles(join(root,'skills'),directory=>inspectNativeSkillDirectory(ctx,directory),()=>{}),installations=new SkillInstallationService(pool,identity,source,files)
 const adoptions=new SkillAdoptionService(pool,identity,async(db,actor,installation)=>verifySkillAdoptionTarget(actor,installation,
  new SkillInstallSource({get:(owner,input)=>market.getInTransaction(db,owner,input)},{get:(owner,input)=>loads.getInTransaction(db,owner,input)}),files))
 const edits=new BusinessSkillEditService(pool,identity,{market,installations,source,files,adoptions,markdown:skillMarkdownPort})
 const selection=new SkillSelectionService(pool,identity),availability=new SkillAvailabilityService(pool,identity,{verify:async()=>{}}),handler=createBusinessSkillEditHandler({owner,service:async()=>edits,selection:(_endpoint,input)=>selection.get(owner,input),availability:(_endpoint,input)=>availability.get(owner,input),admitText:groupMessageSecretGate(()=>['stored-private-value'])})
 const original='---\nname: original-flow\ndescription: 原流程说明\ndisable-model-invocation: true\nversion: 1.0.0\n---\n原流程正文',modelDependencies=[{catalogId:'teloa.model.sensevoice',version:'1.0.0',usage:'speech-to-text',required:false}]
 const trust={...normalizeMarketSourceTrust(undefined,'原发布者'),license:{status:'declared',value:'MIT'},permissions:[{id:'read:references',description:'读取原资料',required:true}],signature:{status:'verified',signer:'fixture'},review:{conclusion:'approved',summary:'原内容审核'}}
 const methodIdentity={namespace:'example.methods',name:'original-flow'}
 const atomic=await market.import({ownerId:owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'原流程'},metadata:{id:'original-flow',...versioned?{identity:methodIdentity}:{},title:'原流程',version:'1.0.0',categories:[],modelDependencies},trust,files:[{path:'SKILL.md',bytes:encoder.encode(original)},{path:'references/guide.txt',bytes:encoder.encode('原附件')}]})
 const atomicInput={kind:'atomic' as const,contentId:atomic.content.id},atomicPreview=await installations.preview(owner,{source:atomicInput}),initial=(await installations.install(owner,{requestId:randomUUID(),source:atomicInput,expectedBundleHash:atomicPreview.bundleHash,expectedTrustHash:atomicPreview.trustHash})).installation
 const configured=versioned?await seedConfiguration(owner,market,loads):undefined
 const selectedScope=configured?.scope??'SOC',space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 const usages=[]
 let employeeId:string|undefined
 for(const scope of [selectedScope,'AppSec']){
  const manifest={format:'teloa.business-package/v3',id:'team-'+scope.toLowerCase(),version:'1.0.0',title:scope+'团队',domain:scope,description:'测试团队',resources:[{id:'flow',kind:'skill',title:'流程',version:'1.0.0',required:true,source:local?{kind:'local',path:'skills/flow/SKILL.md'}:{kind:'public',id:'original-flow',version:'1.0.0'},modelDependencies}],relations:[],entrypoints:[]}
  const board=scope===selectedScope?configured:undefined,namespace='example.teams',id=scope===selectedScope?'operations':'appsec'
  const published=versioned?{...manifest,id,format:'teloa.business-package/v5',identity:{namespace,name:id},scope,purpose:'team',resources:[
   {...manifest.resources[0],identity:methodIdentity},...board?[
    {id:'configuration',kind:'business-configuration',identity:{namespace,name:'configuration'},title:'工单配置',version:'1.0.0',required:true,source:{kind:'local',path:'configuration.json'}},
    {id:'operator',kind:'role',identity:{namespace,name:'operator'},title:'工单员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},
   ]:[]],relations:board?[{kind:'role-skill',from:'operator',to:'flow'}]:[]}:manifest
  const boardFiles=board?[
   {path:'configuration.json',bytes:encoder.encode(JSON.stringify({format:'teloa.business-dashboard-resource/v1',id:'configuration',version:'1.0.0',configuration:board.draft.candidate}))},
   {path:'role.json',bytes:encoder.encode(JSON.stringify({format:'teloa.role/v1',name:'工单员',kind:'employee',duty:'处理工单',dataScope:'工单资料',executionScope:'整理'}))},
  ]:[]
  const content=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:scope},manifestPath:'teloa.json',trust,files:[{path:'teloa.json',bytes:encoder.encode(JSON.stringify(published))},...boardFiles,...(local?[{path:'skills/flow/SKILL.md',bytes:encoder.encode(original)},{path:'skills/flow/references/guide.txt',bytes:encoder.encode('原附件')}]:[])],references:local?[]:[{resourceId:'flow',sourceContentId:atomic.content.id,sourceItemId:'atomic-'+atomic.content.hash,sourceResourceId:'original-flow',sourceHash:atomic.content.hash}]})
  const command={requestId:randomUUID(),contentId:content.content.id,contentHash:content.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:(await new BusinessSpaceService(pool,identity).current(owner)).version}}
  const load=board?await loads.createForConfiguration(owner,command,{scope,version:board.applied.version,hash:board.applied.configurationHash}):await loads.create(owner,command)
  const item=load.items.find(i=>i.localId==='flow')!,input={kind:'industry' as const,loadId:load.id,itemInstanceId:item.instanceId},preview=await installations.preview(owner,{source:input}),installed=await installations.install(owner,{requestId:randomUUID(),source:input,expectedBundleHash:preview.bundleHash,expectedTrustHash:preview.trustHash})
  if(board){
   employeeId=(await employees.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(item=>item.kind==='role')!.instanceId})).role!.id
  }
  usages.push({scope,loadId:load.id,itemInstanceId:item.instanceId,installationId:installed.installation.id})
 }
 const id=usages[0]!.installationId,read=await edits.read(owner,{installationId:id},authority(selectedScope)),input={requestId:randomUUID(),installationId:id,expectedBundleHash:read.installation.bundleHash,expectedAdoptionDigest:read.business.expectedAdoptionDigest,title:'新流程',description:'新说明',body:'核对输入后形成结果。'}
 return {owner,ctx,root,market,loads,source,files,installations,adoptions,edits,selection,handler,original,modelDependencies,initial,usages,id,read,input,configured,employeeId,roles,employees}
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

test('本人业务对话和页面恢复同一团队历史，保存指令来源并在最终事务复核范围',async t=>{
 const owner=randomUUID(),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),history=new TeamConfigurationRevisionService(pool)
 const actor={ownerId:owner,scopeIds:['SOC','AppSec']},scope='SOC',space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 for(const id of actor.scopeIds)await BusinessScopeService.ensure(pool,owner,{scope:id,title:id,kind:'domain',spaceId:space.id})
 const fields={kind:'employee' as const,name:'调查员',scopes:[scope],duty:'核对日志',dataScope:'本团队',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility}
 const employee=await roles.create(owner,{requestId:randomUUID(),fields}),other=await roles.create(owner,{requestId:randomUUID(),fields:{...fields,scopes:['AppSec']}})
 const market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market))
 const publish=async(version:string,description:string)=>{
  const file=(path:string,value:unknown)=>({path,bytes:encoder.encode(JSON.stringify(value))})
  const manifest={format:'teloa.business-package/v5',id:'audit-work',identity:{namespace:'example',name:'audit-work'},title:'日志审计',version,domain:scope,scope,description,
   resources:[{id:'review',identity:{namespace:'example.audit',name:'review'},kind:'work-template',title:'核对日志',version,required:true,source:{kind:'local',path:'work.json'}}],relations:[],entrypoints:['review']}
  const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'日志审计'},
   manifestPath:'teloa.json',references:[],files:[file('teloa.json',manifest),file('work.json',{format:'teloa.work-template/v1',id:'review',version,title:'核对日志',domain:'general',description,requirements:['日志'],output:'核对结论',skills:[]})]})
  return content
 }
 const initial=await publish('1.0.0','核对日志'),candidate=await publish('2.0.0','核对变更记录')
 const load=await loads.create(owner,{requestId:randomUUID(),contentId:initial.id,contentHash:initial.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 const before=(await history.current(actor,{scope})).revision!
 const afterEdit=await roles.edit(owner,{roleId:employee.id,expectedVersion:employee.version,expectedProfile:{name:employee.name},fields:{...fields,duty:'核对变更记录'}})
 await loads.upgrade(owner,{requestId:randomUUID(),loadId:load.id,expectedMappingHash:load.mappingHash,candidateContentId:candidate.id,
  choices:{resources:{review:'candidate'},roles:{},relations:'keep',entrypoints:'keep',positioning:'candidate'}})
 const latest=(await history.current(actor,{scope})).revision!
 const restore=async(authority?:TeamConfigurationRestoreAuthority)=>new TeamConfigurationRestoreService(pool,identity,roles,lifecycle,authority,
  undefined,undefined,undefined,undefined,undefined,undefined,new TeamPackageRestorationPlanner(loads,market))
 const ctx=new Context();t.after(()=>ctx.fiber.dispose())
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId('restore-team-history'),agentOptions:{provider:'test',model:'test'}})
 const instruction=createUserMessage({source:{kind:'user'},content:[{type:'text',text:'恢复安全业务上次已保存的配置'}]})
 agent.session.append('turn/start',{turn:1});agent.session.append('user/message',instruction,{surfaceOp:'append'})
 let selected=scope,isEmployee=false,removeAccessAtCommit=false,changeScopeAtApproval=false,approvalCount=0
 const authorization=businessManagementFixture(owner,{context:async sessionId=>({sessionId,scopeId:selected,roleId:null,version:1,locked:true}),isRoleConversation:async()=>isEmployee})
 authorization.inTransaction=async value=>{
  const db=value as Parameters<NonNullable<TeamConfigurationRestoreAuthority['assertCurrentInTransaction']>>[0]
  if(removeAccessAtCommit&&(await db.query('select 1 from teloa_team_configuration_restores where owner_id=$1 limit 1',[owner])).rowCount)
   return {...authorization,scopes:async()=>[]}
  return authorization
 }
 ctx.provide('approval',{request:async()=>{approvalCount++;if(changeScopeAtApproval)selected='AppSec';return 'allowed-once'}})
 registerTeamConfigurationChat(ctx,{authorization,restore,history:async()=>history,admitText:groupMessageSecretGate(()=>[])})
 registerPlatformConfigurationGuard(ctx,{...authorization,employeeSelected:async()=>false})
 registerResourceManagementProjection(ctx,authorization,[teamConfigurationChatToolName])
 const call=(args:Record<string,unknown>)=>ctx.tools.execute({agent,name:teamConfigurationChatToolName,arguments:args,callId:ToolCallId(randomUUID()),signal:AbortSignal.timeout(10000)})
 const read=async(args:Record<string,unknown>)=>{
  const result=await call(args)
  assert.equal(result.isError,false,JSON.stringify(result))
  return JSON.parse((result.content[0] as {text:string}).text)
 }
 const visible=async()=>(await ctx.systemPrompt.assemble({agent,scope:agent})).tools.some(tool=>tool.name===teamConfigurationChatToolName)
 assert.equal(await visible(),true)
 selected='general';assert.equal((await call({action:'history'})).isError,true);assert.equal(await visible(),false)
 selected=scope;isEmployee=true;assert.equal((await call({action:'history'})).isError,true);assert.equal(await visible(),false)
 isEmployee=false;assert.equal((await call({action:'preview',scope:'AppSec',version:before.version})).isError,true)
 const page=await read({action:'history'});assert.equal(page.items[0].version,latest.version)
 const preview=await read({action:'preview',version:before.version})
 const pagePreview=await (await restore()).preview(actor,{scope,version:before.version})
 assert.deepEqual(preview.blockers,[])
 assert.deepEqual(preview.differences.map((item:{key:string})=>item.key),pagePreview.comparison.differences.map(item=>item.key))
 assert.equal(preview.previewHash,pagePreview.previewHash)
 const command={action:'restore',version:before.version,previewHash:preview.previewHash,reviewDigest:preview.reviewDigest}
 selected='AppSec';assert.equal((await call(command)).isError,true);assert.equal(approvalCount,0)
 selected=scope;changeScopeAtApproval=true;assert.equal((await call(command)).isError,true)
 changeScopeAtApproval=false;selected=scope
 removeAccessAtCommit=true;assert.equal((await call(command)).isError,true)
 assert.deepEqual((await history.current(actor,{scope})).revision,latest)
 assert.deepEqual(await roles.get(owner,employee.id),afterEdit)
 assert.equal((await pool.query('select 1 from teloa_team_configuration_restores where owner_id=$1',[owner])).rowCount,0)
 removeAccessAtCommit=false
 const applied=await read(command),again=await read(command)
 assert.deepEqual(again,applied);assert.equal(applied.version,latest.version+1)
 assert.equal(applied.change.conversation.instructionId,instruction.id)
 assert.equal(applied.change.conversation.sessionId,agent.session.id)
 assert.deepEqual(await roles.get(owner,other.id),other)
 assert.equal((await roles.get(owner,employee.id))?.duty,fields.duty)
 assert.equal((await loads.list(owner,{},scope)).items[0]?.contentHash,initial.hash)
 const historyHandler=createTeamConfigurationHandler(owner,async()=>actor.scopeIds,async()=>history)
 const browserHistory=createTeamConfigurationApi(historyHandler,owner),browserPage=await browserHistory.history(scope)
 assert.deepEqual(browserPage.items[0]?.change,applied.change)
 assert.equal(browserPage.items[0]?.hash,applied.revisionHash)
 const seal={assertCurrent(){}},handler=createTeamConfigurationRestoreHandler(owner,async()=>actor.scopeIds,()=>restore({authorize:async()=>seal}))
 let pending:string|null=null
 const browser=createTeamConfigurationRestoreApi((endpoint,input)=>handler(endpoint,input,seal),owner,{read:()=>pending,write:value=>{pending=value},clear:()=>{pending=null}})
 const restored=await browser.confirm(await browser.preview(scope,latest.version))
 assert.equal(restored.result.version,applied.version+1)
 assert.equal((await loads.list(owner,{},scope)).items[0]?.contentHash,candidate.hash)
 assert.equal((await roles.get(owner,employee.id))?.duty,afterEdit.duty)
 assert.equal(restored.result.change.conversation,undefined)
})

test('超过连接池容量的同请求并发可完成且只生成一次；独立修订沿相同身份分配唯一版本，损坏账本拒绝重放',{timeout:15000},async t=>{
 const e=await fixture(t),results=await Promise.all(Array.from({length:12},()=>new BusinessSkillEditService(pool,identity,e.edits.ports).save(e.owner,e.input,authority())))
 assert.equal(new Set(results.map(r=>r.installation.id)).size,1);assert.equal(await count(e.owner),4)
 const revisions=await Promise.all(['甲','乙'].map(body=>e.edits.save(e.owner,{...e.input,requestId:randomUUID(),body},authority())))
 assert.deepEqual(revisions.map(r=>r.installation.source.resourceVersion).sort(),['1.0.2','1.0.3']);assert.equal(new Set(revisions.map(r=>r.installation.source.resourceId)).size,1)
 await pool.query("update teloa_business_skill_edits set request_spec=jsonb_set(request_spec,'{body}',to_jsonb('tampered'::text)) where owner_id=$1 and request_id=$2",[e.owner,e.input.requestId])
 await assert.rejects(e.edits.save(e.owner,e.input,authority()),{code:'teloa/storage-corrupt'});assert.equal(await count(e.owner),6)
})

test('业务对话整体采用对象、视图、Skill、市场模块及包内连接；页面升级后可由对话回退',{timeout:60_000},async t=>{
 const e=await fixture(t,false,true),ctx=e.ctx,configured=e.configured!,scope=configured.scope,owner=e.owner
 const library=new MarketLibraryService(pool,e.market,identity)
 const marketRpc=createMarketLibraryHandler(owner,async()=>library,async()=>e.loads),page=createMarketLibraryApi(marketRpc,undefined,randomUUID)
 const resource=(id:string,kind:string,title:string)=>({id,kind,title,identity:{namespace:'example.ticket-review',name:id},
  version:'1.0.0',required:true,source:{kind:'local',path:id+'.json'}})
 const definitions=[resource('review','business-action','复核工单'),resource('review-work','work-template','工单复核任务'),
  resource('daily','plan','每日复核'),resource('ledger','data-source','工单账目'),resource('reviewer','role','工单复核员')]
 const install=async(version:string,resourceIds:string[],employeeVersion='1.0.0')=>{
  const actionVersion=version==='1.0.0'?'1.0.0':'2.0.0'
  const manifest={format:'teloa.business-package/v5',id:'ticket-review',identity:{namespace:'example.teams',name:'ticket-review'},
   title:'工单复核包',version,domain:'operations',scope:'publisher',description:'工单复核及固定依赖',
   resources:definitions.map(item=>item.id==='review'?{...item,version:actionVersion}:item.id==='reviewer'?{...item,version:employeeVersion}:item),relations:[],entrypoints:['review-work']}
  const file=(path:string,body:unknown)=>({path,bytes:encoder.encode(JSON.stringify(body))})
  const {content}=await e.market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:manifest.title},
   manifestPath:'teloa.json',files:[file('teloa.json',manifest),
    file('review.json',{format:'teloa.business-action/v1',id:'review',version:actionVersion,domain:'publisher',title:'复核工单',objectType:'ticket',
     target:{kind:'work-template',localId:'review-work'},inputs:[{from:'field',field:'total'}]}),
    file('review-work.json',{format:'teloa.work-template/v1',id:'review-work',version:'1.0.0',title:'工单复核任务',domain:'general',
     description:'复核工单金额',requirements:['金额'],output:'复核结果',skills:[]}),
    file('daily.json',{format:'teloa.plan/v1',version:'1.0.0',title:'每日复核',workTemplate:'review-work',dataScope:'工单',
     trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Shanghai'}}),
    file('ledger.json',{format:'teloa.data-source/v1',sourceId:'ticket-ledger',scopes:[scope]}),
    file('reviewer.json',{format:'teloa.role/v1',kind:'employee',name:'工单复核员',duty:employeeVersion==='1.0.0'?'复核工单':'复核异常工单',dataScope:'工单资料',executionScope:'复核金额',
     runtimeConfig:{agentPresetId:'security-analyst'}}),
   ],references:[]})
  return (await page.install({contentId:content.id,contentHash:content.hash},resourceIds)).resources
 }
 const installed=await install('1.0.0',definitions.map(item=>item.id)),teamResources=installed.map(item=>item.entry.id).sort()
 const actionEntry=installed.find(item=>item.localId==='review')!.entry
 const updatedEntry=(await install('2.0.0',['review']))[0]!.entry
 const connectorDefinitions=[
  {kind:'mcp',body:{format:'teloa.mcp-connection/v1',serverName:'ticket_logs',tools:['search']}},
  {kind:'data-source',body:{format:'teloa.data-source/v1',sourceId:'ticket-events',scopes:[scope]}},
 ]
 const connectionRelease=async(version:string)=>{
  const id='ticket-connections',namespace='example.ticket-connections',title='工单连接'
  const resources=[...connectorDefinitions.map(({kind})=>({...resource(kind,kind,title),identity:{namespace,name:kind},version})),
   {...resource('configuration','business-configuration','工单配置'),identity:{namespace,name:'configuration'}}]
  const manifest={format:'teloa.business-package/v5',id,identity:{namespace,name:id},scope,domain:'operations',title,version,
   description:'工单数据与日志',resources,relations:[],entrypoints:[]}
  const file=(path:string,body:unknown)=>({path,bytes:encoder.encode(JSON.stringify(body))})
  return (await e.market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:title},
   manifestPath:'teloa.json',files:[file('teloa.json',manifest),...connectorDefinitions.map(({kind,body})=>file(kind+'.json',body)),
    file('configuration.json',{format:'teloa.business-dashboard-resource/v1',id:'configuration',version:'1.0.0',configuration:configured.draft.candidate})],references:[]})).content
 }
 const connectorBaseline=await connectionRelease('1.0.0'),connectorRelease=await connectionRelease('2.0.0')
 const {space}=await e.loads.get(owner,{loadId:e.usages[0]!.loadId})
 const connectorLoad=await e.loads.createForConfiguration(owner,{requestId:randomUUID(),contentId:connectorBaseline.id,contentHash:connectorBaseline.hash,
  target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}},
  {scope,version:configured.applied.version,hash:configured.applied.configurationHash})
 const {resources:releases}=await page.install({contentId:connectorRelease.id,contentHash:connectorRelease.hash},connectorDefinitions.map(item=>item.kind))
 const connectorAdoption={loadId:connectorLoad.id,expectedMappingHash:connectorLoad.mappingHash,changes:releases.map(({localId,entry})=>({localId,entryId:entry.id}))}
 const loadPage=createIndustryLoadApi(createIndustryLoadsHandler(owner,async()=>e.loads))
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const projects=new ProjectService(pool,identity),runtime=new ProjectRuntimeService(pool,identity,{
  inspect:async(_owner,sessionId)=>({sessionId,scope,title:sessionId,submitted:false,running:false,kind:'ordinary'}),
 })
 t.after(()=>runtime.dispose())
 const fields={scope,title:'工单改版',goal:'核对工单配置',dueDate:null,state:'planning',links:[],references:[]}
 const project=await projects.create(owner,{requestId:randomUUID(),fields})
 const other=await projects.create(owner,{requestId:randomUUID(),fields:{...fields,title:'另一项目'}})
 const context=new ConversationWorkService(pool,identity.now,async(_owner,sessionId)=>({ownerId:owner,sessionId,status:'ready',submitted:false}))
 const append=(agent:Awaited<ReturnType<typeof ctx.agents.create>>['agent'],text:string,turn=1)=>{
  agent.session.append('turn/start',{turn})
  agent.session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text}]}),{surfaceOp:'append'})
 }
 const chat=async(text:string,scopeId=scope,projectId=project.id)=>{
  const {agent}=await ctx.agents.create({sessionId:SessionId('resource-draft-'+randomUUID()),agentOptions:{provider:'test',model:'test'}})
  await context.setContext(owner,{requestId:randomUUID(),sessionId:agent.session.id,scopeId,roleId:null,expectedVersion:0})
  if(scopeId===scope)await runtime.bind(owner,{requestId:randomUUID(),sessionId:agent.session.id,projectId,expectedVersion:0,memoryMode:'enabled'})
  append(agent,text)
  const call=(name:string,args:Record<string,unknown>)=>ctx.tools.execute({agent,name:'teloa_business_resources_'+name,arguments:args,callId:ToolCallId(randomUUID()),signal:AbortSignal.timeout(15_000)})
  return {agent,call,invoke:async(name:string,args:Record<string,unknown>)=>{
   const result=await call(name,args);assert.equal(result.isError,false,JSON.stringify(result))
   return JSON.parse((result.content[0] as {text:string}).text)
  }}
 }
 let authorized=true,employee=false,revokeBeforeCommit=false
 const labels=(scopes:BusinessScopeService,lock=false)=>authorized?scopes.authorizationLabels(owner,lock):Promise.resolve([])
 const auth=businessManagementFixture(owner,{context:sessionId=>context.context(owner,{sessionId}),isRoleConversation:async()=>employee,scopes:()=>labels(new BusinessScopeService(pool))})
 auth.inTransaction=async db=>({...auth,context:sessionId=>context.contextInTransaction(db as Parameters<typeof context.contextInTransaction>[0],owner,{sessionId}),
  scopes:()=>labels(new BusinessScopeService(db as Parameters<typeof context.contextInTransaction>[0]),true)})
 const tools={...auth,projectContext:(sessionId:string,business:string,db?:unknown)=>runtime.configurationContext(owner,sessionId,business,db as Parameters<typeof runtime.configurationContext>[3])}
 const configuration={applyCandidateInTransaction:async(...args:Parameters<typeof configured.configuration.applyCandidateInTransaction>)=>{
  const result=await configured.configuration.applyCandidateInTransaction(...args)
  if(revokeBeforeCommit)authorized=false
  return result
 }}
 const resources=new ResourceService(pool,new IndustryReferenceCatalog(pool,e.market,e.loads),identity)
 const makeService=()=>new BusinessResourceDraftService(pool,identity,{...configured,configuration,edits:e.edits,adoptions:e.adoptions,
  library,loads:e.loads,
  applications:new ApplicationAdoptionService(pool,e.market,identity),knowledge:new KnowledgeAdoptionService(pool,resources,identity),
 })
 t.after(registerBusinessResourceDraftTools(ctx,{authorization:tools,service:async()=>makeService(),admitText:groupMessageSecretGate(()=>['stored-private-value'])}))
 t.after(registerPlatformConfigurationGuard(ctx,{...auth,employeeSelected:async()=>false}))
 t.after(registerResourceManagementProjection(ctx,tools,businessResourceDraftToolNames))
 const history=new TeamConfigurationRevisionService(pool),current=()=>history.current(configured.actor,{scope})
 const original=await current(),contentCount=await count(owner),originalConfig=await configured.configuration.current(configured.actor,{scope})
 const otherTeam=()=>history.current({ownerId:owner,scopeIds:['AppSec']},{scope:'AppSec'})
 const originalOther=await otherTeam(),loadCount=await count(owner,'teloa_industry_loads')
 const installedInTeam=async()=>{
  const db=await pool.connect()
  try{return (await resolveRoleIndustryRunSkillBindings(db,owner,scope,e.employeeId!,['original-flow'])).bindings[0]!.installationId}
  finally{db.release()}
 }
 assert.equal(await installedInTeam(),e.initial.id)
 const unchanged=async()=>{
  assert.deepEqual(await current(),original)
  assert.deepEqual(await configured.configuration.current(configured.actor,{scope}),originalConfig)
  assert.equal(await installedInTeam(),e.initial.id)
  assert.equal(await count(owner,'teloa_industry_loads'),loadCount)
  assert.equal(await count(owner,'teloa_market_team_adoption_requests'),0)
  assert.equal(await count(owner,'teloa_industry_load_upgrade_requests'),0)
  assert.equal((await loadPage.get(connectorLoad.id)).status,'active')
 }
 const trial=await chat('试改工单金额字段和关联 Skill，先保存草稿')
 const visible=async(agent:typeof trial.agent)=>(await ctx.systemPrompt.assemble({agent,scope:agent})).tools.map(tool=>tool.name)
 for(const name of businessResourceDraftToolNames)assert.ok((await visible(trial.agent)).includes(name))
 const unscoped=await chat('核对当前工具','general')
 assert.ok((await visible(unscoped.agent)).every(name=>!(businessResourceDraftToolNames as readonly string[]).includes(name)))
 const discovery={mode:'team-resource-candidates',kind:'business-action',query:'复核工单'}
 assert.deepEqual((await trial.invoke('versions',discovery)).items.map((item:{entryId:string})=>item.entryId).sort(),[actionEntry.id,updatedEntry.id].sort())
 assert.equal((await unscoped.call('versions',discovery)).isError,true)
 assert.equal((await trial.call('versions',{...discovery,scope:'AppSec'})).isError,true)
 const {scope:connectorScope,...connectorCandidates}=await trial.invoke('versions',{mode:'connector-candidates',loadId:connectorLoad.id})
 assert.equal(connectorScope,scope)
 assert.deepEqual(connectorCandidates,await loadPage.connectorCandidates(connectorLoad.id))
 assert.equal(connectorCandidates.items.length,2)
 assert.equal((await trial.call('versions',{mode:'connector-candidates',loadId:e.usages[1]!.loadId})).isError,true)
 assert.equal((await trial.call('save',{title:'伪造业务范围',expectedRevision:0,changesJson:JSON.stringify({teamResources:{scope:'AppSec',entryIds:teamResources}})})).isError,true)
 await assert.rejects(page.teamResourceAdoptions.preview(scope,[actionEntry.id]),(error:unknown)=>error instanceof WorkError&&error.code==='teloa/conflict')
 const nextObject={...configured.object,version:'1.1.0',fields:configured.object.fields.map(field=>field.name==='amount'?{...field,name:'total'}:field)}
 const nextView={...configured.view,version:'1.1.0',measures:[{...configured.view.measures[0],field:'total'}]}
 const {requestId:_,...edit}=e.input
 const requirements=[{kind:'object-type',id:'ticket',fields:['total']},{kind:'view',id:'total-amount'}]
 const first=await trial.invoke('save',{title:'工单金额',expectedRevision:0,changesJson:JSON.stringify({
  patch:{upsertDefinitions:[{kind:'object-type',definition:nextObject}]},skills:[{...edit,requires:requirements}],teamResources,connectorAdoption,
 })})
 const draftId=first.draftId,previewInput={draftId,expectedRevision:first.revision}
 assert.equal(first.status,'draft')
 assert.equal((await trial.call('preview',previewInput)).isError,true,'旧视图仍引用已移除的字段')
 await unchanged();assert.equal(await count(owner),contentCount,'试改与校验均不准备新安装')
 const resumed=await chat('继续上次工单金额修改，把视图改到 total，先预览')
 assert.equal((await resumed.invoke('drafts',{title:'工单金额'})).items[0].draftId,draftId)
 const recovered=await resumed.invoke('drafts',{draftId,installationId:e.id,definitionId:'ticket'})
 assert.equal(recovered.skill.input.body,edit.body)
 assert.deepEqual(recovered.definitions[0].definition,nextObject)
 assert.deepEqual(recovered.teamResources,teamResources)
 assert.deepEqual(recovered.connectorAdoption.changes.map(({localId}:{localId:string})=>localId).sort(),connectorAdoption.changes.map(item=>item.localId).sort())
 const revised=await resumed.invoke('save',{draftId,expectedRevision:first.revision,changesJson:JSON.stringify({
  patch:{upsertDefinitions:[{kind:'view',definition:nextView}]},
 })})
 const previewArgs={draftId,expectedRevision:revised.revision}
 const preview=await resumed.invoke('preview',previewArgs),apply={...previewArgs,previewDigest:preview.previewDigest}
 assert.ok(preview.configuration.changes.rows.length>0)
 assert.deepEqual(preview.skillChanges[0].requires,requirements)
 assert.deepEqual(preview.teamResourceChanges.map((item:{entryId:string})=>item.entryId),teamResources)
 assert.deepEqual(preview.connectorChanges,await loadPage.previewConnectorAdoption(connectorAdoption))
 assert.ok(preview.connectorChanges.items.every((item:{version:string;requiresPreparation:boolean})=>item.version==='2.0.0'&&item.requiresPreparation))
 assert.equal(preview.teamResourceChanges.find((item:{entryId:string})=>item.entryId===actionEntry.id).dependencies[0].kind,'work-template')
 assert.equal(preview.teamResourceChanges.find((item:{title:string})=>item.title==='工单账目').connectionsToPrepare,1)
 await unchanged();assert.equal(await count(owner),contentCount)

 const wrongProject=await chat('从另一项目尝试采用',scope,other.id),wrongDomain=await chat('从另一业务尝试采用','AppSec')
 for(const c of [wrongProject,wrongDomain,trial])assert.equal((await c.call('apply',apply)).isError,true)
 const wrongConnector=await wrongDomain.invoke('save',{title:'尝试换版另一业务的连接',expectedRevision:0,changesJson:JSON.stringify({connectorAdoption})})
 assert.equal((await wrongDomain.call('preview',{draftId:wrongConnector.draftId,expectedRevision:wrongConnector.revision})).isError,true)
 employee=true;assert.equal((await resumed.call('drafts',{draftId})).isError,true);employee=false
 append(resumed.agent,'将本业务的工单金额关联修改生效',2)
 const switched=ctx.on('tools/pre-execute',async(exec,next)=>{
  if(exec.name==='teloa_business_resources_apply')await runtime.bind(owner,{requestId:randomUUID(),sessionId:resumed.agent.session.id,projectId:other.id,expectedVersion:1,memoryMode:'enabled'})
  return next()
 })
 try{assert.equal((await resumed.call('apply',apply)).isError,true)}finally{switched()}
 await unchanged()

 const final=await chat('恢复工单金额修改，核对后直接生效')
 const latest=await final.invoke('preview',previewArgs),command={...previewArgs,previewDigest:latest.previewDigest}
 authorized=false
 try{assert.equal((await final.call('apply',command)).isError,true)}finally{authorized=true}
 const parallel=await final.invoke('save',{title:'另一个待采用草稿',expectedRevision:0,changesJson:JSON.stringify({patch:{title:'新版工单运营'}})})
 const stalePreview=await final.invoke('preview',{draftId:parallel.draftId,expectedRevision:parallel.revision})
 await pool.query(`create function test_linked_receipt_failure() returns trigger language plpgsql as $$
  begin raise exception '关联草稿回执故障'; end $$;
  create trigger test_linked_receipt_failure before update of receipt on teloa_business_resource_drafts
  for each row execute function test_linked_receipt_failure()`)
 try{assert.equal((await final.call('apply',command)).isError,true)}
 finally{await pool.query('drop trigger test_linked_receipt_failure on teloa_business_resource_drafts; drop function test_linked_receipt_failure()')}
 await unchanged()
 assert.equal((await final.invoke('drafts',{draftId})).status,'draft')
 assert.equal(await count(owner),contentCount+1,'失败时只保留未被团队采用的固定 Skill 工件')
 revokeBeforeCommit=true
 try{assert.equal((await final.call('apply',command)).isError,true);assert.equal(authorized,false)}
 finally{revokeBeforeCommit=false;authorized=true}
 await unchanged()

 const [result,retry]=await Promise.all([final.invoke('apply',command),final.invoke('apply',command)])
 assert.deepEqual(retry,result)
 const adopted=await current(),target=result.skills.preview.changes[0].target.installationId
 assert.equal(adopted.revision?.version,original.revision!.version+1)
 assert.equal(adopted.revision?.version,result.teamVersion)
 assert.equal(adopted.matchesCurrent,true)
 assert.equal(adopted.revision?.snapshot.businessConfiguration?.version,result.configuration.version)
 assert.equal(adopted.revision?.snapshot.skills[0]?.installationId,target)
 assert.equal(await installedInTeam(),target)
 const selected=await configured.configuration.current(configured.actor,{scope})
 assert.deepEqual(selected?.leaves.map(item=>JSON.parse(item.body)),[nextObject,nextView])
 assert.equal((await e.adoptions.directory(owner,{targetInstallationId:e.id},authority('AppSec'))).items[0]!.current.installationId,e.initial.id)
 assert.equal((await e.selection.get(owner,{nativeName:'original-flow'})).installationId,e.initial.id)
 assert.equal(await readFile(e.files.path(e.id),'utf8'),e.original)
 assert.equal(await count(owner),contentCount+1+teamResources.length)
 assert.equal(await count(owner,'teloa_industry_loads'),loadCount+teamResources.length+1)
 assert.equal(await count(owner,'teloa_market_team_adoption_requests'),1)
 assert.equal(await count(owner,'teloa_industry_load_upgrade_requests'),1)
 assert.equal(result.connectorAdoption.loadId,connectorLoad.id)
 assert.equal((await loadPage.get(connectorLoad.id)).status,'superseded')
 const upgradedConnector=await loadPage.get(result.connectorAdoption.successorLoadId)
 assert.equal(upgradedConnector.contentId,connectorBaseline.id)
 assert.equal(upgradedConnector.items.filter(item=>item.status==='pending-adapter'&&item.version==='2.0.0'&&item.definitionSource?.contentId===connectorRelease.id).length,2)
 assert.ok(adopted.revision?.snapshot.packages.some(item=>item.loadId===upgradedConnector.id))
 assert.equal(result.appliedBy.sessionId,final.agent.session.id)
 assert.deepEqual(result.teamResources.items.map((item:{entryId:string})=>item.entryId),teamResources)
 const businessTasks=new BusinessTaskService(pool,identity,new TaskService(pool,identity),{definitions:configured.definitions,loads:e.loads,
  works:new IndustryWorkSource(e.market,e.loads)})
 const activeAction=async()=>(await businessTasks.actions(configured.actor,{scope,type:'ticket'})).items.find(item=>item.id==='review')!
 const originalAction=await activeAction()
 assert.equal(originalAction.available,true)
 assert.equal((await final.call('apply',{draftId:parallel.draftId,expectedRevision:parallel.revision,previewDigest:stalePreview.previewDigest})).isError,true)
 assert.deepEqual((await final.invoke('drafts',{draftId})).receipt,result)
 const invalidAction=await final.invoke('save',{title:'核对现用动作的字段依赖',expectedRevision:0,changesJson:JSON.stringify({
  patch:{upsertDefinitions:[{kind:'object-type',definition:configured.object},{kind:'view',definition:configured.view}]},teamResources:[actionEntry.id],
 })})
 const dependency=await final.call('preview',{draftId:invalidAction.draftId,expectedRevision:invalidAction.revision})
 assert.equal(dependency.isError,true)
 assert.match(JSON.stringify(dependency.content),/业务动作需要对象字段.*total/)

 const pageUpgrade=await page.teamResourceAdoptions.preview(scope,[updatedEntry.id])
 const rollback=await chat('将工单复核动作恢复到 1.0.0')
 const rollbackDraft=await rollback.invoke('save',{title:'恢复动作版本',expectedRevision:0,changesJson:JSON.stringify({teamResources:[actionEntry.id]})})
 const rollbackArgs={draftId:rollbackDraft.draftId,expectedRevision:rollbackDraft.revision}
 const obsolete={...rollbackArgs,previewDigest:(await rollback.invoke('preview',rollbackArgs)).previewDigest}
 const upgrade=await page.teamResourceAdoptions.prepare(scope,[updatedEntry.id],pageUpgrade.previewHash)
 assert.equal((await e.loads.get(owner,{loadId:upgrade.items[0]!.loadId})).templateVersion,'2.0.0')
 assert.notEqual((await activeAction()).definitionHash,originalAction.definitionHash)
 assert.equal((await rollback.call('apply',obsolete)).isError,true)
 const staleSave=await rollback.call('save',{...rollbackArgs,changesJson:JSON.stringify({teamResources:[actionEntry.id]})})
 assert.equal(staleSave.isError,true,'原草稿基线变化后需从实际采用重新准备')
 const restoreDraft=await rollback.invoke('save',{title:'恢复实际采用的动作版本',expectedRevision:0,changesJson:JSON.stringify({teamResources:[actionEntry.id]})})
 const restoreArgs={draftId:restoreDraft.draftId,expectedRevision:restoreDraft.revision},restorePreview=await rollback.invoke('preview',restoreArgs)
 assert.equal(restorePreview.teamResourceChanges[0].currentVersion,'2.0.0')
 const restored=await rollback.invoke('apply',{...restoreArgs,previewDigest:restorePreview.previewDigest})
 assert.equal(restored.teamVersion,result.teamVersion+2)
 assert.deepEqual(await activeAction(),originalAction)
 assert.deepEqual(await otherTeam(),originalOther)
 assert.deepEqual(await final.invoke('apply',command),result,'旧回执重放保留实际采用')
 assert.equal((await current()).revision?.version,restored.teamVersion)

 const employeeEntry=installed.find(item=>item.localId==='reviewer')!.entry
 const adoptedEmployee=result.teamResources.items.find((item:{entryId:string})=>item.entryId===employeeEntry.id)
 const {role}=await e.employees.instantiate(owner,{requestId:randomUUID(),loadId:adoptedEmployee.loadId,itemInstanceId:adoptedEmployee.itemInstanceId})
 assert.ok(role)
 const {id:roleId,version:roleVersion,ownerId:_owner,state:_state,createdAt:_created,updatedAt:_updated,...fieldsToEdit}=role
 await e.roles.edit(owner,{roleId,expectedVersion:roleVersion,expectedProfile:{name:role.name},fields:{...fieldsToEdit,duty:'按本地规则复核工单'}})
 const employeeTarget=(await install('3.0.0',['reviewer'],'2.0.0'))[0]!.entry
 const review=await chat('预览工单复核员模板升级差异')
 const employeeDraft=await review.invoke('save',{title:'升级复核员工模板',expectedRevision:0,changesJson:JSON.stringify({teamResources:[employeeTarget.id]})})
 const employeeArgs={draftId:employeeDraft.draftId,expectedRevision:employeeDraft.revision}
 const employeePreview=await review.invoke('preview',employeeArgs)
 assert.deepEqual(employeePreview.teamResourceChanges[0].employeeChange.fields,[{field:'duty',current:'按本地规则复核工单',candidate:'复核异常工单',change:'conflict'}])
 const beforeEmployee=await current()
 const missingChoice=await review.call('apply',{...employeeArgs,previewDigest:employeePreview.previewDigest})
 assert.equal(missingChoice.isError,true);assert.match(JSON.stringify(missingChoice.content),/明确选择/)
 assert.deepEqual(await current(),beforeEmployee)
 const approve=await chat('复核员模板冲突采用新版职责，请确认切换')
 const employeeChoices=[{entryId:employeeTarget.id,choice:'use-template'}]
 const choice=await approve.invoke('save',{...employeeArgs,changesJson:JSON.stringify({employeeChoices})})
 const choiceArgs={draftId:choice.draftId,expectedRevision:choice.revision},choicePreview=await approve.invoke('preview',choiceArgs)
 assert.deepEqual(choicePreview.employeeChoices,employeeChoices)
 const applied=await approve.invoke('apply',{...choiceArgs,previewDigest:choicePreview.previewDigest})
 assert.equal(applied.appliedBy.sessionId,approve.agent.session.id)
 assert.equal((await e.roles.get(owner,roleId))?.duty,'复核异常工单')
 assert.equal((await e.loads.get(owner,{loadId:applied.teamResources.items[0].loadId})).templateVersion,'2.0.0')
 const restoreConnectors=await chat('恢复工单连接的包内原版本')
 const restoreConnectorDraft=await restoreConnectors.invoke('save',{title:'恢复工单连接',expectedRevision:0,changesJson:JSON.stringify({connectorAdoption:{
  loadId:upgradedConnector.id,expectedMappingHash:upgradedConnector.mappingHash,changes:connectorAdoption.changes.map(({localId})=>({localId,entryId:null})),
 }})})
 const restoreConnectorArgs={draftId:restoreConnectorDraft.draftId,expectedRevision:restoreConnectorDraft.revision}
 const restoreConnectorPreview=await restoreConnectors.invoke('preview',restoreConnectorArgs)
 const restoredConnector=await restoreConnectors.invoke('apply',{...restoreConnectorArgs,previewDigest:restoreConnectorPreview.previewDigest})
 assert.equal(restoredConnector.teamVersion,applied.teamVersion+1)
 assert.ok((await loadPage.get(restoredConnector.connectorAdoption.successorLoadId)).items.every(item=>item.version==='1.0.0'&&!item.definitionSource))
 assert.deepEqual(await otherTeam(),originalOther)

 const embedded=await loadPage.get(e.usages[0]!.loadId),employeeId=e.employeeId!
 const currentEmployee=(await e.roles.get(owner,employeeId))!
 const {id:_id,ownerId:_actor,version,state:_status,createdAt:_createdAt,updatedAt:_updatedAt,...currentFields}=currentEmployee
 await e.roles.edit(owner,{roleId:employeeId,expectedVersion:version,expectedProfile:{name:currentEmployee.name},fields:{...currentFields,duty:'本人先按本地规则处理'}})
 const embeddedEditor=await chat('修改包内工单员模板，先核对职责冲突')
 const {items}=await embeddedEditor.invoke('versions',{mode:'connector-candidates',loadId:embedded.id})
 const {employeeTemplate}=items.find((item:{localId:string})=>item.localId==='operator')
 assert.equal(employeeTemplate.definition.duty,'处理工单')
 const edited={localId:'operator',entryId:null,employeeEdit:{...employeeTemplate,definition:{...employeeTemplate.definition,duty:'核对工单来源后逐项确认'}}}
 const selection={loadId:embedded.id,expectedMappingHash:embedded.mappingHash,changes:[edited]}
 const beforeEmbedded=await current(),beforeDerived=await count(owner)
 const embeddedDraft=await embeddedEditor.invoke('save',{title:'修改包内工单员模板',expectedRevision:0,changesJson:JSON.stringify({connectorAdoption:selection})})
 const embeddedArgs={draftId:embeddedDraft.draftId,expectedRevision:embeddedDraft.revision}
 const embeddedPreview=await embeddedEditor.invoke('preview',embeddedArgs)
 assert.deepEqual(embeddedPreview.connectorChanges,await loadPage.previewConnectorAdoption(selection))
 assert.deepEqual(embeddedPreview.connectorChanges.items[0].employee.fields,[{field:'duty',current:'本人先按本地规则处理',candidate:'核对工单来源后逐项确认',change:'conflict'}])
 assert.equal((await embeddedEditor.call('apply',{...embeddedArgs,previewDigest:embeddedPreview.previewDigest})).isError,true)
 assert.equal(await count(owner),beforeDerived)
 assert.deepEqual(await current(),beforeEmbedded)
 const applyEmbedded=await chat('采用包内工单员模板的新职责，原冲突用模板内容')
 const resolvedSelection={...selection,changes:[{...edited,employeeChoice:'use-template'}]}
 const resolved=await applyEmbedded.invoke('save',{...embeddedArgs,changesJson:JSON.stringify({connectorAdoption:resolvedSelection})})
 const resolvedArgs={draftId:resolved.draftId,expectedRevision:resolved.revision}
 const resolvedPreview=await applyEmbedded.invoke('preview',resolvedArgs),embeddedCommand={...resolvedArgs,previewDigest:resolvedPreview.previewDigest}
 const appliedTemplate=await applyEmbedded.invoke('apply',embeddedCommand)
 assert.deepEqual(await applyEmbedded.invoke('apply',embeddedCommand),appliedTemplate)
 const adoptedLoad=await loadPage.get(appliedTemplate.connectorAdoption.successorLoadId)
 const adoptedTemplate=adoptedLoad.items.find(item=>item.localId==='operator')!
 assert.equal(adoptedTemplate.carriedFrom,embedded.items.find(item=>item.localId==='operator')!.instanceId)
 assert.match(adoptedTemplate.version,/\+local\./);assert.ok(adoptedTemplate.definitionSource)
 assert.equal(adoptedLoad.contentId,embedded.contentId)
 assert.equal(await count(owner),beforeDerived+1)
 assert.equal((await e.roles.get(owner,employeeId))?.duty,'核对工单来源后逐项确认')
 assert.equal(await installedInTeam(),target)
 assert.equal((await current()).revision?.change.conversation?.sessionId,applyEmbedded.agent.session.id)
 const baselineContent=await e.market.get({ownerId:owner,kind:'human'},{contentId:adoptedLoad.contentId})
 const {content:unchangedReleases}=await e.market.import({ownerId:owner,kind:'human'},{
  kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:adoptedLoad.templateTitle},trust:baselineContent.trust,
  manifestPath:baselineContent.manifestPath,references:baselineContent.references,
  files:baselineContent.files.map(file=>({path:file.path,bytes:file.path===baselineContent.manifestPath
   ?encoder.encode(JSON.stringify({...baselineContent.metadata,version:'1.1.0'})):file.bytes})),
 })
 const comparison=await loadPage.previewUpgrade({loadId:adoptedLoad.id,candidateContentId:unchangedReleases.id,expectedMappingHash:adoptedLoad.mappingHash})
 const installedVersion=(await e.installations.get(owner,{installationId:target})).source.resourceVersion
 assert.deepEqual(comparison.resources.filter(row=>row.change==='local-only').map(row=>[row.id,row.baseline,row.current,row.candidate]),[
  ['flow','1.0.0',installedVersion,'1.0.0'],['operator','1.0.0',adoptedTemplate.version,'1.0.0'],
 ])
 const rollbackSelection={loadId:adoptedLoad.id,expectedMappingHash:adoptedLoad.mappingHash,changes:[{localId:'operator',entryId:null}]}
 const rollbackTemplate=await loadPage.previewConnectorAdoption(rollbackSelection)
 const reverted=await loadPage.upgrade({requestId:randomUUID(),loadId:adoptedLoad.id,expectedMappingHash:adoptedLoad.mappingHash,candidateContentId:adoptedLoad.contentId,
  choices:industryConnectorAdoptionChoices(rollbackSelection.changes),connectorAdoption:{changes:rollbackSelection.changes,previewHash:rollbackTemplate.previewHash}})
 assert.equal(reverted.successor.items.find(item=>item.localId==='operator')?.version,'1.0.0')
 assert.equal((await e.roles.get(owner,employeeId))?.duty,'处理工单')
 const catalogManifest={format:'teloa.business-package/v5',purpose:'employee',id:'published-operator',version:'2.0.0',scope:'publisher',domain:'operations',
  title:'工单员发行版',description:'采用同一员工模板的新版本',identity:{namespace:'example.teams',name:'published-operator'},relations:[],entrypoints:[],resources:[
   {id:'publisher-operator',kind:'role',title:'工单员',version:'2.0.0',required:true,identity:{namespace:'example.teams',name:'operator'},source:{kind:'local',path:'role.json'}},
  ]}
 const release=(await e.market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'工单员发行版'},
  manifestPath:'teloa.json',references:[],files:[{path:'teloa.json',bytes:encoder.encode(JSON.stringify(catalogManifest))},
   {path:'role.json',bytes:encoder.encode(JSON.stringify({...employeeTemplate.definition,duty:'按发行版职责核对工单'}))}]})).content
 const {resources:installedTemplates}=await page.install({contentId:release.id,contentHash:release.hash},['publisher-operator'])
 const publishedEntry=installedTemplates[0]!.entry.id,publishedBase=reverted.successor
 assert.ok((await loadPage.connectorCandidates(publishedBase.id)).items.find(item=>item.localId==='operator')?.versions.some(item=>item.entryId===publishedEntry))
 const publishedSelection={loadId:publishedBase.id,expectedMappingHash:publishedBase.mappingHash,changes:[{localId:'operator',entryId:publishedEntry}]}
 const publishedPreview=await loadPage.previewConnectorAdoption(publishedSelection)
 const published=await loadPage.upgrade({requestId:randomUUID(),loadId:publishedBase.id,expectedMappingHash:publishedBase.mappingHash,candidateContentId:publishedBase.contentId,
  choices:industryConnectorAdoptionChoices(publishedSelection.changes),connectorAdoption:{changes:publishedSelection.changes,previewHash:publishedPreview.previewHash}})
 assert.deepEqual(published.successor.items.find(item=>item.localId==='operator')?.definitionSource,
  {contentId:release.id,contentHash:release.hash,resourceId:'publisher-operator'})
 assert.equal((await e.roles.get(owner,employeeId))?.duty,'按发行版职责核对工单')
 assert.deepEqual(await otherTeam(),originalOther)

 const workflowResources=[
  {...resource('workflow-role','role','资料核对员'),definition:{...employeeTemplate.definition,name:'资料核对员'}},
  {...resource('workflow-task','work-template','凭证核对任务'),definition:{format:'teloa.work-template/v1',id:'workflow-task',version:'1.0.0',
   title:'凭证核对任务',domain:'general',description:'核对凭证',requirements:['原始凭证'],output:'核对简报',skills:[]}},
  {...resource('workflow-plan','plan','凭证核对计划'),required:false,definition:{format:'teloa.plan/v1',version:'1.0.0',title:'凭证核对计划',
   workTemplate:'workflow-task',dataScope:'当天凭证',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Shanghai'}}},
  {...resource('reference-notes','knowledge','参考说明'),required:false,source:{kind:'local',path:'reference-notes.md'},definition:'# 参考说明\n\n这是包内可选资料。'},
  {...resource('workflow-configuration','business-configuration','凭证配置'),definition:{format:'teloa.business-dashboard-resource/v1',
   id:'workflow-configuration',version:'1.0.0',configuration:configured.draft.candidate}},
 ]
 const workflowManifest={format:'teloa.business-package/v5',purpose:'team',id:'voucher-workflow',version:'1.0.0',scope,domain:'operations',
  title:'凭证核对',description:'核对模板及计划',identity:{namespace:'example.teams',name:'voucher-workflow'},entrypoints:['workflow-task'],
  resources:workflowResources.map(({definition:_,...row})=>row),
  relations:workflowResources.filter(row=>['work-template','plan'].includes(row.kind)).map(row=>({kind:'role-work',from:'workflow-role',to:row.id}))}
 const workflowContent=(await e.market.import({ownerId:owner,kind:'human'},{requestId:randomUUID(),kind:'industry-template',
  source:{kind:'upload',name:workflowManifest.title},manifestPath:'teloa.json',references:[],files:[
   {path:'teloa.json',bytes:encoder.encode(JSON.stringify(workflowManifest))},
   ...workflowResources.map(row=>({path:row.source.path,bytes:encoder.encode(typeof row.definition==='string'?row.definition:JSON.stringify(row.definition))})),
  ]})).content
 const activeConfiguration=(await configured.configuration.current(configured.actor,{scope}))!
 const workflowLoad=await e.loads.createForConfiguration(owner,{requestId:randomUUID(),contentId:workflowContent.id,contentHash:workflowContent.hash,
  target:{kind:'existing',spaceId:published.successor.space.id,expectedVersion:published.successor.space.version}},
  {scope,version:activeConfiguration.version,hash:activeConfiguration.hash})
 const workflowEditor=await chat('调整当前业务的凭证核对方法与日程，两项一起应用')
 const workflowDirectory=await workflowEditor.invoke('versions',{mode:'connector-candidates',loadId:workflowLoad.id})
 const workflowChanges=(workflowDirectory.items as import('@teloa/contract').IndustryConnectorCandidates['items']).flatMap(({localId,workflowTemplate})=>{
  if(!workflowTemplate)return []
  const {definition}=workflowTemplate
  const next=definition.format==='teloa.plan/v1'?{...definition,trigger:{...definition.trigger,time:'10:30'}}:{...definition,description:'核对原件与凭证金额'}
  return [{localId,entryId:null,workflowEdit:{...workflowTemplate,definition:next}}]
 })
 assert.equal(workflowChanges.length,2)
 const workflowSelection={loadId:workflowLoad.id,expectedMappingHash:workflowLoad.mappingHash,changes:workflowChanges}
 const workflowCount=await count(owner)
 const workflowView={...nextView,version:'1.2.0',title:'待核对凭证金额'}
 const workflowDraft=await workflowEditor.invoke('save',{title:'同时调整凭证任务和计划',expectedRevision:0,changesJson:JSON.stringify({
  connectorAdoption:workflowSelection,patch:{upsertDefinitions:[{kind:'view',definition:workflowView}]},
 })})
 const workflowArgs={draftId:workflowDraft.draftId,expectedRevision:workflowDraft.revision}
 const workflowPreview=await workflowEditor.invoke('preview',workflowArgs)
 assert.deepEqual(workflowPreview.connectorChanges,await loadPage.previewConnectorAdoption(workflowSelection))
 assert.equal(await count(owner),workflowCount)
 const workflowCommand={...workflowArgs,previewDigest:workflowPreview.previewDigest}
 const appliedWorkflow=await workflowEditor.invoke('apply',workflowCommand)
 assert.deepEqual(await workflowEditor.invoke('apply',workflowCommand),appliedWorkflow)
 assert.ok(appliedWorkflow.configuration)
 const effective=await loadPage.get(appliedWorkflow.connectorAdoption.successorLoadId)
 const plan=new IndustryPlanSource(e.market,e.loads,new IndustryWorkSource(e.market,e.loads))
 const fixed=await plan.read(owner,effective.id,effective.items.find(row=>row.localId==='workflow-plan')!.instanceId)
 assert.equal(fixed.trigger.time,'10:30');assert.equal(fixed.work.method,'核对原件与凭证金额')
 assert.equal(await count(owner),workflowCount+2)
 assert.equal((await current()).revision?.change.conversation?.sessionId,workflowEditor.agent.session.id)
 assert.deepEqual(await otherTeam(),originalOther)

 const author=await chat('新增凭证复查员工模板、任务模板和自动化，核对后一起应用')
 const localTask={format:'teloa.work-template/v1' as const,id:'local-recheck',version:'1.0.0',title:'凭证复查',domain:scope,description:'复查签名与原件',requirements:['凭证'],output:'复查说明',skills:[]}
 const localPlan={format:'teloa.plan/v1' as const,version:'1.0.0',title:'每周复查凭证',workTemplate:localTask.id,dataScope:'已授权凭证',trigger:{kind:'schedule' as const,cadence:'weekly' as const,weekday:2,time:'11:00',timezone:'Asia/Shanghai' as const}}
 const additions=[
  {localId:'local-reviewer',entryId:null,create:{definition:{...employeeTemplate.definition,name:'凭证复查员'}}},
  {localId:localTask.id,entryId:null,create:{definition:localTask}},
  {localId:'local-recheck-plan',entryId:null,create:{definition:localPlan,links:[{kind:'role-work',from:'local-reviewer',to:'local-recheck-plan'}]}},
 ]
 const createSelection={loadId:effective.id,expectedMappingHash:effective.mappingHash,changes:additions},countBefore=await count(owner)
 const save=await author.invoke('save',{title:'新增凭证复查资源',expectedRevision:0,changesJson:JSON.stringify({connectorAdoption:createSelection})})
 const createArgs={draftId:save.draftId,expectedRevision:save.revision},createPreview=await author.invoke('preview',createArgs)
 assert.deepEqual(createPreview.connectorChanges,await loadPage.previewConnectorAdoption(createSelection))
 assert.ok(createPreview.connectorChanges.items.every((item:{beforeVersion:unknown})=>item.beforeVersion===null))
 assert.equal(await count(owner),countBefore)
 employee=true
 try{assert.equal((await author.call('apply',{...createArgs,previewDigest:createPreview.previewDigest})).isError,true)}finally{employee=false}
 assert.equal(await count(owner),countBefore)
 const createCommand={...createArgs,previewDigest:createPreview.previewDigest},created=await author.invoke('apply',createCommand)
 assert.deepEqual(await author.invoke('apply',createCommand),created)
 const createdLoad=await loadPage.get(created.connectorAdoption.successorLoadId),local=createdLoad.items.find(item=>item.localId==='local-recheck-plan')!
 assert.equal(createdLoad.contentId,workflowContent.id);assert.equal(createdLoad.contentHash,workflowContent.hash);assert.equal(local.required,false)
 const scheduled=await plan.read(owner,createdLoad.id,local.instanceId)
 assert.equal(scheduled.trigger.time,'11:00');assert.equal(scheduled.work.method,localTask.description)
 const createdRevision=(await current()).revision!
 assert.equal(createdRevision.change.conversation?.sessionId,author.agent.session.id)
 assert.ok(createdRevision.snapshot.packages.some(pack=>pack.loadId===createdLoad.id&&pack.items.some(item=>item.localId===localTask.id)))

 const removeSelection={loadId:createdLoad.id,expectedMappingHash:createdLoad.mappingHash,changes:[{localId:localTask.id,entryId:null,remove:true as const}]}
 await assert.rejects(loadPage.previewConnectorAdoption(removeSelection),{code:'teloa/conflict'})
 const remover=await chat('解除凭证复查任务、复查自动化、凭证核对计划和参考说明的当前采用并应用，保留历史')
 removeSelection.changes.push({localId:local.localId,entryId:null,remove:true},{localId:'reference-notes',entryId:null,remove:true},
  {localId:'workflow-plan',entryId:null,remove:true})
 assert.equal((await loadPage.connectorCandidates(createdLoad.id)).items.find(item=>item.localId==='reference-notes')?.canRemove,true)
 const removal=await remover.invoke('save',{title:'解除复查模板采用',expectedRevision:0,changesJson:JSON.stringify({connectorAdoption:removeSelection})})
 const removeArgs={draftId:removal.draftId,expectedRevision:removal.revision},removePreview=await remover.invoke('preview',removeArgs)
 assert.deepEqual(removePreview.connectorChanges,await loadPage.previewConnectorAdoption(removeSelection))
 assert.ok(removePreview.connectorChanges.items.every((item:{version:unknown})=>item.version===null))
 const removed=await remover.invoke('apply',{...removeArgs,previewDigest:removePreview.previewDigest})
 const afterRemoval=await loadPage.get(removed.connectorAdoption.successorLoadId)
 assert.ok(afterRemoval.items.every(item=>item.localId!==localTask.id&&item.localId!==local.localId))
 assert.equal(afterRemoval.items.find(item=>item.localId==='reference-notes')?.status,'skipped')
 assert.ok(afterRemoval.items.some(item=>item.localId==='local-reviewer'))
 assert.deepEqual((await loadPage.get(createdLoad.id)).items.filter(item=>item.localId.startsWith('local-')),createdLoad.items.filter(item=>item.localId.startsWith('local-')))
 assert.equal(await count(owner),countBefore+3)
 assert.equal((await current()).revision?.change.conversation?.sessionId,remover.agent.session.id)
 assert.deepEqual(await otherTeam(),originalOther)
 const reactivate={loadId:afterRemoval.id,expectedMappingHash:afterRemoval.mappingHash,changes:[{localId:'reference-notes',entryId:null},{localId:'workflow-plan',entryId:null}]}
 const restoreCandidates=await loadPage.connectorCandidates(afterRemoval.id)
 for(const {localId} of reactivate.changes)assert.ok(restoreCandidates.items.find(item=>item.localId===localId)?.versions.some(row=>row.entryId===null))
 const reactivation=await loadPage.previewConnectorAdoption(reactivate)
 const {successor}=await loadPage.upgrade({requestId:randomUUID(),loadId:reactivate.loadId,expectedMappingHash:reactivate.expectedMappingHash,
  candidateContentId:afterRemoval.contentId,choices:industryConnectorAdoptionChoices(reactivate.changes),connectorAdoption:{changes:reactivate.changes,previewHash:reactivation.previewHash}})
 const originalPlan=successor.items.find(item=>item.localId==='workflow-plan')!
 assert.equal(originalPlan.version,'1.0.0');assert.equal((await plan.read(owner,successor.id,originalPlan.instanceId)).trigger.time,'09:00')
 assert.equal(successor.items.find(item=>item.localId==='reference-notes')?.status,'pending-adapter')
 assert.equal(await count(owner),countBefore+3)
})

test('整包加载使用实际业务范围和事务提交授权，迟到撤权后同请求可安全重试',async t=>{
 const {owner,market,loads,configured}=await fixture(t,false,true),scope='AppSec'
 const role={id:'reviewer',kind:'role',identity:{namespace:'example.appsec',name:'reviewer'},title:'应用安全复核员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}}
 const manifest={format:'teloa.business-package/v5',id:'appsec-review',identity:{namespace:'example.teams',name:'appsec-review'},title:'应用安全复核',version:'1.0.0',domain:'security',scope,
  description:'复核应用安全',resources:[role],relations:[],entrypoints:[]}
 const file=(path:string,value:unknown)=>({path,bytes:encoder.encode(JSON.stringify(value))})
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:manifest.title},manifestPath:'teloa.json',
  files:[file('teloa.json',manifest),file('role.json',{format:'teloa.role/v1',name:role.title,kind:'employee',duty:'复核安全',dataScope:'业务资料',executionScope:'只读复核',runtimeConfig:{agentPresetId:'security-analyst'}})],references:[]})
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner),requestId=randomUUID()
 const command={requestId,contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}}
 const handle=createIndustryLoadsHandler(owner,async()=>loads)
 const management={sessionId:'managed-appsec',scope,fingerprint:'fixed-selection',assertCurrent:async()=>{}}
 const wrongScope={...management,scope:configured!.scope}
 await assert.rejects(handle('industry-loads/create',command,undefined,wrongScope),{code:'teloa/forbidden'})
 const requestCount=()=>count(owner,'teloa_industry_load_requests')
 const original=await requestCount(),originalLoads=await count(owner,'teloa_industry_loads')
 let late=false
 await assert.rejects(handle('industry-loads/create',command,undefined,{...management,assertCurrent:async raw=>{
  if(!raw)return
  const db=raw as Pick<Pool,'query'>
  if(!(await db.query('select 1 from teloa_industry_load_requests where owner_id=$1 and request_id=$2',[owner,requestId])).rowCount)return
  late=true
  throw new WorkError('teloa/version-conflict','业务授权已变化。')
 }}),{code:'teloa/version-conflict'})
 assert.equal(late,true)
 assert.equal(await requestCount(),original)
 assert.equal(await count(owner,'teloa_industry_loads'),originalLoads)
 assert.equal((await new BusinessSpaceService(pool,identity).ensurePersonal(owner)).version,space.version)
 const adopted=await handle('industry-loads/create',command,undefined,management) as Awaited<ReturnType<typeof loads.create>>
 assert.equal(adopted.scope,scope)
 assert.deepEqual(await handle('industry-loads/create',command,undefined,management),adopted)
 await assert.rejects(handle('industry-loads/create',command,undefined,wrongScope),{code:'teloa/forbidden'})
 await assert.rejects(handle('industry-loads/get',{loadId:adopted.id},undefined,wrongScope),{code:'teloa/forbidden'})
 assert.deepEqual((await loads.list(owner,{},scope)).items.map(item=>item.scope),[scope,scope])
})

test('业务对话批量切换应用和知识，整包升级后从团队历史往返恢复实际组合',{timeout:60_000},async t=>{
 const e=await fixture(t),{ctx,owner,market,loads}=e,scope='release-operations'
 const actor={ownerId:owner,scopeIds:[scope],kind:'human' as const}
 const sources=new IndustryReferenceCatalog(pool,market,loads),resources=new ResourceService(pool,sources,identity)
 const knowledge=new IndustryKnowledgeService(pool,identity,loads,sources,resources)
 const library=new MarketLibraryService(pool,market,identity),roles=new RoleService(pool,identity)
 const spaces=new BusinessSpaceService(pool,identity)
 const file=(path:string,body:string)=>({path,bytes:encoder.encode(body)})
 const publish=async(version:string)=>{
  const app={...applicationDefinition(),version,companionSkills:[]}
  const manifest={format:'teloa.business-package/v5',id:'release-team',identity:{namespace:'example.teams',name:'release-team'},
   title:'上线运营',version,scope,domain:scope,description:'应用和知识的固定采用测试',
   resources:[
    {id:'logs',kind:'application',identity:app.identity,title:app.title,version,required:true,source:{kind:'local',path:'app.json'}},
    {id:'guide',kind:'knowledge',identity:{namespace:'example.docs',name:'release-guide'},title:'上线指南',version,required:true,source:{kind:'local',path:'guide.md'}},
    {id:'analyst',kind:'role',identity:{namespace:'example.roles',name:'release-analyst'},title:'上线分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},
   ],relations:[{kind:'role-connection',from:'analyst',to:'logs'},{kind:'role-knowledge',from:'analyst',to:'guide'}],entrypoints:[]}
  return (await market.import(actor,{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:manifest.title},manifestPath:'teloa.json',
   files:[file('teloa.json',JSON.stringify(manifest)),file('app.json',JSON.stringify(app)),file('guide.md','# 上线指南 '+version),
    file('role.json',JSON.stringify({format:'teloa.role/v1',kind:'employee',name:'上线分析员',duty:'检查日志',dataScope:'上线资料',executionScope:'运行已授权的搜索',runtimeConfig:{agentPresetId:'security-analyst'}}))],
   references:[]})).content
 }
 const pack=async(version:string)=>{
  const content=await publish(version)
  const installed=await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['logs','guide']})
  const space=await spaces.ensurePersonal(owner)
  const load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,
   target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
  const guide=await knowledge.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(item=>item.localId==='guide')!.instanceId})
  assert.ok(guide.resource)
  return {load,appEntry:installed.resources.find(item=>item.localId==='logs')!.entry,guide:guide.resource}
 }
 const old=await pack('1.0.0'),next=await pack('2.0.0')
 const employee=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),knowledge,roles)
 const {role}=await employee.instantiate(owner,{requestId:randomUUID(),loadId:old.load.id,itemInstanceId:old.load.items.find(item=>item.kind==='role')!.instanceId})
 assert.ok(role)
 const calls:string[]=[],server=createServer(async(req,res)=>{
  for await(const _ of req){}
  calls.push(req.headers.authorization??'')
  res.setHeader('content-type','application/json')
  res.end('{"ok":true}')
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
 const transport=createApplicationHttpTransport(),baseUrl='http://127.0.0.1:'+(server.address() as {port:number}).port
 t.after(async()=>{transport.dispose();server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 const app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity)
 const subject={kind:'employee' as const,id:role.id}
 const grants=[]
 for(const {appEntry} of [old,next]){
  const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:appEntry.id,
   name:'日志 '+appEntry.version,environment:'测试',baseUrl,network:'private',state:'active'})
  const credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,
   name:'测试账号',upstreamSubject:'analyst',action:'replace',accountConfirmed:true,material:{token:'test-key-'+appEntry.version}})
  await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:connection.id,credentialId:credential.id,state:'active'})
  grants.push({application:'example.apps/logs',connectionId:connection.id,operation:'search',parameterLimits:'{}',confirmation:'never' as const})
 }
 const grantsService=new RoleToolGrantService(pool,identity.now,(db,self,employee,rules)=>validateApplicationGrants(db,self,{kind:'employee',id:employee.id},rules))
 const paused=(await roles.get(owner,role.id))!
 await grantsService.change(owner,{roleId:role.id,expectedRoleVersion:paused.version,action:'save',rules:[applicationGrantRule(grants)]})
 const configured=(await roles.get(owner,role.id))!
 await new RoleLifecycleService(pool,identity,undefined,undefined,undefined,undefined,{
  verify:async(db,_owner,_role,ids)=>{for(const id of ids)await resources.readFixedInTransaction(db,actor,id)},
 }).change(owner,{roleId:role.id,expectedVersion:configured.version,action:'resume',reason:'就绪测试'})
 const prepare=async()=>{
  const current=(await roles.get(owner,role.id))!,sessionId=randomUUID(),conversationId=randomUUID()
  const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'核对上线',goal:'查询日志',scope},
   assignee:{roleId:current.id,expectedVersion:current.version}})
  const inspect=async()=>({id:conversationId,ownerId:owner,sessionId,status:'ready'})
  await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,
   expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{
   validate:(rules,_knowledge,context)=>validateApplicationGrants(context.db,owner,subject,rules),recheck:async()=>{},
  }})
  const run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:current.id,
   expectedRoleVersion:current.version,sessionId,expectedLinkVersion:1},undefined,
  (target,employee,db)=>resources.executionKnowledgeInTransaction(db,{...actor,kind:'agent'},[scope],employee.knowledge,undefined,target.fixedKnowledgeRead),
  undefined,async(_sessionId,preset)=>preset??'default-agent')
  await runs.claim(owner,{runId:run.id})
  const execute=()=>executeApplicationCall({owner,service:async()=>app,caller:async(_exec,args)=>{
   const policy=await runs.toolPolicy(owner,{sessionId})
   if(!policy?.allowedTools.includes(applicationCallToolName)||!applicationCallAllowed(policy.argumentRules,args))throw Error('not allowed')
   return {id:run.id,roleId:current.id,sessionId}
  }},{name:applicationCallToolName,callId:randomUUID(),arguments:{application:'example.apps/logs',operation:'search',parameters:'{"query":"release"}'},
   signal:AbortSignal.timeout(5000)} as Parameters<typeof executeApplicationCall>[1],transport)
  return {run,execute}
 }
 const before=await prepare()
 assert.equal(before.run.knowledge[0]?.text,'# 上线指南 1.0.0')
 await before.execute()
 assert.equal(calls.at(-1),'Bearer test-key-1.0.0')

 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId('resource-versions-'+randomUUID()),agentOptions:{provider:'test',model:'test'}})
 const context=new ConversationWorkService(pool,identity.now,async(_owner,sessionId)=>({ownerId:owner,sessionId,status:'ready',submitted:false}))
 await context.setContext(owner,{requestId:randomUUID(),sessionId:agent.session.id,scopeId:scope,roleId:null,expectedVersion:0})
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async(_owner,sessionId)=>({sessionId,scope,title:sessionId,submitted:false,running:false,kind:'ordinary'})})
 t.after(()=>runtime.dispose())
 let authorized=true,employeeConversation=false,revokeOnReceipt=false,skillRefreshes=0,turn=0
 const append=(text:string)=>{
  const message=createUserMessage({source:{kind:'user'},content:[{type:'text',text}]})
  agent.session.append('turn/start',{turn:++turn})
  agent.session.append('user/message',message,{surfaceOp:'append'})
  return message.id
 }
 const labels=(scopes:BusinessScopeService,lock=false)=>authorized?scopes.authorizationLabels(owner,lock):Promise.resolve([])
 const auth=businessManagementFixture(owner,{context:sessionId=>context.context(owner,{sessionId}),isRoleConversation:async()=>employeeConversation,
  scopes:()=>labels(new BusinessScopeService(pool))})
 auth.inTransaction=async db=>({...auth,context:sessionId=>context.contextInTransaction(db as Parameters<typeof context.contextInTransaction>[0],owner,{sessionId}),
  scopes:()=>labels(new BusinessScopeService(db as Parameters<typeof context.contextInTransaction>[0]),true)})
 const authorization={...auth,projectContext:(sessionId:string,scope:string,db?:unknown)=>runtime.configurationContext(owner,sessionId,scope,db as Parameters<typeof runtime.configurationContext>[3])}
 const store=new BusinessConfigurationStore(pool),drafts=new BusinessConfigurationDraftService(pool,identity)
 const definitions=new BusinessDefinitionSourceReader(market,loads,{activeSourceIds:async()=>new Set()},undefined,store)
 const configuration=new BusinessConfigurationService(pool,identity,{drafts,store,definitions,runtime:new BusinessRuntimeService(pool,identity),spaces})
 const applications=new ApplicationAdoptionService(pool,market,identity),knowledgeAdoptions=new KnowledgeAdoptionService(pool,resources,identity)
 const writeKnowledgeReceipt=knowledgeAdoptions.commitInTransaction.bind(knowledgeAdoptions)
 knowledgeAdoptions.commitInTransaction=async(...args)=>{
  const receipt=await writeKnowledgeReceipt(...args)
  if(revokeOnReceipt)authorized=false
  return receipt
 }
 t.after(registerBusinessResourceDraftTools(ctx,{authorization,admitText:groupMessageSecretGate(()=>['test-key-1.0.0','test-key-2.0.0']),
  service:async()=>new BusinessResourceDraftService(pool,identity,{
   store,configuration,definitions,edits:e.edits,adoptions:e.adoptions,applications,knowledge:knowledgeAdoptions,library,loads,
   syncSkillAvailability:async operation=>{skillRefreshes++;return operation()},
  }),
 }))
 t.after(registerPlatformConfigurationGuard(ctx,{...auth,employeeSelected:async()=>false}))
 t.after(registerResourceManagementProjection(ctx,authorization,businessResourceDraftToolNames))
 const call=(name:string,args:Record<string,unknown>)=>ctx.tools.execute({agent,name:'teloa_business_resources_'+name,arguments:args,callId:ToolCallId(randomUUID()),signal:AbortSignal.timeout(15_000)})
 const invoke=async(name:string,args:Record<string,unknown>)=>{
  const result=await call(name,args)
  assert.equal(result.isError,false,JSON.stringify(result))
  return JSON.parse((result.content[0] as {text:string}).text)
 }
 const history=new TeamConfigurationRevisionService(pool),current=()=>history.current(actor,{scope})
 const start=await current(),other=await history.current({ownerId:owner,scopeIds:['AppSec']},{scope:'AppSec'}),access=await app.list(owner,{})
 const seal={assertCurrent:()=>{}},journal={read:()=>null,write:()=>{},clear:()=>{}}
 const applicationHandler=createApplicationAdoptionHandler(owner,async()=>[scope],async()=>applications)
 const knowledgeHandler=createKnowledgeAdoptionHandler(owner,async()=>[scope],async()=>knowledgeAdoptions)
 const pageApp=createApplicationAdoptionApi((endpoint,payload)=>applicationHandler(endpoint,payload,seal),owner,journal)
 const pageKnowledge=createKnowledgeAdoptionApi((endpoint,payload)=>knowledgeHandler(endpoint,payload,seal),owner,journal)
 const loadId=old.load.id
 append('先核对上线运营的应用和知识版本，保存更新草稿')
 assert.deepEqual((await invoke('versions',{mode:'packages'})).items.map((item:{loadId:string})=>item.loadId).sort(),[loadId,next.load.id].sort())
 const appItem=(await invoke('versions',{mode:'applications',loadId})).items[0]
 const candidates=await invoke('versions',{mode:'application-candidates',loadId,itemInstanceId:appItem.itemInstanceId})
 const knowledgeDirectory=await invoke('versions',{mode:'knowledge',loadId})
 assert.ok(candidates.items.some((row:{libraryEntryId:string})=>row.libraryEntryId===next.appEntry.id))
 assert.ok(knowledgeDirectory.targets[0].resourceIds.includes(next.guide.id))
 assert.equal((await call('versions',{mode:'applications',loadId:e.usages[1]!.loadId})).isError,true)
 const applicationAdoption={kind:'select',changes:[{loadId,itemInstanceId:appItem.itemInstanceId,libraryEntryId:next.appEntry.id}]}
 const knowledgeAdoption={kind:'select',changes:[{loadId,itemInstanceId:knowledgeDirectory.items[0].itemInstanceId,targetResourceId:next.guide.id}]}
 const saved=await invoke('save',{title:'新版日志与指南',expectedRevision:0,changesJson:JSON.stringify({applicationAdoption,knowledgeAdoption})})
 const target={draftId:saved.draftId,expectedRevision:saved.revision}
 const preview=await invoke('preview',target)
 assert.equal(preview.configuration,null)
 assert.equal(preview.applicationChanges[0].target.version,'2.0.0')
 assert.equal(preview.applicationChanges[0].employees[0].ready,true)
 assert.equal(preview.knowledgeChanges[0].employees[0].action,'follow')
 assert.deepEqual(await current(),start)
 const instructionId=append('将新版日志应用和指南在上线运营一起生效')
 assert.equal((await call('apply',{...target,previewDigest:preview.previewDigest})).isError,true,'上一轮预览不可提交')
 const command={...target,previewDigest:(await invoke('preview',target)).previewDigest}
 employeeConversation=true
 try{
  assert.equal((await call('apply',command)).isError,true)
  assert.ok((await ctx.systemPrompt.assemble({agent,scope:agent})).tools.every(tool=>!tool.name.startsWith('teloa_business_resources_')))
 }finally{employeeConversation=false}
 await pool.query(`create function test_linked_knowledge_receipt_failure() returns trigger language plpgsql as $$
  begin raise exception '知识采用回执故障'; end $$;
  create trigger test_linked_knowledge_receipt_failure before insert on teloa_knowledge_adoption_requests
  for each row execute function test_linked_knowledge_receipt_failure()`)
 try{assert.equal((await call('apply',command)).isError,true)}
 finally{await pool.query('drop trigger test_linked_knowledge_receipt_failure on teloa_knowledge_adoption_requests; drop function test_linked_knowledge_receipt_failure()')}
 assert.deepEqual(await current(),start)
 assert.equal((await pageApp.history(loadId)).items.length,0)
 assert.equal((await pageKnowledge.history(loadId)).length,0)
 const [receipt,replay]=await Promise.all([invoke('apply',command),invoke('apply',command)])
 assert.deepEqual(replay,receipt)
 assert.equal(receipt.appliedBy.instructionId,instructionId)
 assert.equal(receipt.appliedBy.sessionId,agent.session.id)
 assert.equal(receipt.teamVersion,start.revision!.version+1)
 const configuredRevision=(await current()).revision!
 assert.deepEqual((await pageApp.history(loadId)).items,[receipt.applicationAdoption])
 assert.deepEqual(await pageKnowledge.history(loadId),[receipt.knowledgeAdoption])
 const updated=await prepare()
 assert.equal(updated.run.knowledge[0]?.text,'# 上线指南 2.0.0')
 await updated.execute()
 assert.equal(calls.at(-1),'Bearer test-key-2.0.0')
 await before.execute()
 assert.equal(calls.at(-1),'Bearer test-key-1.0.0')

 append('恢复刚刚这批应用和知识的采用')
 const appBatch=(await invoke('versions',{mode:'application-history',loadId})).items[0]
 const knowledgeBatch=(await invoke('versions',{mode:'knowledge-history',loadId})).items[0]
 const restored=await invoke('save',{title:'恢复日志和知识版本',expectedRevision:0,changesJson:JSON.stringify({
  applicationAdoption:{kind:'restore',requestId:appBatch.requestId},knowledgeAdoption:{kind:'restore',requestId:knowledgeBatch.requestId},
 })})
 const restoreTarget={draftId:restored.draftId,expectedRevision:restored.revision}
 const restore={...restoreTarget,previewDigest:(await invoke('preview',restoreTarget)).previewDigest}
 revokeOnReceipt=true
 try{
  assert.equal((await call('apply',restore)).isError,true)
  assert.equal(authorized,false)
 }finally{authorized=true;revokeOnReceipt=false}
 assert.equal((await current()).revision?.version,receipt.teamVersion)
 assert.equal((await pageApp.history(loadId)).items.length,1)
 assert.equal((await pageKnowledge.history(loadId)).length,1)
 await invoke('apply',restore)
 const after=await prepare()
 assert.equal(after.run.knowledge[0]?.text,'# 上线指南 1.0.0')
 await after.execute()
 assert.equal(calls.at(-1),'Bearer test-key-1.0.0')
 await updated.execute()
 assert.equal(calls.at(-1),'Bearer test-key-2.0.0')
 assert.deepEqual((await current()).revision!.snapshot,start.revision!.snapshot)
 assert.deepEqual(await history.current({ownerId:owner,scopeIds:['AppSec']},{scope:'AppSec'}),other)
 assert.deepEqual(await app.list(owner,{}),access)
 assert.equal(skillRefreshes,0)

 const employeeKnowledge=new EmployeeKnowledgeService(pool,new MarkdownKnowledgeService(pool,e.root,'default',identity),resources,identity)
 const restores=new TeamConfigurationRestoreService(pool,identity,roles,new RoleLifecycleService(pool,identity),{authorize:async()=>seal},
  undefined,undefined,new TeamKnowledgeConfigurationRestore(employeeKnowledge,identity),knowledgeAdoptions,undefined,applications,
  new TeamPackageRestorationPlanner(loads,market,undefined,knowledgeAdoptions,definitions))
 const restoreHandler=createTeamConfigurationRestoreHandler(owner,async()=>[scope],async()=>restores)
 let restoreJournal:string|null=null
 const historyPage=createTeamConfigurationRestoreApi((endpoint,input)=>restoreHandler(endpoint,input,seal),owner,{
  read:()=>restoreJournal,write:value=>{restoreJournal=value},clear:()=>{restoreJournal=null},
 })
 const restoreRevision=async(version:number)=>{
  const preview=await historyPage.preview(scope,version)
  assert.deepEqual(preview.blockers,[])
  return historyPage.confirm(preview)
 }
 await restoreRevision(configuredRevision.version)
 const candidate=await publish('3.0.0'),upgradeTarget={loadId,candidateContentId:candidate.id,expectedMappingHash:old.load.mappingHash}
 const loadHandler=createIndustryLoadsHandler(owner,async()=>loads,undefined,true),loadPage=createIndustryLoadApi(loadHandler)
 const commandUpgrade={...upgradeTarget,requestId:randomUUID(),comparisonDigest:(await loadPage.previewUpgrade(upgradeTarget)).digest,
  choices:{resources:{logs:'keep' as const,guide:'keep' as const},roles:{},relations:'keep' as const,entrypoints:'keep' as const,positioning:'candidate' as const}}
 let applicationDigest:string|undefined
 await assert.rejects(loadHandler('industry-loads/upgrade',commandUpgrade),error=>{
  assert.ok(error instanceof WorkError);assert.equal(error.details?.reason,'industry-application-adoption-review')
  applicationDigest=readIndustryApplicationUpgradePreview(error.details?.applicationAdoptions).digest;return true
 })
 const upgraded=await loadPage.upgrade({...commandUpgrade,requestId:randomUUID(),applicationAdoptionDigest:applicationDigest!})
 const peer=await loads.get(owner,{loadId:next.load.id})
 const peerKnowledge=await knowledge.get(owner,{instanceId:(await knowledge.list(owner,{})).items.find(item=>item.loadId===peer.id)!.id})
 const runs=[]
 for(const [version,release,guide] of [[start.revision!.version,'1.0.0',old.guide],[configuredRevision.version,'2.0.0',next.guide]] as const){
  const restored=await restoreRevision(version)
  assert.equal(restored.target.version,version)
  assert.ok(restored.packageLayout?.plan.applicationVersions?.after.length)
  assert.ok(restored.packageLayout?.plan.knowledgeVersions?.after.length)
  const restoredLoad=restored.result.snapshot.packages.find(pack=>pack.contentId===old.load.contentId)!
  assert.notEqual(restoredLoad.loadId,upgraded.successor.id)
  assert.equal((await applications.directory(actor,{loadId:restoredLoad.loadId})).items[0]!.current.definition.version,release)
  assert.equal((await knowledgeAdoptions.directory(actor,{loadId:restoredLoad.loadId})).items[0]!.current.id,guide.id)
  const retained=await loads.get(owner,{loadId:peer.id})
  assert.deepEqual(retained,{...peer,space:{...peer.space,version:retained.space.version}})
  assert.deepEqual(await knowledge.get(owner,{instanceId:peerKnowledge.id}),peerKnowledge)
  assert.deepEqual(await history.current({ownerId:owner,scopeIds:['AppSec']},{scope:'AppSec'}),other)
  const run=await prepare()
  assert.equal(run.run.knowledge[0]?.text,'# 上线指南 '+release)
  await run.execute()
  assert.equal(calls.at(-1),'Bearer test-key-'+release)
  runs.push(run)
 }
 assert.deepEqual(await app.list(owner,{}),access)
 const active=(await roles.get(owner,role.id))!
 await grantsService.change(owner,{roleId:role.id,expectedRoleVersion:active.version,action:'revoke',rules:[]})
 for(const run of [before,updated,after,...runs])await assert.rejects(run.execute)
})
