import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {mkdtemp,readFile,rm} from 'node:fs/promises'
import {join} from 'node:path'
import {randomBytes,randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {Pool} from '../../backend/tests/postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {SkillInstallationService,initializeSkillInstallations,type SkillInstallationFilesPort} from '../../backend/src/market/skill-installations.ts'
import {SkillProgramPermissionService} from '../../backend/src/market/skill-program-permissions.ts'
import {startExecutorService} from '@teloa/executor/service'
import {DockerEngine} from '../../executor/src/docker.ts'
import {runSkillProgram,type SkillProgramPorts} from '../src/skill-program-runner.ts'
import {scriptFixture,skillHash} from './fixtures/skill-program.ts'

const exec=promisify(execFile),installationId=randomUUID(),token=randomBytes(32).toString('hex'),now=()=>new Date().toISOString()
let dir:string,engine:DockerEngine,executor:Awaited<ReturnType<typeof startExecutorService>>,database:StartedPostgreSqlContainer,pool:Pool
const filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+installationId]}))
const containers=()=>engine.request('GET','/containers/json?all=1&filters='+filters)
before(async()=>{
 useLocalContainerRuntime();database=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:database.getConnectionUri()});await initializeSkillInstallations(pool)
 dir=await mkdtemp('/tmp/teloa-script-permit-')
 const host=process.env.DOCKER_HOST??(await exec('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],{timeout:15000})).stdout.trim();assert.ok(host.startsWith('unix://'));const socketPath=host.slice(7)
 engine=new DockerEngine(socketPath);const image=(await readFile(new URL('../../../Dockerfile',import.meta.url),'utf8')).match(/^FROM (\S+)/)![1]!
 if(!await engine.request('GET','/images/'+encodeURIComponent(image)+'/json',undefined,AbortSignal.timeout(15000),true))await exec('docker',['--host',host,'pull',image],{timeout:180000,maxBuffer:1024*1024})
 executor=await startExecutorService({socketPath,image,installationId,token,controlSocket:join(dir,'control.sock')})
},{timeout:240000})
after(async()=>{
 try{await executor?.close();if(engine){assert.deepEqual(await containers(),[]);assert.deepEqual((await engine.request('GET','/volumes?filters='+filters)).Volumes??[],[])}}
 finally{try{await pool?.end();await database?.stop()}finally{if(dir)await rm(dir,{recursive:true,force:true})}}
})
function gate(){let resolve=()=>{};const promise=new Promise<void>(yes=>{resolve=yes});return {promise,resolve}}

/** 真实数据库许可与执行器组合；员工主体来自固定夹具，不把本测试视为员工授权入口验收。 */
async function installed(code:string){
 const fixture=scriptFixture(code),owner=fixture.bundle.ownerId,permissions=new SkillProgramPermissionService(pool,now)
 const files:SkillInstallationFilesPort={inspect:async()=>({name:fixture.source.skill,description:'Managed script',bodyHash:skillHash('Run the declared script.'),modelInvocable:true,userInvocable:true}),publish:async()=>{},verify:async()=>{},remove:async()=>{}}
 const installs=new SkillInstallationService(pool,{id:()=>fixture.source.installationId,now},{read:async actor=>{assert.equal(actor,owner);return structuredClone(fixture.bundle)}},files)
 assert.equal(fixture.bundle.source.kind,'atomic');if(fixture.bundle.source.kind!=='atomic')throw Error('fixture source')
 const installation=(await installs.install(owner,{requestId:randomUUID(),source:{kind:'atomic',contentId:fixture.bundle.source.contentId},expectedBundleHash:fixture.bundle.bundleHash})).installation
 assert.equal(installation.id,fixture.source.installationId)
 const change=async(action:'grant'|'revoke')=>{const view=await permissions.get(owner,{installationId:installation.id}),request={requestId:randomUUID(),installationId:installation.id,digest:view.definition!.digest,expectedVersion:view.permission?.version??0,action};return {request,result:await permissions.change(owner,request)}}
 const ports=(application:SkillProgramPorts['application']=async()=>{throw Error('unexpected application')}):SkillProgramPorts=>({executor:{controlSocket:join(dir,'control.sock'),token},authorize:async()=>{
  const permit=await permissions.current(owner,installation.id);assert.deepEqual(permit.source,fixture.source)
  return {...fixture.authority,programDigest:permit.digest,permissionVersion:permit.permissionVersion,availabilityVersion:permit.availabilityVersion}
 },application})
 const run=(application?:SkillProgramPorts['application'])=>runSkillProgram(fixture.prepared,{},ports(application),AbortSignal.timeout(60000))
 return {owner,fixture,permissions,change,run}
}

test('持久许可未允许时不能运行，允许后真实容器只执行固定安装字节',{timeout:120000},async()=>{
 const f=await installed('export default()=>({value:"固定程序"})')
 await assert.rejects(f.run(),{code:'teloa/dependency-unavailable'});assert.deepEqual(await containers(),[])
 const grant=await f.change('grant');assert.equal(grant.result.current!.version,1)
 assert.deepEqual(JSON.parse(await f.run()),{value:'固定程序'});assert.deepEqual(await containers(),[])
 await f.change('revoke');await assert.rejects(f.run(),{code:'teloa/dependency-unavailable'});assert.deepEqual(await containers(),[])
})

test('等待应用操作时撤销再允许，旧容器不能继续发送；原允许回执恢复不改当前代次',{timeout:120000},async()=>{
 const f=await installed("export default async(_,api)=>api.callApplication('example.apps/logs','search',{})"),first=await f.change('grant'),entered=gate(),release=gate();let sends=0
 const running=f.run(async request=>{entered.resolve();await release.promise;await request.assertCurrent();sends++;return 'never sent'})
 const rejected=assert.rejects(running,{code:'teloa/forbidden'})
 try{
  await Promise.race([entered.promise,running.then(()=>{throw Error('script ended before application request')})]);await f.change('revoke');await f.change('grant')
  const replay=await f.permissions.change(f.owner,first.request);assert.equal(replay.receipt.permission.version,1);assert.equal(replay.current!.version,3)
 }finally{release.resolve()}
 await rejected;assert.equal(sends,0);assert.deepEqual(await containers(),[])
 assert.equal(JSON.parse(await f.run(async request=>{await request.assertCurrent();sends++;return 'fresh invocation'})),'fresh invocation');assert.equal(sends,1)
})

test('应用已经发送后撤销，旧执行不能确认结果，恢复许可请求也不重跑外部操作',{timeout:120000},async()=>{
 const f=await installed("export default async(_,api)=>api.callApplication('example.apps/logs','search',{})"),first=await f.change('grant'),sent=gate(),release=gate();let sends=0
 const running=f.run(async request=>{await request.assertCurrent();sends++;sent.resolve();await release.promise;return 'external operation completed'})
 const rejected=assert.rejects(running,{code:'teloa/dependency-unavailable'})
 try{await Promise.race([sent.promise,running.then(()=>{throw Error('script ended before application request')})]);await f.change('revoke');const replay=await f.permissions.change(f.owner,first.request);assert.equal(replay.current!.state,'revoked')}
 finally{release.resolve()}
 await rejected;assert.equal(sends,1);assert.deepEqual(await containers(),[])
})
