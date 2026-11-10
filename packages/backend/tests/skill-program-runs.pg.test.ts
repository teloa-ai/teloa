import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {skillProgramGrantRule,skillProgramToolName,type SkillProgramOperation} from '@teloa/contract'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeRoles,RoleService} from '../src/work/roles.ts'
import {initializeTasks,TaskService} from '../src/work/tasks.ts'
import {initializeObjectConversations,ObjectConversationService} from '../src/work/object-conversations.ts'
import {initializeTaskRuns,TaskRunService,TaskRunPresetError} from '../src/work/task-runs.ts'
import {initializeCollaboration} from '../src/work/collaboration.ts'
import {initializeGroupAgentGrants} from '../src/work/group-agent-grants.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {initializeRoleLifecycle,RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {initializeApplicationAccess} from '../src/work/application-access.ts'
import {initializeMarketContents} from '../src/market/content-store.ts'
import {SkillInstallationService,type SkillInstallationFilesPort} from '../src/market/skill-installations.ts'
import {SkillProgramPermissionService} from '../src/market/skill-program-permissions.ts'
import {assertCurrentSkillProgramRun,readSkillProgramRunPermits,prepareSkillProgramRun} from '../src/work/skill-program-runs.ts'
import type {SkillInstallSourceBundle} from '../src/market/skill-install-source.ts'
import type {RunSkill} from '../src/work/task-run-skills.ts'
import {employeeTaskRunToolRules,validateReferenceToolRules} from '../../harness-dsh/src/role-tool-grants.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {roleSkillProgramCandidates} from '../src/work/role-skill-programs.ts'
import {SkillSelectionService} from '../src/market/skill-selection-changes.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},sha=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex')
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeMarketContents(pool);await initializeApplicationAccess(pool);await initializeRoles(pool);await initializeCollaboration(pool);await initializeGroupAgentGrants(pool);await initializeTasks(pool);await initializeObjectConversations(pool);await initializeTaskRuns(pool);await initializeRoleLifecycle(pool)},{timeout:180000})
after(async()=>{await pool?.end();await container?.stop()})
type FixtureOptions={owner?:string;granted?:boolean;permission?:boolean;applications?:SkillProgramOperation[]}
async function employeeFixture(options:FixtureOptions={}){
 const owner=options.owner??randomUUID(),contentId=randomUUID(),content='Run the explicitly permitted script.',texts={'SKILL.md':'---\nname: run-check\ndescription: run checks\n---\n'+content,'teloa.skill-program.json':JSON.stringify({format:'teloa.skill-program/v1',runtime:'node',scripts:[{id:'main',entry:'main.mjs',applications:options.applications??[]}]}),'main.mjs':'export default input=>input'}
 const files=Object.entries(texts).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([path,value])=>({path,hash:sha(value),bytes:Buffer.from(value)})),bundle:SkillInstallSourceBundle={ownerId:owner,entryPath:'SKILL.md',source:{kind:'atomic',contentId,contentHash:sha('content'),resourceId:'run-check',resourceVersion:'1.0.0'},files,bundleHash:sha(JSON.stringify(files.map(file=>[file.path,file.hash])))}
 const port:SkillInstallationFilesPort={inspect:async()=>({name:'run-check',description:'run checks',bodyHash:sha(content),modelInvocable:true,userInvocable:true}),publish:async()=>{},verify:async()=>{},remove:async()=>{}}
 const installs=new SkillInstallationService(pool,identity,{read:async()=>bundle},port),installed=(await installs.install(owner,{requestId:randomUUID(),source:{kind:'atomic',contentId},expectedBundleHash:bundle.bundleHash})).installation,permissions=new SkillProgramPermissionService(pool,identity.now)
 const change=async(action:'grant'|'revoke')=>{const view=await permissions.get(owner,{installationId:installed.id});return permissions.change(owner,{requestId:randomUUID(),installationId:installed.id,digest:view.definition!.digest,expectedVersion:view.permission?.version??0,action})}
 if(options.permission!==false)await change('grant')
 const source={skill:'run-check',installationId:installed.id,bundleHash:bundle.bundleHash},rule=skillProgramGrantRule([{...source,script:'main'}]),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity,undefined,undefined,undefined,undefined,undefined,async()=>({state:'ready'}))
 const created=await roles.create(owner,{requestId:randomUUID(),fields:{name:'脚本员工',kind:'employee',scopes:['general'],duty:'运行指定程序',dataScope:'固定输入',executionScope:'明确脚本',skills:['run-check'],knowledge:[],responsibility:testRoleResponsibility,runtimeConfig:{agentPresetId:'security-analyst'}}})
 let role=(await lifecycle.change(owner,{roleId:created.id,expectedVersion:created.version,action:'pause',reason:'配置脚本'})).role
 if(options.granted!==false){const saved=await new RoleToolGrantService(pool,identity.now,async(_db,_owner,_role,rules)=>validateReferenceToolRules(rules,[rule])).change(owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules:[rule]});const current=await roles.get(owner,role.id);assert.ok(current);role=current;assert.equal(role.version,saved.roleVersion)}
 return {owner,role,source,bundle,installed,permissions,change,rule,roles,lifecycle,content,files}
}
async function fixture(options:FixtureOptions={}){
 const f=await employeeFixture({...options,permission:true}),{owner,source,bundle,installed,permissions,change,rule,roles,lifecycle,content,files}=f
 let role=(await lifecycle.change(owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'resume',reason:'测试运行'})).role
 if(options.permission===false)await change('revoke')
 const task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'脚本运行',goal:'核对固定程序',scope:'general'},assignee:{roleId:role.id,expectedVersion:role.version}}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,sessionId,ownerId:owner,status:'ready'})
 await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
 const skill:RunSkill={name:'run-check',provider:'teloa-market',source:'custom',description:'run checks',content,sha256:sha(content),resourceBase:{kind:'directory',path:'/synthetic-skills/'+installed.id},managed:{installationId:installed.id,bundleHash:bundle.bundleHash,files:files.map(file=>({path:file.path,hash:file.hash,size:file.bytes.byteLength}))}}
 const runs=new TaskRunService(pool,identity,inspect,options.granted===false?{allowedTools:[]}:{allowedTools:[],roleGrants:{narrow:async rules=>rules,validate:async rules=>validateReferenceToolRules(rules,employeeTaskRunToolRules([])),recheck:async()=>{}}}),command={requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1}
 const prepare=(request=command,selected=skill)=>runs.prepare(owner,request,async()=>[selected],undefined,undefined,async()=> 'security-analyst')
 const current=async(run:Awaited<ReturnType<typeof prepare>>,historical=false)=>{const db=await pool.connect();try{return historical?await readSkillProgramRunPermits(db,owner,run):await assertCurrentSkillProgramRun(db,owner,run)}finally{db.release()}}
 return {owner,role,task,installed,source,bundle,skill,rule,permissions,runs,command,change,prepare,current}
}

test('真实 TaskRun 准备事务固定许可；只有绑定技能和安装许可不会自动授予脚本',async()=>{
 const f=await fixture(),run=await f.prepare(),fixed=await f.current(run)
 assert.deepEqual(fixed,[await f.permissions.current(f.owner,f.installed.id)]);assert.deepEqual(await f.prepare(),run)
 assert.equal((await pool.query('select count(*) from teloa_skill_program_run_permits where run_id=$1',[run.id])).rows[0].count,'1')
 const ungranted=await fixture({granted:false}),plain=await ungranted.prepare();assert.ok(!plain.allowedTools.includes(skillProgramToolName));assert.deepEqual(await ungranted.current(plain),[])
 await initializeTaskRuns(pool);assert.deepEqual(await f.current(run),fixed)
})
test('代码许可撤销后整次准备回滚；重新允许后原请求可重新准备',async()=>{
 const f=await fixture({permission:false});await assert.rejects(f.prepare(),{code:'teloa/dependency-unavailable'})
 assert.equal((await pool.query('select count(*) from teloa_task_runs where owner_id=$1',[f.owner])).rows[0].count,'0')
 assert.equal((await pool.query('select count(*) from teloa_skill_program_run_permits where owner_id=$1',[f.owner])).rows[0].count,'0')
 await f.change('grant');assert.equal((await f.current(await f.prepare()))[0]!.permissionVersion,3)
})
test('第一次调用前撤销再允许也不能复活已准备 Run；历史回执仍可读取',async()=>{
 const f=await fixture(),run=await f.prepare(),fixed=await f.current(run)
 await f.change('revoke');await f.change('grant')
 await assert.rejects(f.current(run),{code:'teloa/forbidden'});await assert.rejects(f.runs.claim(f.owner,{runId:run.id}),{code:'teloa/forbidden'})
 assert.deepEqual(await f.current(run,true),fixed);assert.deepEqual(await f.prepare(),run)
 await f.runs.withdraw(f.owner,{runId:run.id})
 const fresh=await f.prepare({...f.command,requestId:randomUUID()});assert.equal((await f.current(fresh))[0]!.permissionVersion,3)
 assert.equal((await f.runs.claim(f.owner,{runId:fresh.id})).dispatch,true)
})
test('停用再启用推进可用代次，固定 Run 不能悄悄换到新代次',async()=>{
 const f=await fixture(),run=await f.prepare()
 await pool.query("update teloa_skill_install_availability set availability='disabled',version=version+1 where installation_id=$1",[f.installed.id]);await assert.rejects(f.current(run))
 await pool.query("update teloa_skill_install_availability set availability='enabled',version=version+1 where installation_id=$1",[f.installed.id]);await assert.rejects(f.current(run),{code:'teloa/forbidden'})
 assert.equal((await f.current(run,true))[0]!.availabilityVersion,1)
})
test('跨本人读取、缺失许可与篡改不可沿历史或新的当前许可兜底',async()=>{
 const f=await fixture(),run=await f.prepare(),db=await pool.connect()
 try{await assert.rejects(readSkillProgramRunPermits(db,randomUUID(),run),{code:'teloa/storage-corrupt'})}finally{db.release()}
 await assert.rejects(pool.query('update teloa_skill_program_run_permits set record_hash=$1 where run_id=$2',['0'.repeat(64),run.id]),/immutable/)
 await pool.query('delete from teloa_skill_program_run_permits where run_id=$1',[run.id]);await assert.rejects(f.prepare(),{code:'teloa/storage-corrupt'});await assert.rejects(f.runs.skillScope(f.owner,{sessionId:run.sessionId}),{code:'teloa/storage-corrupt'})
})
test('声明应用需求不会产生应用操作权限，缺失时不能启用员工',async()=>{
 const f=await employeeFixture({applications:[{application:'example.apps/logs',operation:'search'}]})
 await assert.rejects(f.lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'resume',reason:'尝试启用'}),error=>!!error&&typeof error==='object'&&'code'in error&&error.code==='teloa/dependency-unavailable'&&'details'in error&&Reflect.get(error.details as object,'reason')==='role-skill-program-unconfigured')
 assert.equal((await pool.query('select count(*) from teloa_task_runs where owner_id=$1',[f.owner])).rows[0].count,'0')
})
test('续办继承原许可，不重取后来重新允许的版本',async()=>{
 const f=await fixture(),original=await f.prepare(),db=await pool.connect()
 try{
  // 只检验同事务的续办写口：仍使用真实 Run/FK，不伪造新的员工或安装。
  await db.query('begin');await db.query('delete from teloa_skill_program_run_permits where run_id=$1',[original.id])
  await assert.rejects(prepareSkillProgramRun(db,f.owner,original,{...original,id:randomUUID()}),{code:'teloa/storage-corrupt'});await db.query('rollback')
  await f.change('revoke');await f.change('grant')
  await db.query('begin');await assert.rejects(prepareSkillProgramRun(db,f.owner,{...original,id:randomUUID()},original),{code:'teloa/forbidden'});await db.query('rollback')
 }finally{db.release()}
})
test('运行配置失败记录可回读，但没有程序许可快照和执行资格',async()=>{
 const f=await fixture(),run=await f.runs.prepare(f.owner,f.command,async()=>[f.skill],undefined,undefined,async()=>{throw new TaskRunPresetError('teloa/preset-unavailable','preset-resolve','synthetic unavailable')})
 assert.equal(run.state,'configuration_failed');assert.deepEqual(await f.prepare(),run);assert.deepEqual(await f.current(run,true),[]);assert.equal((await f.runs.claim(f.owner,{runId:run.id})).dispatch,false)
})

test('脚本候选不自动运行代码；员工启用前必须另行允许程序，历史启用回执不重授',async()=>{
 const f=await employeeFixture({permission:false}),db=await pool.connect(),command={roleId:f.role.id,expectedVersion:f.role.version,action:'resume',reason:'脚本已准备'}
 try{
  assert.deepEqual(await roleSkillProgramCandidates(db,f.owner,f.role),[{...f.source,script:'main'}])
  assert.deepEqual(await roleSkillProgramCandidates(db,f.owner,{...f.role,skills:[]}),[])
  assert.deepEqual(await roleSkillProgramCandidates(db,randomUUID(),f.role),[])
  await assert.rejects(f.lifecycle.change(f.owner,command),{code:'teloa/dependency-unavailable'})
  assert.equal((await f.roles.get(f.owner,f.role.id))!.state,'paused')
  await f.change('grant');const enabled=await f.lifecycle.change(f.owner,command);assert.equal(enabled.role.state,'active')
  await f.change('revoke');assert.equal((await f.lifecycle.change(f.owner,command)).appliedVersion,enabled.appliedVersion)
  assert.equal((await f.permissions.get(f.owner,{installationId:f.installed.id})).permission!.state,'revoked')
 }finally{db.release()}
})
test('直接启用已选脚本必须检查运行节点；失败不改变员工、许可或启用回执',async()=>{
 const f=await employeeFixture(),input={roleId:f.role.id,expectedVersion:f.role.version,action:'resume',reason:'准备完成'},permission=await f.permissions.get(f.owner,{installationId:f.installed.id})
 const missing=new RoleLifecycleService(pool,identity)
 await assert.rejects(missing.change(f.owner,input),{code:'teloa/dependency-unavailable',details:{reason:'role-execution-node-unconfigured',roleId:f.role.id}})
 let state:'unconfigured'|'unavailable'|'ready'='unconfigured',probes=0
 const service=new RoleLifecycleService(pool,identity,undefined,undefined,undefined,undefined,undefined,async()=>{probes++;return {state}})
 for(const next of ['unconfigured','unavailable'] as const){
  state=next;await assert.rejects(service.change(f.owner,input),{code:'teloa/dependency-unavailable',details:{reason:'role-execution-node-'+next,roleId:f.role.id}})
  assert.deepEqual(await f.roles.get(f.owner,f.role.id),f.role)
  assert.equal((await pool.query('select 1 from teloa_role_transitions where role_id=$1 and base_version=$2',[f.role.id,f.role.version])).rowCount,0)
  assert.deepEqual(await f.permissions.get(f.owner,{installationId:f.installed.id}),permission)
 }
 state='ready';const enabled=await service.change(f.owner,input);assert.equal(enabled.role.state,'active');assert.equal(probes,3)
 const paused=await service.change(f.owner,{roleId:f.role.id,expectedVersion:enabled.role.version,action:'pause',reason:'暂停后核对历史'})
 state='unavailable';const replay=await service.change(f.owner,input);assert.equal(replay.role.state,'paused');assert.equal(replay.role.version,paused.role.version);assert.equal(probes,3,'旧回执只返回实际状态，不重新执行健康检查或启用员工')
})
test('未选用脚本的员工不因安装了程序而依赖容器节点',async()=>{
 const f=await employeeFixture({granted:false,permission:false}),service=new RoleLifecycleService(pool,identity,undefined,undefined,undefined,undefined,undefined,async()=>assert.fail('没有脚本使用许可，不应探测节点'))
 assert.equal((await service.change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'resume',reason:'仅使用方法说明'})).role.state,'active')
})
test('只提供员工实际选定的安装，改选后旧脚本授权不能启用员工',async()=>{
 const f=await employeeFixture(),other=await employeeFixture({owner:f.owner}),db=await pool.connect(),selections=new SkillSelectionService(pool,identity)
 try{
  assert.deepEqual(await roleSkillProgramCandidates(db,f.owner,f.role),[{...f.source,script:'main'}])
  const preview=await selections.preview(f.owner,{currentInstallationId:f.installed.id,targetInstallationId:other.installed.id})
  await selections.change(f.owner,{requestId:randomUUID(),nativeName:'run-check',currentInstallationId:f.installed.id,targetInstallationId:other.installed.id,expectedSelectionVersion:preview.selection.version,expectedCurrentBundleHash:f.bundle.bundleHash,expectedTargetBundleHash:other.bundle.bundleHash,expectedImpactDigest:preview.impactDigest,industryUsages:[]})
  assert.deepEqual(await roleSkillProgramCandidates(db,f.owner,f.role),[{...other.source,script:'main'}])
  await assert.rejects(f.lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'resume',reason:'旧授权不应换代码'}),{code:'teloa/dependency-unavailable'})
  assert.equal((await f.roles.get(f.owner,f.role.id))!.state,'paused')
 }finally{db.release()}
})
