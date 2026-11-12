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
import type {Agent} from '@deepseek-ai/dsh-agent'
import {WorkError} from '@teloa/contract'
import {SkillRegistry} from '@deepseek-ai/dsh-skill'
import {MarketContentStore,initializeMarketContents,IndustryLoadService,initializeIndustryLoads,createIndustryLoadSource,BusinessSpaceService,IndustryRoleSource,IndustryRoleService,initializeIndustryRoles,RoleService,initializeRoles,initializeCollaboration,initializeGroupAgentGrants,initializeTasks,SkillInstallationService,initializeSkillInstallations,SkillInstallSource,SkillAdoptionService,SkillAvailabilityService,readInstalledSkillInstallation,readRoleIndustrySkillSelection} from '@teloa/backend'
import {createEmployeeConversationSkillSource} from '../src/employee-conversation-skill-source.ts'
import {readRoleConversationIdentity,type RoleContextPorts} from '../src/role-conversation-context.ts'
import {ManagedSkillFiles} from '../src/managed-skill-files.ts'
import {inspectNativeSkillDirectory} from '../src/managed-skills-native.ts'
import {verifySkillAdoptionTarget} from '../src/skill-adoptions.ts'
import {installNativeWorkingDirectory} from './fixtures/native-working-directory.ts'
import {initializePlans,initializeTaskRuns} from '@teloa/backend'

let container:StartedPostgreSqlContainer,pool:Pool
before(async()=>{
 useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()})
 await initializeMarketContents(pool);await initializeRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeTasks(pool);await initializeIndustryLoads(pool);await initializeIndustryRoles(pool);await initializeSkillInstallations(pool);await initializePlans(pool);await initializeTaskRuns(pool)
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
  const manifest={format:'teloa.business-package/v2',id:'research-'+domain,title:'研究团队 '+domain,version:'1.0.0',domain,description:'研究',resources:[
   {id:'analyst',kind:'role',title:'分析岗',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},
   {id:'brief',kind:'skill',title:'简报',version,required:!optionalSkill,source:{kind:'local',path:'skills/brief/SKILL.md'}},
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
 const select=createEmployeeConversationSkillSource({identity,mention:async sessionId=>{
  const current=mentioned.get(sessionId)
  if(!current)return null
  const {role,load}=current
  return {sessionId,role,scopeId:load.scope,reference:{roleId:role.id,roleVersion:role.version},assertCurrent:async()=>{if(mentioned.get(sessionId)!==current)throw new WorkError('teloa/version-conflict','员工选择已变化。')}}
 },pool:observedPool,source:async()=>source,managed:{managedFiles:files,getInstallation:(id,db)=>db?readInstalledSkillInstallation(db,owner,id):installs.get(owner,{installationId:id}),readSource:async input=>{reads++;return source.read(owner,input)}}})
 const adoptions=new SkillAdoptionService(pool,ids,async(_db,_owner,installation)=>verifySkillAdoptionTarget(owner,installation,source,files))
 const adopt=async(target:typeof a,installationId:string)=>{const source={kind:'select' as const,changes:[{loadId:target.load.id,itemInstanceId:target.item.instanceId,targetInstallationId:installationId}]},preview=await adoptions.preview(owner,{source});return adoptions.change(owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest})}
 return {owner,root,ctx,files,market,installs,a,b,agent,select,identity,links,mentioned,roles,adopt,reads:()=>reads,queries:()=>queries}
}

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
