import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readSkillProgramCall,skillProgramGrantRule,skillProgramToolName,type SkillProgramExecutionPermit} from '@teloa/contract'
import type {TaskRun} from '@teloa/backend'
import type {ToolExecution} from '@deepseek-ai/dsh-tools'
import type {TaskToolPolicy} from '../src/task-tool-guard.ts'
import {createTaskSkillProgramAuthorizer} from '../src/skill-program-authorization.ts'
import {scriptFixture} from './fixtures/skill-program.ts'

function fixture(){
 const f=scriptFixture('export default input=>input',[]),rules=[skillProgramGrantRule([{...f.source,script:'main'}])],sessionId=randomUUID(),agent={session:{id:sessionId}},signal=new AbortController()
 const exec={agent,callId:'script-call',signal:signal.signal,arguments:{skill:f.source.skill,script:'main',parameters:'{}'}} as ToolExecution
 let policy:TaskToolPolicy|null={nativeRequestId:'native-request',allowedTools:[skillProgramToolName],argumentRules:rules},run={id:f.authority.runId,roleId:f.authority.subject.kind==='employee'?f.authority.subject.id:null,sessionId,nativeRequestId:'native-request',state:'active',stopRequestedAt:null,argumentRules:rules,skills:[{name:f.source.skill,provider:'teloa-market',managed:{installationId:f.source.installationId,bundleHash:f.source.bundleHash}}]} as TaskRun,live=true,reads=0
 let permits:SkillProgramExecutionPermit[]=[{source:f.source,digest:f.prepared.digest,permissionVersion:1,availabilityVersion:1}],beforeReturn=async()=>{}
 const authorize=createTaskSkillProgramAuthorizer({owner:f.bundle.ownerId,eligible:input=>live&&input.agent===exec.agent,policy:async()=>policy,run:async()=>run,permits:async()=>{reads++;await beforeReturn();return permits}})
 return {f,exec,signal,authorize:()=>authorize(exec,readSkillProgramCall(exec.arguments)),get reads(){return reads},get run(){return run},get policy(){return policy},set run(value){run=value},set policy(value){policy=value},set live(value:boolean){live=value},set permits(value:SkillProgramExecutionPermit[]){permits=value},set beforeReturn(value:()=>Promise<void>){beforeReturn=value}}
}
test('正式脚本身份解析只从实际工作取固定员工、安装、代码许可和调用 ID',async()=>{
 const f=fixture(),result=await f.authorize()
 assert.deepEqual(result,{source:f.f.source,authorization:{...f.f.authority,invocationId:'script-call'}})
 assert.equal(f.reads,1)
})
test('普通会话、已停止或仅交互的工作，以及未授予脚本的策略，均不读取程序许可',async()=>{
 for(const patch of [null,{allowedTools:[]},{...fixture().policy,interactive:true},{...fixture().policy,textOnly:true},{...fixture().policy,stopRequested:true}] as (TaskToolPolicy|null)[]){const f=fixture();f.policy=patch;await assert.rejects(f.authorize());assert.equal(f.reads,0)}
 const f=fixture();f.live=false;await assert.rejects(f.authorize(),{code:'teloa/forbidden'});assert.equal(f.reads,0)
})
test('同名入口不能换员工来源；Run、策略和当前规则必须固定同一个安装',async()=>{
 for(const patch of [{roleId:null},{sessionId:randomUUID()},{nativeRequestId:'other-request'},{state:'prepared'},{state:'ended'},{stopRequestedAt:new Date().toISOString()},{argumentRules:[]},{skills:[]}]){const f=fixture();f.run={...f.run,...patch} as TaskRun;await assert.rejects(f.authorize(),{code:'teloa/forbidden'});assert.equal(f.reads,0)}
 const f=fixture();f.policy={...f.policy!,currentArgumentRules:[skillProgramGrantRule([{...f.f.source,installationId:randomUUID(),script:'main'}])]};await assert.rejects(f.authorize(),{code:'teloa/forbidden'});assert.equal(f.reads,0)
})
test('缺失固定许可、等待期间会话换主或取消，均不能返回执行身份',async()=>{
 const absent=fixture();absent.permits=[];await assert.rejects(absent.authorize(),{code:'teloa/forbidden'})
 const changed=fixture();changed.beforeReturn=async()=>{changed.live=false};await assert.rejects(changed.authorize(),{code:'teloa/forbidden'})
 const cancelled=fixture();cancelled.beforeReturn=async()=>{cancelled.signal.abort()};await assert.rejects(cancelled.authorize(),{name:'AbortError'})
})
