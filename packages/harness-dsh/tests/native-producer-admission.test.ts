import test from 'node:test'
import assert from 'node:assert/strict'
import {RemoteError,remoteErrorOf} from '@deepseek-ai/dsh-typert-protocol'
import {createUserMessage} from '@deepseek-ai/dsh-llm'
import {WorkError,encodeApplicationTargetReference,encodeEmployeeMention,type EmployeeMentionReference,type DigitalRole} from '@teloa/contract'
import {resolveConversationEmployeeMention} from '@teloa/backend'
import {createEmployeeMentionInputPreflight} from '../src/employee-mention-input.ts'
import {randomUUID} from 'node:crypto'
import {WorkAccess,type WorkAccessRequest} from '../../backend/src/work/work-access.ts'
import {createNativeWorkInput} from '../src/native-work-input.ts'
import {createNativeProducerAdmissions} from '../src/native-producer-admission.ts'
import {controllerAdmissionFixture,promptRequest,queueRequest} from './fixtures/native-controller-admission.ts'
import {patchedSessionPackage} from './fixtures/native-final-session.ts'
import {subagentFixture,promptAdmissionService} from './fixtures/native-subagent-admission.ts'
import {scheduleFixture,until} from './fixtures/native-schedule-admission.ts'

const forbidden={code:'teloa/forbidden'},signal=new AbortController().signal

test('真实Controller保留上下文变化需重述任务的稳定原因，不误报忙碌或发布新输入',async t=>{
 const f=await controllerAdmissionFixture(t)
 let failure:WorkError|undefined
 const policies=createNativeProducerAdmissions({async withNewInput(_agent,_message,_binding,dispatch){if(failure)throw failure;dispatch()}})
 f.controller.requireInputAdmission();f.controller.installInputAdmission(policies.controller)
 await f.controller.prompt(promptRequest(f.agent,'context-seed'),signal)
 const original=f.agent.inbox.nextTurn[0]!,before=f.agent.session.snapshotEvents()
 for(const reason of ['employee-context-goal-required','detached-project-goal-required']){
  failure=new WorkError('teloa/invalid-input','秘密服务端正文',{reason})
  for(const invoke of [()=>f.controller.prompt(promptRequest(f.agent,'context-denied-'+reason,'继续'),signal),()=>f.controller.updateQueue(queueRequest(f.agent,original.id,'继续'))]){
   await assert.rejects(invoke(),error=>{
    const remote=remoteErrorOf(error);assert.ok(remote);assert.equal(remote.code,'teloa/invalid-input');assert.deepEqual(remote.details,{reason});assert.doesNotMatch(remote.message,/秘密/);return true
   })
   assert.deepEqual(f.agent.session.snapshotEvents(),before);assert.equal(f.agent.inbox.nextTurn[0],original)
  }
 }
})

test('Goal 通用 producer 缺持久业务准入时拒绝，不能凭 producer 标签绕票据',()=>{
 let calls=0
 const admission=createNativeProducerAdmissions({async withNewInput(){calls++}})
 assert.throws(()=>admission.goal({agent:{} as never,message:{} as never,goal:{id:'goal',revision:1},round:1},()=>{calls++}),{code:'teloa/unavailable'})
 assert.equal(calls,0)
})

test('真实 Controller 的 prompt 与 queue-edit 将明确准入拒绝交给官方 Remote 错误识别',async t=>{
 for(const code of ['teloa/forbidden','teloa/unavailable'] as const){
  const f=await controllerAdmissionFixture(t),access=new WorkAccess(),work=createNativeWorkInput(f.ctx,access)
  const policies=createNativeProducerAdmissions(work)
  f.controller.requireInputAdmission();f.controller.installInputAdmission(policies.controller)
  await f.controller.prompt(promptRequest(f.agent,'remote-seed'),signal)
  const original=f.agent.inbox.nextTurn[0]!,before=f.agent.session.snapshotEvents()
  access.requirePolicy()
  if(code==='teloa/forbidden')access.installPolicy(async()=>{throw Error('准入拒绝')})
  for(const invoke of [()=>f.controller.prompt(promptRequest(f.agent,'remote-denied'),signal),()=>f.controller.updateQueue(queueRequest(f.agent,original.id,'拒绝编辑'))]){
   await assert.rejects(invoke(),error=>{
    const remote=remoteErrorOf(error)
    assert.ok(remote,'明确准入拒绝必须被官方 Gateway 识别，不能降成 gateway/internal。')
    assert.equal(remote.code,code);assert.deepEqual(remote.details,{})
    assert.ok(error instanceof RemoteError&&error.cause instanceof WorkError)
    assert.equal(error.cause.code,code)
    return true
   })
   assert.deepEqual(f.agent.session.snapshotEvents(),before);assert.equal(f.agent.inbox.nextTurn[0],original)
  }
 }
})

test('Controller 传输适配保留未知异常、其他业务错误及既有 RemoteError 原对象',async t=>{
 const f=await controllerAdmissionFixture(t),message=createUserMessage({source:{kind:'user',rpcId:'preserve-failure'},content:[{type:'text',text:'原稿'}]})
 // 故障来自输入边界，适配层只负责错误转换，不替换真实 Controller 的发布和 Inbox。
 for(const error of [Error('未知输入故障'),Object.assign(Error('不能按 code 猜业务类型'),{code:'teloa/forbidden'}),new WorkError('teloa/source-unavailable','其他业务故障'),new RemoteError('gateway/internal','已有远程故障',{})]){
  const policies=createNativeProducerAdmissions({async withNewInput(){throw error}})
  await assert.rejects(policies.controller({kind:'prompt',agent:f.agent,message,requestId:'preserve-failure',mode:'queue'},()=>{throw Error('拒绝不得发布')}),actual=>actual===error)
 }
 assert.equal(f.agent.inbox.nextTurn.length,0)
})

test('统一 Controller policy 接真实 prompt/queue-edit；旧回执重试不再请求许可，撤销保留原稿',async t=>{
 const f=await controllerAdmissionFixture(t),access=new WorkAccess(),seen:WorkAccessRequest[]=[],work=createNativeWorkInput(f.ctx,access)
 let valid=true
 access.requirePolicy();access.installPolicy(async request=>{seen.push(request);return {assertCurrent(){if(!valid)throw Error('revoked')}}})
 const policies=createNativeProducerAdmissions(work);assert.equal(Object.isFrozen(policies),true)
 f.controller.requireInputAdmission();f.controller.installInputAdmission(policies.controller)
 await f.controller.prompt(promptRequest(f.agent,'new-input','原稿'),signal)
 const original=f.agent.inbox.nextTurn[0]!,before=f.agent.session.seq
 assert.equal(seen.length,1);assert.equal(seen[0]?.kind,'native-input');assert.equal((seen[0] as Extract<WorkAccessRequest,{kind:'native-input'}>).producer,'prompt')
 valid=false;await f.controller.prompt(promptRequest(f.agent,'new-input','原稿'),signal);assert.equal(seen.length,1);assert.equal(f.agent.session.seq,before)
 await assert.rejects(f.controller.updateQueue(queueRequest(f.agent,original.id,'拒绝编辑')),forbidden)
 assert.equal(f.agent.inbox.nextTurn[0],original)
 valid=true
 await f.controller.updateQueue(queueRequest(f.agent,original.id,'准许编辑'))
 assert.equal(f.agent.inbox.nextTurn.length,1);assert.equal(f.agent.inbox.nextTurn[0]?.content[0]?.type,'text')
 assert.equal((seen.at(-1) as Extract<WorkAccessRequest,{kind:'native-input'}>).producer,'queue')
 assert.ok(!JSON.stringify(seen).includes('准许编辑'));assert.equal(f.agent.session.seq,before+1)
 work.close();await assert.rejects(f.controller.prompt(promptRequest(f.agent,'after-close'),signal),forbidden)
})

test('统一 Subagent policy 复用一个最终 guard；上下行实际入Inbox，关闸拒绝新输入',async t=>{
 const sessionPackage=await patchedSessionPackage(t),access=new WorkAccess(),seen:WorkAccessRequest[]=[]
 access.installPolicy(async request=>{seen.push(request);return {assertCurrent(){}}})
 let work:ReturnType<typeof createNativeWorkInput>|undefined
 const f=await subagentFixture(t,{},true,{sessionPackage,beforeService({ctx}){work=createNativeWorkInput(ctx,access)}})
 const policies=createNativeProducerAdmissions(work!),service=promptAdmissionService(f.service);service.requirePromptAdmission();service.installPromptAdmission(policies.subagent)
 const down=await f.send(f.parent,f.child,'真实下行'),up=await f.send(f.child,f.parent,'真实上行')
 assert.equal(f.ledger(f.child).at(-1)?.id,down);assert.equal(f.ledger(f.parent).at(-1)?.id,up);assert.equal(seen.length,2)
 for(const row of seen){assert.equal(row.kind,'native-input');if(row.kind==='native-input')assert.equal(row.producer,'subagent')}
 work!.close();const before=f.ledger(f.child).length
 await assert.rejects(f.send(f.parent,f.child,'关闸下行'),forbidden);assert.equal(f.ledger(f.child).length,before);assert.equal(f.modelCalls(),0)
})

test('统一 Schedule policy 在初始due扫描前装配；真实发生项批次完成一个受理回执',async t=>{
 const now=Date.parse('2033-05-18T12:00:00.000Z');t.mock.timers.enable({apis:['Date'],now})
 const sessionPackage=await patchedSessionPackage(t),access=new WorkAccess(),seen:WorkAccessRequest[]=[]
 access.installPolicy(async request=>{seen.push(request);return {assertCurrent(){}}})
 let policies:ReturnType<typeof createNativeProducerAdmissions>|undefined
 const records=['a','b'].map(id=>({id,kind:'every',everySeconds:60,title:'固定计划',prompt:'正式计划输入',scheduledAt:new Date(now-5000).toISOString()}))
 const f=await scheduleFixture(t,{requireDeliveryAdmission:true,admitDelivery:(request,dispatch)=>policies!.schedule(request,dispatch)},records,true,undefined,{sessionPackage,beforeService({ctx}){policies=createNativeProducerAdmissions(createNativeWorkInput(ctx,access))}})
 await until(async()=>(await f.catalog()).every((row:{lastDelivery?:unknown})=>row.lastDelivery!==undefined))
 assert.equal(f.inbox().length,1);assert.equal(f.state.flushes,1);assert.equal(seen.length,1)
 const request=seen[0]!;assert.equal(request.kind,'native-input');if(request.kind==='native-input'){assert.equal(request.producer,'schedule');assert.match(request.contextSha256,/^[a-f0-9]{64}$/)}
 for(const row of await f.catalog())assert.equal(row.lastDelivery.messageId,f.inbox()[0]!.id)
 assert.ok(!JSON.stringify(seen).includes('正式计划输入'))
})


test('真实 Controller 在接收和编辑队列前检查单次应用目标，拒绝时保留原消息及队列',async t=>{
 const f=await controllerAdmissionFixture(t),access=new WorkAccess(),work=createNativeWorkInput(f.ctx,access),policies=createNativeProducerAdmissions(work);t.after(()=>work.close())
 let allowed=true;access.requirePolicy();access.installPolicy(async()=>({assertCurrent(){if(!allowed)throw Error('工作准入已撤销')}}))
 f.controller.requireInputAdmission();f.controller.installInputAdmission(policies.controller)
 const reference=encodeApplicationTargetReference(randomUUID()),seen:string[][]=[];let deny=false
 await assert.rejects(f.controller.prompt(promptRequest(f.agent,'application-unready',reference),signal),{code:'teloa/unavailable'})
 f.ctx.provide('teloaApplicationTargetInput',{prepare:async(agent,ids)=>{assert.equal(agent,f.agent);seen.push(ids);if(deny)throw new WorkError('teloa/dependency-unavailable','连接已停用')}})
 await f.controller.prompt(promptRequest(f.agent,'application-ready',reference),signal);assert.equal(seen.length,1)
 const original=f.agent.inbox.nextTurn[0]!,before=f.agent.session.snapshotEvents();deny=true
 for(const invoke of [()=>f.controller.prompt(promptRequest(f.agent,'application-invalid',reference),signal),()=>f.controller.updateQueue(queueRequest(f.agent,original.id,reference))]){
  await assert.rejects(invoke(),error=>{const remote=remoteErrorOf(error);assert.equal(remote?.code,'teloa/forbidden');assert.match(remote!.message,/原文已保留/);return true})
  assert.deepEqual(f.agent.session.snapshotEvents(),before);assert.equal(f.agent.inbox.nextTurn[0],original)
 }
 await assert.rejects(f.controller.prompt(promptRequest(f.agent,'application-malformed','[[teloa-application-target:invalid]]'),signal),{code:'teloa/forbidden'})
 assert.equal(seen.length,3,'格式损坏的引用不能进入宿主准备口')
 deny=false;allowed=false;await assert.rejects(f.controller.prompt(promptRequest(f.agent,'application-work-revoked',reference),signal),{code:'teloa/forbidden'});assert.equal(f.agent.inbox.nextTurn[0],original,'有效目标仍须经过原生工作准入')
})

test('真实 Controller 同时核验员工与应用目标，换员工或工作准入撤销均保留原队列',async t=>{
 const f=await controllerAdmissionFixture(t),access=new WorkAccess(),work=createNativeWorkInput(f.ctx,access);t.after(()=>work.close())
 let allowed=true;access.requirePolicy();access.installPolicy(async()=>({assertCurrent(){if(!allowed)throw Error('工作准入已撤销')}}))
 f.controller.requireInputAdmission();f.controller.installInputAdmission(createNativeProducerAdmissions(work).controller)
 const employee={roleId:randomUUID(),roleVersion:1},reference=encodeApplicationTargetReference(randomUUID()),seen:(EmployeeMentionReference|undefined)[]=[]
 const role={id:employee.roleId,ownerId:'owner',version:1,kind:'employee',state:'active',scopes:['general'],skills:[],knowledge:[]} as unknown as DigitalRole
 f.ctx.provide('teloaEmployeeMentionInput',createEmployeeMentionInputPreflight({applies:async()=>true,resolve:(sessionId,text)=>resolveConversationEmployeeMention({owner:'owner',role:async()=>role,context:async id=>({sessionId:id,scopeId:'general',eligible:true,fingerprint:'fixed'})},sessionId,text)}))
 f.ctx.provide('teloaApplicationTargetInput',{prepare:async(agent,ids,selected)=>{assert.equal(agent,f.agent);assert.equal(ids.length,1);seen.push(selected);if(JSON.stringify(selected)!==JSON.stringify(employee))throw new WorkError('teloa/conflict','接手员工已变化，请重新选择；原文已保留。')}})
 const text=encodeEmployeeMention(employee)+' 查询 '+reference
 await f.controller.prompt(promptRequest(f.agent,'combined-ready',text),signal);assert.deepEqual(seen,[employee])
 const original=f.agent.inbox.nextTurn[0]!,before=f.agent.session.snapshotEvents()
 for(const changed of [reference,encodeEmployeeMention({...employee,roleVersion:2})+' '+reference]){
  await assert.rejects(f.controller.updateQueue(queueRequest(f.agent,original.id,changed)),{code:'teloa/conflict'})
  assert.deepEqual(f.agent.session.snapshotEvents(),before);assert.equal(f.agent.inbox.nextTurn[0],original)
 }
 const count=seen.length;await assert.rejects(f.controller.prompt(promptRequest(f.agent,'multiple-employees',text+' '+encodeEmployeeMention({roleId:randomUUID(),roleVersion:1})),signal),{code:'teloa/forbidden'});assert.equal(seen.length,count)
 allowed=false;await assert.rejects(f.controller.prompt(promptRequest(f.agent,'combined-work-revoked',text),signal),{code:'teloa/forbidden'});assert.equal(f.agent.inbox.nextTurn[0],original)
})
