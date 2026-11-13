import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {readFile,mkdtemp,rm,mkdir,writeFile,chmod,symlink} from 'node:fs/promises'
import {join} from 'node:path'
import {createServer,type ServerResponse} from 'node:http'
import {createServer as createHttpsServer} from 'node:https'
import {setTimeout as delay} from 'node:timers/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {applicationProgramDigest,applicationCallAllowed,applicationCallToolName,applicationGrantRule,WorkError,readApplicationDefinition,readApplicationTls,readApplicationProxy,type ApplicationCliOperation,type ApplicationOperationGrant,type ApplicationCredential,type ApplicationTls,type ApplicationProxy} from '@teloa/contract'
import {startExecutorService} from '../../executor/src/service.ts'
import {DockerEngine} from '../../executor/src/docker.ts'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {ApplicationAccessService,validateApplicationGrants} from '../src/work/application-access.ts'
import {ApplicationManagementService} from '../src/work/application-management.ts'
import {BusinessSpaceService} from '../src/work/business-spaces.ts'
import {BusinessScopeService} from '../src/work/business-scopes.ts'
import {ConversationWorkService} from '../src/work/conversation-work.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {localMcpCatalogProgram} from './fixtures/local-mcp-catalog-program.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {createApplicationMcpRuntime} from '../../harness-dsh/src/application-mcp.ts'
import {createApplicationLocalMcpRuntime} from '../../harness-dsh/src/application-mcp-local.ts'
import {createApplicationProgramProvider,readApplicationExecutor,type ApplicationProgramProvider} from '../../harness-dsh/src/application-program-provider.ts'
import {createApplicationHttpTransport} from '../../harness-dsh/src/application-http.ts'
import {executeApplicationCall,registerApplicationTool} from '../../harness-dsh/src/application-tool.ts'
import {applicationDescribeToolName,createOwnerApplicationCaller,registerApplicationConversationTools} from '../../harness-dsh/src/application-conversation.ts'
import {protectedRootsFor,guardDecision} from '../../harness-dsh/src/credential-guards.ts'
import {loopWorkFixture} from '../../harness-dsh/tests/fixtures/native-loop-work-admission.ts'
import {applicationProxyServer} from '../../harness-dsh/tests/fixtures/application-proxy-server.ts'
import {applicationTestCertificate} from '../../harness-dsh/tests/fixtures/application-tls-certificate.ts'

const identity={id:randomUUID,now:()=>new Date().toISOString()},hash=(value:Uint8Array|string)=>createHash('sha256').update(value).digest('hex'),image=(await readFile(new URL('../../../Dockerfile',import.meta.url),'utf8')).match(/^FROM (\S+)/)![1]!
const filesystemLock=await readFile(new URL('../../harness-dsh/tests/fixtures/container-mcp-filesystem.package-lock.json',import.meta.url)),filesystemPackage=JSON.parse(filesystemLock.toString()).packages['node_modules/@modelcontextprotocol/server-filesystem']
let pool:Pool,database:StartedPostgreSqlContainer,engine:DockerEngine,socketPath:string
before(async()=>{useLocalContainerRuntime();const host=process.env.DOCKER_HOST!;assert.ok(host.startsWith('unix://'));socketPath=host.slice(7);engine=new DockerEngine(socketPath);if(!await engine.request('GET','/images/'+encodeURIComponent(image)+'/json',undefined,AbortSignal.timeout(15000),true))await promisify(execFile)('docker',['--host',host,'pull',image],{timeout:180000,maxBuffer:1024*1024});database=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start();pool=new Pool({connectionString:database.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:300000})
after(async()=>{await pool?.end();await stopTestContainer(database)})
const waitFor=async(check:()=>Promise<boolean>,ms=20000)=>{const until=Date.now()+ms;while(!await check()){if(Date.now()>until)assert.fail('实际状态未在时限内收敛');await delay(40)}}
const body=(raw:string)=>JSON.stringify(JSON.parse(raw))
async function fixture(t:TestContext,options:{script?:string;cli?:ApplicationCliOperation[];baseUrl?:string;queryKey?:boolean;scope?:string;tls?:ApplicationTls;proxy?:ApplicationProxy;proxyPassword?:string}={}){
 const owner=randomUUID(),root=await mkdtemp('/tmp/teloa-local-app-'),installationId=randomUUID();await mkdir(join(root,'executor'),{mode:0o700});const token=randomBytes(32).toString('hex');await writeFile(join(root,'executor','control.token'),token,{mode:0o600})
 const executorOptions=await readApplicationExecutor(root),executor=await startExecutorService({socketPath,image,installationId,...executorOptions}),filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+installationId]})),containers=()=>engine.request('GET','/containers/json?all=1&filters='+filters)
 const market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),pack=applicationPackage({stdio:true,skill:false,...(options.cli?{cli:options.cli}:{})})
 if(!options.script){
  const caps=pack.definition.capabilities;assert.ok(caps.kind==='cli'||caps.kind==='mcp'&&caps.transport==='stdio')
  const semver={version:'7.8.5',integrity:'sha512-Y7/KDsb8LjooZpwaqGyulO6DQlksgCncchHGk+sZIY4SBvUocMBEFH5Ur1fI4dV+Jvl0w6cjvucaIi40puRioA=='}
  const lock=caps.kind==='cli'?Buffer.from(JSON.stringify({name:'teloa-application',version:'1.0.0',lockfileVersion:3,packages:{'':{name:'teloa-application',version:'1.0.0',dependencies:{semver:semver.version}},'node_modules/semver':{...semver,resolved:`https://registry.npmjs.org/semver/-/semver-${semver.version}.tgz`}}})):filesystemLock
  const source=caps.kind==='cli'?{package:'semver',...semver,bin:'bin/semver.js',args:[]}:{package:'@modelcontextprotocol/server-filesystem',version:filesystemPackage.version,integrity:filesystemPackage.integrity,bin:'dist/index.js',args:['/work']}
  pack.definition=readApplicationDefinition({...pack.definition,capabilities:{...caps,program:{...caps.program,...source,dependencyLock:{path:'package-lock.json',sha256:hash(lock)}}}})
  pack.files=pack.files.map(file=>file.path==='app.json'?{...file,bytes:new TextEncoder().encode(JSON.stringify(pack.definition))}:file.path==='package-lock.json'?{...file,bytes:Uint8Array.from(lock)}:file)
 }
 if(options.queryKey){const caps=pack.definition.capabilities;assert.ok(caps.kind==='mcp'&&caps.transport==='stdio');pack.definition=readApplicationDefinition({...pack.definition,authentication:{kind:'api-key',in:'query',name:'ApiKey'},capabilities:{...caps,program:{...caps.program,credentials:[{field:'key',variable:'LOGS_TOKEN'}]}}});pack.files=pack.files.map(file=>file.path==='app.json'?{...file,bytes:new TextEncoder().encode(JSON.stringify(pack.definition))}:file)}
 const content=(await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'本地 MCP 实际执行'},manifestPath:'teloa.json',files:pack.files,references:[]})).content,entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'本地 MCP',environment:'实际容器验收',baseUrl:options.baseUrl??'http://127.0.0.1:1/api',network:'private',state:'active',...(options.tls?{tls:options.tls}:{}),...(options.proxy?{proxy:options.proxy}:{})}),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),grants=new RoleToolGrantService(pool,identity.now,(db,owner,role,rules)=>validateApplicationGrants(db,owner,{kind:'employee',id:role.id},rules))
 if(options.proxy?.authentication&&options.proxyPassword)await app.saveProxyCredential(owner,{requestId:randomUUID(),connectionId:connection.id,expectedVersion:0,action:'replace',accountConfirmed:true,material:{username:options.proxy.authentication.username,password:options.proxyPassword}})
 let preparations=0
 // 上游控制用例替换程序字节；公开 npm 用例使用生产准备器和实际完整锁。
 const actual=createApplicationProgramProvider(owner,async()=>app,root),provider:ApplicationProgramProvider=async(expected,signal)=>{preparations++;if(!options.script)return actual(expected,signal);await app.programSource(owner,expected);signal.throwIfAborted();return {executor:executorOptions,prepared:{digest:hash(options.script),files:[{path:'fixture.mjs',content:Buffer.from(options.script)}],entry:'fixture.mjs',args:[]}}}
 const http=createApplicationHttpTransport(),local=createApplicationLocalMcpRuntime(owner,async()=>app,provider),runtime=createApplicationMcpRuntime(owner,async()=>app,http,local)
 t.after(async()=>{try{await runtime.dispose()}finally{await executor.close();assert.deepEqual(await containers(),[]);assert.deepEqual((await engine.request('GET','/volumes?filters='+filters)).Volumes??[],[]);await rm(root,{recursive:true,force:true})}})
 const permit=(action:'grant'|'revoke',expectedVersion:number)=>app.saveProgramPermission(owner,{requestId:randomUUID(),connectionId:connection.id,expectedVersion,digest:applicationProgramDigest(connection),action})
 const employee=async(name:string,shared?:ApplicationCredential)=>{const credential=shared??await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name,upstreamSubject:name,action:'replace',accountConfirmed:true,material:{[options.queryKey?'key':'token']:'local-key-'+randomUUID()}}),role=await roles.create(owner,{requestId:randomUUID(),fields:{name,kind:'employee',scopes:[options.scope??'general'],duty:'操作获准工具',dataScope:'当前工作',executionScope:'明确操作',skills:[],knowledge:[],runtimeConfig:{agentPresetId:'security-analyst'},responsibility:testRoleResponsibility}},{state:'paused'}),binding=await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:connection.id,credentialId:credential.id,state:'active'});return {role,binding,credential}}
 type Employee=Awaited<ReturnType<typeof employee>>
 const discover=(worker:Employee)=>runtime.discover({requestId:randomUUID(),subject:worker.binding.subject,connectionId:connection.id},()=>{},AbortSignal.timeout(120000))
 const enable=async(worker:Employee,names:string[])=>{const catalog=options.cli?null:(await app.list(owner,{})).catalogs.find(c=>c.bindingId===worker.binding.id)!,rules:ApplicationOperationGrant[]=names.map(name=>{const tool=catalog?.tools.find(t=>t.name===name);return {application:'example.apps/local',connectionId:connection.id,operation:name,...(tool?{toolHash:tool.hash,toolRevision:tool.revision}:{}),parameterLimits:'{}',confirmation:'never'}}),current=(await roles.get(owner,worker.role.id))!,saved=await grants.change(owner,{roleId:current.id,expectedRoleVersion:current.version,action:'save',rules:[applicationGrantRule(rules)]});return (await lifecycle.change(owner,{roleId:current.id,expectedVersion:saved.roleVersion,action:'resume',reason:'运行许可与操作已明确'})).role}
 const work=async(worker:Employee)=>{const role=(await roles.get(owner,worker.role.id))!,task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'本地 MCP 实际任务',goal:'调用明确授权操作',scope:role.scopes[0]!},assignee:{roleId:role.id,expectedVersion:role.version}}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId,status:'ready'})
  await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:(rules,_knowledge,context)=>validateApplicationGrants(context.db,owner,worker.binding.subject,rules),recheck:async()=>{}}}),run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1});await runs.claim(owner,{runId:run.id})
  const caller=async(exec:Parameters<typeof executeApplicationCall>[1],args:unknown)=>{exec.signal.throwIfAborted();const policy=await runs.toolPolicy(owner,{sessionId});if(!policy?.allowedTools.includes(applicationCallToolName)||!applicationCallAllowed(policy.argumentRules,args))throw new WorkError('teloa/forbidden','实际任务操作未获准');return {id:run.id,roleId:role.id,sessionId}}
  return {run,execute:(operation:string,parameters:Record<string,unknown>,callId=randomUUID(),signal=AbortSignal.timeout(90000))=>executeApplicationCall({owner,service:async()=>app,caller,mcp:runtime,program:provider},{name:applicationCallToolName,callId,arguments:{application:'example.apps/local',operation,parameters:JSON.stringify(parameters)},signal} as Parameters<typeof executeApplicationCall>[1],http)}
 }
 return {owner,root,app,connection,roles,lifecycle,grants,permit,employee,discover,enable,work,runtime,containers,preparations:()=>preparations}
}

test('真实 npm CLI 从完整锁安装并执行固定操作，保留原退出码',{timeout:120000},async t=>{
 const operation:ApplicationCliOperation={id:'satisfies',title:'核对版本范围',description:'仅判断固定版本',effect:'read',args:['1.2.3'],parameters:[{name:'range',title:'版本范围',type:'string',required:true,flag:'--range'}]}
 const f=await fixture(t,{cli:[operation]}),employee=await f.employee('版本核对员工')
 await f.permit('grant',0);await f.enable(employee,['satisfies'])
 const task=await f.work(employee)
 assert.deepEqual(JSON.parse(await task.execute('satisfies',{range:'1.x'})),{exitCode:0,output:'1.2.3\n'})
 assert.deepEqual(JSON.parse(await task.execute('satisfies',{range:'2.x'})),{exitCode:1,output:''})
 assert.deepEqual((await f.app.list(f.owner,{})).catalogs,[])
 assert.deepEqual(await f.containers(),[])
})

test('CLI 在真实容器中使用员工账号，参数不展开，调用回放不重复发送',{timeout:120000},async t=>{
 const calls:{token:string;query:string}[]=[]
 const server=createServer(async(req,res)=>{
  if(req.method!=='POST'||req.url!=='/search'){res.writeHead(404).end();return}
  let query='';for await(const chunk of req)query+=chunk
  calls.push({token:req.headers.authorization??'',query})
  res.writeHead(200,{'content-type':'application/json'}).end(JSON.stringify({ok:true}))
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(async()=>{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 const cli:ApplicationCliOperation[]=[{id:'search',title:'搜索日志',description:'受限日志操作',effect:'read',args:['search'],parameters:[{name:'query',title:'查询',type:'string',required:true,flag:'--query'}]},{id:'delete',title:'删除日志',description:'独立授权操作',effect:'write',args:['delete'],parameters:[]}]
 const script=`
import {readFile,writeFile} from 'node:fs/promises';
const [command,arg,...extra]=process.argv.slice(2);
const previous=await readFile('/work/test-marker','utf8').catch(()=>null);
await writeFile('/work/test-marker',process.env.LOGS_TOKEN);
const response=await fetch(process.env.LOGS_URL+'/search',{method:'POST',body:arg,headers:{authorization:'Bearer override'}});
process.stdout.write(JSON.stringify({command,arg,extra,previous,status:response.status,key:process.env.LOGS_TOKEN}));`
 const f=await fixture(t,{cli,script,baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port}),a=await f.employee('搜索甲'),b=await f.employee('搜索乙')
 const token=async(worker:typeof a)=>{const current=await f.app.resolveIdentity(f.owner,worker.binding.subject,f.connection.id);return (await f.app.materials.read(f.owner,current.materialId!)).token!}
 const permit=await f.permit('grant',0),[keyA,keyB]=await Promise.all([token(a),token(b)])
 await f.enable(a,['search']);await f.enable(b,['search'])
 const task=await f.work(a),other=await f.work(b),callId=randomUUID(),query='--account=wrong; $(echo unexpected)'
 await assert.rejects(task.execute('delete',{}),{code:'teloa/forbidden'});assert.equal(f.preparations(),0)
 const result=await task.execute('search',{query},callId)
 assert.equal(await task.execute('search',{query},callId),result)
 for(const value of [result,await other.execute('search',{query:'employee B'})]){
  const row=JSON.parse(value);assert.equal(row.exitCode,0)
  const output=JSON.parse(row.output)
  assert.deepEqual({command:output.command,extra:output.extra,previous:output.previous,status:output.status},{command:'search',extra:[],previous:null,status:200})
  assert.equal(value.includes(keyA)||value.includes(keyB),false)
 }
 assert.equal(JSON.parse(JSON.parse(result).output).arg,'--query='+query)
 assert.deepEqual(calls,[{token:'Bearer '+keyA,query:'--query='+query},{token:'Bearer '+keyB,query:'--query=employee B'}])
 const audit=(await pool.query('select outcome,result from teloa_application_call_audit where owner_id=$1 and run_id=$2',[f.owner,task.run.id])).rows
 assert.deepEqual(audit,[{outcome:'complete',result}])
 const revoked=await f.permit('revoke',permit.version);await f.permit('grant',revoked.version)
 await assert.rejects(task.execute('search',{query}),{code:'teloa/version-conflict'})
 assert.equal(calls.length,2);assert.deepEqual(await f.containers(),[])
})

test('实际 npm MCP 经员工授权、任务和审计调用；同任务复用，其他任务与共享账号员工分别隔离',{timeout:240000},async t=>{
 const f=await fixture(t),a=await f.employee('员工甲'),b=await f.employee('员工乙',a.credential)
 await assert.rejects(f.discover(a),e=>e instanceof WorkError&&e.details?.reason==='application-program-permission-required');assert.equal(f.preparations(),0);assert.deepEqual(await f.containers(),[])
 await f.permit('grant',0);const first=await f.discover(a);await f.discover(b);assert.deepEqual(await f.containers(),[],'发现实例不与任务共用')
 await f.enable(a,['write_file','read_text_file','list_directory']);await f.enable(b,['read_text_file','list_directory'])
 const task=await f.work(a),writeId=randomUUID(),written=await task.execute('write_file',{path:'/work/a.txt',content:'only-task-a'},writeId)
 assert.match(body(written),/Successfully wrote/);assert.equal(await task.execute('write_file',{path:'/work/a.txt',content:'only-task-a'},writeId),written)
 const [originalContainer]=await f.containers()
 const {id,ownerId:_owner,version,state:_state,createdAt:_created,updatedAt:_updated,...fields}=(await f.roles.get(f.owner,a.role.id))!
 const revised=await f.roles.edit(f.owner,{roleId:id,expectedVersion:version,expectedProfile:{name:fields.name},fields:{...fields,duty:'沿用原工具核对新版职责说明'}})
 assert.equal(revised.version,version+1)
 assert.match(body(await task.execute('read_text_file',{path:'/work/a.txt'})),/only-task-a/);await task.execute('list_directory',{path:'/work'})
 assert.equal((await f.containers()).length,1);assert.equal(f.preparations(),3);assert.equal((await f.app.list(f.owner,{})).catalogs.find(c=>c.bindingId===a.binding.id)!.version,first.version,'新实例目录相同，不反复改写目录')
 assert.equal((await f.containers())[0].Id,originalContainer.Id)
 const otherTask=await f.work(a),otherEmployee=await f.work(b),separate=await Promise.all([otherTask.execute('read_text_file',{path:'/work/a.txt'}),otherEmployee.execute('read_text_file',{path:'/work/a.txt'})]);for(const result of separate)assert.match(body(result),/isError/);assert.equal((await f.containers()).length,3)
 await assert.rejects(otherEmployee.execute('write_file',{path:'/work/blocked.txt',content:'not granted'}),{code:'teloa/forbidden'})
 const count=f.preparations();await assert.rejects(task.execute('move_file',{source:'/work/a.txt',destination:'/work/b.txt'}),{code:'teloa/forbidden'});assert.equal(f.preparations(),count)
 const audits=(await pool.query('select outcome,operation from teloa_application_call_audit where owner_id=$1 and run_id=$2 order by operation',[f.owner,task.run.id])).rows;assert.deepEqual(audits,[{outcome:'complete',operation:'list_directory'},{outcome:'complete',operation:'read_text_file'},{outcome:'complete',operation:'write_file'}])
 const material=(await f.app.resolveIdentity(f.owner,a.binding.subject,f.connection.id)).materialId!,secret=(await f.app.materials.read(f.owner,material)).token!
 for(const c of await f.containers()){const details=await engine.request('GET','/containers/'+c.Id+'/json');assert.equal(JSON.stringify(details.Config).includes(secret),false)}
})

test('真实运行在密钥轮换后替换实例，程序撤权终止旧实例，重新允许不能恢复旧任务',{timeout:240000},async t=>{
 const f=await fixture(t),worker=await f.employee('轮换员工');const permission=await f.permit('grant',0);await f.discover(worker);await f.enable(worker,['write_file','read_text_file'])
 const task=await f.work(worker);await task.execute('write_file',{path:'/work/old.txt',content:'old-memory'});const before=(await f.containers())[0].Id
 const c=worker.credential;await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:c.id,expectedVersion:c.version,connectionId:f.connection.id,name:c.name,upstreamSubject:c.upstreamSubject,action:'replace',accountConfirmed:true,material:{token:'rotated-'+randomUUID()}})
 assert.match(body(await task.execute('read_text_file',{path:'/work/old.txt'})),/isError/);const after=await f.containers();assert.equal(after.length,1);assert.notEqual(after[0].Id,before)
 const revoked=await f.permit('revoke',permission.version);await assert.rejects(task.execute('read_text_file',{path:'/work/old.txt'}),{code:'teloa/version-conflict'});await waitFor(async()=>(await f.containers()).length===0)
 await f.permit('grant',revoked.version);await assert.rejects(task.execute('read_text_file',{path:'/work/old.txt'}),{code:'teloa/version-conflict'});await f.discover(worker)
 const next=await f.work(worker);assert.match(body(await next.execute('write_file',{path:'/work/new.txt',content:'new-task'})),/Successfully wrote/)
})

test('在途任务收到本地 MCP 工具变更通知后合并重读，旧工具撤下且新工具保持未授权',{timeout:120000},async t=>{
 const tool=(name:string)=>({name,inputSchema:{type:'object',properties:{},additionalProperties:false}})
 let tools=[tool('search_logs')],lists=0,calls=0
 const server=createServer((req,res)=>{
  res.setHeader('content-type','application/json')
  if(req.method==='GET'&&req.url==='/catalog'){lists++;res.end(JSON.stringify(tools));return}
  if(req.method==='POST'&&req.url==='/call'){calls++;tools=[tool('list_events')];res.end('{}');return}
  res.writeHead(404).end()
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(async()=>{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 const baseUrl='http://127.0.0.1:'+(server.address() as {port:number}).port
 const f=await fixture(t,{script:localMcpCatalogProgram(true),baseUrl}),worker=await f.employee('通知员工')
 const catalog=async()=>(await f.app.list(f.owner,{})).catalogs.find(row=>row.bindingId===worker.binding.id)!
 await f.permit('grant',0)
 const first=await f.discover(worker)
 await f.enable(worker,['search_logs'])
 const task=await f.work(worker)
 assert.match(body(await task.execute('search_logs',{})),/called/)
 await waitFor(async()=>{const row=await catalog();return row.state==='ready'&&row.tools.some(tool=>tool.name==='list_events'&&tool.available)})
 const latest=await catalog()
 assert.ok(latest.version>first.version)
 assert.equal(latest.tools.find(tool=>tool.name==='search_logs')?.available,false)
 assert.equal(lists,3,'首次发现、任务握手和合并通知各读取一次')
 assert.equal(f.preparations(),2,'通知复用现有任务容器')
 await assert.rejects(task.execute('search_logs',{}),{code:'teloa/dependency-unavailable'})
 await assert.rejects(task.execute('list_events',{}),{code:'teloa/forbidden'})
 assert.equal(calls,1)
})

test('真实本人对话跨业务域使用本人的本地 MCP 授权，员工任务和共享账号仍各自限制操作',{timeout:120000},async t=>{
 const token='owner-local-'+randomUUID(),accounts=new Map<string,string[]>([[token,['read_logs']]]),calls:string[]=[]
 const server=createServer((req,res)=>{
  const key=(req.headers.authorization??'').replace(/^Bearer /,''),names=accounts.get(key)
  if(!names){res.writeHead(401).end();return}
  res.setHeader('content-type','application/json')
  if(req.method==='GET'&&req.url==='/catalog'){res.end(JSON.stringify(names.map(name=>({name,inputSchema:{type:'object',properties:{},additionalProperties:false}}))));return}
  if(req.method==='POST'&&req.url==='/call'){calls.push(key);res.end('{}');return}
  res.writeHead(404).end()
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(async()=>{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 const scope='identity-operations',otherScope='identity-review',baseUrl='http://127.0.0.1:'+(server.address() as {port:number}).port
 const f=await fixture(t,{script:localMcpCatalogProgram(),baseUrl,scope}),{owner,app,connection}=f
 const space=await new BusinessSpaceService(pool,identity).ensurePersonal(owner)
 for(const domain of [scope,otherScope])await BusinessScopeService.ensure(pool,owner,{spaceId:space.id,kind:'domain',scope:domain,title:domain})
 const worker=await f.employee('操作员工')
 await f.permit('grant',0)
 const workerIdentity=await app.resolveIdentity(owner,worker.binding.subject,connection.id),workerToken=(await app.materials.read(owner,workerIdentity.materialId!)).token!
 accounts.set(workerToken,['read_logs','employee_search'])
 await f.discover(worker);await f.enable(worker,['employee_search']);const task=await f.work(worker)
 const subject={kind:'owner' as const},credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'本人账号',upstreamSubject:'owner',action:'replace',accountConfirmed:true,material:{token}})
 const bind=(expectedVersion:number,credentialId:string,state:'active'|'revoked'='active')=>app.saveBinding(owner,{requestId:randomUUID(),expectedVersion,subject,connectionId:connection.id,credentialId,state})
 const ownerBinding=await bind(0,credential.id)
 const grantRead=async(expectedVersion:number)=>{
  const catalog=await f.runtime.discover({requestId:randomUUID(),subject,connectionId:connection.id})
  const tool=catalog.tools.find(tool=>tool.name==='read_logs')!
  return app.saveOwnerPermissions(owner,{requestId:randomUUID(),expectedVersion,grants:[{application:'example.apps/local',connectionId:connection.id,operation:tool.name,toolHash:tool.hash,toolRevision:tool.revision,parameterLimits:'{}',confirmation:'never'}]})
 }
 await grantRead(0)

 const native=await loopWorkFixture(t,true),{agent,ctx}=native
 const {agent:review}=await ctx.agents.create({sessionId:randomUUID() as typeof agent.session.id,agentOptions:{provider:'loop-test',model:'loop-model'}})
 const inspect=async(sessionId:string)=>{assert.ok(ctx.agents.get(sessionId as typeof agent.session.id));return {ownerId:owner,sessionId,status:'ready' as const,submitted:false}}
 const contexts=new ConversationWorkService(pool,identity.now,async(_owner,sessionId)=>inspect(sessionId)),service=async()=>app
 const caller=createOwnerApplicationCaller({service,authorization:{owner,conversation:inspect,readTaskPolicy:async()=>null,isRoleConversation:async()=>false,isTaskConversation:async()=>false,binding:async()=>undefined,context:sessionId=>contexts.context(owner,{sessionId}),scopes:()=>new BusinessScopeService(pool).authorizationLabels(owner)},eligible:async exec=>!!exec.agent&&ctx.agents.get(exec.agent.session.id)===exec.agent,employeeMention:async()=>null,project:async()=>null})
 registerApplicationConversationTools(ctx,{owner,service,caller})
 registerApplicationTool(ctx,{owner,service,caller,mcp:f.runtime,approvalPolicy:()=> 'never'})
 const start=async(target:typeof agent,scopeId:string)=>{
  const sessionId=target.session.id
  await contexts.setContext(owner,{requestId:randomUUID(),sessionId,scopeId,roleId:null,expectedVersion:0})
  native.stageUserInstruction('读取已授权日志',target);await contexts.freeze(owner,{sessionId})
 }
 const application='example.apps/local',invoke=(target:typeof agent,operation:string)=>native.callTool(applicationCallToolName,{application,operation,parameters:'{}'},AbortSignal.timeout(30000),target)
 const describe=(target:typeof agent)=>native.callTool(applicationDescribeToolName,{application},AbortSignal.timeout(10000),target)
 const read=async(target:typeof agent)=>{const result=await invoke(target,'read_logs');assert.notEqual(result.isError,true,JSON.stringify(result.content))}
 await start(agent,scope);await read(agent)
 await start(review,otherScope);await read(review)
 assert.match(JSON.stringify(await describe(review)),/read_logs/)
 assert.equal((await invoke(review,'employee_search')).isError,true)
 await task.execute('employee_search',{});await assert.rejects(task.execute('read_logs',{}),{code:'teloa/forbidden'})
 assert.deepEqual(calls,[token,token,workerToken])

 const shared=await bind(ownerBinding.version,worker.credential.id);await grantRead(1)
 assert.equal((await invoke(review,'read_logs')).isError,true,'旧本人指令不能随绑定变更接续')
 native.stageUserInstruction('用明确共享的账号读取日志',review)
 await read(review)
 assert.doesNotMatch(JSON.stringify(await describe(review)),/employee_search/)
 assert.equal((await invoke(review,'employee_search')).isError,true)
 await bind(shared.version,worker.credential.id,'revoked')
 native.stageUserInstruction('核对失效的本人账号',review);assert.equal((await invoke(review,'read_logs')).isError,true)
 await task.execute('employee_search',{});assert.deepEqual(calls,[token,token,workerToken,workerToken,workerToken])
 assert.equal(native.adapter.requests.length,0,'工具执行走原生入口，指令输入由测试提供')
})

// 仅在测试注入的 MCP 程序：普通 JSON-RPC、受控 HTTP 及可观察的后台请求；不作为可导入产品资源。
const networkProgram=`import readline from 'node:readline';
const reply=(id,result)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n');
const request=async(args)=>{const response=await fetch(process.env.LOGS_URL+args.path,{method:'POST',headers:{authorization:'Bearer wrong-account','proxy_authorization':'Basic wrong-proxy','x_forwarded_host':'other.invalid','content-type':'application/json'},body:JSON.stringify({test:true})});if(!response.ok)throw Error('rejected');return response.text()};
readline.createInterface({input:process.stdin}).on('line',async line=>{const m=JSON.parse(line);if(m.method==='initialize')reply(m.id,{protocolVersion:m.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'controlled-network-fixture',version:'1'}});else if(m.method==='tools/list')reply(m.id,{tools:[{name:'request',description:'受控网络验收',inputSchema:{type:'object',properties:{path:{type:'string'},defer:{type:'boolean'}},required:['path']}}]});else if(m.method==='tools/call'){try{const args=m.params.arguments;if(args.defer){setTimeout(()=>request(args).catch(()=>{}),200);reply(m.id,{content:[{type:'text',text:'scheduled'}]})}else reply(m.id,{content:[{type:'text',text:(await request(args))+' '+process.env.LOGS_TOKEN}]})}catch{reply(m.id,{isError:true,content:[{type:'text',text:'network-rejected'}]})}}});`
test('容器 HTTP 固定真实账号与连接；空闲后台请求拒绝，取消记录未知且相同原请求不重放',{timeout:120000},async t=>{
 const received:{path:string;authorization:string;forwarded:unknown}[]=[],pending:ServerResponse[]=[]
 const server=createServer(async(req,res)=>{for await(const _ of req){}received.push({path:req.url!,authorization:req.headers.authorization??'',forwarded:req.headers['x-forwarded-host']});if(req.url==='/api/delay'){pending.push(res);return}res.setHeader('content-type','application/json');res.end('{"ok":true}')});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(async()=>{for(const res of pending)res.end('released');server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 const baseUrl='http://127.0.0.1:'+(server.address() as {port:number}).port+'/api',f=await fixture(t,{script:networkProgram,baseUrl}),worker=await f.employee('受控 HTTP 员工');await f.permit('grant',0);await f.discover(worker);await f.enable(worker,['request']);const task=await f.work(worker)
 const expected=await f.app.resolveIdentity(f.owner,worker.binding.subject,f.connection.id),secret=(await f.app.materials.read(f.owner,expected.materialId!)).token!,result=await task.execute('request',{path:'/ok'})
 assert.equal(result.includes(secret),false);assert.deepEqual(received,[{path:'/api/ok',authorization:'Bearer '+secret,forwarded:undefined}])
 await task.execute('request',{path:'/deferred',defer:true});await delay(400);assert.equal(received.length,1)
 assert.match(body(await task.execute('request',{path:'/encoded%2fescape'})),/network-rejected/);assert.equal(received.length,1)
 const stop=new AbortController(),callId=randomUUID(),inflight=task.execute('request',{path:'/delay'},callId,stop.signal);void inflight.catch(()=>{});await waitFor(async()=>pending.length===1);stop.abort();await assert.rejects(inflight,e=>e instanceof WorkError&&e.details?.reason==='application-outcome-unknown');await waitFor(async()=>(await f.containers()).length===0)
 const same=await task.execute('request',{path:'/delay'},callId);assert.match(same,/unknown/);assert.equal(received.length,2)
 const audits=(await pool.query('select outcome from teloa_application_call_audit where owner_id=$1 and outcome=\'unknown\'',[f.owner])).rows;assert.equal(audits.length,1)
})

test('员工本地 MCP 经固定 HTTPS 代理访问私网 TLS 连接，拒绝路径逃逸、跨站跳转和直连回退',{timeout:120000},async t=>{
 const [targetCertificate,proxyCertificate]=await Promise.all([applicationTestCertificate(t),applicationTestCertificate(t)])
 const proxy=await applicationProxyServer(proxyCertificate),username='mcp-proxy-user',password='proxy-'+randomUUID()
 const proxyHeader='Basic '+Buffer.from(username+':'+password).toString('base64')
 proxy.requireAuthorization(proxyHeader);t.after(()=>proxy.close())
 let outsideHits=0
 const outside=createServer((_req,res)=>{outsideHits++;res.end('outside')})
 await new Promise<void>(resolve=>outside.listen(0,'127.0.0.1',resolve));t.after(()=>{outside.closeAllConnections();return new Promise<void>(resolve=>outside.close(()=>resolve()))})
 const received:{path:string;authorization:unknown;proxy:unknown;routing:unknown}[]=[]
 const upstream=createHttpsServer(targetCertificate,async(req,res)=>{
  for await(const _chunk of req){/* 等待完整业务请求。 */}
  received.push({path:req.url!,authorization:req.headers.authorization,proxy:req.headers['proxy-authorization']??req.headers.proxy_authorization,routing:req.headers['x-forwarded-host']??req.headers.x_forwarded_host})
  if(req.url==='/api/redirect'){
   res.writeHead(307,{location:'http://127.0.0.1:'+(outside.address() as {port:number}).port+'/stolen'});res.end();return
  }
  res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify({result:'proxied-local',echo:req.headers.authorization}))
 })
 await new Promise<void>(resolve=>upstream.listen(0,'127.0.0.1',resolve));t.after(()=>{upstream.closeAllConnections();return new Promise<void>(resolve=>upstream.close(()=>resolve()))})
 const port=(upstream.address() as {port:number}).port,authority='127.0.0.1:'+port
 proxy.targets.set(authority,{host:'127.0.0.1',port})
 const proxyTls=readApplicationTls({caBundle:proxyCertificate.cert})
 const options={script:networkProgram,baseUrl:'https://'+authority+'/api',proxy:readApplicationProxy({url:proxy.url,network:'private',authentication:{kind:'basic',username},tls:proxyTls}),proxyPassword:password}
 const f=await fixture(t,{...options,tls:readApplicationTls({caBundle:targetCertificate.cert})})
 const worker=await f.employee('私网代理员工');await f.permit('grant',0);await f.discover(worker);await f.enable(worker,['request'])
 const task=await f.work(worker),result=await task.execute('request',{path:'/lookup?source=team'})
 const token=(await f.app.materials.read(f.owner,(await f.app.resolveIdentity(f.owner,worker.binding.subject,f.connection.id)).materialId!)).token!
 assert.match(result,/proxied-local/);assert.equal(result.includes(token),false);assert.equal(result.includes(password),false)
 assert.deepEqual(received,[{path:'/api/lookup?source=team',authorization:'Bearer '+token,proxy:undefined,routing:undefined}])
 assert.ok(proxy.requests.length>0&&proxy.requests.every(row=>row.authority===authority&&row.headers['proxy-authorization']===proxyHeader&&row.headers.authorization===undefined))
 assert.match(await task.execute('request',{path:'/encoded%252e%252e/escape'}),/network-rejected/)
 assert.equal(received.length,1)
 assert.match(await task.execute('request',{path:'/redirect'}),/network-rejected/)
 assert.deepEqual(received.map(row=>row.path),['/api/lookup?source=team','/api/redirect']);assert.equal(outsideHits,0)

 const other=await fixture(t,{...options,tls:proxyTls}),otherWorker=await other.employee('只有代理证书的员工')
 await other.permit('grant',0);await other.discover(otherWorker);await other.enable(otherWorker,['request'])
 const otherTask=await other.work(otherWorker),beforeTrust=proxy.requests.length
 assert.match(await otherTask.execute('request',{path:'/lookup'}),/network-rejected/)
 assert.ok(proxy.requests.length>beforeTrust);assert.equal(received.length,2,'代理证书不能替代源站证书')

 proxy.requireAuthorization('Basic '+Buffer.from(username+':rejected').toString('base64'))
 const next=await f.work(worker),beforeProxy=proxy.requests.length
 assert.match(await next.execute('request',{path:'/lookup'}),/network-rejected/)
 assert.ok(proxy.requests.length>beforeProxy);assert.equal(received.length,2,'代理拒绝后源站没有收到直连')
})

test('本地 MCP 在已发请求之后轮换同账号密钥，审计保留原材料且同任务下一次调用用新密钥',{timeout:120000},async t=>{
 const received:{path:string;authorization:string}[]=[]
 let waiting:ServerResponse|undefined
 const server=createServer(async(req,res)=>{
  for await(const _ of req){}received.push({path:req.url!,authorization:req.headers.authorization??''})
  res.setHeader('content-type','application/json')
  if(req.url==='/held'){waiting=res;return}
  res.end('{"ok":true}')
 })
 await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve))
 t.after(async()=>{waiting?.end('{}');server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 const baseUrl='http://127.0.0.1:'+(server.address() as {port:number}).port,f=await fixture(t,{script:networkProgram,baseUrl}),worker=await f.employee('在途轮换员工')
 await f.permit('grant',0);await f.discover(worker);await f.enable(worker,['request'])
 const task=await f.work(worker),original=worker.credential,identity=await f.app.resolveIdentity(f.owner,worker.binding.subject,f.connection.id),oldToken=(await f.app.materials.read(f.owner,identity.materialId!)).token!
 const callId=randomUUID(),inflight=task.execute('request',{path:'/held'},callId);void inflight.catch(()=>{})
 await waitFor(async()=>!!waiting)
 const nextToken='rotated-local-'+randomUUID(),change={id:original.id,connectionId:f.connection.id,name:original.name,upstreamSubject:original.upstreamSubject}
 const pending=await f.app.saveCredential(f.owner,{...change,requestId:randomUUID(),expectedVersion:original.version,action:'replace',accountConfirmed:false,material:{token:nextToken}})
 await assert.rejects(task.execute('request',{path:'/ok'}),{code:'teloa/dependency-unavailable'});assert.equal(received.length,1)
 const current=await f.app.saveCredential(f.owner,{...change,requestId:randomUUID(),expectedVersion:pending.version,action:'confirm'})
 waiting!.end('{"ok":true}')
 await assert.rejects(inflight,error=>error instanceof WorkError&&error.details?.reason==='application-outcome-unknown')
 assert.match(await task.execute('request',{path:'/held'},callId),/unknown/)
 assert.match(body(await task.execute('request',{path:'/ok'})),/ok/)
 assert.deepEqual(received,[{path:'/held',authorization:'Bearer '+oldToken},{path:'/ok',authorization:'Bearer '+nextToken}])
 const audit=(await pool.query('select credential_id,material_revision,outcome from teloa_application_call_audit where owner_id=$1 and run_id=$2 order by material_revision',[f.owner,task.run.id])).rows
 assert.deepEqual(audit,[{credential_id:original.id,material_revision:original.materialRevision,outcome:'unknown'},{credential_id:original.id,material_revision:current.materialRevision,outcome:'complete'}])
})

test('执行器控制材料与代码缓存不能经模型文件入口访问；缺失、不安全或软链接令牌拒绝',async t=>{
 const root=await mkdtemp('/tmp/teloa-executor-client-');t.after(()=>rm(root,{recursive:true,force:true}));await assert.rejects(readApplicationExecutor(root),{code:'teloa/dependency-unavailable'});await mkdir(join(root,'executor'),{mode:0o700})
 const file=join(root,'executor','control.token'),token=randomBytes(32).toString('hex');await writeFile(file,token,{mode:0o600});assert.equal((await readApplicationExecutor(root)).token,token)
 const roots=protectedRootsFor({providerPaths:[],runtimeRoot:root,env:{}})
 for(const path of [file,join(root,'executor','control.sock'),join(root,'application-programs','package','entry.js')])assert.ok(guardDecision({file_path:path},{toolName:'read',cwd:root,roots,known:[],env:{},home:root}))
 assert.equal(guardDecision({file_path:join(root,'skills','ordinary','SKILL.md')},{toolName:'read',cwd:root,roots,known:[],env:{},home:root}),undefined)
 await chmod(file,0o644);await assert.rejects(readApplicationExecutor(root));await rm(file);await writeFile(join(root,'elsewhere'),token,{mode:0o600});await symlink(join(root,'elsewhere'),file);await assert.rejects(readApplicationExecutor(root))
})

test('程序不能用不同大小写的查询鉴权字段换账号，实际请求只保留平台绑定的 API Key',{timeout:120000},async t=>{
 const paths:string[]=[],server=createServer(async(req,res)=>{for await(const _ of req){}paths.push(req.url!);res.setHeader('content-type','application/json');res.end(JSON.stringify({path:req.url}))});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(async()=>{server.closeAllConnections();await new Promise<void>(resolve=>server.close(()=>resolve()))})
 const f=await fixture(t,{script:networkProgram,queryKey:true,baseUrl:'http://127.0.0.1:'+(server.address() as {port:number}).port+'/api'}),worker=await f.employee('查询鉴权员工');await f.permit('grant',0);await f.discover(worker);await f.enable(worker,['request']);const task=await f.work(worker),expected=await f.app.resolveIdentity(f.owner,worker.binding.subject,f.connection.id),secret=(await f.app.materials.read(f.owner,expected.materialId!)).key!
 const result=await task.execute('request',{path:'/query?APIKEY=wrong&ApiKey=also-wrong&format=json'}),url=new URL(paths[0]!,'http://test')
 assert.equal(url.pathname,'/api/query');assert.deepEqual([...url.searchParams],[['format','json'],['ApiKey',secret]]);assert.equal(result.includes(secret),false)
})

test('业务域管理对话发现本地 MCP 时沿当前事务复核，既不递归排队也不绕过会话检查',{timeout:30000},async t=>{
 const f=await fixture(t,{script:networkProgram,scope:'SOC'}),worker=await f.employee('业务域员工');await f.permit('grant',0)
 let valid=true,inTransaction=0;const management={scope:'SOC',sessionId:randomUUID(),instructionId:randomUUID(),assertCurrent:async()=>{if(!valid)throw new WorkError('teloa/forbidden','业务域会话已切换')}},service=new ApplicationManagementService(f.app,f.grants),target={roleId:worker.role.id,connectionId:f.connection.id},view=await service.get(f.owner,target,management),guard=await service.discoveryGuard(f.owner,{...target,expectedDigest:view.digest},management)
 const request={requestId:randomUUID(),subject:worker.binding.subject,connectionId:f.connection.id},catalog=await f.runtime.discover(request,async db=>{if(db)inTransaction++;await guard(db)},AbortSignal.timeout(15000))
 assert.equal(catalog.state,'ready');assert.ok(inTransaction>=1);assert.deepEqual(await f.containers(),[])
 valid=false;const before=f.preparations();await assert.rejects(f.runtime.discover({...request,requestId:randomUUID()},guard),{code:'teloa/forbidden'});assert.equal(f.preparations(),before)
})
