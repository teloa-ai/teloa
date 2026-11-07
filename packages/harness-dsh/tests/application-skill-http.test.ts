import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicationSkillHttpSourceKey,type ApplicationOperationGrant,readApplicationConnection} from '@teloa/contract'
import {applicationInputFromSkill,createApplicationSkillHttpHandler,registerSkillHttpApplicationTool} from '../src/application-skill-http.ts'
import type {Context} from '@deepseek-ai/cordis'
import type {PreToolDecision,ToolExecution} from '@deepseek-ai/dsh-tools'
import {readDeclaredSkillHttpInput} from '../src/skill-http-tool.ts'
import {legacyHttpSource} from '../../contract/tests/fixtures/application-skill-http.ts'
import {httpScope,httpInput} from '../../contract/tests/fixtures/application-http-scope.ts'
import {applicationDefinition} from '../../backend/tests/fixtures/application-package.ts'
import {applicationSkillHttpSecret} from '../../contract/src/application-skill-http.ts'
import type {ApplicationAccessService} from '@teloa/backend'

test('旧 HTTP 声明与新范围同时约束，URL、认证头和重复参数不能改写调用目标',()=>{
 const source=legacyHttpSource(),permission:ApplicationOperationGrant={application:'example.apps/logs',connectionId:randomUUID(),operation:'@http',httpScope:JSON.stringify(httpScope()),parameterLimits:'{}',confirmation:'never'},args={skill:source.skill,method:'POST',url:'https://logs.example.com/search/jobs?format=json',headers:'X-Tenant: security\nContent-Type: application/json',body:'{"index":"security","query":"severity=high"}'}
 const convert=(value:unknown)=>applicationInputFromSkill(readDeclaredSkillHttpInput(value,source.secrets),'https://logs.example.com',permission)
 assert.deepEqual({...convert(args),headers:{...convert(args).headers},query:{...convert(args).query}},{...httpInput(),headers:{'x-tenant':'security'}})
 for(const patch of [{url:'https://other.example.com/search/jobs'},{url:'https://logs.example.com/search-other'},{method:'DELETE'},{headers:'Authorization: key'},{headers:'X-HTTP-Method-Override: DELETE'},{url:args.url+'&format=xml'},{body:'{"index":"other","query":"x"}'},{headers:'X-Tenant: security\nContent-Type: text/plain'}])assert.throws(()=>convert({...args,...patch}))
 assert.throws(()=>applicationInputFromSkill(readDeclaredSkillHttpInput(args,source.secrets),'https://logs.example.com/different',permission),{code:'teloa/forbidden'})
 assert.throws(()=>applicationInputFromSkill(readDeclaredSkillHttpInput({...args,url:'https://logs.example.com/search?format=json'},source.secrets),'https://logs.example.com/search',permission),{code:'teloa/invalid-input'})
})

test('迁移只接受原地址及兼容认证，不能丢弃同目标的第二份密钥',()=>{
 const source=legacyHttpSource(),c=readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'日志',environment:'测试',baseUrl:'https://logs.example.com',network:'public',state:'active',definition:applicationDefinition()})
 assert.equal(applicationSkillHttpSecret(c,source,'https://logs.example.com').envVarName,'LEGACY_TOKEN')
 assert.throws(()=>applicationSkillHttpSecret({...c,network:'private'},source,'https://logs.example.com'))
 assert.throws(()=>applicationSkillHttpSecret({...c,baseUrl:'https://other.example.com'},source,'https://logs.example.com'))
 assert.throws(()=>applicationSkillHttpSecret(c,{...source,secrets:[...source.secrets,{...source.secrets[0]!,envVarName:'SECOND_KEY',target:'header',name:'x-api-key'}]},'https://logs.example.com'))
})

test('浏览器迁移入口只在明确复制时读取旧材料，并在读取后复核来源与当前连接',async()=>{
 const source=legacyHttpSource();let current=source,reads=0,checks=0,active=true
 const app={skillHttpMappings:async()=>[],importSkillHttpCredential:async(_owner:unknown,_input:unknown,_source:unknown,read:(env:string)=>Promise<string>,assertCurrent:()=>void)=>{const value=await read('LEGACY_TOKEN');assertCurrent();assert.equal(value,'private-copy-value');return {id:'saved-without-material'}}} as unknown as ApplicationAccessService
 const handler=createApplicationSkillHttpHandler('owner',async()=>app,{source:async()=>current,readLegacy:async()=>{reads++;return {values:{LEGACY_TOKEN:'private-copy-value'},stale:false}}}),check=()=>{checks++;if(!active)throw Error('browser-changed')}
 const preview=await handler('applications/skill-http/describe',{skill:source.skill,subject:{kind:'owner'}},check);assert.equal(reads,0);assert.ok(!JSON.stringify(preview).includes('private-copy-value'))
 const input={requestId:randomUUID(),skill:source.skill,expectedSource:applicationSkillHttpSourceKey(source),connectionId:randomUUID(),origin:'https://logs.example.com',name:'复制账号',upstreamSubject:'actual-user',accountConfirmed:true}
 assert.deepEqual(await handler('applications/skill-http/import-key',input,check),{id:'saved-without-material'});assert.equal(reads,1);assert.ok(checks>3)
 current={...source,declarationHash:'a'.repeat(64)};await assert.rejects(handler('applications/skill-http/import-key',input,check),{code:'teloa/version-conflict'});assert.equal(reads,1)
 active=false;await assert.rejects(handler('applications/skill-http/describe',{skill:source.skill,subject:{kind:'owner'}},check),/browser-changed/)
})

test('兼容工具注册复用应用确认策略，POST 可按许可直接执行，确认后关联改变则不发送',async t=>{
 const source=legacyHttpSource(),c=readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'日志',environment:'测试',baseUrl:'https://logs.example.com',network:'public',state:'active',definition:applicationDefinition()}),run={id:randomUUID(),roleId:null,sessionId:'owner-session'},mappingId=randomUUID()
 let confirmation:'always'|'never'='always',policy='ask',version=1,sends=0,tool:{execute:(args:unknown,exec:ToolExecution)=>Promise<unknown>}|undefined
 const handlers=new Map<string,(exec:ToolExecution,next:()=>Promise<PreToolDecision>)=>Promise<PreToolDecision>>(),dispose:(()=>void)[]=[],ctx={tools:{register:(value:typeof tool)=>{tool=value}},on:(name:string,handler:typeof handlers extends Map<string,infer T>?T:never)=>{handlers.set(name,handler);return()=>{}},effect:(effect:()=>()=>void)=>dispose.push(effect())} as unknown as Context
 t.after(()=>dispose.forEach(fn=>fn()))
 const grant=()=>({application:'example.apps/logs',connectionId:c.id,operation:'@http',parameterLimits:'{}',httpScope:JSON.stringify(httpScope()),confirmation})
 const service={resolveSkillHttpMapping:async()=>({connection:c,grant:grant(),mapping:{id:mappingId,version,application:'example.apps/logs'}}),authorize:async()=>({fixed:{connection:c,bindingId:'binding'},grant:grant(),credential:null,materialId:'material'}),materials:{read:async()=>({token:'private-runtime-value'})},beginCall:async()=>({send:true}),finishCall:async()=>{}} as unknown as ApplicationAccessService
 registerSkillHttpApplicationTool(ctx,{owner:randomUUID(),service:async()=>service,source:async()=>source,legacyCaller:async()=>({sessionId:run.sessionId}),caller:async()=>run,ownerCaller:async()=>run,visible:async()=>true,webPolicy:async()=>({version:1,enabled:true,blocked:[]}),approvalPolicy:()=>policy,transport:{request:async(_c,request,_signal,_identity,beforeSend)=>{await beforeSend?.();sends++;assert.equal(request.headers.authorization,'Bearer private-runtime-value');return new Response('ok',{headers:{'content-type':'text/plain'}})},dispose:()=>{}}})
 const args={skill:source.skill,method:'POST',url:'https://logs.example.com/search/jobs?format=json',headers:'X-Tenant: security\nContent-Type: application/json',body:'{"index":"security","query":"x"}'},exec={name:'teloa_skill_http',callId:randomUUID(),arguments:args,signal:AbortSignal.timeout(5000)} as ToolExecution,pre=handlers.get('tools/pre-execute')!
 assert.equal((await pre(exec,async()=>({kind:'allow'}))).kind,'ask');policy='never';assert.equal((await pre(exec,async()=>({kind:'allow'}))).kind,'deny');await assert.rejects(tool!.execute(args,exec),{code:'teloa/forbidden'});assert.equal(sends,0)
 confirmation='never';assert.equal((await pre(exec,async()=>({kind:'allow'}))).kind,'allow');assert.match(String(await tool!.execute(args,exec)),/"status":200/);assert.equal(sends,1)
 const next={...exec,callId:randomUUID() as ToolExecution['callId']};assert.equal((await pre(next,async()=>({kind:'allow'}))).kind,'allow');version++
 await assert.rejects(tool!.execute(args,next),{code:'teloa/version-conflict'});assert.equal(sends,1)
})

test('卸载后的关联撤销不要求重新读取不存在的技能或旧密钥',async()=>{
 const app={revokeSkillHttpMapping:async()=>({state:'revoked'})} as unknown as ApplicationAccessService
 const handler=createApplicationSkillHttpHandler('owner',async()=>app,{source:async()=>assert.fail('撤销不读取已卸载技能'),readLegacy:async()=>assert.fail('撤销不读取密钥')})
 assert.deepEqual(await handler('applications/skill-http/revoke',{requestId:randomUUID(),id:randomUUID(),expectedVersion:1},()=>{}),{state:'revoked'})
})
