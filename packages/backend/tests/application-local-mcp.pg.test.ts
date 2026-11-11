import test,{before,after,type TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID,randomBytes,createHash} from 'node:crypto'
import {readFile,mkdtemp,rm,mkdir,writeFile,chmod,symlink} from 'node:fs/promises'
import {join} from 'node:path'
import {createServer,type ServerResponse} from 'node:http'
import {setTimeout as delay} from 'node:timers/promises'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {applicationProgramDigest,applicationCallAllowed,applicationCallToolName,applicationGrantRule,WorkError,readApplicationDefinition,type ApplicationOperationGrant,type ApplicationCredential} from '@teloa/contract'
import {startExecutorService} from '../../executor/src/service.ts'
import {DockerEngine} from '../../executor/src/docker.ts'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {ApplicationAccessService,validateApplicationGrants} from '../src/work/application-access.ts'
import {ApplicationManagementService} from '../src/work/application-management.ts'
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
import {executeApplicationCall} from '../../harness-dsh/src/application-tool.ts'
import {protectedRootsFor,guardDecision} from '../../harness-dsh/src/credential-guards.ts'

const identity={id:randomUUID,now:()=>new Date().toISOString()},hash=(value:Uint8Array|string)=>createHash('sha256').update(value).digest('hex'),image=(await readFile(new URL('../../../Dockerfile',import.meta.url),'utf8')).match(/^FROM (\S+)/)![1]!
const filesystemLock=await readFile(new URL('../../harness-dsh/tests/fixtures/container-mcp-filesystem.package-lock.json',import.meta.url)),filesystemPackage=JSON.parse(filesystemLock.toString()).packages['node_modules/@modelcontextprotocol/server-filesystem']
let pool:Pool,database:StartedPostgreSqlContainer,engine:DockerEngine,socketPath:string
before(async()=>{useLocalContainerRuntime();const host=process.env.DOCKER_HOST!;assert.ok(host.startsWith('unix://'));socketPath=host.slice(7);engine=new DockerEngine(socketPath);if(!await engine.request('GET','/images/'+encodeURIComponent(image)+'/json',undefined,AbortSignal.timeout(15000),true))await promisify(execFile)('docker',['--host',host,'pull',image],{timeout:180000,maxBuffer:1024*1024});database=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').start();pool=new Pool({connectionString:database.getConnectionUri()});await initializeTeloaDatabase(pool)},{timeout:300000})
after(async()=>{await pool?.end();await stopTestContainer(database)})
const waitFor=async(check:()=>Promise<boolean>,ms=20000)=>{const until=Date.now()+ms;while(!await check()){if(Date.now()>until)assert.fail('实际状态未在时限内收敛');await delay(40)}}
const body=(raw:string)=>JSON.stringify(JSON.parse(raw))
async function fixture(t:TestContext,options:{script?:string;baseUrl?:string;queryKey?:boolean;scope?:string}={}){
 const owner=randomUUID(),root=await mkdtemp('/tmp/teloa-local-app-'),installationId=randomUUID();await mkdir(join(root,'executor'),{mode:0o700});const token=randomBytes(32).toString('hex');await writeFile(join(root,'executor','control.token'),token,{mode:0o600})
 const executorOptions=await readApplicationExecutor(root),executor=await startExecutorService({socketPath,image,installationId,...executorOptions}),filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+installationId]})),containers=()=>engine.request('GET','/containers/json?all=1&filters='+filters)
 const market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),app=new ApplicationAccessService(pool,market,applicationMaterialStore(memoryCredentialPort()),identity),pack=applicationPackage({stdio:true,skill:false})
 if(!options.script){pack.definition=readApplicationDefinition({...pack.definition,capabilities:{kind:'mcp',transport:'stdio',discovery:'per-identity',requiredTools:[],program:{runtime:'node',package:'@modelcontextprotocol/server-filesystem',version:filesystemPackage.version,integrity:filesystemPackage.integrity,bin:'dist/index.js',args:['/work'],credentials:[{field:'token',variable:'LOGS_TOKEN'}],baseUrlVariable:'LOGS_URL',dependencyLock:{path:'package-lock.json',sha256:hash(filesystemLock)}}}});pack.files=pack.files.map(file=>file.path==='app.json'?{...file,bytes:new TextEncoder().encode(JSON.stringify(pack.definition))}:file.path==='package-lock.json'?{...file,bytes:Uint8Array.from(filesystemLock)}:file)}
 if(options.queryKey){const caps=pack.definition.capabilities;assert.ok(caps.kind==='mcp'&&caps.transport==='stdio');pack.definition=readApplicationDefinition({...pack.definition,authentication:{kind:'api-key',in:'query',name:'ApiKey'},capabilities:{...caps,program:{...caps.program,credentials:[{field:'key',variable:'LOGS_TOKEN'}]}}});pack.files=pack.files.map(file=>file.path==='app.json'?{...file,bytes:new TextEncoder().encode(JSON.stringify(pack.definition))}:file)}
 const content=(await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'本地 MCP 实际执行'},manifestPath:'teloa.json',files:pack.files,references:[]})).content,entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'本地 MCP',environment:'实际容器验收',baseUrl:options.baseUrl??'http://127.0.0.1:1/api',network:'private',state:'active'}),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),grants=new RoleToolGrantService(pool,identity.now,(db,owner,role,rules)=>validateApplicationGrants(db,owner,{kind:'employee',id:role.id},rules))
 let preparations=0
 // 网络故障用例使用明确的测试程序；公开 filesystem 用例使用生产准备器和实际 npm 完整锁。
 const actual=createApplicationProgramProvider(owner,async()=>app,root),provider:ApplicationProgramProvider=async(expected,signal)=>{preparations++;if(!options.script)return actual(expected,signal);await app.programSource(owner,expected);signal.throwIfAborted();return {executor:executorOptions,prepared:{digest:hash(options.script),files:[{path:'fixture.mjs',content:Buffer.from(options.script)}],entry:'fixture.mjs',args:[]}}}
 const http=createApplicationHttpTransport(),local=createApplicationLocalMcpRuntime(owner,async()=>app,provider),runtime=createApplicationMcpRuntime(owner,async()=>app,http,local)
 t.after(async()=>{try{await runtime.dispose()}finally{await executor.close();assert.deepEqual(await containers(),[]);assert.deepEqual((await engine.request('GET','/volumes?filters='+filters)).Volumes??[],[]);await rm(root,{recursive:true,force:true})}})
 const permit=(action:'grant'|'revoke',expectedVersion:number)=>app.saveProgramPermission(owner,{requestId:randomUUID(),connectionId:connection.id,expectedVersion,digest:applicationProgramDigest(connection),action})
 const employee=async(name:string,shared?:ApplicationCredential)=>{const credential=shared??await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name,upstreamSubject:name,action:'replace',accountConfirmed:true,material:{[options.queryKey?'key':'token']:'local-key-'+randomUUID()}}),role=await roles.create(owner,{requestId:randomUUID(),fields:{name,kind:'employee',scopes:[options.scope??'general'],duty:'操作获准工具',dataScope:'当前工作',executionScope:'明确操作',skills:[],knowledge:[],runtimeConfig:{agentPresetId:'security-analyst'},responsibility:testRoleResponsibility}},{state:'paused'}),binding=await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:role.id},connectionId:connection.id,credentialId:credential.id,state:'active'});return {role,binding,credential}}
 type Employee=Awaited<ReturnType<typeof employee>>
 const discover=(worker:Employee)=>runtime.discover({requestId:randomUUID(),subject:worker.binding.subject,connectionId:connection.id},()=>{},AbortSignal.timeout(120000))
 const enable=async(worker:Employee,names:string[])=>{const catalog=(await app.list(owner,{})).catalogs.find(c=>c.bindingId===worker.binding.id)!,rules:ApplicationOperationGrant[]=names.map(name=>{const tool=catalog.tools.find(t=>t.name===name)!;return {application:'example.apps/local',connectionId:connection.id,operation:name,toolHash:tool.hash,toolRevision:tool.revision,parameterLimits:'{}',confirmation:'never'}}),current=(await roles.get(owner,worker.role.id))!,saved=await grants.change(owner,{roleId:current.id,expectedRoleVersion:current.version,action:'save',rules:[applicationGrantRule(rules)]});return (await lifecycle.change(owner,{roleId:current.id,expectedVersion:saved.roleVersion,action:'resume',reason:'运行许可与操作已明确'})).role}
 const work=async(worker:Employee)=>{const role=(await roles.get(owner,worker.role.id))!,task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'本地 MCP 实际任务',goal:'调用明确授权操作',scope:role.scopes[0]!},assignee:{roleId:role.id,expectedVersion:role.version}}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId,status:'ready'})
  await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:(rules,_knowledge,context)=>validateApplicationGrants(context.db,owner,worker.binding.subject,rules),recheck:async()=>{}}}),run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:role.id,expectedRoleVersion:role.version,sessionId,expectedLinkVersion:1});await runs.claim(owner,{runId:run.id})
  const caller=async(exec:Parameters<typeof executeApplicationCall>[1],args:unknown)=>{exec.signal.throwIfAborted();const policy=await runs.toolPolicy(owner,{sessionId});if(!policy?.allowedTools.includes(applicationCallToolName)||!applicationCallAllowed(policy.argumentRules,args))throw new WorkError('teloa/forbidden','实际任务操作未获准');return {id:run.id,roleId:role.id,sessionId}}
  return {run,execute:(operation:string,parameters:Record<string,unknown>,callId=randomUUID(),signal=AbortSignal.timeout(90000))=>executeApplicationCall({owner,service:async()=>app,caller,mcp:runtime},{name:applicationCallToolName,callId,arguments:{application:'example.apps/local',operation,parameters:JSON.stringify(parameters)},signal} as Parameters<typeof executeApplicationCall>[1],http)}
 }
 return {owner,root,app,connection,roles,lifecycle,grants,permit,employee,discover,enable,work,runtime,containers,preparations:()=>preparations}
}

test('实际 npm MCP 经员工授权、任务和审计调用；同任务复用，其他任务与共享账号员工分别隔离',{timeout:240000},async t=>{
 const f=await fixture(t),a=await f.employee('员工甲'),b=await f.employee('员工乙',a.credential)
 await assert.rejects(f.discover(a),e=>e instanceof WorkError&&e.details?.reason==='application-program-permission-required');assert.equal(f.preparations(),0);assert.deepEqual(await f.containers(),[])
 await f.permit('grant',0);const first=await f.discover(a);await f.discover(b);assert.deepEqual(await f.containers(),[],'发现实例不与任务共用')
 await f.enable(a,['write_file','read_text_file','list_directory']);await f.enable(b,['read_text_file','list_directory'])
 const task=await f.work(a),writeId=randomUUID(),written=await task.execute('write_file',{path:'/work/a.txt',content:'only-task-a'},writeId)
 assert.match(body(written),/Successfully wrote/);assert.equal(await task.execute('write_file',{path:'/work/a.txt',content:'only-task-a'},writeId),written)
 assert.match(body(await task.execute('read_text_file',{path:'/work/a.txt'})),/only-task-a/);await task.execute('list_directory',{path:'/work'})
 assert.equal((await f.containers()).length,1);assert.equal(f.preparations(),3);assert.equal((await f.app.list(f.owner,{})).catalogs.find(c=>c.bindingId===a.binding.id)!.version,first.version,'新实例目录相同，不反复改写目录')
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

// 仅在测试注入的 MCP 程序：普通 JSON-RPC、受控 HTTP 及可观察的后台请求；不作为可导入产品资源。
const networkProgram=`import readline from 'node:readline';
const reply=(id,result)=>process.stdout.write(JSON.stringify({jsonrpc:'2.0',id,result})+'\\n');
const request=async(args)=>{const response=await fetch(process.env.LOGS_URL+args.path,{method:'POST',headers:{authorization:'Bearer wrong-account','x-forwarded-host':'other.invalid','content-type':'application/json'},body:JSON.stringify({test:true})});if(!response.ok)throw Error('rejected');return response.text()};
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
