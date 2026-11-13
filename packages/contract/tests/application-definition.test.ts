import test from 'node:test'
import assert from 'node:assert/strict'
import {readApplicationDefinition,assertApplicationResource,applicationHttpSignatureAdapter,usesApplicationHttpSignatures,type ApplicationDefinition,type ApplicationMcpProgram} from '../src/application-definition.ts'
import {randomUUID} from 'node:crypto'
import {readApplicationConnection,applicationConnectionAuthorizationVersion,applicationConnectionExecutionIdentity,assertApplicationParameters} from '../src/application-access.ts'
import {applicationProgramDigest,readApplicationProgramPermission} from '../src/application-program-permission.ts'
import {assertApplicationHttpInputConnection,assertApplicationHttpScopeConnection,readApplicationHttpScope,readApplicationHttpInput} from '../src/application-restricted-http.ts'
import {httpScope,httpInput} from './fixtures/application-http-scope.ts'

const definition=():ApplicationDefinition=>({format:'teloa.application/v1',identity:{namespace:'example.apps',name:'search'},version:'1.0.0',title:'日志搜索',description:'读取已有日志',authentication:{kind:'api-key',in:'header',name:'Authorization',scheme:'Bearer'},capabilities:{kind:'http',restrictedHttp:false,operations:[{id:'search',title:'搜索日志',description:'限定数据集内的搜索',effect:'read',method:'POST',path:'/datasets/{dataset}/search',parameters:[{name:'dataset',title:'数据集',in:'path',target:'dataset',type:'string',required:true},{name:'query',title:'搜索条件',in:'json',target:'query',type:'string',required:true}]}]},companionSkills:[]})

test('固定的 HTTP 消息签名引用选择宿主实现，操作参数和受限请求不能覆盖签名字段',()=>{
 const initial=definition(),authentication={kind:'adapter' as const,adapter:applicationHttpSignatureAdapter}
 assert.equal(usesApplicationHttpSignatures(authentication),true)
 assert.equal(usesApplicationHttpSignatures({...authentication,adapter:{...authentication.adapter,version:'2.0.0'}}),false)
 assert.throws(()=>readApplicationDefinition({...initial,authentication:{...authentication,script:'adapter.js'}}),{code:'teloa/invalid-input'})
 assert.throws(()=>readApplicationDefinition({...initial,authentication,capabilities:{kind:'mcp',transport:'http',discovery:'per-identity',requiredTools:[]}}),{code:'teloa/invalid-input'})
 assert.ok(initial.capabilities.kind==='http')
 const operation=initial.capabilities.operations[0]!
 const capabilities={...initial.capabilities,restrictedHttp:true}
 const c=readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'签名连接',environment:'验收',baseUrl:'https://example.com',network:'public',state:'active',definition:{...initial,authentication,capabilities}})
 for(const target of ['Content-Digest','content_digest']){
  const forged={name:'digest',title:'正文摘要',in:'header',target,type:'string',required:false}
  assert.throws(()=>readApplicationDefinition({...initial,authentication,capabilities:{...capabilities,operations:[{...operation,parameters:[...operation.parameters,forged]}]}}),{code:'teloa/invalid-input'})
  const scope=httpScope(),input=httpInput()
  assert.throws(()=>assertApplicationHttpScopeConnection(c,readApplicationHttpScope({rules:[{...scope.rules[0],headers:{allowed:[target],required:{}}}]})),{code:'teloa/forbidden'})
  assert.throws(()=>assertApplicationHttpInputConnection(c,readApplicationHttpInput({...input,headers:{[target]:'sha-256=:x:'}})),{code:'teloa/forbidden'})
 }
})

test('连接旧格式固定在其当时版本，显示改名与执行授权代次分开且拒绝非法代次',()=>{
 const legacy={id:randomUUID(),version:5,libraryEntryId:randomUUID(),name:'原名称',environment:'验收',baseUrl:'https://example.com',network:'public',state:'active',definition:definition()}
 const original=readApplicationConnection(legacy);assert.deepEqual(original,legacy);assert.equal(applicationConnectionAuthorizationVersion(original),5)
 const renamed=readApplicationConnection({...legacy,version:6,authorizationVersion:5,name:'新名称'})
 assert.deepEqual(applicationConnectionExecutionIdentity(renamed),applicationConnectionExecutionIdentity(original))
 assert.notDeepEqual(applicationConnectionExecutionIdentity(readApplicationConnection({...renamed,version:8,authorizationVersion:7})),applicationConnectionExecutionIdentity(original))
 for(const authorizationVersion of [0,-1,6,1.5,'5',null])assert.throws(()=>readApplicationConnection({...legacy,authorizationVersion}),{code:'teloa/invalid-input'})
})

test('应用无需 Skill；POST 读取以操作语义声明，不隐式授予任意 HTTP',()=>{
 const value=readApplicationDefinition(definition());assert.deepEqual(value,definition())
 assert.ok(value.capabilities.kind==='http');assert.equal(value.capabilities.operations[0]!.effect,'read');assert.equal(value.capabilities.restrictedHttp,false)
 assert.deepEqual(value.companionSkills,[])
 assertApplicationResource(value,{identity:value.identity,version:'1.0.0'})
 for(const outer of [{version:'1.0.0'},{identity:{namespace:'other',name:'search'},version:'1.0.0'},{identity:value.identity,version:'2.0.0'}])assert.throws(()=>assertApplicationResource(value,outer),{code:'teloa/invalid-input'})
})
test('应用定义拒绝运行配置、凭据、脚本和员工授权，认证适配器只接受固定资源引用',()=>{
 for(const patch of [{url:'https://service.example'},{credentials:{key:'secret'}},{account:'admin'},{roleId:'employee'},{grants:['*']},{command:'sh script.sh'},{script:'fetch(secret)'}])assert.throws(()=>readApplicationDefinition({...definition(),...patch}),{code:'teloa/invalid-input'})
 for(const authentication of [{kind:'bearer',token:'secret'},{kind:'oauth2',scopes:['read'],refreshToken:'secret'},{kind:'adapter',script:'return key'},{kind:'api-key',in:'header',name:'Host'},{kind:'api-key',in:'query',name:'token',scheme:'Bearer'}])assert.throws(()=>readApplicationDefinition({...definition(),authentication}),{code:'teloa/invalid-input'})
 const adapter={identity:{namespace:'example.adapters',name:'signed-request'},version:'1.0.0'}
 assert.deepEqual(readApplicationDefinition({...definition(),authentication:{kind:'adapter',adapter}}).authentication,{kind:'adapter',adapter})
 assert.throws(()=>readApplicationDefinition({...definition(),authentication:{kind:'adapter',adapter:{...adapter,version:'latest'}}}),{code:'teloa/invalid-input'})
})
test('模型参数不能改写认证与传输，操作路径不能逃离连接或留下未绑定变量',()=>{
 const value=definition();assert.ok(value.capabilities.kind==='http');const operation=value.capabilities.operations[0]!
 const check=(patch:Record<string,unknown>,authentication:unknown=value.authentication)=>readApplicationDefinition({...value,authentication,capabilities:{...value.capabilities,operations:[{...operation,...patch}]}})
 for(const path of ['https://another.example/','//another.example/','/../search','/%2e%2e/search','/search?url=other','/search#x','/search\\x','/unknown/{missing}'])assert.throws(()=>check({path}),{code:'teloa/invalid-input'})
 for(const target of ['Authorization','Cookie','Host','X-HTTP-Method-Override','Proxy-Authorization'])assert.throws(()=>check({parameters:[...operation.parameters,{name:'override',title:'覆盖',in:'header',target,type:'string',required:false}]}),{code:'teloa/invalid-input'})
 assert.throws(()=>check({parameters:[...operation.parameters,{name:'key',title:'密钥',in:'query',target:'apiKey',type:'string',required:false}]},{kind:'api-key',in:'query',name:'apiKey'}),{code:'teloa/invalid-input'})
 assert.throws(()=>check({parameters:[...operation.parameters,{...operation.parameters[1],name:'other'}]}),{code:'teloa/invalid-input'})
 assert.throws(()=>check({method:'GET'}),{code:'teloa/invalid-input'})
 assert.throws(()=>check({parameters:[{...operation.parameters[0],required:false}]}),{code:'teloa/invalid-input'})
 assert.throws(()=>check({parameters:[operation.parameters[0],{...operation.parameters[1],type:'integer',enum:['1']}]}),{code:'teloa/invalid-input'})
})
test('MCP 允许未知工具目录，必须按身份发现；配套 Skill 为固定的独立资源',()=>{
 const companion={identity:{namespace:'example.skills',name:'investigate'},version:'2.3.0'},capabilities={kind:'mcp',transport:'http',discovery:'per-identity',requiredTools:[]}
 const value=readApplicationDefinition({...definition(),capabilities,companionSkills:[companion]})
 assert.deepEqual(value.capabilities,capabilities);assert.deepEqual(value.companionSkills,[companion])
 for(const patch of [{discovery:'global'},{requiredTools:['*']},{requiredTools:['search','search']},{transport:'shell'},{tools:[{name:'search'}]}])assert.throws(()=>readApplicationDefinition({...definition(),capabilities:{...capabilities,...patch}}),{code:'teloa/invalid-input'})
 for(const companionSkills of [[companion,companion],[{...companion,version:'^2.0.0'}],[{identity:definition().identity,version:'1.0.0'}],[{...companion,text:'# embedded skill'}]])assert.throws(()=>readApplicationDefinition({...definition(),companionSkills}),{code:'teloa/invalid-input'})
})

const program=():ApplicationMcpProgram=>({runtime:'node',package:'@example/logs-mcp',version:'1.2.3',integrity:'sha512-'+Buffer.alloc(64).toString('base64'),bin:'dist/server.js',args:['--stdio'],dependencyLock:{path:'deps/package-lock.json',sha256:'a'.repeat(64)},credentials:[{field:'token',variable:'LOGS_TOKEN'}],baseUrlVariable:'LOGS_URL'})
const localMcp=(overrides:Record<string,unknown>={})=>({...definition(),authentication:{kind:'bearer'},capabilities:{kind:'mcp',transport:'stdio',discovery:'per-identity',requiredTools:[],program:program()},...overrides})

test('命令行应用只声明固定操作及唯一的长选项，调用仅接受获准业务参数',()=>{
 const query={name:'query',title:'查询',type:'string',required:true,flag:'--query'},op={id:'search',title:'搜索日志',description:'查询当前账号可见日志',effect:'read',args:['search'],parameters:[query]}
 const read=(operations:unknown[])=>readApplicationDefinition(localMcp({capabilities:{kind:'cli',program:program(),operations}}))
 const value=read([op]);assert.equal(value.capabilities.kind,'cli')
 if(value.capabilities.kind!=='cli')assert.fail()
 const [operation]=value.capabilities.operations
 assert.doesNotThrow(()=>assertApplicationParameters(operation!,{query:'--other=$(echo test)'},{}))
 assert.throws(()=>assertApplicationParameters(operation!,{query:'forbidden'},{query:['allowed']}),{code:'teloa/invalid-input'})
 for(const input of [{},{query:'allowed',args:['delete']},{query:0}])assert.throws(()=>assertApplicationParameters(operation!,input,{}),{code:'teloa/invalid-input'})
 for(const args of [['--query'],['--query=x'],['--'],['${LOGS_TOKEN}']])assert.throws(()=>read([{...op,args}]),{code:'teloa/invalid-input'})
 for(const flag of ['-q','--query=','--',' --query'])assert.throws(()=>read([{...op,parameters:[{...query,flag}]}]),{code:'teloa/invalid-input'})
 assert.throws(()=>read([{...op,parameters:[query,{...query,name:'other'}]}]),{code:'teloa/invalid-input'})
 assert.throws(()=>read([op,op]),{code:'teloa/invalid-input'})
})

test('程序许可绑定规范化固定定义；显示配置不改许可，许可不能携带密钥或员工授权',()=>{
 const c=readApplicationConnection({id:randomUUID(),version:1,authorizationVersion:1,libraryEntryId:randomUUID(),name:'本地程序',environment:'验收',baseUrl:'https://example.com',network:'public',state:'active',definition:localMcp()}),digest=applicationProgramDigest(c)!
 assert.match(digest,/^[a-f0-9]{64}$/);assert.equal(applicationProgramDigest({...c,name:'更名',version:2}),digest)
 assert.equal(applicationProgramDigest({...c,definition:{...c.definition,identity:{name:c.definition.identity.name,namespace:c.definition.identity.namespace}}}),digest)
 assert.equal(applicationProgramDigest({...c,definition:definition()}),undefined)
 const permission={connectionId:c.id,version:1,digest,state:'granted'};assert.deepEqual(readApplicationProgramPermission(permission),permission)
 for(const patch of [{version:0},{digest:digest.toUpperCase()},{state:'active'},{material:{token:'secret'}},{roleId:randomUUID()},{operations:['*']}])assert.throws(()=>readApplicationProgramPermission({...permission,...patch}),{code:'teloa/invalid-input'})
})

test('本地 MCP 必须提供固定程序及依赖摘要，凭据字段只映射变量',()=>{
 const value=readApplicationDefinition(localMcp());assert.deepEqual(value,localMcp())
 for(const authentication of [{kind:'none'},{kind:'basic'},{kind:'api-key',in:'header',name:'X-Api-Key'}]){
  const credentials=authentication.kind==='none'?[]:authentication.kind==='basic'?[{field:'username',variable:'LOGS_USER'},{field:'password',variable:'LOGS_PASSWORD'}]:[{field:'key',variable:'LOGS_KEY'}]
  assert.doesNotThrow(()=>readApplicationDefinition(localMcp({authentication,capabilities:{...value.capabilities,program:{...program(),credentials}}})))
 }
 assert.throws(()=>readApplicationDefinition(localMcp({capabilities:{kind:'mcp',transport:'stdio',discovery:'per-identity',requiredTools:[]}})),{code:'teloa/invalid-input'})
 assert.throws(()=>readApplicationDefinition(localMcp({capabilities:{...value.capabilities,transport:'http'}})),{code:'teloa/invalid-input'})
})

test('本地 MCP 拒绝可变程序、任意执行配置、路径越界及凭据经参数展开',()=>{
 const invalid:Record<string,unknown>[]=[{runtime:'shell'},{package:'../other'},{version:'latest'},{version:'^1.2.3'},{integrity:'sha512-short'},{command:'sh'},{env:{TOKEN:'secret'}},{cwd:'/tmp'},{permission:'granted'},{args:['${HOME}']},{args:['--token=${LOGS_TOKEN}']},{args:['bad\nargument']}]
 for(const path of ['../outside','/absolute','C:/host','dir//file','dir/./file','dir/../file','dir\\file','%2e%2e/file'])invalid.push({bin:path},{dependencyLock:{path,sha256:'a'.repeat(64)}})
 for(const patch of [...invalid,{dependencyLock:{path:'package-lock.json',sha256:'a'.repeat(63)}},{dependencyLock:{path:'package-lock.json',sha256:'a'.repeat(64),url:'https://other.example/lock'}}])assert.throws(()=>readApplicationDefinition(localMcp({capabilities:{kind:'mcp',transport:'stdio',discovery:'per-identity',requiredTools:[],program:{...program(),...patch}}})),{code:'teloa/invalid-input'})
})

test('程序凭据映射完整匹配认证方式，不能碰宿主保留变量或与地址变量重名',()=>{
 const check=(patch:Record<string,unknown>,authentication:unknown={kind:'bearer'})=>readApplicationDefinition(localMcp({authentication,capabilities:{kind:'mcp',transport:'stdio',discovery:'per-identity',requiredTools:[],program:{...program(),...patch}}}))
 for(const variable of ['PATH','path','Home','NODE_OPTIONS','DYLD_INSERT_LIBRARIES','LD_PRELOAD','HTTP_PROXY','NPM_CONFIG_REGISTRY','TELOA_OWNER','DSH_TOKEN','oauth_access_token','bad-name']){
  assert.throws(()=>check({credentials:[{field:'token',variable}]}),{code:'teloa/invalid-input'})
  assert.throws(()=>check({baseUrlVariable:variable}),{code:'teloa/invalid-input'})
 }
 for(const credentials of [[],[{field:'password',variable:'PASSWORD'}],[{field:'token',variable:'TOKEN',value:'secret'}],[{field:'token',variable:'ONE'},{field:'token',variable:'TWO'}]])assert.throws(()=>check({credentials}),{code:'teloa/invalid-input'})
 assert.throws(()=>check({baseUrlVariable:'logs_token'}),{code:'teloa/invalid-input'})
 assert.throws(()=>check({},{kind:'api-key',in:'header',name:'X-Api-Key'}),{code:'teloa/invalid-input'})
 assert.throws(()=>check({credentials:[{field:'username',variable:'ACCOUNT'},{field:'password',variable:'account'}]},{kind:'basic'}),{code:'teloa/invalid-input'})
 for(const auth of [{kind:'none'},{kind:'basic'},{kind:'oauth2',scopes:[]}])assert.throws(()=>check({},auth),{code:'teloa/invalid-input'})
})
