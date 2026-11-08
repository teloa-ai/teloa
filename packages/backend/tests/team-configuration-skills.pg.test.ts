import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {mkdtemp,readFile,writeFile,rm,realpath} from 'node:fs/promises'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import type {PoolClient} from 'pg'
import {WorkError,compareTeamConfiguration,type DigitalRole,type SkillAdoptionChoice} from '@teloa/contract'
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
import {SkillInstallationService,type SkillInstallation} from '../src/market/skill-installations.ts'
import {SkillInstallSource,type SkillInstallSourceInput} from '../src/market/skill-install-source.ts'
import {SkillAdoptionService} from '../src/market/skill-adoptions.ts'
import {SkillAvailabilityService} from '../src/market/skill-availability.ts'
import {SkillSelectionService} from '../src/market/skill-selection-changes.ts'
import {resolveRoleIndustryRunSkillBindings} from '../src/work/industry-skill-bindings.ts'
import {TeamConfigurationRevisionService,beginTeamConfigurationChange,finishTeamConfigurationChange} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {ManagedSkillFiles} from '../../harness-dsh/src/managed-skill-files.ts'
import {verifySkillAdoptionTarget} from '../../harness-dsh/src/skill-adoptions.ts'
import {createTeamConfigurationRestoreHandler} from '../../harness-dsh/src/team-configuration-restore.ts'
import {createTeamConfigurationRestoreApi} from '../../client/ui-workbench/src/client/team-configuration-restore-api.ts'
let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},bytes=(s:string)=>new TextEncoder().encode(s),hash=(s:string)=>createHash('sha256').update(s).digest('hex')
const fields=(role:DigitalRole)=>{const {id,ownerId,state,version,createdAt,updatedAt,...value}=role;return value}
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await initializeTeloaDatabase(pool)},{timeout:120000})
after(async()=>{await pool?.end();await stopTestContainer(container)})
async function fixture(t:TestContext,count=2,declared=false,scope='SOC'){
 const owner=randomUUID(),actor={ownerId:owner,scopeIds:[scope]},market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market)),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),history=new TeamConfigurationRevisionService(pool)
 const atomic=async(version:string)=>(await market.import({ownerId:owner,kind:'human'},{kind:'atomic-skill',requestId:randomUUID(),source:{kind:'upload',name:'分析方法'},metadata:{id:'restore-method',title:'分析方法',version,categories:[]},files:[{path:'SKILL.md',bytes:bytes('---\nname: restore-method\ndescription: 分析方法\n---\n方法正文 '+version)}]})).content
 const first=await atomic('1.0.0'),second=await atomic('2.0.0'),aliases=Array.from({length:count},(_,i)=>'method-'+String(i).padStart(3,'0'))
 const manifest={format:'teloa.business-package/v2',id:'restore-team',title:'研究工作',version:'1.0.0',domain:scope,description:'研究工作',resources:[{id:'analyst',kind:'role',title:'分析员',version:'1.0.0',required:true,source:{kind:'local',path:'role.json'}},...aliases.map(id=>({id,kind:'skill',title:'分析方法 '+id,version:'1.0.0',required:true,source:{kind:'public',id:'restore-method',version:'1.0.0'}}))],relations:aliases.map(to=>({kind:'role-skill',from:'analyst',to})),entrypoints:[aliases[0]]}
 const content=(await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'研究工作'},manifestPath:'teloa.json',files:[{path:'teloa.json',bytes:bytes(JSON.stringify(manifest))},{path:'role.json',bytes:bytes(JSON.stringify({format:'teloa.role/v1',name:'分析员',kind:'employee',duty:'原职责',dataScope:'资料',executionScope:'代拟'}))}],references:aliases.map(resourceId=>({resourceId,sourceContentId:first.id,sourceItemId:'atomic-'+first.hash,sourceResourceId:'restore-method',sourceHash:first.hash}))})).content
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner),load=await loads.create(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'existing',spaceId:space.id,expectedVersion:space.version}})
 let role=(await new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),{get:async()=>{throw Error('没有知识依赖')}},roles).instantiate(owner,{requestId:randomUUID(),loadId:load.id,itemInstanceId:load.items.find(i=>i.kind==='role')!.instanceId})).role!
 if(declared)role=await roles.edit(owner,{roleId:role.id,expectedVersion:role.version,fields:{...fields(role),skills:['restore-method']}})
 const root=await realpath(await mkdtemp(join(tmpdir(),'teloa-team-skills-')));t.after(()=>rm(root,{recursive:true,force:true}))
 const files=new ManagedSkillFiles(join(root,'skills'),async directory=>{const text=await readFile(join(directory,'SKILL.md'),'utf8');return {name:'restore-method',description:'分析方法',modelInvocable:true,userInvocable:true,bodyHash:hash(text.slice(text.indexOf('\n---\n')+5))}},()=>{})
 const reader=new SkillInstallSource(market,loads),installer=new SkillInstallationService(pool,identity,reader,files)
 const install=async(source:SkillInstallSourceInput)=>{const bundle=await reader.read(owner,source);return (await installer.install(owner,{requestId:randomUUID(),source,expectedBundleHash:bundle.bundleHash,expectedTrustHash:bundle.trustHash})).installation}
 let old:SkillInstallation|undefined
 for(const item of load.items.filter(i=>i.kind==='skill')){const value=await install({kind:'industry',loadId:load.id,itemInstanceId:item.instanceId});if(old)assert.equal(value.id,old.id);old=value}
 const latest=await install({kind:'atomic',contentId:second.id}),verified:string[]=[],verify=async(db:PoolClient,actor:string,installation:SkillInstallation)=>{verified.push(installation.id);await verifySkillAdoptionTarget(actor,installation,new SkillInstallSource({get:(owner,input)=>market.getInTransaction(db,owner,input)},{get:(owner,input)=>loads.getInTransaction(db,owner,input)}),files)}
 const skills=new SkillAdoptionService(pool,identity,verify),seal={assertCurrent:()=>{}},service=new TeamConfigurationRestoreService(pool,identity,roles,lifecycle,{authorize:async()=>seal},undefined,skills),target=(await history.current(actor,{scope})).revision!
 const choices=(installation:SkillInstallation):SkillAdoptionChoice[]=>load.items.filter(i=>i.kind==='skill').map(item=>({loadId:load.id,itemInstanceId:item.instanceId,targetInstallationId:installation.id}))
 const change=async(installation:SkillInstallation)=>{const changes=choices(installation);if(changes.length<=100){const source={kind:'select' as const,changes},preview=await skills.preview(owner,{source});await skills.change(owner,{requestId:randomUUID(),source,expectedImpactDigest:preview.impactDigest});return}
  const db=await pool.connect();try{await db.query('begin');const outer=await beginTeamConfigurationChange(db,owner,[scope]),plan=await skills.prepareTeamRestorationInTransaction(db,owner,scope,changes,true,outer),requestId=randomUUID();await skills.applyTeamRestorationInTransaction(db,owner,requestId,plan);await finishTeamConfigurationChange(db,outer,{kind:'skill-adoption',requestId},identity.now());await db.query('commit')}catch(error){await db.query('rollback');throw error}finally{db.release()}}
 await change(latest)
 const current=()=>history.current(actor,{scope}),preview=()=>service.preview(actor,{scope,version:target.version}),command=async()=>({scope,version:target.version,requestId:randomUUID(),previewHash:(await preview()).previewHash}),availability=new SkillAvailabilityService(pool,identity)
 const disable=async(installation:SkillInstallation)=>{const p=await availability.preview(owner,{installationId:installation.id});return availability.change(owner,{requestId:randomUUID(),installationId:installation.id,expectedVersion:p.availability.version,expectedBundleHash:installation.bundleHash,expectedImpactDigest:p.impactDigest,action:'disable'})}
 return {owner,scope,actor,market,loads,load,role,roles,lifecycle,history,files,installer,old:old!,latest,verify,verified,skills,seal,service,target,choices,change,current,preview,command,availability,disable}
}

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

test('整包技能恢复保留真实在途任务的固定方法，新工作读取恢复后的采用版本',async t=>{
 const {TaskService}=await import('../src/work/tasks.ts'),{TaskRunService}=await import('../src/work/task-runs.ts'),{ObjectConversationService}=await import('../src/work/object-conversations.ts')
 const f=await fixture(t,2,true),role=(await new RoleLifecycleService(pool,identity,undefined,undefined,undefined,{verify:f.verify}).change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'resume',reason:'准备完成'})).role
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
