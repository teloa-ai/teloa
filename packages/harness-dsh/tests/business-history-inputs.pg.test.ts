import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Context} from '@deepseek-ai/cordis'
import {ToolRuntime} from '@deepseek-ai/dsh-tools'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {LlmRuntime,LlmAdapter,ToolCallId,createUserMessage,type GenerateOptions,type StreamChunk} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {setupDerivedResourceTest,derivedResourceFixture} from '../../backend/tests/derived-resource-test-fixture.ts'
import {localInputRecords} from '../../backend/tests/business-record-input-test-fixture.ts'
import {BusinessChangeSetService} from '../../backend/src/work/business-change-sets.ts'
import {registerBusinessRecordTools} from '../src/business-record-tools.ts'
import {registerBusinessChangeSetTools} from '../src/business-change-set-tools.ts'
import {businessHistoryInputs} from '../src/business-history-inputs.ts'
import {installArtifactInputGuard,readArtifactInputHistory} from '../src/artifact-input-guard.ts'
import {readSessionEvents} from '../src/session-events.ts'

for(const kind of ['get','list','change'] as const)test('真实业务工具 '+kind+' 的未登记旧结果，在无Run和无标记重放时重新核验并约束后续输出',{timeout:60000},async t=>{
 const environment=await setupDerivedResourceTest(),ctx=new Context();t.after(async()=>{await ctx.fiber.dispose();await environment.close()})
 const f=await derivedResourceFixture(environment,t),r=await localInputRecords(f);await f.read();const memory=await f.propose(),producer=f.session(false,r.scope);await f.consume(producer,undefined,memory)
 const snapshot=(await r.records.batch({...r.actor,sessionId:producer},{requestId:randomUUID(),scope:r.scope,operations:[{operation:'create',type:'ticket',title:'旧工具读入的工单',summary:'仅工具读取证明',fields:[{name:'status',value:'待核对'}]}]},{sessionId:producer,messageId:randomUUID(),seq:1})).items[0]!
 for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
 await ctx.plugin(AgentLoop,{agents:[]})
 const session=SessionId(f.session(false,r.scope)),{agent}=await ctx.agents.create({sessionId:session,agentOptions:{provider:'history-fixture',model:'fixture'}})
 const ports={owner:f.owner,conversation:async(sessionId:string)=>({ownerId:f.owner,sessionId,status:'ready' as const}),readTaskPolicy:async()=>null,isRoleConversation:async()=>false,isTaskConversation:async()=>false,binding:async()=>undefined,context:async(sessionId:string)=>({sessionId,scopeId:r.scope,roleId:null,version:1,locked:true}),scopes:async()=>[{scope:r.scope,title:'历史工具业务'}]}
 registerBusinessRecordTools(ctx,{...ports,inTransaction:async()=>ports,records:r.records,definitions:async()=>{const db=await f.pool.connect();try{return await r.definitions.forScopeVersioned(db,f.owner,r.scope)}finally{db.release()}}})
 const changes=new BusinessChangeSetService(f.pool,{id:randomUUID,now:()=>new Date().toISOString()},r.records);registerBusinessChangeSetTools(ctx,{...ports,inTransaction:async()=>ports,changes})
 let name='teloa_business_records_read',args:Record<string,unknown>={mode:kind,type:'ticket',...(kind==='get'?{id:snapshot.id}:{limit:20})}
 if(kind==='change'){
  const draft=await changes.prepare({...r.actor,sessionId:session},{requestId:randomUUID(),scope:r.scope,operations:[{operation:'edit',type:'ticket',id:snapshot.id,expectedVersion:1,fields:[{name:'status',value:'完成'},{name:'related',value:''}]}]},{sessionId:session,messageId:randomUUID(),seq:1,fingerprint:'fixture'})
  name='teloa_business_change_read';args={changeSetId:draft.id}
 }
 let calls=0,scripted=0,blocked=false,enter!:()=>void,release!:()=>void
 const entered=new Promise<void>(done=>{enter=done}),gate=new Promise<void>(done=>{release=done});t.after(release)
 ctx.llm.registerAdapter(['history-fixture'],new class extends LlmAdapter{
  override async resolveModel(provider:string,model:string){return {provider,id:model,name:model,inputModalities:['text'] as const}}
  async *stream(_request:GenerateOptions):AsyncIterable<StreamChunk>{
   if(scripted<2){
    if(scripted++===0){yield {type:'block-start',index:0,blockType:'tool-call'};yield {type:'block-end',index:0,block:{type:'tool-call',id:ToolCallId(randomUUID()),name,arguments:JSON.stringify(args)}};yield {type:'finish',reason:{kind:'tool-calls'}};return}
    yield {type:'block-start',index:0,blockType:'text'};yield {type:'block-end',index:0,block:{type:'text',text:'已核对'}};yield {type:'finish',reason:{kind:'stop'}};return
   }
   calls++;if(blocked){enter();await gate}yield {type:'text-delta',index:0,text:'合成回答'};yield {type:'finish',reason:{kind:'stop'}}
  }
 }())
 agent.followup(createUserMessage({source:{kind:'user',rpcId:randomUUID()},content:[{type:'text',text:'核对工单'}]}));await agent.whenIdle()
 const response=readSessionEvents(agent.session).find(event=>event.type==='tool/result');assert.ok(response?.type==='tool/result');assert.equal(response.data.message.isError,false,JSON.stringify(response.data))
 const events=readSessionEvents(agent.session),frozen=JSON.stringify(events),inputs=businessHistoryInputs(events);assert.equal(inputs.length,1,'输入证据必须来自实际ToolRuntime事件')
 assert.deepEqual(await readArtifactInputHistory(ctx,session),events,'活动会话使用原生投影')
 // 仅回退读取登记，保留真实调用日志、正文、版本及固定来源，模拟旧读口未写入账本。
 for(const table of ['teloa_business_record_input_sources','teloa_business_change_input_versions']){
  await f.pool.query('alter table '+table+' disable trigger '+table+'_immutable')
  try{await f.pool.query('delete from '+table+' where owner_id=$1 and session_id=$2',[f.owner,session])}finally{await f.pool.query('alter table '+table+' enable trigger '+table+'_immutable')}
 }
 // 冷读取端口保留原生事件；实际SessionController适配另外验证，不把夹具声称为磁盘恢复。
 let historical:unknown=events
 installArtifactInputGuard(ctx,{owner:f.owner,pool:f.pool,resolveRun:async()=>null,history:()=>historical})
 const send=async()=>{for await(const _ of ctx.llm.stream({provider:'history-fixture',model:'fixture',sessionId:session,messages:[{role:'user',content:[{type:'text',text:'继续处理之前的结论'}]}]})){} }
 await send();assert.equal(calls,1)
 const artifact=await f.save(session)
 blocked=true;const pending=send();await Promise.race([entered,pending.then(()=>{throw Error('未进入模型适配器')})])
 let withdrawn=false;const withdrawal=f.resources.withdraw(f.human,{resourceId:f.copy.document.resource.id,expectedVersion:1}).then(()=>{withdrawn=true})
 try{
  let waiting=0;const deadline=Date.now()+3000
  while(Date.now()<deadline){waiting=(await f.pool.query("select count(*)::int n from pg_stat_activity where wait_event_type='Lock' and query like '%from teloa_resources%for update%' and cardinality(pg_blocking_pids(pid))>0")).rows[0].n;if(waiting)break;await new Promise<void>(done=>setImmediate(done))}
  assert.equal(waiting,1);assert.equal(withdrawn,false)
 }finally{release();await pending;await withdrawal}
 const denied=(error:unknown)=>!!error&&typeof error==='object'&&'code'in error&&['teloa/source-unavailable','teloa/forbidden','teloa/resource-withdrawn'].includes(String(error.code))
 await assert.rejects(send(),denied);assert.equal(calls,2)
 historical=[];await assert.rejects(send(),denied);assert.equal(calls,2,'本次核验后的输入账本继续约束后续压缩')
 await assert.rejects(f.consume(f.session(),artifact.artifactId),denied)
 assert.equal(JSON.stringify(events),frozen,'不重写原生历史')
})
