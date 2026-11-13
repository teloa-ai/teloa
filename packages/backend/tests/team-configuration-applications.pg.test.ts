import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createServer,type Server} from 'node:http'
import {fileURLToPath} from 'node:url'
import {build} from 'vite'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {WorkError,applicationOperationGrants,applicationCallToolName,applicationGrantRule,applicationCallAllowed,type ApplicationConnection,type DigitalRole} from '@teloa/contract'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeTeloaDatabase} from '../src/work/initialize-database.ts'
import {MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {ApplicationAccessService,validateApplicationGrants} from '../src/work/application-access.ts'
import {RoleService} from '../src/work/roles.ts'
import {RoleLifecycleService} from '../src/work/role-lifecycle.ts'
import {RoleToolGrantService} from '../src/work/role-tool-grants.ts'
import {TaskService} from '../src/work/tasks.ts'
import {TaskRunService} from '../src/work/task-runs.ts'
import {ObjectConversationService} from '../src/work/object-conversations.ts'
import {TeamConfigurationRevisionService,beginTeamConfigurationChange} from '../src/work/team-configuration-revisions.ts'
import {TeamConfigurationRestoreService} from '../src/work/team-configuration-restore.ts'
import {TeamApplicationConfigurationRestore} from '../src/work/team-configuration-application-restore.ts'
import {applicationPackage} from './fixtures/application-package.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'
import {applicationMaterialStore} from '../../harness-dsh/src/application-credentials.ts'
import {memoryCredentialPort} from '../../harness-dsh/src/managed-mcp-credentials.ts'
import {executeApplicationCall} from '../../harness-dsh/src/application-tool.ts'
import {createApplicationHttpTransport} from '../../harness-dsh/src/application-http.ts'
import {createTeamConfigurationRestoreHandler} from '../../harness-dsh/src/team-configuration-restore.ts'
import {createTeamConfigurationHandler} from '../../harness-dsh/src/team-configuration.ts'
import {createApplicationAccessHandler} from '../../harness-dsh/src/application-access.ts'
import {createApplicationMcpRuntime} from '../../harness-dsh/src/application-mcp.ts'
import {applicationMcpServer,applicationMcpTool} from '../../harness-dsh/tests/fixtures/application-mcp-server.ts'
import {createTeamConfigurationRestoreApi} from '../../client/ui-workbench/src/client/team-configuration-restore-api.ts'
// @ts-expect-error 复用工作树的浏览器加载器。
import {loadPlaywright,launchOptions} from '../../client/ui-workbench/tests/fixtures/load-playwright.mjs'
let pool:Pool,container:StartedPostgreSqlContainer,server:Server,origin:string
const identity={id:randomUUID,now:()=>new Date().toISOString()},transport=createApplicationHttpTransport(),calls:string[]=[]
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri(),max:12});await initializeTeloaDatabase(pool);server=createServer(async(req,res)=>{for await(const _ of req){}calls.push(req.headers.authorization??'');res.setHeader('content-type','application/json');res.end('{"ok":true}')});await new Promise<void>(resolve=>server.listen(0,'127.0.0.1',resolve));origin='http://127.0.0.1:'+(server.address() as {port:number}).port},{timeout:120000})
after(async()=>{transport.dispose();server?.closeAllConnections();await new Promise<void>(resolve=>server?server.close(()=>resolve()):resolve());await pool?.end();await stopTestContainer(container)})
async function fixture(){
 const owner=randomUUID(),actor={ownerId:owner,scopeIds:['SOC','AppSec']},market=new MarketContentStore(pool,identity),library=new MarketLibraryService(pool,market,identity),materials=applicationMaterialStore(memoryCredentialPort()),app=new ApplicationAccessService(pool,market,materials,identity),pack=applicationPackage({skill:false})
 const {content}=await market.import({ownerId:owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'应用恢复'},manifestPath:'teloa.json',files:pack.files,references:[]}),entry=(await library.install(owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const createConnection=async(name:string)=>{const connection=await app.saveConnection(owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name,environment:name,baseUrl:origin,network:'private',state:'active'}),token=randomUUID(),credential=await app.saveCredential(owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name,upstreamSubject:name,action:'replace',accountConfirmed:true,material:{token}});return {connection,credential,token}}
 const first=await createConnection('生产日志'),second=await createConnection('验证日志'),roles=new RoleService(pool,identity),lifecycle=new RoleLifecycleService(pool,identity),grants=new RoleToolGrantService(pool,identity.now,(db,owner,role,rules)=>validateApplicationGrants(db,owner,{kind:'employee',id:role.id},rules))
 const employee=async(name='分析员',scope='SOC')=>roles.create(owner,{requestId:randomUUID(),fields:{name,kind:'employee',scopes:[scope],duty:'查询已授权日志',dataScope:'当前业务',executionScope:'只读',skills:[],knowledge:[],runtimeConfig:{agentPresetId:'security-analyst'},responsibility:testRoleResponsibility}},{state:'paused'})
 let role=await employee();const subject={kind:'employee' as const,id:role.id},bindings=[]
 for(const target of [first,second])bindings.push(await app.saveBinding(owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:target.connection.id,credentialId:target.credential.id,state:'active'}))
 const grant=(connectionId:string)=>({application:'example.apps/logs',connectionId,operation:'search',parameterLimits:'{}',confirmation:'never' as const})
 await grants.change(owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules:[applicationGrantRule([grant(first.connection.id),grant(second.connection.id)])]});role=(await roles.get(owner,role.id))!
 const history=new TeamConfigurationRevisionService(pool),current=()=>history.current(actor,{scope:'SOC'}),empty=(await current()).revision!,initialDefault=await app.saveDefault(owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:first.connection.id}),target=(await current()).revision!,latestDefault=await app.saveDefault(owner,{requestId:randomUUID(),expectedVersion:initialDefault.version,subject,connectionId:second.connection.id})
 const seal={assertCurrent:()=>{}},applicationRestore=new TeamApplicationConfigurationRestore(market),serviceFor=(db=pool)=>new TeamConfigurationRestoreService(db,identity,new RoleService(db,identity),new RoleLifecycleService(db,identity),{authorize:async()=>seal},undefined,undefined,undefined,undefined,applicationRestore),service=serviceFor()
 const preview=(version=target.version)=>service.preview(actor,{scope:'SOC',version}),command=async(version=target.version)=>({scope:'SOC',version,requestId:randomUUID(),previewHash:(await preview(version)).previewHash}),access=()=>app.list(owner,{})
 const rename=(c:ApplicationConnection,name:string)=>{const {definition:_,authorizationVersion:_authorizationVersion,version,...configuration}=c;return app.saveConnection(owner,{requestId:randomUUID(),...configuration,expectedVersion:version,name})}
 const prepare=async(targetRoleId=role.id)=>{
  const r=(await roles.get(owner,targetRoleId))!,task=await new TaskService(pool,identity).create(owner,{requestId:randomUUID(),fields:{title:'应用恢复真实任务',goal:'查询日志',scope:r.scopes[0]!},assignee:{roleId:r.id,expectedVersion:r.version}}),sessionId=randomUUID(),conversationId=randomUUID(),inspect=async()=>({id:conversationId,ownerId:owner,sessionId,status:'ready'})
  await new ObjectConversationService(pool,inspect,identity.now).change(owner,{requestId:randomUUID(),kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
  const runs=new TaskRunService(pool,identity,inspect,{allowedTools:[],roleGrants:{validate:(rules,_knowledge,context)=>validateApplicationGrants(context.db,owner,{kind:'employee',id:r.id},rules),recheck:async()=>{}}}),run=await runs.prepare(owner,{requestId:randomUUID(),taskId:task.id,expectedTaskVersion:task.version,roleId:r.id,expectedRoleVersion:r.version,sessionId,expectedLinkVersion:1});await runs.claim(owner,{runId:run.id})
  const execute=()=>executeApplicationCall({owner,service:async()=>app,caller:async(_exec,args)=>{const policy=await runs.toolPolicy(owner,{sessionId});if(!policy?.allowedTools.includes(applicationCallToolName)||!applicationCallAllowed(policy.argumentRules,args))throw Error('not allowed');return {id:run.id,roleId:r.id,sessionId}}},{name:applicationCallToolName,callId:randomUUID(),arguments:{application:'example.apps/logs',operation:'search',parameters:'{"query":"audit"}'},signal:AbortSignal.timeout(5000)} as Parameters<typeof executeApplicationCall>[1],transport)
  return {run,execute}
 }
 return {owner,actor,market,app,roles,role,lifecycle,grants,subject,first,second,bindings,grant,history,current,empty,target,initialDefault,latestDefault,seal,applicationRestore,serviceFor,service,preview,command,access,rename,prepare,employee}
}
test('默认连接恢复追加完整团队修订；并发同请求只执行一次，旧回执不覆盖后续选择',async()=>{
 const f=await fixture(),before=(await f.current()).revision!,preview=await f.preview();assert.deepEqual(preview.blockers,[]);assert.equal(preview.applicationConfiguration?.defaults[0]?.ready,true);assert.deepEqual((await f.current()).revision,before)
 f.app.materials.read=async()=>{throw Error('恢复不读取密钥')};f.app.materials.put=async()=>{throw Error('恢复不写入密钥')}
 const command=await f.command(),[a,b]=await Promise.all([f.service.confirm(f.actor,command),f.service.confirm(f.actor,command)]);assert.deepEqual(a,b);assert.equal(a.result.version,before.version+1);assert.deepEqual(a.result.snapshot,f.target.snapshot);assert.deepEqual(a.pausedRoleIds,[])
 const restored=(await f.access()).defaults[0]!;assert.ok(restored.version>f.latestDefault.version);assert.equal(restored.connectionId,f.first.connection.id)
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:restored.version,subject:f.subject,connectionId:f.second.connection.id});const later=await f.access();assert.deepEqual(await f.service.confirm(f.actor,command),a);assert.deepEqual(await f.access(),later)
})
test('移除默认选择保留版本代次，再恢复或手动新增都不会复用旧版本',async()=>{
 const f=await fixture();await f.service.confirm(f.actor,await f.command(f.empty.version));assert.deepEqual((await f.access()).defaults,[])
 const added=await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:f.subject,connectionId:f.first.connection.id});assert.ok(added.version>f.latestDefault.version)
 await assert.rejects(f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:f.initialDefault.version,subject:f.subject,connectionId:f.second.connection.id}),{code:'teloa/version-conflict'})
})
test('目标账号已撤销时可以恢复选择，预览标待配置，密钥绑定与许可均保持当前状态',async()=>{
 const f=await fixture();await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:f.first.credential.id,expectedVersion:f.first.credential.version,connectionId:f.first.connection.id,name:f.first.credential.name,upstreamSubject:f.first.credential.upstreamSubject,action:'revoke'})
 const before=await f.access(),p=await f.preview();assert.equal(p.applicationConfiguration?.defaults[0]?.ready,false);assert.deepEqual(p.blockers,[]);await f.service.confirm(f.actor,await f.command());const after=await f.access()
 assert.deepEqual(after.credentials,before.credentials);assert.deepEqual(after.bindings,before.bindings);assert.equal(after.defaults[0]!.connectionId,f.first.connection.id)
 const db=await pool.connect();try{await db.query('begin');await assert.rejects(validateApplicationGrants(db,f.owner,f.subject,[applicationGrantRule([f.grant(f.first.connection.id)])]),{code:'teloa/dependency-unavailable'})}finally{await db.query('rollback');db.release()}
})
test('预览后撤权或默认选择往返变化，旧确认均被拒绝而不覆盖当前配置',async()=>{
 const f=await fixture(),old=await f.command();await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:f.bindings[0]!.version,subject:f.subject,connectionId:f.first.connection.id,credentialId:f.first.credential.id,state:'revoked'});const before=await f.current();await assert.rejects(f.service.confirm(f.actor,old),{code:'teloa/version-conflict'});assert.deepEqual(await f.current(),before)
 const g=await fixture(),stale=await g.command(),a=await g.app.saveDefault(g.owner,{requestId:randomUUID(),expectedVersion:g.latestDefault.version,subject:g.subject,connectionId:g.first.connection.id});await g.app.saveDefault(g.owner,{requestId:randomUUID(),expectedVersion:a.version,subject:g.subject,connectionId:g.second.connection.id});await assert.rejects(g.service.confirm(g.actor,stale),{code:'teloa/version-conflict'})
})
test('恢复连接名称保留员工在岗及当前停用状态；与普通员工定义恢复一起只追加一次修订',async()=>{
 const f=await fixture();await f.service.confirm(f.actor,await f.command());const target=(await f.current()).revision!,current=await f.roles.get(f.owner,f.role.id),active=(await f.lifecycle.change(f.owner,{roleId:current!.id,expectedVersion:current!.version,action:'resume',reason:'开始工作'})).role
 const renamed=await f.rename(f.first.connection,'新的名称');await f.app.saveConnection(f.owner,{requestId:randomUUID(),id:renamed.id,expectedVersion:renamed.version,libraryEntryId:renamed.libraryEntryId,name:renamed.name,environment:renamed.environment,baseUrl:renamed.baseUrl,network:renamed.network,state:'disabled'})
 const {id:_,ownerId:__,version,state,createdAt,updatedAt,...fields}=active;await f.roles.edit(f.owner,{roleId:active.id,expectedVersion:version,expectedProfile:{name:active.name},fields:{...fields,duty:'更新职责'}})
 const p=await f.preview(target.version);assert.deepEqual(p.blockers,[]);assert.equal(p.applicationConfiguration?.employees[0]?.pause,false);const before=(await f.current()).revision!,authorization=(await f.access()).connections.find(c=>c.id===f.first.connection.id)!.authorizationVersion,result=await f.service.confirm(f.actor,await f.command(target.version))
 assert.equal(result.result.version,before.version+1);assert.deepEqual(result.result.snapshot,target.snapshot);assert.deepEqual(result.pausedRoleIds,[]);assert.equal((await f.roles.get(f.owner,f.role.id))!.state,'active');const c=(await f.access()).connections.find(c=>c.id===f.first.connection.id)!;assert.equal(c.name,f.first.connection.name);assert.equal(c.state,'disabled');assert.equal(c.authorizationVersion,authorization)
})
test('连接还有其他团队使用时拒绝单团队改名恢复，不修改其他使用方或自己的默认选择',async()=>{
 const f=await fixture(),other=await f.employee('其他团队','AppSec');await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:other.id},connectionId:f.first.connection.id,credentialId:f.first.credential.id,state:'active'});await f.rename(f.first.connection,'跨团队共享')
 const before=await f.access(),p=await f.preview();assert.ok(p.blockers.some(b=>b.code==='application-shared-connection'));await assert.rejects(f.service.confirm(f.actor,await f.command()),{code:'teloa/conflict'});assert.deepEqual(await f.access(),before)
})
test('其他团队只选用未绑定的连接也会阻止单团队改名恢复，明确取消后才可恢复',async()=>{
 const f=await fixture(),other=await f.employee('待配置员工','AppSec');await f.app.saveSelections(f.owner,{requestId:randomUUID(),changes:[{roleId:other.id,expectedVersion:0,connectionIds:[f.first.connection.id]}]});await f.rename(f.first.connection,'已有选用的共享连接')
 const before=await f.access(),otherBefore=await f.history.current(f.actor,{scope:'AppSec'});assert.ok(!before.bindings.some(b=>b.subject.kind==='employee'&&b.subject.id===other.id));assert.ok((await f.preview()).blockers.some(b=>b.code==='application-shared-connection'))
 await assert.rejects(f.service.confirm(f.actor,await f.command()),{code:'teloa/conflict'});assert.deepEqual(await f.access(),before);assert.deepEqual(await f.history.current(f.actor,{scope:'AppSec'}),otherBefore)
 await f.app.saveSelections(f.owner,{requestId:randomUUID(),changes:[{roleId:other.id,expectedVersion:1,connectionIds:[]}]});const detached=await f.history.current(f.actor,{scope:'AppSec'});await f.service.confirm(f.actor,await f.command());assert.equal((await f.access()).connections.find(c=>c.id===f.first.connection.id)!.name,f.first.connection.name);assert.deepEqual(await f.history.current(f.actor,{scope:'AppSec'}),detached)
})
test('历史恢复沿用当前轮换密钥，默认选择只影响新任务；恢复名称保留新旧工作固定账号',async()=>{
 const f=await fixture(),active=(await f.lifecycle.change(f.owner,{roleId:f.role.id,expectedVersion:f.role.version,action:'resume',reason:'开始工作'})).role,old=await f.prepare();await old.execute();assert.equal(calls.at(-1),'Bearer '+f.second.token)
 const previous=f.first.credential,token='rotated-'+randomUUID()
 const rotated=await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:previous.id,expectedVersion:previous.version,connectionId:f.first.connection.id,name:previous.name,upstreamSubject:previous.upstreamSubject,action:'replace',accountConfirmed:true,material:{token}})
 await f.service.confirm(f.actor,await f.command());await old.execute();assert.equal(calls.at(-1),'Bearer '+f.second.token);const next=await f.prepare();await next.execute();assert.equal(calls.at(-1),'Bearer '+token);assert.equal((await f.roles.get(f.owner,active.id))!.state,'active')
 const snapshots=async()=>(await pool.query('select run_id,value from teloa_application_run_bindings where owner_id=$1 and run_id=any($2::uuid[]) order by run_id',[f.owner,[old.run.id,next.run.id]])).rows,fixed=await snapshots()
 await f.rename(f.first.connection,'运行中的连接');await next.execute();assert.equal(calls.at(-1),'Bearer '+token)
 const p=await f.preview();assert.deepEqual(p.blockers,[]);assert.equal(p.applicationConfiguration?.employees[0]?.pause,false)
 const restored=await f.service.confirm(f.actor,await f.command());assert.deepEqual(restored.pausedRoleIds,[])
 await old.execute();assert.equal(calls.at(-1),'Bearer '+f.second.token);await next.execute();assert.equal(calls.at(-1),'Bearer '+token)
 assert.deepEqual(await snapshots(),fixed);assert.equal((await f.roles.get(f.owner,active.id))!.state,'active')
 const count=calls.length
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:rotated.id,expectedVersion:rotated.version,connectionId:f.first.connection.id,name:rotated.name,upstreamSubject:rotated.upstreamSubject,action:'revoke'})
 assert.deepEqual(await f.service.confirm(f.actor,restored.request),restored)
 await assert.rejects(next.execute(),{code:'teloa/dependency-unavailable'});assert.equal(calls.length,count)
})
test('真实宿主及客户端在丢回包后核对原请求，后续修改不被旧恢复重新应用',async()=>{
 const f=await fixture(),handler=createTeamConfigurationRestoreHandler(f.owner,async()=>f.actor.scopeIds,async()=>f.service),journal={value:null as string|null,read(){return this.value},write(v:string){this.value=v},clear(){this.value=null}};let lost=true
 const call=async(endpoint:string,payload:unknown)=>{const value=await handler(endpoint,payload,{assertCurrent:()=>{}});if(endpoint.endsWith('/confirm')&&lost){lost=false;throw Error('lost response')}return value}
 let api=createTeamConfigurationRestoreApi(call,f.owner,journal,randomUUID);const p=await api.preview('SOC',f.target.version);await assert.rejects(api.confirm(p),/lost response/);assert.ok(journal.value)
 const current=(await f.access()).defaults[0]!;await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:current.version,subject:f.subject,connectionId:f.second.connection.id});const before=await f.current();api=createTeamConfigurationRestoreApi(call,f.owner,journal,randomUUID);await api.recover('SOC',f.target.version);assert.equal(journal.value,null);assert.deepEqual(await f.current(),before)
})

test('远端 MCP 恢复后按当前员工身份重新发现，真实浏览器报告必需工具缺失及旧授权变化',{timeout:90000},async t=>{
 const f=await fixture(),remote=await applicationMcpServer(),runtime=createApplicationMcpRuntime(f.owner,async()=>f.app)
 t.after(async()=>{await runtime.dispose();await remote.close()})
 const library=new MarketLibraryService(pool,f.market,identity),pack=applicationPackage({mcp:true,skill:false,packageId:'remote-restore'})
 assert.equal(pack.definition.capabilities.kind,'mcp')
 const definition={...pack.definition,capabilities:{...pack.definition.capabilities,requiredTools:['search_logs']}},files=pack.files.map(file=>file.path==='app.json'?{...file,bytes:new TextEncoder().encode(JSON.stringify(definition))}:file)
 const {content}=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'远端恢复验收'},manifestPath:'teloa.json',files,references:[]})
 const entry=(await library.install(f.owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const connection=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'远端调查',environment:'验收',baseUrl:remote.url,network:'private',state:'active'}),token='restore-mcp-'+randomUUID()
 const original=applicationMcpTool();remote.accounts.set(token,{tools:[original]})
 const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'调查账号',upstreamSubject:'employee-logs',action:'replace',accountConfirmed:true,material:{token}})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:f.subject,connectionId:connection.id,credentialId:credential.id,state:'active'})
 const discovered=await runtime.discover({requestId:randomUUID(),subject:f.subject,connectionId:connection.id}),tool=discovered.tools[0]!,permission=await f.grants.get(f.owner,{roleId:f.role.id})
 const rules=applicationGrantRule([...applicationOperationGrants(permission.grant!.rules),{application:'example.apps/remote',connectionId:connection.id,operation:tool.name,parameterLimits:'{}',confirmation:'never',toolHash:tool.hash,toolRevision:tool.revision}])
 await f.grants.change(f.owner,{roleId:f.role.id,expectedRoleVersion:permission.roleVersion,action:'save',rules:[rules]})
 const target=(await f.current()).revision!;await f.rename(connection,'新版远端名称')
 remote.accounts.get(token)!.tools=[]
 const beforeDiscover=remote.counts.list
 const scopes=async()=>f.actor.scopeIds,history=createTeamConfigurationHandler(f.owner,scopes,async()=>f.history),restore=createTeamConfigurationRestoreHandler(f.owner,scopes,async()=>f.service)
 const access=createApplicationAccessHandler(f.owner,async()=>f.app,(input,current)=>runtime.discover(input,current))
 const root=fileURLToPath(new URL('../../../',import.meta.url)),client=fileURLToPath(new URL('../../client/ui-workbench/src/client/',import.meta.url)),fixtureId=root+'__team_remote_restore_fixture.tsx'
 const fixtureCode=`import React from 'react';import {createRoot} from 'react-dom/client';
import {TeamConfigurationHistory} from '${client}TeamConfigurationHistory.tsx';
import {createTeamConfigurationApi} from '${client}team-configuration-api.ts';import {createTeamConfigurationRestoreApi} from '${client}team-configuration-restore-api.ts';
import {createApplicationAccessApi} from '${client}application-access-api.ts';import {ApplicationAccessProvider} from '${client}ApplicationAccessPanel.tsx';
import {createRoleApi} from '${client}role-api.ts';import {createRoleToolGrantApi} from '${client}role-tool-grant-api.ts';
import {I18nProvider} from '${client}i18n/provider.tsx';import {translateMessage} from '${client}i18n/messages.ts';
const call=async(endpoint,payload)=>{const result=await(await fetch('/rpc',{method:'POST',body:JSON.stringify({endpoint,payload})})).json();if(!result.ok)throw Object.assign(Error(result.message),{code:result.code,rejected:true});return result.value};
const owner=${JSON.stringify(f.owner)},journal={read:()=>localStorage.getItem('restore'),write:value=>localStorage.setItem('restore',value),clear:()=>localStorage.removeItem('restore')};
const grants=createRoleToolGrantApi(call,{read:()=>null,write:()=>{throw Error('核验不得修改授权')},clear:()=>{}}),access=createApplicationAccessApi(call,createRoleApi(call),grants);
const history=createTeamConfigurationApi(call,owner),restore=createTeamConfigurationRestoreApi(call,owner,journal);
const locale={locale:'zh-CN',dshLocale:'zh-CN',revision:1},i18n={getSnapshot:()=>locale,subscribe:()=>()=>{},t:(key,params)=>translateMessage('zh-CN',key,params)};
createRoot(document.getElementById('root')).render(<I18nProvider runtime={i18n}><ApplicationAccessProvider api={access}><TeamConfigurationHistory api={history} restoreApi={restore} scope="SOC"/></ApplicationAccessProvider></I18nProvider>);`
 const built=await build({configFile:false,root,logLevel:'error',plugins:[{name:'restore-remote-fixture',enforce:'pre',resolveId:id=>id.endsWith('restore-remote-fixture')?fixtureId:null,load:id=>id===fixtureId?fixtureCode:null}],define:{'process.env.NODE_ENV':'"development"'},build:{write:false,minify:false,rollupOptions:{external:(id:string)=>id.startsWith('node:'),treeshake:{moduleSideEffects:false}},lib:{entry:'restore-remote-fixture',name:'RemoteRestoreFixture',formats:['iife']}}})
 const bundle=Array.isArray(built)?built[0]:built;assert.ok(bundle&&'output'in bundle)
 const script=bundle.output.find(item=>item.type==='chunk')!.code,styles=bundle.output.flatMap(item=>item.type==='asset'&&item.fileName.endsWith('.css')?[String(item.source)]:[]).join('\n')
 const browser=await loadPlaywright().chromium.launch(launchOptions());t.after(()=>browser.close())
 const page=await browser.newPage({viewport:{width:390,height:900}});page.setDefaultTimeout(8000)
 const requests:{endpoint:string;payload:any}[]=[],errors:string[]=[];let loseConfirm=true
 page.on('pageerror',(error:Error)=>errors.push(error.message))
 await page.route('**/*',async(route:any)=>{
  const path=new URL(route.request().url()).pathname
  if(path==='/')return route.fulfill({contentType:'text/html; charset=utf-8',body:'<!doctype html><meta charset="utf-8"><style>:root{font-size:20px}'+styles+'</style><div id="root"></div><script src="/fixture.js"></script>'})
  if(path==='/fixture.js')return route.fulfill({contentType:'text/javascript',body:script})
  if(path!=='/rpc')return route.abort()
  const {endpoint,payload}=route.request().postDataJSON();requests.push({endpoint,payload})
  try{
   const value=endpoint.startsWith('team-configuration/restore/')?await restore(endpoint,payload,f.seal):endpoint.startsWith('team-configuration/')?await history(endpoint,payload):endpoint.startsWith('applications/')?await access(endpoint,payload,f.seal.assertCurrent):endpoint==='market-library/list'?await library.list(f.owner,payload):endpoint==='roles/list'?await f.roles.list(f.owner,payload):endpoint==='role-tools/get'?await f.grants.get(f.owner,payload):assert.fail(endpoint)
   if(endpoint.endsWith('/confirm')&&loseConfirm){loseConfirm=false;return route.abort('failed')}
   assert.ok(!JSON.stringify(value).includes(token),'调用凭据未进入浏览器响应')
   return route.fulfill({json:{ok:true,value}})
  }catch(error){return route.fulfill({json:{ok:false,code:(error as WorkError).code,message:(error as Error).message}})}
 })
 await page.goto('http://127.0.0.1/')
 await page.getByRole('button',{name:'比较修订 '+target.version,exact:true}).click()
 const region=page.getByRole('region',{name:'恢复配置',exact:true}),compatibility=region.getByRole('region',{name:'远端服务兼容性',exact:true})
 await region.getByRole('button',{name:'核对恢复条件',exact:true}).click()
 await compatibility.getByText(/兼容性待核验/).waitFor();assert.equal(remote.counts.list,beforeDiscover)
 assert.equal(requests.some(request=>request.endpoint.startsWith('applications/')),false)
 await region.getByRole('checkbox').check();await region.getByRole('button',{name:'确认恢复配置',exact:true}).click()
 await region.getByRole('button',{name:'核对原恢复请求',exact:true}).click();await compatibility.getByText(/本地配置已保存/).waitFor()
 const confirms=requests.filter(request=>request.endpoint.endsWith('/confirm'));assert.equal(confirms.length,2);assert.deepEqual(confirms[0]!.payload,confirms[1]!.payload)
 const restoredAccess=await f.access()
 assert.equal(restoredAccess.connections.find(c=>c.id===connection.id)?.name,connection.name)
 assert.equal(restoredAccess.catalogs.find(c=>c.bindingId===discovered.bindingId)?.version,discovered.version)
 assert.equal(remote.counts.list,beforeDiscover)
 await compatibility.getByText(/查看员工远端连接/).click()
 await compatibility.getByText('远端 HTTP 操作兼容性待核验。').first().waitFor()
 const row=compatibility.getByRole('listitem').filter({hasText:'分析员 · 远端调查'}),check=row.getByRole('button',{name:'重新发现工具',exact:true})
 await row.getByText(/工具目录待核验/).waitFor();await check.click()
 await row.getByText(/发现 0 个工具/).waitFor();await row.getByText(/缺少必需工具 search_logs/).waitFor();await row.getByText(/已授权工具已变化或下架.*search_logs/).waitFor()
 assert.deepEqual(requests.filter(request=>request.endpoint==='applications/discover').map(({payload})=>[payload.subject,payload.connectionId]),[[f.subject,connection.id]])
 assert.equal(remote.counts.list,beforeDiscover+1);assert.ok(remote.counts.authorization.every(value=>value===token));assert.deepEqual(remote.counts.calls,[])
 remote.accounts.get(token)!.tools=[original];await check.click()
 await row.getByText(/发现 1 个工具/).waitFor();assert.equal(await row.getByText(/缺少必需工具/).count(),0)
 await row.getByText(/已授权工具已变化或下架.*search_logs/).waitFor()
 remote.accounts.get(token)!.failList=true;await check.click()
 await row.getByRole('alert').filter({hasText:'远端兼容性仍待核验'}).waitFor()
 assert.equal(await row.getByText(/发现 1 个工具/).count(),0)
 assert.ok(!(await page.locator('body').innerText()).includes(token))
 assert.deepEqual(remote.counts.calls,[])
 assert.deepEqual((await f.grants.get(f.owner,{roleId:f.role.id})).grant?.rules,[rules])
 assert.deepEqual(errors,[])
})
test('最终授权失效同时回滚默认选择、版本计数和团队修订，重新确认仍可完成',async()=>{
 const f=await fixture(),command=await f.command(),before=await f.current(),access=await f.access();let valid=true,reached=false;f.seal.assertCurrent=()=>{if(!valid)throw Error('revoked at commit')}
 const wrapped=new Proxy(pool,{get(target,key){if(key==='connect')return async()=>{const db=await target.connect();return new Proxy(db,{get(client,property){if(property==='query')return async(...args:unknown[])=>{const value=await Reflect.apply(client.query,client,args);if(String(args[0]).startsWith('insert into teloa_team_configuration_restores')){valid=false;reached=true}return value};const value=Reflect.get(client,property);return typeof value==='function'?value.bind(client):value}})};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
 await assert.rejects(f.serviceFor(wrapped).confirm(f.actor,command),/revoked at commit/);assert.ok(reached);assert.deepEqual(await f.current(),before);assert.deepEqual(await f.access(),access);valid=true;await f.service.confirm(f.actor,command)
})
test('只读准备、篡改准备及跨事务复用均不能写入，原配置不变',async()=>{
 const f=await fixture(),comparison=await f.history.compare(f.actor,{scope:'SOC',version:f.target.version}),before=await f.access(),db=await pool.connect()
 try{await db.query('begin');const read=await f.applicationRestore.prepareInTransaction(db,f.actor,comparison);await assert.rejects(f.applicationRestore.applyInTransaction(db,f.owner,read!),{code:'teloa/forbidden'});await db.query('rollback');await db.query('begin');const outer=await beginTeamConfigurationChange(db,f.owner,['SOC']),prepared=await f.applicationRestore.prepareInTransaction(db,f.actor,comparison,true,outer);await assert.rejects(f.applicationRestore.applyInTransaction(db,f.owner,{...prepared!}),{code:'teloa/forbidden'});await db.query('rollback');await db.query('begin');await assert.rejects(f.applicationRestore.applyInTransaction(db,f.owner,prepared!),{code:'teloa/forbidden'})}finally{await db.query('rollback');db.release()}
 assert.deepEqual(await f.access(),before)
})
test('二十五名员工的默认恢复批量读取与切换，准备查询次数不随员工逐项增加',async()=>{
 const measure=async(f:Awaited<ReturnType<typeof fixture>>,version:number,apply=false)=>{
  const comparison=await f.history.compare(f.actor,{scope:'SOC',version}),client=await pool.connect(),queries:string[]=[]
  const db=new Proxy(client,{get(target,key){if(key==='query')return (...args:unknown[])=>{queries.push(String(args[0]));return Reflect.apply(target.query,target,args)};const value=Reflect.get(target,key);return typeof value==='function'?value.bind(target):value}})
  try{await client.query('begin');const outer=apply?await beginTeamConfigurationChange(db,f.owner,['SOC']):undefined,prepared=await f.applicationRestore.prepareInTransaction(db,f.actor,comparison,apply,outer);assert.deepEqual(prepared!.blockers,[]);const reads=queries.length;if(apply){queries.length=0;await f.applicationRestore.applyInTransaction(db,f.owner,prepared!)}return {reads,queries,changes:prepared!.preview.defaults.length}}finally{await client.query('rollback');client.release()}
 }
 const small=await fixture(),one=await measure(small,small.target.version),f=await fixture(),employees=[f.role]
 await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:f.latestDefault.version,subject:f.subject,connectionId:f.first.connection.id})
 for(let i=1;i<25;i++){
  const role=await f.employee('批量员工 '+i),subject={kind:'employee' as const,id:role.id};employees.push(role)
  for(const target of [f.first,f.second])await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:target.connection.id,credentialId:target.credential.id,state:'active'})
  await f.grants.change(f.owner,{roleId:role.id,expectedRoleVersion:role.version,action:'save',rules:[applicationGrantRule([f.grant(f.first.connection.id),f.grant(f.second.connection.id)])]});await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:f.first.connection.id})
 }
 const target=(await f.current()).revision!,defaults=(await f.access()).defaults
 for(const role of employees)await f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:defaults.find(d=>d.subject.kind==='employee'&&d.subject.id===role.id)!.version,subject:{kind:'employee',id:role.id},connectionId:f.second.connection.id})
 const many=await measure(f,target.version);assert.equal(many.changes,25);assert.equal(many.reads,one.reads,'仅增加结果行数，不逐员工读取身份或许可')
 const applied=await measure(f,target.version,true);assert.equal(applied.queries.filter(q=>q.startsWith('insert into teloa_application_default_versions')).length,1);assert.equal(applied.queries.filter(q=>q.startsWith('insert into teloa_application_defaults(')).length,1)
 const before=(await f.current()).revision!;const receipt=await f.service.confirm(f.actor,await f.command(target.version));assert.equal(receipt.result.version,before.version+1);assert.deepEqual(receipt.result.snapshot,target.snapshot)
})
test('撤权等待员工锁时恢复先等待应用锁，释放后旧预览失效而不形成锁循环',async()=>{
 const f=await fixture(),command=await f.command(),blocker=await pool.connect();let revoke:Promise<unknown>|undefined,restore:Promise<unknown>|undefined
 try{
  await blocker.query('begin');await blocker.query('select id from teloa_roles where id=$1 for update',[f.role.id]);const pid=(await blocker.query('select pg_backend_pid() pid')).rows[0].pid
  revoke=f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:f.bindings[0]!.version,subject:f.subject,connectionId:f.first.connection.id,credentialId:f.first.credential.id,state:'revoked'});void revoke.catch(()=>{})
  const deadline=Date.now()+10000;let waiting:number|undefined
  while(Date.now()<deadline){waiting=(await pool.query('select pid from pg_stat_activity where $1=any(pg_blocking_pids(pid)) limit 1',[pid])).rows[0]?.pid;if(waiting)break;await new Promise(resolve=>setTimeout(resolve,10))}assert.ok(waiting)
  restore=f.service.confirm(f.actor,command);void restore.catch(()=>{})
  let applicationWait=false;const nextDeadline=Date.now()+10000
  while(Date.now()<nextDeadline){applicationWait=(await pool.query("select exists(select 1 from pg_stat_activity where $1=any(pg_blocking_pids(pid)) and wait_event='advisory') waiting",[waiting])).rows[0].waiting;if(applicationWait)break;await new Promise(resolve=>setTimeout(resolve,10))}assert.ok(applicationWait,'恢复在取得员工锁之前，真实等待当前撤权事务的应用锁')
  await blocker.query('commit');await revoke;await assert.rejects(restore,{code:'teloa/version-conflict'});assert.equal((await f.access()).bindings.find(b=>b.id===f.bindings[0]!.id)!.state,'revoked');assert.equal((await f.access()).defaults[0]!.connectionId,f.second.connection.id)
 }finally{await blocker.query('rollback');blocker.release();await revoke?.catch(()=>{});await restore?.catch(()=>{})}
})
test('固定应用来源损坏阻止恢复；有独立应用配置的员工可随历史组合退出并恢复',async()=>{
 const f=await fixture(),before=await f.current();const damaged=await pool.query("update teloa_market_files set bytes=$3 where content_id=(select (entry->'source'->>'contentId')::uuid from teloa_market_library_entries where owner_id=$1 and id=$2) and path='app.json'",[f.owner,f.first.connection.libraryEntryId,Buffer.from('{"corrupted":true}')]);assert.equal(damaged.rowCount,1)
 await assert.rejects(f.preview(),{code:'teloa/storage-corrupt'});assert.deepEqual(await f.current(),before)
 const g=await fixture(),earlier=await g.history.get(g.actor,{scope:'SOC',version:g.empty.version-1})
 assert.deepEqual((await g.preview(earlier.version)).blockers,[])
 assert.deepEqual((await g.service.confirm(g.actor,await g.command(earlier.version))).result.snapshot,earlier.snapshot)
 const extra=await g.employee('历史之后新增员工'),subject={kind:'employee' as const,id:extra.id},binding=await g.app.saveBinding(g.owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:g.first.connection.id,credentialId:g.first.credential.id,state:'active'})
 await g.grants.change(g.owner,{roleId:extra.id,expectedRoleVersion:extra.version,action:'save',rules:[applicationGrantRule([g.grant(g.first.connection.id)])]})
 await g.app.saveDefault(g.owner,{requestId:randomUUID(),expectedVersion:0,subject,connectionId:g.first.connection.id})
 const latest=(await g.current()).revision!
 assert.equal((await g.preview(earlier.version)).employees.find(row=>row.roleId===extra.id)?.membership,'detach')
 const away=await g.service.confirm(g.actor,await g.command(earlier.version));assert.deepEqual(away.result.snapshot,earlier.snapshot)
 const retired=(await g.roles.get(g.owner,extra.id))!;assert.equal(retired.state,'retired')
 await g.app.saveBinding(g.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject,connectionId:g.first.connection.id,credentialId:g.first.credential.id,state:'revoked'})
 await g.grants.change(g.owner,{roleId:extra.id,expectedRoleVersion:retired.version,action:'revoke',rules:[]})
 const old=await g.preview(latest.version);assert.deepEqual(old.blockers,[]);assert.equal(old.applicationConfiguration?.defaults.find(row=>row.roleId===extra.id)?.ready,false)
 const restored=await g.service.confirm(g.actor,await g.command(latest.version));assert.deepEqual(restored.result.snapshot,latest.snapshot)
 assert.deepEqual(restored.employeeMembership,{attached:[extra.id],detached:[]})
 assert.equal((await g.roles.get(g.owner,extra.id))!.state,'paused')
 assert.equal((await g.access()).bindings.find(row=>row.id===binding.id)?.state,'revoked')
 assert.equal((await g.grants.get(g.owner,{roleId:extra.id})).grant?.state,'revoked')
})

test('独立选用收窄新任务能力，在途任务保留原账号；整包恢复重新选用但不改当前授权',async()=>{
 const f=await fixture(),baseline=(await f.current()).revision!,role=(await f.roles.get(f.owner,f.role.id))!
 await f.lifecycle.change(f.owner,{roleId:role.id,expectedVersion:role.version,action:'resume',reason:'验证选用与在途任务'})
 const old=await f.prepare();await old.execute();assert.equal(calls.at(-1),'Bearer '+f.second.token)
 const before=await f.access(),selected=await f.app.saveSelections(f.owner,{requestId:randomUUID(),changes:[{roleId:f.role.id,expectedVersion:0,connectionIds:[f.first.connection.id]}]})
 assert.deepEqual(selected[0]!.connectionIds,[f.first.connection.id]);const access=await f.access();assert.deepEqual(access.credentials,before.credentials);assert.deepEqual(access.bindings,before.bindings);assert.deepEqual(access.defaults,[])
 const fresh=await f.prepare();assert.deepEqual(applicationOperationGrants(fresh.run.argumentRules).map(g=>g.connectionId),[f.first.connection.id]);await fresh.execute();assert.equal(calls.at(-1),'Bearer '+f.first.token);await old.execute();assert.equal(calls.at(-1),'Bearer '+f.second.token)
 const preview=await f.preview(baseline.version);assert.deepEqual(preview.blockers,[]);assert.equal(preview.applicationConfiguration?.selections?.length,1)
 const restored=await f.service.confirm(f.actor,await f.command(baseline.version));assert.deepEqual(restored.result.snapshot,baseline.snapshot);assert.deepEqual(restored.pausedRoleIds,[]);assert.deepEqual((await f.access()).bindings,before.bindings)
 const next=await f.prepare();await next.execute();assert.equal(calls.at(-1),'Bearer '+f.second.token)
 const current=(await f.roles.get(f.owner,f.role.id))!;await f.grants.change(f.owner,{roleId:current.id,expectedRoleVersion:current.version,action:'revoke',rules:[]});await assert.rejects(old.execute());await assert.rejects(next.execute())
})
test('取消全部连接保留账号与权限，恢复无效账号显示待配置，显式选择版本检测往返变更',async()=>{
 const f=await fixture(),baseline=(await f.current()).revision!,before=await f.access(),request={requestId:randomUUID(),changes:[{roleId:f.role.id,expectedVersion:0,connectionIds:[]}]}
 const [a,b]=await Promise.all([f.app.saveSelections(f.owner,request),f.app.saveSelections(f.owner,request)]);assert.deepEqual(a,b);const snapshot=(await f.current()).revision!.snapshot;assert.ok('applications'in snapshot);assert.deepEqual(snapshot.applications,{connections:[],employees:[]})
 await f.app.saveCredential(f.owner,{requestId:randomUUID(),id:f.second.credential.id,expectedVersion:f.second.credential.version,connectionId:f.second.connection.id,name:f.second.credential.name,upstreamSubject:f.second.credential.upstreamSubject,action:'revoke'})
 const preview=await f.preview(baseline.version);assert.deepEqual(preview.blockers,[]);assert.equal(preview.applicationConfiguration!.selections![0]!.ready,false);await f.service.confirm(f.actor,await f.command(baseline.version))
 assert.equal((await f.access()).credentials.find(c=>c.id===f.second.credential.id)!.state,'revoked');assert.deepEqual((await f.access()).bindings,before.bindings)
 const after=await f.access();assert.deepEqual(await f.app.saveSelections(f.owner,request),a);assert.deepEqual(await f.access(),after)
 const current=after.selections!.find(s=>s.roleId===f.role.id)!,stale=await f.command(f.target.version)
 await f.app.saveSelections(f.owner,{requestId:randomUUID(),changes:[{roleId:f.role.id,expectedVersion:current.version,connectionIds:[f.first.connection.id]}]})
 await f.app.saveSelections(f.owner,{requestId:randomUUID(),changes:[{roleId:f.role.id,expectedVersion:current.version+1,connectionIds:current.connectionIds}]})
 await assert.rejects(f.service.confirm(f.actor,stale),{code:'teloa/version-conflict'});await assert.rejects(f.app.saveSelections(f.owner,{requestId:randomUUID(),changes:[{roleId:f.role.id,expectedVersion:0,connectionIds:[]}]}),{code:'teloa/version-conflict'})
})
test('批量选用允许先配置无绑定连接，跨本人或最终失权整体回滚，之后绑定不会改变明确选用',async()=>{
 const f=await fixture(),other=await fixture(),extra=await f.employee('尚未授权员工'),before=await f.current(),request={requestId:randomUUID(),changes:[{roleId:f.role.id,expectedVersion:0,connectionIds:[]},{roleId:extra.id,expectedVersion:0,connectionIds:[f.first.connection.id]}]}
 await assert.rejects(f.app.saveSelections(f.owner,{...request,changes:[...request.changes,{roleId:other.role.id,expectedVersion:0,connectionIds:[]}]}),{code:'teloa/forbidden'});assert.deepEqual(await f.current(),before)
 let checks=0;await assert.rejects(f.app.saveSelections(f.owner,request,()=>{if(++checks===3)throw new WorkError('teloa/forbidden','提交前本人授权失效')}),{code:'teloa/forbidden'});assert.deepEqual(await f.current(),before);assert.deepEqual((await f.access()).selections,[])
 const result=await f.app.saveSelections(f.owner,request);assert.equal(result.length,2);assert.equal((await f.current()).revision!.version,before.revision!.version+1);const prior=(await f.access()).selections
 const binding=f.bindings[0]!;await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:f.subject,connectionId:binding.connectionId,credentialId:binding.credentialId,state:'revoked'});await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version+1,subject:f.subject,connectionId:binding.connectionId,credentialId:binding.credentialId,state:'active'});assert.deepEqual((await f.access()).selections,prior)
 await assert.rejects(f.app.saveDefault(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:f.subject,connectionId:f.first.connection.id}),{code:'teloa/dependency-unavailable'})
})

test('同一应用两个已安装版本由不同团队员工独立选用，真实请求使用各自固定账号',async()=>{
 const f=await fixture(),pack=applicationPackage({skill:false,packageVersion:'3.0.0'});pack.definition.version='2.0.0';pack.manifest.resources[0]!.version='2.0.0';pack.files=pack.files.map(file=>file.path==='app.json'?{...file,bytes:Buffer.from(JSON.stringify(pack.definition))}:file.path==='teloa.json'?{...file,bytes:Buffer.from(JSON.stringify(pack.manifest))}:file)
 const {content}=await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'新应用版本'},manifestPath:'teloa.json',files:pack.files,references:[]}),library=new MarketLibraryService(pool,f.market,identity),entry=(await library.install(f.owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const connection=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'新版日志',environment:'新版',baseUrl:origin,network:'private',state:'active'}),token=randomUUID(),credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'新版账号',upstreamSubject:'new-account',action:'replace',accountConfirmed:true,material:{token}}),other=await f.employee('新版本员工','AppSec')
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'employee',id:other.id},connectionId:connection.id,credentialId:credential.id,state:'active'});await f.grants.change(f.owner,{roleId:other.id,expectedRoleVersion:other.version,action:'save',rules:[applicationGrantRule([f.grant(connection.id)])]})
 await f.app.saveSelections(f.owner,{requestId:randomUUID(),changes:[{roleId:f.role.id,expectedVersion:0,connectionIds:[f.first.connection.id]},{roleId:other.id,expectedVersion:0,connectionIds:[connection.id]}]})
 for(const id of [f.role.id,other.id]){const r=(await f.roles.get(f.owner,id))!;await f.lifecycle.change(f.owner,{roleId:id,expectedVersion:r.version,action:'resume',reason:'验证两个应用版本'})}
 const old=await f.prepare(),newer=await f.prepare(other.id);await old.execute();assert.equal(calls.at(-1),'Bearer '+f.first.token);await newer.execute();assert.equal(calls.at(-1),'Bearer '+token)
 const saved=(await pool.query('select value from teloa_application_run_bindings where owner_id=$1 and run_id=any($2::uuid[])',[f.owner,[old.run.id,newer.run.id]])).rows.flatMap(row=>row.value);assert.deepEqual(saved.map(r=>r.connection.definition.version).sort(),['1.0.0','2.0.0']);assert.equal((await f.access()).connections.length,3)
 const soc=(await f.current()).revision!.snapshot,appsec=(await f.history.current(f.actor,{scope:'AppSec'})).revision!.snapshot;assert.ok('applications'in soc&&'applications'in appsec);assert.deepEqual(soc.applications.connections.map(c=>c.definition.version),['1.0.0']);assert.deepEqual(appsec.applications.connections.map(c=>c.definition.version),['2.0.0'])
})
