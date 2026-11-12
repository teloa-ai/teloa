import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm,writeFile,realpath} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from '../../backend/tests/postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {Context} from '@deepseek-ai/cordis'
import {AgentRegistry,type Agent} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {LlmRuntime,ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {SessionId,SessionStore} from '@deepseek-ai/dsh-session'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {encodeEmployeeMention,WorkError} from '@teloa/contract'
import {SkillRegistry} from '@deepseek-ai/dsh-skill'
import {MarketContentStore,MarketLibraryService,listMarketLibraryAdoptions,initializeTeloaDatabase,IndustryLoadService,createIndustryLoadSource,BusinessSpaceService,IndustryRoleSource,IndustryRoleService,RoleService,SkillInstallationService,SkillInstallSource,SkillAdoptionService,SkillAvailabilityService,SkillProgramPermissionService,readInstalledSkillInstallation,readRoleIndustrySkillSelection} from '@teloa/backend'
import {createEmployeeConversationSkillSource} from '../src/employee-conversation-skill-source.ts'
import {registerEmployeeConversationSkills} from '../src/employee-conversation-skills.ts'
import {registerEmployeeMentionContext,type EmployeeMentionSelection} from '../src/employee-mention-context.ts'
import {resolveConversationEmployeeMention} from '../../backend/src/work/conversation-work-employee-mention.ts'
import {readRoleConversationIdentity,type RoleContextPorts} from '../src/role-conversation-context.ts'
import {ManagedSkillFiles} from '../src/managed-skill-files.ts'
import {inspectNativeSkillDirectory} from '../src/managed-skills-native.ts'
import {observeTeamSkillAdoption,verifySkillAdoptionTarget} from '../src/skill-adoptions.ts'
import {installNativeWorkingDirectory} from './fixtures/native-working-directory.ts'
import {LoopWorkAdapter,loopText} from './fixtures/native-loop-work-admission.ts'
import {createMarketLibraryHandler} from '../src/market-library.ts'
import {createSkillInstallationsHandler} from '../src/skill-installations.ts'
import {createIndustryLoadsHandler} from '../src/industry-loads.ts'
import {createIndustryPrepareHandler,type IndustryReadiness} from '../src/industry-prepare.ts'
import {createMarketLibraryApi} from '../../client/ui-workbench/src/client/market-library-api.ts'
import {createSkillInstallApi} from '../../client/ui-workbench/src/client/skill-install-api.ts'

let container:StartedPostgreSqlContainer,pool:Pool
before(async()=>{
 useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeTeloaDatabase(pool)
},{timeout:180000})
after(async()=>{await pool?.end();await container?.stop()})
const ids={id:randomUUID,now:()=>new Date().toISOString()},bytes=(text:string)=>new TextEncoder().encode(text)
async function fixture(t:TestContext,optionalSkill=false){
 const owner=randomUUID(),root=await realpath(await mkdtemp(join(tmpdir(),'teloa-chat-skill-source-'))),ctx=new Context()
 t.after(async()=>{await ctx.fiber.dispose();await rm(root,{recursive:true,force:true})})
 await ctx.plugin(SkillRegistry);await installNativeWorkingDirectory(ctx,root)
 ctx.skills.register({name:'research-brief',description:'全局影子',content:'GLOBAL_WRONG',source:'runtime'})
 const files=new ManagedSkillFiles(join(root,'skills'),directory=>inspectNativeSkillDirectory(ctx,directory),()=>{}),market=new MarketContentStore(pool,ids),loads=new IndustryLoadService(pool,ids,createIndustryLoadSource(market)),roles=new RoleService(pool,ids),source=new SkillInstallSource(market,loads),installs=new SkillInstallationService(pool,ids,source,files)
 const team=async(domain:string,version:string)=>{
  const space=await new BusinessSpaceService(pool,ids).ensurePersonal(owner)
  const teamName='research-'+domain.toLowerCase()
  const manifest={format:'teloa.business-package/v5',purpose:'team',identity:{namespace:'example.teams',name:teamName},id:teamName,title:'研究团队 '+domain,version:'1.0.0',scope:domain,domain,description:'研究',resources:[
   {id:'analyst',identity:{namespace:'example.teams',name:teamName+'-analyst'},kind:'role',title:'分析岗',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},
   {id:'brief',identity:{namespace:'example.methods',name:'research-brief'},kind:'skill',title:'简报',version,required:!optionalSkill,source:{kind:'local',path:'skills/brief/SKILL.md'}},
  ],relations:[{kind:'role-skill',from:'analyst',to:'brief'}],entrypoints:[]}
  const saved=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'研究团队'},manifestPath:'teloa.json',files:[
   {path:'teloa.json',bytes:bytes(JSON.stringify(manifest))},
   {path:'role.json',bytes:bytes(JSON.stringify({format:'teloa.role/v1',name:'分析岗',kind:'employee',duty:'研究',dataScope:'本人资料',executionScope:'代拟'}))},
   {path:'skills/brief/SKILL.md',bytes:bytes('---\nname: research-brief\ndescription: 团队方法 '+version+'\n---\n\nTEAM_'+version+'\n')},
  ]})
  const load=await loads.create(owner,{requestId:randomUUID(),contentId:saved.content.id,contentHash:saved.content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}}),item=load.items.find(item=>item.kind==='skill')!,roleItem=load.items.find(item=>item.kind==='role')!
  const roleService=new IndustryRoleService(pool,ids,loads,new IndustryRoleSource(market,loads),{get:async()=>{throw Error('不读取资料')}},roles)
  const created=(await roleService.instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:roleItem.instanceId})).role!
  const {id,ownerId,state,version:roleVersion,createdAt,updatedAt,...fields}=created
  const role=await roles.edit(owner,{roleId:id,expectedVersion:roleVersion,fields:{...fields,skills:['research-brief']}})
  const input={kind:'industry' as const,loadId:load.id,itemInstanceId:item.instanceId},preview=await installs.preview(owner,{source:input})
  const {installation}=await installs.install(owner,{requestId:randomUUID(),source:input,expectedBundleHash:preview.bundleHash,...(preview.trustHash?{expectedTrustHash:preview.trustHash}:{})})
  return {load,item,role,installation}
 }
 const a=await team('SOC','1.0.0'),b=await team('AppSec','2.0.0'),links=new Map<string,{roleId:string;scopeId:string}>(),agent=(sessionId:string,target=a)=>{links.set(sessionId,{roleId:target.role.id,scopeId:target.load.scope});return {ctx,session:{id:sessionId,header:{cwd:root}}} as Agent}
 const identity:Pick<RoleContextPorts,'owner'|'conversation'|'requestedRoleId'|'links'|'role'>={owner,conversation:async sessionId=>({id:sessionId,sessionId,ownerId:owner,status:'ready'}),requestedRoleId:async sessionId=>links.get(sessionId)?.roleId??null,links:async sessionId=>{const link=links.get(sessionId);return link?[{kind:'role',objectId:link.roleId,scopeId:link.scopeId,active:true,sessionId,conversationId:sessionId}]:[]},role:roleId=>roles.get(owner,roleId)}
 let reads=0,queries=0
 const observedPool={connect:async()=>{const db=await pool.connect();return new Proxy(db,{get(target,key){const value=Reflect.get(target,key);if(key==='query')return (...args:unknown[])=>{queries++;return Reflect.apply(value,target,args)};return typeof value==='function'?value.bind(target):value}})}}
 const mentioned=new Map<string,typeof a>()
 const mappedMention=async(sessionId:string):Promise<EmployeeMentionSelection|null>=>{
  const current=mentioned.get(sessionId)
  if(!current)return null
  const {role,load}=current
  return {sessionId,role,scopeId:load.scope,reference:{roleId:role.id,roleVersion:role.version},assertCurrent:async()=>{if(mentioned.get(sessionId)!==current)throw new WorkError('teloa/version-conflict','员工选择已变化。')}}
 }
 const selectWithMention=(mention=mappedMention)=>createEmployeeConversationSkillSource({identity,mention,pool:observedPool,source:async()=>source,managed:{managedFiles:files,getInstallation:(id,db)=>db?readInstalledSkillInstallation(db,owner,id):installs.get(owner,{installationId:id}),readSource:async input=>{reads++;return source.read(owner,input)}}})
 const adoptions=new SkillAdoptionService(pool,ids,async(_db,_owner,installation)=>verifySkillAdoptionTarget(owner,installation,source,files))
 const adopt=async(target:typeof a,installationId:string)=>{const source={kind:'select' as const,changes:[{loadId:target.load.id,itemInstanceId:target.item.instanceId,targetInstallationId:installationId}]},preview=await adoptions.preview(owner,{source});return adoptions.change(owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest})}
 return {owner,root,ctx,files,market,loads,installs,a,b,agent,select:selectWithMention(),selectWithMention,identity,links,mentioned,roles,adopt,reads:()=>reads,queries:()=>queries}
}

test('市场安装的独立 Skill 首次采用到已有团队，绑定员工读取各自版本，回滚只影响目标团队',async t=>{
 const f=await fixture(t),signal=new AbortController().signal,name='audit-brief'
 f.ctx.skills.register({name,description:'同名全局方法',content:'GLOBAL_SHADOW',source:'runtime'})
 const library=new MarketLibraryService(pool,f.market,ids,listMarketLibraryAdoptions)
 const marketApi=createMarketLibraryApi(createMarketLibraryHandler(f.owner,async()=>library,async()=>f.loads))
 const skills=createSkillInstallationsHandler(f.owner,async()=>f.installs),skillApi=createSkillInstallApi(skills)
 const empty=async()=>({items:[]})
 const prepare=createIndustryPrepareHandler(f.owner,async()=>({
  loads:createIndustryLoadsHandler(f.owner,async()=>f.loads),skills,knowledge:empty,roles:empty,mcp:empty,dataSources:empty,executionTools:empty,plugins:empty,
  skillPrograms:ids=>new SkillProgramPermissionService(pool,()=>new Date().toISOString()).list(f.owner,ids),
  executor:async()=>({state:'ready'}),lifecycle:async()=>assert.fail('独立采用不启用员工'),
  observeTeamSkill:async(loadId,itemInstanceId,installationId)=>{
   const db=await pool.connect()
   try{
    const reader=new SkillInstallSource({get:(actor,input)=>f.market.getInTransaction(db,actor,input)},{get:(actor,input)=>f.loads.getInTransaction(db,actor,input)})
    return await observeTeamSkillAdoption(db,f.owner,loadId,itemInstanceId,installationId,reader,f.files)
   }finally{db.release()}
  },
 }))
 const release=async(version:string,method=name)=>{
  const {content}=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:method},
   metadata:{id:method,identity:{namespace:'example.independent',name:method},title:'方法 '+method,version,categories:[]},
   files:[{path:'SKILL.md',bytes:bytes('---\nname: '+method+'\ndescription: 独立核对方法 '+version+'\n---\n\nAUDIT_'+version+'\n')}],
  })
  const {resources}=await marketApi.install({contentId:content.id,contentHash:content.hash},[method])
  const installation=await install({kind:'atomic',contentId:content.id})
  return {entry:resources[0]!.entry,installation}
 }
 async function install(source:Parameters<typeof skillApi.preview>[0]){
  const preview=await skillApi.preview(source)
  return skillApi.install({requestId:randomUUID(),source,expectedBundleHash:preview.bundleHash,...(preview.trustHash?{expectedTrustHash:preview.trustHash}:{})})
 }
 const old=await release('1.0.0'),newer=await release('2.0.0'),extra=await release('1.0.0','triage-notes')
 const a=f.agent('market-a',f.a),b=f.agent('market-b',f.b)
 assert.ok(!(await f.select(a,signal))!.skills.some(skill=>skill.name===name))
 const adopt=async(scope:string,entries:string[],current?:string)=>{
  const preview=await marketApi.teamResourceAdoptions.preview(scope,entries)
  assert.equal(preview.items[0]!.currentVersion,current)
  return marketApi.teamResourceAdoptions.prepare(scope,entries,preview.previewHash)
 }
 const first=await adopt(f.a.load.scope,[old.entry.id,extra.entry.id])
 const other=await adopt(f.b.load.scope,[newer.entry.id])
 assert.equal(first.items.length,2)
 const list=await marketApi.list({})
 assert.ok(list.moduleAdoptions?.some(use=>use.scope===f.a.load.scope&&use.kind==='skill'&&use.source.contentId===old.entry.source.contentId))
 const bind=async(role:typeof f.a.role)=>{
  const {id,version,ownerId,state,createdAt,updatedAt,...fields}=role
  return f.roles.edit(f.owner,{roleId:id,expectedVersion:version,fields:{...fields,skills:[...fields.skills,name]}})
 }
 await bind(f.a.role)
 const unbound=(await f.select(b,signal))!
 assert.ok(!unbound.skills.some(skill=>skill.name===name))
 await assert.rejects(unbound.read(name,signal),{code:'teloa/forbidden'})
 await bind(f.b.role)
 const pending=(await f.select(a,signal))!
 await assert.rejects(pending.read(name,signal),{code:'teloa/forbidden'})
 const attach=async(receipt:typeof first,entryId:string,installationId:string)=>{
  const {loadId,itemInstanceId}=receipt.items.find(item=>item.entryId===entryId)!
  const readiness=()=>prepare('industry-loads/readiness',{loadId}) as Promise<IndustryReadiness>
  assert.equal((await readiness()).rows.find(row=>row.itemInstanceId===itemInstanceId)?.entry,'skill-link')
  assert.equal((await install({kind:'industry',loadId,itemInstanceId})).id,installationId)
  assert.equal((await readiness()).rows.find(row=>row.itemInstanceId===itemInstanceId)?.state,'ready')
 }
 await attach(first,old.entry.id,old.installation.id)
 await attach(first,extra.entry.id,extra.installation.id)
 await attach(other,newer.entry.id,newer.installation.id)
 const aBefore=(await f.select(a,signal))!,bBefore=(await f.select(b,signal))!
 assert.match((await aBefore.read(name,signal)).content,/AUDIT_1\.0\.0/)
 assert.match((await bBefore.read(name,signal)).content,/AUDIT_2\.0\.0/)
 assert.ok(!aBefore.skills.some(skill=>skill.name==='triage-notes'))
 const switched=await adopt(f.a.load.scope,[newer.entry.id],'1.0.0')
 await assert.rejects(aBefore.read(name,signal),{code:'teloa/version-conflict'})
 await attach(switched,newer.entry.id,newer.installation.id)
 assert.match((await (await f.select(a,signal))!.read(name,signal)).content,/AUDIT_2\.0\.0/)
 const restored=await adopt(f.a.load.scope,[old.entry.id],'2.0.0')
 await attach(restored,old.entry.id,old.installation.id)
 await assert.rejects(aBefore.read(name,signal),{code:'teloa/version-conflict'})
 assert.match((await (await f.select(a,signal))!.read(name,signal)).content,/AUDIT_1\.0\.0/)
 assert.match((await bBefore.read(name,signal)).content,/AUDIT_2\.0\.0/)
 assert.deepEqual((await adopt(f.a.load.scope,[old.entry.id],'1.0.0')).items,restored.items)
 assert.ok((await marketApi.list({})).moduleAdoptions?.some(use=>use.itemInstanceId===first.items.find(item=>item.entryId===extra.entry.id)!.itemInstanceId))
 assert.equal((await f.installs.list(f.owner,{})).items.filter(item=>item.native.name===name).length,2)
})

test('本人会话本轮选择员工时固定团队采用，换人后旧方法失效',async t=>{
 const f=await fixture(t),signal=new AbortController().signal,sessionId='mention'
 const agent={ctx:f.ctx,session:{id:sessionId,header:{cwd:f.root}}} as Agent
 f.mentioned.set(sessionId,f.a)
 const first=(await f.select(agent,signal))!
 assert.match((await first.read('research-brief',signal)).content,/TEAM_1.0.0/)
 f.mentioned.set(sessionId,f.b)
 await assert.rejects(first.read('research-brief',signal),{code:'teloa/version-conflict'})
 assert.match((await (await f.select(agent,signal))!.read('research-brief',signal)).content,/TEAM_2.0.0/)
})

test('两份新格式团队采用的同名 Skill 经真实父会话 @ 员工调用各自版本，改用新版后旧正文退出模型上下文',async t=>{
 const f=await fixture(t),ctx=f.ctx
 for(const plugin of [LlmRuntime,SessionStore,SessionProjectionRegistry,SystemPrompt,ToolRuntime,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const adapter=new LoopWorkAdapter(),scopes=new Map<string,string>()
 ctx.llm.registerAdapter(['scope-skill-test'],adapter)
 let current=(async(_sessionId:string):Promise<EmployeeMentionSelection|null>=>null)
 const skills=registerEmployeeConversationSkills(ctx,{select:f.selectWithMention(sessionId=>current(sessionId))})
 const bridge=registerEmployeeMentionContext(ctx,{
  applies:async sessionId=>scopes.has(sessionId),methods:skills.methods,
  resolve:(sessionId,text)=>resolveConversationEmployeeMention({owner:f.owner,role:id=>f.roles.get(f.owner,id),context:async id=>({sessionId:id,scopeId:scopes.get(id)!,eligible:scopes.has(id),fingerprint:JSON.stringify([id,scopes.get(id)])})},sessionId,text),
  material:async()=>({knowledge:'',experience:'',allowedTools:[],argumentRules:[],recordInput:async()=>{},assertCurrent:async()=>{}}),
 })
 current=bridge.current;t.after(()=>{bridge.dispose();skills.dispose()})
 const parent=async(target:typeof f.a)=>{
  const sessionId=SessionId(randomUUID());scopes.set(sessionId,target.load.scope)
  return (await ctx.agents.create({sessionId,meta:{cwd:f.root},agentOptions:{provider:'scope-skill-test',model:'test'}})).agent
 }
 const a=await parent(f.a),b=await parent(f.b)
 const send=async(agent:Agent,target:typeof f.a,version:string)=>{
  const callId=ToolCallId(randomUUID()),args=JSON.stringify({name:'research-brief'}),start=adapter.requests.length
  adapter.scripts.push([
   {type:'block-start',index:0,blockType:'tool-call'},{type:'tool-call-delta',index:0,id:callId,name:'skill',argumentsDelta:args},
   {type:'block-end',index:0,block:{type:'tool-call',id:callId,name:'skill',arguments:args}},{type:'finish',reason:{kind:'tool-calls'}},
  ],loopText)
  const text=encodeEmployeeMention({roleId:target.role.id,roleVersion:target.role.version})+' 读取当前研究方法'
  agent.followup(createUserMessage({source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text}]}));await agent.whenIdle()
  assert.equal(adapter.requests.length,start+2)
  assert.doesNotMatch(JSON.stringify(adapter.requests[start]),/TEAM_|GLOBAL_WRONG/)
  const after=JSON.stringify(adapter.requests[start+1])
  assert.ok(after.includes('TEAM_'+version),after.slice(-2000))
  assert.doesNotMatch(after,version==='1.0.0'?/TEAM_2\.0\.0|GLOBAL_WRONG/:/TEAM_1\.0\.0|GLOBAL_WRONG/)
 }
 await send(a,f.a,'1.0.0');await send(b,f.b,'2.0.0')
 await f.adopt(f.a,f.b.installation.id)
 await send(a,f.a,'2.0.0')
})

test('真实PG及原生文件：两个团队同名方法分别读取采用版本，摘要不读正文；更换采用和往返恢复使旧读取失效',async t=>{
 const f=await fixture(t),signal=new AbortController().signal,agentA=f.agent('a'),agentB=f.agent('b',f.b)
 const a=(await f.select(agentA,signal))!,b=(await f.select(agentB,signal))!
 assert.equal(f.reads(),0);assert.match(a.skills[0]!.description,/1.0.0/);assert.match(b.skills[0]!.description,/2.0.0/)
 assert.match((await a.read('research-brief',signal)).content,/TEAM_1.0.0/);assert.match((await b.read('research-brief',signal)).content,/TEAM_2.0.0/)
 await f.adopt(f.a,f.b.installation.id);await assert.rejects(a.assertCurrent(signal),{code:'teloa/version-conflict'})
 const next=(await f.select(agentA,signal))!;assert.match((await next.read('research-brief',signal)).content,/TEAM_2.0.0/)
 await f.adopt(f.a,f.a.installation.id);await assert.rejects(a.assertCurrent(signal),{code:'teloa/version-conflict'})
 assert.match((await (await f.select(agentA,signal))!.read('research-brief',signal)).content,/TEAM_1.0.0/)
 await b.assertCurrent(signal)
})

test('停用、读取文件损坏和实际岗位解绑均拒绝；团队停用版本不会回退全局同名方法',async t=>{
 const f=await fixture(t),signal=new AbortController().signal,agent=f.agent('a'),old=(await f.select(agent,signal))!
 const availability=new SkillAvailabilityService(pool,ids),preview=await availability.preview(f.owner,{installationId:f.a.installation.id})
 await availability.change(f.owner,{requestId:randomUUID(),installationId:f.a.installation.id,expectedVersion:preview.availability.version,expectedBundleHash:preview.installation.bundleHash,expectedImpactDigest:preview.impactDigest,action:'disable'})
 await assert.rejects(old.read('research-brief',signal),{code:'teloa/version-conflict'})
 const disabled=(await f.select(agent,signal))!;assert.equal(disabled.skills[0]!.invocation.modelInvocable,false)
 await assert.rejects(disabled.read('research-brief',signal),{code:'teloa/forbidden'})
 const b=f.agent('b',f.b),current=(await f.select(b,signal))!
 await writeFile(f.files.path(f.b.installation.id),'corrupt')
 await assert.rejects(current.read('research-brief',signal),{code:'teloa/storage-corrupt'})
 f.links.delete('b');await assert.rejects(current.assertCurrent(signal),{code:'teloa/version-conflict'})
})

test('无绑定普通会话与Run不接管；实际关联、请求身份、本人和团队必须一致',async t=>{
 const f=await fixture(t),signal=new AbortController().signal
 const agent={ctx:f.ctx,session:{id:'normal',header:{cwd:f.root}}} as Agent
 assert.equal(await f.select(agent,signal),null)
 f.agent('linked')
 for(const override of [
  {owner:'foreign'},
  {requestedRoleId:async()=>f.b.role.id},
  {links:async()=>[{kind:'role' as const,objectId:f.a.role.id,conversationId:'wrong',sessionId:'linked',scopeId:f.a.load.scope,active:true}]},
  {links:async()=>[{kind:'role' as const,objectId:f.a.role.id,conversationId:'linked',sessionId:'linked',scopeId:'foreign',active:true}]},
 ])await assert.rejects(readRoleConversationIdentity({...f.identity,...override},'linked'))
 assert.equal(await readRoleConversationIdentity({...f.identity,conversation:async sessionId=>({id:sessionId,sessionId,ownerId:f.owner,status:'ready',purpose:'task-run'})},'linked'),null)
 const db=await pool.connect()
 try{
  const first=await readRoleIndustrySkillSelection(db,f.owner,f.a.load.scope,f.a.role.id,['research-brief'])
  await f.adopt(f.a,f.b.installation.id);await f.adopt(f.a,f.a.installation.id)
  const after=await readRoleIndustrySkillSelection(db,f.owner,f.a.load.scope,f.a.role.id,['research-brief'])
  assert.deepEqual(after.bindings,first.bindings);assert.notEqual(after.revision,first.revision)
 }finally{db.release()}
})

test('采用摘要损坏或包内关系尚未准备时，目录不退回同名全局安装或原生方法',async t=>{
 const f=await fixture(t),signal=new AbortController().signal
 await pool.query("update teloa_skill_install_usages set usage_hash=$1 where owner_id=$2 and load_id=$3",['0'.repeat(64),f.owner,f.a.load.id])
 await assert.rejects(f.select(f.agent('a'),signal),{code:'teloa/storage-corrupt'})
 await pool.query('delete from teloa_skill_install_usages where owner_id=$1 and load_id=$2',[f.owner,f.b.load.id])
 const pending=(await f.select(f.agent('b',f.b),signal))!
 assert.equal(pending.complete,false);assert.equal(pending.skills[0]!.invocation.modelInvocable,false)
 await assert.rejects(pending.read('research-brief',signal),{code:'teloa/forbidden'})
})

test('方法从1项增加到30项不会逐项增加目录数据库往返，也不提前读取方法正文',async t=>{
 const f=await fixture(t),signal=new AbortController().signal,agent=f.agent('a'),start=f.queries()
 await f.select(agent,signal);const one=f.queries()-start
 const names=Array.from({length:29},(_,index)=>'extra-method-'+index)
 for(const name of names)f.ctx.skills.register({name,description:name,content:'稍后才加载的正文',source:'runtime'})
 const {id,ownerId,state,version,createdAt,updatedAt,...fields}=f.a.role
 await f.roles.edit(f.owner,{roleId:id,expectedVersion:version,fields:{...fields,skills:['research-brief',...names]}})
 const before=f.queries(),selection=(await f.select(agent,signal))!
 assert.equal(selection.skills.length,30);assert.ok(f.queries()-before<=one+1,'目录通过批量查询核对整份方法集合')
 assert.equal(f.reads(),0)
})

test('可选方法未准备或停用时，仅该方法不可调用，独立原生和全局固定方法仍按需可读',async t=>{
 for(const state of ['pending','disabled','preparing'] as const)await t.test(state,async t=>{
  const f=await fixture(t,true),signal=new AbortController().signal
  f.ctx.skills.register({name:'independent-native',description:'独立原生',content:'NATIVE_ALLOWED',source:'runtime'})
  const content=(await f.market.import({ownerId:f.owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'独立受管方法'},metadata:{id:'independent-managed',title:'独立受管方法',version:'1.0.0',categories:[]},files:[{path:'SKILL.md',bytes:bytes('---\nname: independent-managed\ndescription: 独立受管方法\n---\n\nMANAGED_ALLOWED\n')}]})).content
  const source={kind:'atomic' as const,contentId:content.id},preview=await f.installs.preview(f.owner,{source})
  await f.installs.install(f.owner,{requestId:randomUUID(),source,expectedBundleHash:preview.bundleHash,expectedTrustHash:preview.trustHash})
  const {id,ownerId,state:_state,version,createdAt,updatedAt,...fields}=f.b.role
  await f.roles.edit(f.owner,{roleId:id,expectedVersion:version,fields:{...fields,skills:['research-brief','independent-native','independent-managed']}})
  if(state==='pending')await pool.query('delete from teloa_skill_install_usages where owner_id=$1 and load_id=$2',[f.owner,f.b.load.id])
  else if(state==='preparing')await pool.query("update teloa_skill_installations set state='preparing' where id=$1",[f.b.installation.id])
  else{
   const availability=new SkillAvailabilityService(pool,ids),impact=await availability.preview(f.owner,{installationId:f.b.installation.id})
   await availability.change(f.owner,{requestId:randomUUID(),installationId:f.b.installation.id,expectedVersion:impact.availability.version,expectedBundleHash:f.b.installation.bundleHash,expectedImpactDigest:impact.impactDigest,action:'disable'})
  }
  const selection=(await f.select(f.agent(state,f.b),signal))!
  assert.equal(selection.complete,false);assert.equal(f.reads(),0)
  assert.deepEqual(selection.skills.map(skill=>skill.invocation.modelInvocable),[false,true,true])
  await assert.rejects(selection.read('research-brief',signal),{code:'teloa/forbidden'})
  assert.equal((await selection.read('independent-native',signal)).content,'NATIVE_ALLOWED')
  assert.match((await selection.read('independent-managed',signal)).content,/MANAGED_ALLOWED/)
 })
})
