import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {WorkError,readApplicationConnection} from '@teloa/contract'
import {createSkillHttpApplicationPreparer,registerSkillHttpApplicationTool} from '../src/application-skill-http.ts'
import type {Context} from '@deepseek-ai/cordis'
import type {PreToolDecision,ToolExecution} from '@deepseek-ai/dsh-tools'
import {skillHttpSource} from '../../contract/tests/fixtures/application-skill-http.ts'
import {httpScope,httpInput} from '../../contract/tests/fixtures/application-http-scope.ts'
import {applicationDefinition} from '../../backend/tests/fixtures/application-package.ts'
import type {ApplicationAccessService} from '@teloa/backend'

const argumentsFor=(skill:string)=>({skill,application:'example.apps/logs',operation:'@http',parameters:JSON.stringify(httpInput())})
test('Skill 和应用分别授权，实际来源、会话与员工身份必须一致',async()=>{
 const source=skillHttpSource(),run={id:randomUUID(),roleId:randomUUID(),sessionId:randomUUID()},args=argumentsFor(source.skill),exec={name:'teloa_skill_http',callId:randomUUID(),arguments:args,signal:AbortSignal.timeout(5000)} as ToolExecution
 const skillCaller=async()=>({sessionId:run.sessionId,runId:run.id,roleId:run.roleId,source})
 const ports={owner:randomUUID(),service:async()=>({} as ApplicationAccessService),source:async()=>assert.fail('员工不读取全局同名安装'),skillCaller,caller:async(_exec:ToolExecution,raw:unknown)=>{assert.deepEqual(raw,{application:args.application,operation:args.operation,parameters:args.parameters});return run},visible:async()=>true,approvalPolicy:()=> 'ask'}
 assert.deepEqual((await createSkillHttpApplicationPreparer(ports)(exec)).source,source)
 for(const patch of [
  {skillCaller:async()=>{throw new WorkError('teloa/forbidden','技能未授权')}},
  {caller:async()=>{throw new WorkError('teloa/forbidden','应用未授权')}},
  {visible:async()=>false},
  {skillCaller:async()=>({...await skillCaller(),runId:randomUUID()})},
  {caller:async()=>({...run,sessionId:randomUUID()})},
  {caller:async()=>({...run,roleId:randomUUID()})},
  {skillCaller:async()=>({...await skillCaller(),source:{...source,skill:'other-skill'}})},
 ])await assert.rejects(createSkillHttpApplicationPreparer({...ports,...patch})(exec),{code:'teloa/forbidden'})
 await assert.rejects(createSkillHttpApplicationPreparer({...ports,skillCaller:async()=>({sessionId:run.sessionId}),source:async()=>undefined})(exec),{code:'teloa/dependency-unavailable'})
 let callers=0
 await assert.rejects(createSkillHttpApplicationPreparer({...ports,skillCaller:async()=>{callers++;return {sessionId:run.sessionId}}})({...exec,arguments:{skill:source.skill,method:'POST',url:'https://logs.example.com/search'}}),{code:'teloa/invalid-input'})
 assert.equal(callers,0,'旧完整 URL 在解析时拒绝，不访问旧密钥或映射')
})

test('新 Skill 工具复用应用确认和发送前复核；POST 读操作、撤权及安装变化',async t=>{
 let source=skillHttpSource()
 const c=readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'日志',environment:'测试',baseUrl:'https://logs.example.com',network:'public',state:'active',definition:applicationDefinition()}),run={id:randomUUID(),roleId:null,sessionId:'owner-session'}
 let confirmation:'always'|'never'='always',policy='ask',sends=0,visible=true,authorized=true,beforeTransport=()=>{},tool:{parameters:Record<string,unknown>;execute:(args:unknown,exec:ToolExecution)=>Promise<unknown>}|undefined
 const handlers=new Map<string,(exec:ToolExecution,next:()=>Promise<PreToolDecision>)=>Promise<PreToolDecision>>(),dispose:(()=>void)[]=[],ctx={tools:{register:(value:typeof tool)=>{tool=value}},on:(name:string,handler:typeof handlers extends Map<string,infer T>?T:never)=>{handlers.set(name,handler);return()=>{}},effect:(effect:()=>()=>void)=>dispose.push(effect())} as unknown as Context
 t.after(()=>dispose.forEach(fn=>fn()))
 const grant=()=>({application:'example.apps/logs',connectionId:c.id,operation:'@http',parameterLimits:'{}',httpScope:JSON.stringify(httpScope()),confirmation})
 const service={authorize:async()=>{if(!authorized)throw new WorkError('teloa/forbidden','已撤权');return {fixed:{connection:c,bindingId:'binding'},grant:grant(),credential:null,materialId:'material'}},materials:{read:async()=>({token:'private-runtime-value'})},beginCall:async()=>({send:true}),finishCall:async()=>{}} as unknown as ApplicationAccessService
 registerSkillHttpApplicationTool(ctx,{owner:randomUUID(),service:async()=>service,source:async()=>source,skillCaller:async()=>({sessionId:run.sessionId}),caller:async()=>run,visible:async()=>visible,approvalPolicy:()=>policy,transport:{request:async(_c,request,_signal,_identity,beforeSend)=>{beforeTransport();await beforeSend?.();sends++;assert.equal(request.headers.authorization,'Bearer private-runtime-value');return new Response('private-runtime-value',{headers:{'content-type':'text/plain'}})},dispose:()=>{}}})
 assert.deepEqual(Object.keys(tool!.parameters.properties as Record<string,unknown>).sort(),['application','operation','parameters','skill'])
 const args=argumentsFor(source.skill),exec={name:'teloa_skill_http',callId:randomUUID(),arguments:args,signal:AbortSignal.timeout(5000)} as ToolExecution,pre=handlers.get('tools/pre-execute')!
 assert.equal((await pre(exec,async()=>({kind:'allow'}))).kind,'ask');policy='never';assert.equal((await pre(exec,async()=>({kind:'allow'}))).kind,'deny');await assert.rejects(tool!.execute(args,exec),{code:'teloa/forbidden'});assert.equal(sends,0)
 confirmation='never';assert.equal((await pre(exec,async()=>({kind:'allow'}))).kind,'allow');const result=String(await tool!.execute(args,exec));assert.match(result,/"status":200/);assert.ok(!result.includes('private-runtime-value'));assert.equal(sends,1)
 const next=()=>({...exec,callId:randomUUID() as ToolExecution['callId']})
 const changed=next();assert.equal((await pre(changed,async()=>({kind:'allow'}))).kind,'allow');source={...source,bundleHash:'c'.repeat(64)}
 await assert.rejects(tool!.execute(args,changed),{code:'teloa/version-conflict'});assert.equal(sends,1)
 const hidden=next();assert.equal((await pre(hidden,async()=>({kind:'allow'}))).kind,'allow');visible=false
 await assert.rejects(tool!.execute(args,hidden),{code:'teloa/forbidden'});visible=true
 const revoked=next();assert.equal((await pre(revoked,async()=>({kind:'allow'}))).kind,'allow');beforeTransport=()=>{authorized=false}
 await assert.rejects(tool!.execute(args,revoked),{code:'teloa/forbidden'});assert.equal(sends,1)
})
