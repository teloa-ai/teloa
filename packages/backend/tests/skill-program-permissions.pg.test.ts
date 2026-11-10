import test,{before,after,beforeEach} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {WorkError,type SkillProgramPermissionRequest} from '@teloa/contract'
import {SkillInstallationService,initializeSkillInstallations,type SkillInstallationFilesPort} from '../src/market/skill-installations.ts'
import {SkillProgramPermissionService,readSkillProgramViewInTransaction} from '../src/market/skill-program-permissions.ts'
import type {SkillInstallSourceBundle} from '../src/market/skill-install-source.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const now='2026-11-10T08:00:00.000Z',owner=randomUUID(),identity={id:randomUUID,now:()=>now},sha=(value:string)=>createHash('sha256').update(value).digest('hex')
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeSkillInstallations(pool)},{timeout:180000})
after(async()=>{await pool?.end();await container?.stop()})
beforeEach(async()=>{await pool.query('truncate teloa_skill_installations cascade');await pool.query('truncate teloa_skill_program_permission_requests')})
function fixture(options:{program?:boolean;manifest?:unknown;publishFails?:boolean}={}){
 const contentId=randomUUID(),body='Use the declared script.',manifest=options.manifest??{format:'teloa.skill-program/v1',runtime:'node',scripts:[{id:'main',entry:'scripts/main.mjs',applications:[{application:'example.apps/logs',operation:'search'}]}]}
 const texts:Record<string,string>={'SKILL.md':'---\nname: log-search\ndescription: logs\n---\n'+body,'scripts/main.mjs':'throw Error("must never execute during installation")'}
 if(options.program!==false)texts['teloa.skill-program.json']=JSON.stringify(manifest)
 const files=Object.entries(texts).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([path,text])=>({path,hash:sha(text),bytes:Buffer.from(text)}))
 const bundle:SkillInstallSourceBundle={ownerId:owner,entryPath:'SKILL.md',source:{kind:'atomic',contentId,contentHash:sha('content'),resourceId:'log-search',resourceVersion:'1.0.0'},files,bundleHash:sha(JSON.stringify(files.map(file=>[file.path,file.hash])))}
 let published=0,fail=options.publishFails
 const port:SkillInstallationFilesPort={inspect:async()=>({name:'log-search',description:'logs',bodyHash:sha(body),modelInvocable:true,userInvocable:true}),publish:async()=>{published++;if(fail){fail=false;throw new WorkError('teloa/storage-unavailable','synthetic publish failure')}},verify:async()=>{},remove:async()=>{}}
 const installs=new SkillInstallationService(pool,identity,{read:async actor=>{assert.equal(actor,owner);return structuredClone(bundle)}},port),service=new SkillProgramPermissionService(pool,()=>now)
 const input={requestId:randomUUID(),source:{kind:'atomic' as const,contentId},expectedBundleHash:bundle.bundleHash}
 return {bundle,input,installs,service,get published(){return published},install:async(initialAvailability?:'disabled')=>(await installs.install(owner,{...input,...initialAvailability?{initialAvailability}:{}})).installation}
}
const request=(view:Awaited<ReturnType<SkillProgramPermissionService['get']>>,action:'grant'|'revoke'='grant'):SkillProgramPermissionRequest=>({requestId:randomUUID(),installationId:view.installationId,expectedVersion:view.permission?.version??0,digest:view.definition!.digest,action})
async function prepared(){const fixtureValue=fixture(),installed=await fixtureValue.install(),view=await fixtureValue.service.get(owner,{installationId:installed.id});return {...fixtureValue,installed,view}}

test('团队批量目录一次查询读取去重安装，普通方法不伪造程序且不读取代码',async()=>{
 const f=await prepared(),plain=await fixture({program:false}).install();await f.service.change(owner,request(f.view))
 const statements:string[]=[]
 const observed={connect:async()=>{const db=await pool.connect();return new Proxy(db,{get(target,key){if(key==='query')return async(sql:string,...args:unknown[])=>{statements.push(sql);return(target.query as(...values:unknown[])=>Promise<unknown>).call(target,sql,...args)};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value}})}} as unknown as Pool
 const rows=await new SkillProgramPermissionService(observed,()=>now).list(owner,[plain.id,f.installed.id,plain.id])
 assert.deepEqual(rows.map(row=>row.installationId),[plain.id,f.installed.id].sort());assert.equal(rows.find(row=>row.installationId===plain.id)!.definition,null)
 assert.deepEqual(rows.find(row=>row.installationId===f.installed.id),await f.service.get(owner,{installationId:f.installed.id}))
 assert.equal(statements.filter(sql=>/^select /i.test(sql)).length,1);assert.equal(statements[0],'begin isolation level repeatable read read only')
 assert.ok(!JSON.stringify(rows).includes('must never execute'));assert.equal(f.published,1)
 await f.service.change(owner,request(await f.service.get(owner,{installationId:f.installed.id}),'revoke'))
 assert.equal((await f.service.list(owner,[f.installed.id]))[0]!.permission!.state,'revoked');assert.deepEqual(await f.service.list(owner,[]),[])
})
test('批量目录不跨本人、不漏掉未知安装、不把未发布完成的程序当作已安装',async()=>{
 const f=await prepared()
 for(const [actor,ids] of [[randomUUID(),[f.installed.id]],[owner,[f.installed.id,randomUUID()]]] as const)await assert.rejects(f.service.list(actor,ids),{code:'teloa/forbidden'})
 await assert.rejects(f.service.list(owner,['bad']),{code:'teloa/invalid-input'});await assert.rejects(f.service.list(owner,Array(1001).fill(f.installed.id)),{code:'teloa/invalid-input'})
 const incomplete=fixture({publishFails:true});await assert.rejects(incomplete.install())
 const id=(await pool.query('select id from teloa_skill_installations where id<>$1',[f.installed.id])).rows[0].id
 await assert.rejects(f.service.list(owner,[id]),{code:'teloa/dependency-unavailable'})
})
test('批量目录发现许可损坏或启停状态缺失时整批拒绝，不返回部分就绪',async()=>{
 const f=await prepared();await f.service.change(owner,request(f.view));const plain=await fixture({program:false}).install()
 await pool.query('update teloa_skill_program_permissions set record_hash=$1',['0'.repeat(64)])
 await assert.rejects(f.service.list(owner,[plain.id,f.installed.id]),{code:'teloa/storage-corrupt'})
 await pool.query('delete from teloa_skill_install_availability where installation_id=$1',[plain.id])
 await assert.rejects(f.service.list(owner,[plain.id]),{code:'teloa/storage-corrupt'})
})

test('安装只登记已核验声明，没有自动许可；目录读取不包含代码、凭据或宿主路径',async()=>{
 const f=await prepared();assert.equal(f.view.permission,null);assert.equal(f.view.definition!.source.bundleHash,f.bundle.bundleHash);assert.equal(f.view.definition!.manifest.scripts[0]!.id,'main')
 assert.ok(!JSON.stringify(f.view).includes('must never execute'));assert.equal(f.published,1)
 await assert.rejects(f.service.current(owner,f.installed.id),{code:'teloa/dependency-unavailable'})
 await initializeSkillInstallations(pool);assert.deepEqual(await f.service.get(owner,{installationId:f.installed.id}),f.view)
 const ordinary=fixture({program:false}),plain=await ordinary.install();const plainView=await ordinary.service.get(owner,{installationId:plain.id});assert.equal(plainView.definition,null);assert.equal(plainView.permission,null)
 await assert.rejects(ordinary.service.change(owner,{...request(f.view),requestId:randomUUID(),installationId:plain.id}),{code:'teloa/dependency-unavailable'})
})
test('声明无效或入口缺失时安装预览及安装都拒绝，不留下许可或定义',async()=>{
 const f=fixture({manifest:{format:'teloa.skill-program/v1',runtime:'node',scripts:[{id:'main',entry:'missing.mjs',applications:[]}]}})
 await assert.rejects(f.installs.preview(owner,{source:f.input.source}));await assert.rejects(f.install());assert.equal(f.published,0)
 assert.equal((await pool.query('select count(*) from teloa_skill_installations')).rows[0].count,'0')
 assert.equal((await pool.query('select count(*) from teloa_skill_program_definitions')).rows[0].count,'0')
})
test('未完成发布的定义不可授权，恢复原安装完成后仍需单独允许程序',async()=>{
 const f=fixture({publishFails:true});await assert.rejects(f.install())
 const id=(await pool.query('select id from teloa_skill_installations')).rows[0].id
 await assert.rejects(f.service.get(owner,{installationId:id}),{code:'teloa/dependency-unavailable'})
 await f.install();assert.equal((await f.service.get(owner,{installationId:id})).permission,null)
})
test('许可绑定本人、固定安装及摘要，调用参数不能改身份或自动授予员工权限',async()=>{
 const f=await prepared(),input=request(f.view)
 await assert.rejects(f.service.change(randomUUID(),input),{code:'teloa/forbidden'})
 await assert.rejects(f.service.change(owner,{...input,digest:'0'.repeat(64)}),{code:'teloa/version-conflict'})
 await assert.rejects(f.service.change(owner,{...input,employeeId:randomUUID()}),{code:'teloa/invalid-input'})
 await assert.rejects(f.service.change(owner,{...input,action:'revoke'}),{code:'teloa/version-conflict'})
 const change=await f.service.change(owner,input);assert.equal(change.current!.state,'granted');assert.equal(change.current!.version,1)
 assert.equal((await f.service.current(owner,f.installed.id)).permissionVersion,1)
 assert.equal((await pool.query("select to_regclass('teloa_role_tool_grants') value")).rows[0].value,null,'安装许可不需要建立或改写员工授权')
})
test('同请求幂等，后来撤销不会因恢复旧允许回执而重新授权',async()=>{
 const f=await prepared(),input=request(f.view),first=await f.service.change(owner,input)
 assert.deepEqual(await f.service.change(owner,input),first)
 const revoke=await f.service.change(owner,request(await f.service.get(owner,{installationId:f.installed.id}),'revoke'))
 const replay=await f.service.change(owner,input);assert.deepEqual(replay.receipt,first.receipt);assert.deepEqual(replay.current,revoke.current);assert.equal(replay.current!.state,'revoked')
 await assert.rejects(f.service.change(owner,{...input,action:'revoke'}),{code:'teloa/conflict'})
 assert.equal((await pool.query('select count(*) from teloa_skill_program_permission_requests')).rows[0].count,'2')
})
test('并发保存同版本时仅一个请求成功；撤销再允许不恢复旧执行许可',async()=>{
 const f=await prepared();await f.service.change(owner,request(f.view));const fixed=await f.service.current(owner,f.installed.id),view=await f.service.get(owner,{installationId:f.installed.id})
 const changes=await Promise.allSettled([f.service.change(owner,request(view,'revoke')),new SkillProgramPermissionService(pool,()=>now).change(owner,request(view,'revoke'))])
 assert.equal(changes.filter(value=>value.status==='fulfilled').length,1);assert.equal((changes.find(value=>value.status==='rejected') as PromiseRejectedResult).reason.code,'teloa/version-conflict')
 await f.service.change(owner,request(await f.service.get(owner,{installationId:f.installed.id})))
 assert.equal((await f.service.current(owner,f.installed.id)).permissionVersion,3);await assert.rejects(f.service.assertCurrent(owner,fixed),{code:'teloa/forbidden'})
})
test('停用阻止授予，停用再启用后旧可用代次不能继续执行',async()=>{
 const f=fixture(),installed=await f.install('disabled'),view=await f.service.get(owner,{installationId:installed.id})
 await assert.rejects(f.service.change(owner,request(view)),{code:'teloa/conflict'})
 await pool.query("update teloa_skill_install_availability set availability='enabled',version=version+1 where installation_id=$1",[installed.id])
 await f.service.change(owner,request(await f.service.get(owner,{installationId:installed.id})));const old=await f.service.current(owner,installed.id)
 await pool.query("update teloa_skill_install_availability set availability='disabled',version=version+1 where installation_id=$1",[installed.id]);await assert.rejects(f.service.current(owner,installed.id))
 await pool.query("update teloa_skill_install_availability set availability='enabled',version=version+1 where installation_id=$1",[installed.id]);await assert.rejects(f.service.assertCurrent(owner,old),{code:'teloa/forbidden'})
})
test('提交前取消整笔回滚，缺少回执不会留下半条授权',async()=>{
 const f=await prepared(),input=request(f.view)
 await assert.rejects(f.service.change(owner,input,async()=>{throw new WorkError('teloa/cancelled','cancel')}),{code:'teloa/cancelled'})
 assert.equal((await f.service.get(owner,{installationId:f.installed.id})).permission,null)
 assert.equal((await pool.query('select count(*) from teloa_skill_program_permission_requests')).rows[0].count,'0')
 assert.equal((await f.service.change(owner,input)).current!.version,1)
})
test('数据库已经提交但回包丢失时，原请求恢复同一许可版本',async()=>{
 const f=await prepared(),input=request(f.view);let lose=true
 const unreliable={connect:async()=>{const db=await pool.connect();return new Proxy(db,{get(target,key){if(key==='query')return async(sql:unknown,...args:unknown[])=>{const result=await(target.query as(...values:unknown[])=>Promise<unknown>).call(target,sql,...args);if(lose&&sql==='commit'){lose=false;throw Error('synthetic lost commit response')}return result};const value=Reflect.get(target,key,target);return typeof value==='function'?value.bind(target):value}})}} as unknown as Pool
 await assert.rejects(new SkillProgramPermissionService(unreliable,()=>now).change(owner,input),{code:'teloa/storage-unavailable'})
 const recovered=await f.service.change(owner,input);assert.equal(recovered.current!.version,1);assert.equal((await pool.query('select count(*) from teloa_skill_program_permission_requests')).rows[0].count,'1')
})
test('硬卸载清除可执行定义和当前许可，保留原请求审计且同名重装不继承许可',async()=>{
 const f=await prepared(),input=request(f.view),first=await f.service.change(owner,input)
 await f.installs.uninstall(owner,{requestId:randomUUID(),installationId:f.installed.id,expectedVersion:f.installed.version,expectedBundleHash:f.installed.bundleHash,confirm:true})
 assert.equal((await pool.query('select count(*) from teloa_skill_program_definitions')).rows[0].count,'0');assert.equal((await pool.query('select count(*) from teloa_skill_program_permissions')).rows[0].count,'0')
 const recovered=await f.service.change(owner,input);assert.deepEqual(recovered.receipt,first.receipt);assert.equal(recovered.current,null)
 const replacement=fixture(),installed=await replacement.install();assert.notEqual(installed.id,f.installed.id);assert.equal((await replacement.service.get(owner,{installationId:installed.id})).permission,null)
 await assert.rejects(replacement.service.change(owner,{...input,requestId:randomUUID(),installationId:installed.id}),{code:'teloa/version-conflict'})
})
test('声明和回执不可改写，当前许可内容损坏时拒绝读取',async()=>{
 const f=await prepared();await f.service.change(owner,request(f.view))
 await assert.rejects(pool.query("update teloa_skill_program_definitions set record_hash=$1",['0'.repeat(64)]),/immutable/)
 await assert.rejects(pool.query("update teloa_skill_program_permission_requests set record_hash=$1",['0'.repeat(64)]),/immutable/)
 await pool.query('update teloa_skill_program_permissions set record_hash=$1',['0'.repeat(64)])
 await assert.rejects(f.service.get(owner,{installationId:f.installed.id}),{code:'teloa/storage-corrupt'})
})

test('同一程序的准备事务可并发读取，许可写入仍等待准备事务释放',async()=>{
 const f=await prepared();await f.service.change(owner,request(f.view))
 const first=await pool.connect(),second=await pool.connect(),writer=await pool.connect()
 try{
  await first.query('begin');const fixed=await readSkillProgramViewInTransaction(first,owner,f.installed.id,'share')
  await second.query('begin');await second.query("set local lock_timeout='200ms'")
  assert.deepEqual(await readSkillProgramViewInTransaction(second,owner,f.installed.id,'share'),fixed)
  await writer.query('begin');await writer.query("set local lock_timeout='200ms'")
  await assert.rejects(readSkillProgramViewInTransaction(writer,owner,f.installed.id,true),{code:'55P03'})
  await writer.query('rollback');await first.query('commit');await second.query('commit')
  await f.service.change(owner,request(fixed,'revoke'));await assert.rejects(f.service.current(owner,f.installed.id),{code:'teloa/dependency-unavailable'})
 }finally{await first.query('rollback');await second.query('rollback');await writer.query('rollback');first.release();second.release();writer.release()}
})
