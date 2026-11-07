import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readApplicationHttpScope,readApplicationHttpInput,assertApplicationHttpRequest,applicationHttpPath,applicationRestrictedHttpOperation} from '../src/application-restricted-http.ts'
import {applicationCallAllowed,applicationGrantRule,readApplicationOperationGrant,readApplicationCall} from '../src/application-access.ts'
import {readTaskToolArgumentRules,taskToolArgumentsAllowed} from '../src/task-tool-arguments.ts'
import {httpScope,httpInput} from './fixtures/application-http-scope.ts'
const grant=()=>({application:'example.apps/logs',connectionId:randomUUID(),operation:applicationRestrictedHttpOperation,parameterLimits:'{}',confirmation:'always' as const,httpScope:JSON.stringify(httpScope())})

test('命名操作不隐含 HTTP 代发；显式许可保存并经过通用任务参数守卫',()=>{
 const permission=grant(),call={application:permission.application,operation:applicationRestrictedHttpOperation,parameters:JSON.stringify(httpInput())},rules=[applicationGrantRule([permission])]
 assert.deepEqual(readTaskToolArgumentRules(rules),rules);assert.equal(applicationCallAllowed(rules,call),true);assert.equal(taskToolArgumentsAllowed(rules,rules[0]!.name,call),true)
 const {httpScope:_scope,...named}=permission
 assert.equal(applicationCallAllowed([applicationGrantRule([{...named,operation:'search'}])],call),false)
 for(const patch of [{operation:'search'},{toolHash:'a'.repeat(64),toolRevision:1},{parameterLimits:'{"index":["security"]}'}])assert.throws(()=>readApplicationOperationGrant({...permission,...patch}),{code:'teloa/invalid-input'})
 const empty={...permission,httpScope:'{"rules":[]}'};assert.equal(applicationCallAllowed([applicationGrantRule([empty])],call),false)
})

test('路径按片段前缀匹配，不接受转义、点段、控制符或路径参数逃逸',()=>{
 const scope=readApplicationHttpScope(httpScope())
 assert.equal(assertApplicationHttpRequest(scope,readApplicationHttpInput(httpInput())).methods[0],'POST')
 for(const path of ['/search-other','/searches','/other/search'])assert.throws(()=>assertApplicationHttpRequest(scope,readApplicationHttpInput({...httpInput(),path})),{code:'teloa/forbidden'})
 for(const path of ['//evil.invalid','/search/../admin','/search/%2e%2e/admin','/search/%252fadmin','/search/..;ignored/admin','/search\\admin','/search//admin','/search?target=admin','/search#fragment','https://evil.invalid','/search/*','/search/\n'])assert.throws(()=>applicationHttpPath(path),{code:'teloa/invalid-input'})
 const exact=httpScope();exact.rules[0]!.paths[0]!.match='exact';assert.throws(()=>assertApplicationHttpRequest(exact,readApplicationHttpInput(httpInput())),{code:'teloa/forbidden'})
})

test('同一条范围须同时满足方法、请求头、查询与请求体限制，不混用不同规则',()=>{
 const scope=httpScope(),deny=(patch:Record<string,unknown>)=>assert.throws(()=>assertApplicationHttpRequest(scope,readApplicationHttpInput({...httpInput(),...patch})),{code:'teloa/forbidden'})
 for(const patch of [{method:'DELETE'},{headers:{}},{headers:{'X-Tenant':'other'}},{query:{}},{query:{format:'json',admin:'yes'}},{body:{index:'other',query:'x'}},{body:{index:'security',query:'x',admin:true}}])deny(patch)
 scope.rules.push({...scope.rules[0]!,paths:[{path:'/admin',match:'exact'}],methods:['DELETE']});deny({method:'DELETE'})
 const raw=httpInput();raw.body={index:'security',query:'delete everything'};assertApplicationHttpRequest(scope,readApplicationHttpInput(raw)) // 精确字段限制不伪装成查询语言解析。
})

test('头名归一化用于授权和去重，禁止认证、路由与内容类型覆盖但保留实际合法头名',()=>{
 const input=readApplicationHttpInput({...httpInput(),headers:{x_tenant:'security'}});assert.equal(input.headers.x_tenant,'security');assertApplicationHttpRequest(httpScope(),input)
 for(const headers of [{'X-Tenant':'security',x_tenant:'security'},{authorization:'fake'},{x_api_key:'fake'},{'X-HTTP-Method-Override':'DELETE'},{Host:'evil'},{'Content-Type':'application/json'},{'X-Tenant':'a\r\nb'}])assert.throws(()=>readApplicationHttpInput({...httpInput(),headers}),{code:'teloa/invalid-input'})
 for(const allowed of [null,['authorization'],['x-tenant','x_tenant'],['content-type']]){const scope=httpScope();scope.rules[0]!.headers.allowed=allowed;assert.throws(()=>readApplicationHttpScope(scope),{code:'teloa/invalid-input'})}
})

test('JSON、表单和原始文本分开授权，文本不携带伪造字段限制，GET 不接受正文',()=>{
 const scope=httpScope(),rule=scope.rules[0]!
 rule.body={kind:'form',fields:{allowed:['index'],required:{index:['security']}}};assertApplicationHttpRequest(scope,readApplicationHttpInput({...httpInput(),body:{index:'security'}}))
 assert.throws(()=>assertApplicationHttpRequest(scope,readApplicationHttpInput({...httpInput(),body:{index:123}})),{code:'teloa/forbidden'})
 rule.body={kind:'text',contentType:'application/json'};assertApplicationHttpRequest(scope,readApplicationHttpInput({...httpInput(),body:'{"anything":true}'}))
 assert.throws(()=>assertApplicationHttpRequest(scope,readApplicationHttpInput(httpInput())),{code:'teloa/forbidden'})
 assert.throws(()=>readApplicationHttpScope({rules:[{...rule,body:{...rule.body,fields:{allowed:null,required:{}}}}]}),{code:'teloa/invalid-input'})
 assert.throws(()=>readApplicationHttpInput({...httpInput(),method:'GET'}),{code:'teloa/invalid-input'})
 const text='x'.repeat(100000);readApplicationCall({application:'example.apps/logs',operation:'@http',parameters:JSON.stringify({...httpInput(),body:text})})
 assert.throws(()=>readApplicationCall({application:'example.apps/logs',operation:'search',parameters:JSON.stringify({query:text})}),{code:'teloa/invalid-input'})
 assert.throws(()=>readApplicationHttpInput({...httpInput(),body:'x'.repeat(1000001)}),{code:'teloa/invalid-input'})
})
