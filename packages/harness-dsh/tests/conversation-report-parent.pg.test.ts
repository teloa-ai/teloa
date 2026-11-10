import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {Pool} from '../../backend/tests/postgres-test-lifecycle.ts'
import {setupRoleWork,identity} from '../../backend/tests/role-work-test-fixture.ts'
import {testRoleResponsibility} from '../../backend/tests/role-test-fixture.ts'
import {RoleService} from '../../backend/src/work/roles.ts'
import {TaskService} from '../../backend/src/work/tasks.ts'
import {TaskRunService} from '../../backend/src/work/task-runs.ts'
import {ObjectConversationService} from '../../backend/src/work/object-conversations.ts'
import {ConversationWorkService,initializeConversationWork} from '../../backend/src/work/conversation-work.ts'
import {ConversationWorkDispatch,type ConversationWorkStatus} from '../src/conversation-work-dispatch.ts'
import {registerConversationWorkTools,type ConversationWorkToolsPorts} from '../src/conversation-work-tools.ts'
import {loopWorkFixture} from './fixtures/native-loop-work-admission.ts'

test('原生汇报审批与真实PG：确认前零Task，批准后每位成员沿原请求准备，重放不重复领取',{timeout:60000},async t=>{
 const db=await setupRoleWork(),locks=new Pool({connectionString:db.pool.options.connectionString,max:1});t.after(async()=>{await locks.end();await db.close()})
 await initializeConversationWork(db.pool)
 const native=await loopWorkFixture(t,true),owner=randomUUID(),source=native.agent,roles=new RoleService(db.pool,identity),tasks=new TaskService(db.pool,identity)
 for(const name of ['第一位汇报人','第二位汇报人'])await roles.create(owner,{requestId:randomUUID(),fields:{name,kind:'employee',scopes:['general'],duty:'核对进展',dataScope:'已授权资料',executionScope:'只读',skills:[],knowledge:[],responsibility:testRoleResponsibility}})
 source.session.append('turn/start',{turn:0} as never)
 source.session.append('user/message',createUserMessage({source:{kind:'user'},content:[{type:'text',text:'请所有同事各自汇报最新进展，并给出依据。'}]}),{surfaceOp:'append'})
 const sessionIds=new Map<string,string>(),inspect=async(actor:string,sessionId:string)=>{if(!sessionIds.has(sessionId))sessionIds.set(sessionId,randomUUID());return {ownerId:actor,sessionId,id:sessionIds.get(sessionId)!,status:'ready'}}
 const requests=new ConversationWorkService(db.pool,identity.now,async(actor,sessionId)=>({...await inspect(actor,sessionId),submitted:true}),undefined,async()=>['general'],locks),runs=new TaskRunService(db.pool,identity,inspect),links=new ObjectConversationService(db.pool,inspect,identity.now)
 let allowed=false,approvals=0,claims=0
 native.ctx.provide('approval',{request:async()=>{approvals++;return allowed?'allowed-once':'rejected'}})
 const dispatch=new ConversationWorkDispatch({owner,requests,tasks:{request:async()=>assert.fail('不能走普通Task读口'),create:async()=>assert.fail('不能走普通Task创建口')},boundTasks:{request:parent=>tasks.requestForConversation(owner,parent),create:parent=>tasks.createForConversation(owner,parent)},
  link:input=>links.change(owner,{requestId:input.requestId,kind:'task',objectId:input.taskId,expectedObjectVersion:input.expectedTaskVersion,sessionId:input.sessionId,expectedLinkVersion:0,action:'link',sourceOnly:true}),
  runs:taskId=>runs.list(owner,{taskId}),run:async(endpoint,payload,_signal,parent)=>{
   if(endpoint==='task-runs/reconcile')return runs.get(owner,{runId:(payload as {runId:string}).runId})
   assert.ok(parent)
   if(endpoint==='task-runs/prepare'){
    const input=payload as {requestId:string;taskId:string;expectedTaskVersion:number},task=(await tasks.list(owner,{})).find(task=>task.id===input.taskId)!,sessionId='task-run-'+input.requestId
    assert.deepEqual(await runs.conversationParent(owner,{taskId:task.id}),parent)
    await links.change(owner,{requestId:input.requestId,kind:'task',objectId:task.id,expectedObjectVersion:task.version,sessionId,expectedLinkVersion:0,action:'link'})
    return runs.prepare(owner,{...input,roleId:task.assigneeRoleId,expectedRoleVersion:task.assigneeRoleVersion,sessionId,expectedLinkVersion:1},undefined,undefined,undefined,async()=> 'fixed-preset')
   }
   const {runId}=payload as {runId:string}
   assert.deepEqual(await runs.conversationParent(owner,{runId}),parent)
   if(endpoint==='task-runs/start'&&(await runs.claim(owner,{runId})).dispatch)claims++
   return runs.get(owner,{runId})
  },result:async()=>undefined,publish:async()=>{},now:identity.now})
 const ports:ConversationWorkToolsPorts={owner,conversation:async sessionId=>({ownerId:owner,sessionId,status:'ready'}),readTaskPolicy:async()=>null,isRoleConversation:async()=>false,context:async()=>null,freeze:async()=>null,scopes:async()=>['general'],roles:()=>roles.list(owner,{}),dispatch:(input,signal,revalidate)=>dispatch.dispatch(input,signal,revalidate),status:(sessionId,requestId)=>requestId===undefined?dispatch.list(sessionId):dispatch.status(sessionId,requestId),stop:(sessionId,requestId,signal)=>dispatch.stop(sessionId,requestId,signal),facts:async()=>({}),data:async()=>({}),now:identity.now}
 registerConversationWorkTools(native.ctx,ports)
 const args={scope:'general',title:'最新进展',goal:'各自核对真实资料并给出依据'},call=()=>native.ctx.tools.execute({agent:source,name:'teloa_work_collect_reports',arguments:args,callId:ToolCallId(randomUUID()),signal:AbortSignal.timeout(15000)})
 assert.equal((await call()).isError,true);assert.equal(approvals,1);assert.deepEqual(await tasks.list(owner,{}),[])
 assert.equal((await db.pool.query('select count(*)::int n from teloa_conversation_report_tasks where owner_id=$1',[owner])).rows[0].n,0)
 allowed=true
 const response=await call();assert.equal(response.isError,false,JSON.stringify(response))
 const status=JSON.parse(response.value as string) as ConversationWorkStatus
 assert.equal(status.members.length,2);assert.equal(status.counts.failed,0);assert.equal(claims,2)
 for(const member of status.members){
  assert.ok(member.task&&member.run)
  assert.deepEqual(await runs.conversationParent(owner,{runId:member.run.id}),{sessionId:source.id,requestId:status.requestId,roleId:member.roleId})
  assert.equal((await runs.origin(owner,{taskId:member.task.id})).source?.sessionId,source.id)
 }
 const saved=await tasks.list(owner,{})
 const replay=await call();assert.equal(replay.isError,false,JSON.stringify(replay));assert.equal((JSON.parse(replay.value as string) as ConversationWorkStatus).counts.failed,0);assert.deepEqual(await tasks.list(owner,{}),saved);assert.equal(claims,2)
 assert.equal(native.adapter.requests.length,0,'此测试只验证原生工具审批及真实准备/领取，不声称模型完成汇报')
})
