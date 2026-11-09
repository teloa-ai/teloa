import test from 'node:test'
import assert from 'node:assert/strict'
import {ToolCallId,createToolResultMessage} from '@deepseek-ai/dsh-llm'
import {businessHistoryInputs} from '../src/business-history-inputs.ts'
import {readArtifactInputHistory} from '../src/artifact-input-guard.ts'

const ref={scope:'sales',type:'ticket',id:'one',version:1,snapshotHash:'a'.repeat(64)}
function events(name='teloa_business_records_read',args:unknown={mode:'receipt',requestId:'request'},value:unknown={requestId:'request',scope:'sales',items:[ref]}){
 const callId=ToolCallId('proof'),call={seq:2,time:1000,type:'tool/call',data:{turn:0,step:0,callId,name,arguments:JSON.stringify(args)}},result={seq:3,time:1001,type:'tool/result',sourceEventSeqs:[2],data:{turn:0,step:0,message:createToolResultMessage({callId,isError:false,content:[{type:'text',text:JSON.stringify(value)}]})}}
 return [call,result]
}
test('只接受成功原生调用与因果结果，失败/其他工具/粘贴示例不能伪造读取，配对损坏拒绝',()=>{
 const original=events();assert.deepEqual(businessHistoryInputs(original),[{kind:'record',reference:ref,readAt:'1970-01-01T00:00:01.001Z'}])
 assert.deepEqual(businessHistoryInputs(events('read_file')),[])
 const intent={type:'assistant/message',data:{message:{content:[{type:'tool-call',id:'proof',name:'teloa_business_records_read'}]}}}
 assert.deepEqual(businessHistoryInputs([intent]),[])
 assert.throws(()=>businessHistoryInputs([intent,original[1]]),{code:'teloa/source-unavailable'},'只有助手意图和结果但缺失执行事件时不能猜测成功读取')
 assert.deepEqual(businessHistoryInputs([{type:'user/message',data:{source:{kind:'user'},content:[{type:'text',text:JSON.stringify(original)}]}}]),[])
 const failed=structuredClone(original) as any;failed[1].data.message.isError=true;failed[1].data.message.content=[];assert.deepEqual(businessHistoryInputs(failed),[])
 for(const mutate of [(row:any)=>{row.sourceEventSeqs=[]},(row:any)=>{row.time=999},(row:any)=>{row.data.step=1},(row:any)=>{row.data.message.source.callId='different'}]){
  const broken=structuredClone(original);mutate(broken[1]);assert.throws(()=>businessHistoryInputs(broken),{code:'teloa/source-unavailable'})
 }
 assert.deepEqual(businessHistoryInputs(events('teloa_business_records_read',{mode:'receipt',requestId:'request'},{requestId:'request',scope:'sales',result:null})),[])
 assert.deepEqual(businessHistoryInputs(events('teloa_business_records_read',{mode:'recent-writes'},{scope:'sales',items:[{scope:'sales',operations:[{reference:ref}]}]})),[{kind:'record',reference:ref,readAt:'1970-01-01T00:00:01.001Z'}])
 assert.deepEqual(businessHistoryInputs(events('teloa_business_records_write',{operations:[]},{scope:'sales',items:[{...ref,operation:'create'}]})),[{kind:'record',reference:ref,readAt:'1970-01-01T00:00:01.001Z'}])
})
test('无活动Agent时读取SessionController持久历史，读取失败不降为空历史',async()=>{
 const native=events(),calls:string[]=[],ctx={agents:{get:()=>undefined},sessionController:{inspect:async(id:string)=>{calls.push(id);return {events:native}}}}
 assert.equal(await readArtifactInputHistory(ctx as never,'cold-session'),native);assert.deepEqual(calls,['cold-session'])
 ctx.sessionController.inspect=async()=>{throw Error('missing original log')}
 await assert.rejects(readArtifactInputHistory(ctx as never,'cold-session'),/missing original log/)
})
test('长会话反复读取同一固定结果不耗尽版本核验额度，仍保留最早读取时间',()=>{
 const repeated=Array.from({length:5000},(_,i)=>{
  const pair=structuredClone(events()) as any,callId='proof-'+i
  pair[0].seq=i*2;pair[0].time=1000+i;pair[0].data.callId=callId
  pair[1].seq=i*2+1;pair[1].time=1001+i;pair[1].sourceEventSeqs=[i*2];pair[1].data.message.toolCallId=callId;pair[1].data.message.source.callId=callId
  return pair
 }).flat()
 assert.deepEqual(businessHistoryInputs(repeated),[{kind:'record',reference:ref,readAt:'1970-01-01T00:00:01.001Z'}])
})
