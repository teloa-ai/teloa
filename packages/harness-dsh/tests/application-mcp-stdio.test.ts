import test from 'node:test'
import type {TestContext} from 'node:test'
import assert from 'node:assert/strict'
import {readFile,mkdtemp,rm} from 'node:fs/promises'
import {createHash,randomBytes,randomUUID} from 'node:crypto'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'
import {join} from 'node:path'
import {Client} from '@modelcontextprotocol/sdk/client/index.js'
import {CallToolResultSchema} from '@modelcontextprotocol/sdk/types.js'
import {readApplicationDefinition,WorkError} from '@teloa/contract'
import {startExecutorService} from '@teloa/executor/service'
import {executorRuntime} from '@teloa/executor/client'
import {DockerEngine} from '../../executor/src/docker.ts'
import {prepareApplicationProgram} from '../src/application-program.ts'
import {ContainerMcpTransport,type ContainerMcpPorts} from '../src/application-mcp-stdio.ts'

const exec=promisify(execFile),hash=(value:Uint8Array|string)=>createHash('sha256').update(value).digest('hex')
const image=(await readFile(new URL('../../../Dockerfile',import.meta.url),'utf8')).match(/^FROM (\S+)/)![1]!
const bytes=await readFile(new URL('./fixtures/container-mcp-filesystem.package-lock.json',import.meta.url)),lock=JSON.parse(bytes.toString()),top=lock.packages['node_modules/@modelcontextprotocol/server-filesystem']
const definition=readApplicationDefinition({format:'teloa.application/v1',identity:{namespace:'fixture.test',name:'filesystem'},version:'1.0.0',title:'实际 MCP 容器验收',description:'只访问各自实例的临时目录。',authentication:{kind:'none'},capabilities:{kind:'mcp',transport:'stdio',discovery:'per-identity',requiredTools:[],program:{runtime:'node',package:'@modelcontextprotocol/server-filesystem',version:top.version,integrity:top.integrity,bin:'dist/index.js',args:['/work'],credentials:[],dependencyLock:{path:'package-lock.json',sha256:hash(bytes)}}},companionSkills:[]})
let socketPath:string,engine:DockerEngine
const setup=(async()=>{
 const host=process.env.DOCKER_HOST??(await exec('docker',['context','inspect','--format','{{.Endpoints.docker.Host}}'],{timeout:15000})).stdout.trim();assert.ok(host.startsWith('unix://'));socketPath=host.slice(7);engine=new DockerEngine(socketPath)
 if(!await engine.request('GET','/images/'+encodeURIComponent(image)+'/json',undefined,AbortSignal.timeout(15000),true))await exec('docker',['--host',host,'pull',image],{timeout:180000,maxBuffer:1024*1024})
})();void setup.catch(()=>{})
async function environment(t:TestContext){
 await setup;const root=await mkdtemp('/tmp/teloa-mcp-container-'),installationId=randomUUID(),options={controlSocket:join(root,'control.sock'),token:randomBytes(32).toString('hex')}
 const service=await startExecutorService({socketPath,image,installationId,...options}),filters=encodeURIComponent(JSON.stringify({label:['ai.teloa.executor.installation='+installationId]}))
 t.after(async()=>{await service.close();assert.deepEqual(await engine.request('GET','/containers/json?all=1&filters='+filters),[]);assert.deepEqual((await engine.request('GET','/volumes?filters='+filters)).Volumes??[],[]);await rm(root,{recursive:true,force:true})})
 const runtime=await executorRuntime(options,new AbortController().signal),prepared=await prepareApplicationProgram(root,definition,bytes,runtime,new AbortController().signal)
 const connect=async(identity:string,ports:ContainerMcpPorts)=>{
  const client=new Client({name:'teloa-container-test',version:'1.0.0'},{capabilities:{}}),transport=new ContainerMcpTransport(options,{files:prepared.files,entry:prepared.entry,args:prepared.args,environment:{},isolationKey:hash(identity)},ports,new AbortController().signal)
  // prepared.digest 是宿主缓存身份，不是执行器允许接收的程序字段。
  t.after(()=>transport.close().catch(()=>{}));await client.connect(transport,{timeout:30000});return {client,transport}
 }
 return {connect,filters,options}
}
const invoke=(client:Client,name:string,args:Record<string,unknown>,signal?:AbortSignal)=>client.request({method:'tools/call',params:{name,arguments:args}},CallToolResultSchema,{timeout:30000,...(signal?{signal}:{})})
const text=(result:Awaited<ReturnType<typeof invoke>>)=>result.content.filter(item=>item.type==='text').map(item=>(item as {text:string}).text).join('\n')

test('固定 npm 包经准备、独立执行器和实际 SDK 握手发现工具；重复调用复用实例且身份文件隔离',{timeout:240000},async t=>{
 const fixture=await environment(t);let allowed=true,invocations=0
 const guard:ContainerMcpPorts['beforeSend']=async message=>{if('method' in message&&message.method==='tools/call'){const name=message.params?.name;if(!['write_file','read_text_file','list_directory'].includes(name as string))throw new WorkError('teloa/forbidden','测试操作未授权。');invocations++}}
 const a=await fixture.connect('employee-a',{assertCurrent:async()=>{if(!allowed)throw Error('revoked')},beforeSend:guard})
 const catalog=await a.client.listTools();assert.ok(catalog.tools.some(tool=>tool.name==='read_text_file'));assert.ok(catalog.tools.some(tool=>tool.name==='write_file'));assert.ok(a.transport.protocolVersion);assert.equal(invocations,0,'发现仅调用协议初始化和 tools/list')
 await assert.rejects(invoke(a.client,'move_file',{source:'/work/a',destination:'/work/b'}),{code:'teloa/forbidden'});assert.equal(invocations,0)
 assert.ok(!(await invoke(a.client,'write_file',{path:'/work/note.txt',content:'identity-a-only'})).isError)
 assert.equal(text(await invoke(a.client,'read_text_file',{path:'/work/note.txt'})),'identity-a-only')
 assert.match(text(await invoke(a.client,'list_directory',{path:'/work'})),/note\.txt/)
 assert.equal((await engine.request('GET','/containers/json?all=1&filters='+fixture.filters)).length,1,'同一 MCP 会话未按工具调用重建容器')
 const b=await fixture.connect('employee-b',{assertCurrent:async()=>{},beforeSend:guard});await b.client.listTools()
 assert.ok((await invoke(b.client,'read_text_file',{path:'/work/note.txt'})).isError);assert.doesNotMatch(text(await invoke(b.client,'list_directory',{path:'/work'})),/note\.txt/)
 assert.equal((await engine.request('GET','/containers/json?all=1&filters='+fixture.filters)).length,2)
 allowed=false;await assert.rejects(a.client.listTools());await a.transport.close()
 assert.ok(!(await invoke(b.client,'write_file',{path:'/work/b.txt',content:'still-valid'})).isError);await b.transport.close()
})

test('SDK 取消在途请求会终止本实例，不让等待中的发送在取消后进入程序',{timeout:240000},async t=>{
 const fixture=await environment(t);let resolveEntered=()=>{},release=()=>{},passed=0
 const entered=new Promise<void>(resolve=>{resolveEntered=resolve}),hold=new Promise<void>(resolve=>{release=resolve})
 const peer=await fixture.connect('cancelled-run',{assertCurrent:async()=>{},beforeSend:async message=>{if('method' in message&&message.method==='tools/call'){resolveEntered();await hold;passed++}}})
 const stop=new AbortController(),pending=invoke(peer.client,'write_file',{path:'/work/not-sent.txt',content:'cancelled'},stop.signal);void pending.catch(()=>{})
 await entered;stop.abort();await assert.rejects(pending);await peer.transport.close();assert.equal(passed,0);release();await new Promise(resolve=>setImmediate(resolve))
 assert.deepEqual(await engine.request('GET','/containers/json?all=1&filters='+fixture.filters),[])
 await assert.rejects(peer.client.listTools())
})
