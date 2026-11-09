import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createPlanCatchupApi} from '../src/client/plan-catchup-api.ts'
import type {PlanCatchupPreview,PlanCatchupConfirm} from '@teloa/contract'
const owner='owner',planId=randomUUID(),at='2026-10-09T01:00:00.000Z'
const preview:PlanCatchupPreview={planId,planTitle:'任务',planVersion:3,configVersion:2,request:{planId,kind:'schedule',fromAt:at,throughAt:at,limit:1,limits:{maxTokens:1000,maxGoalRounds:1,maxElapsedMs:1000,maxConcurrent:1}},items:[{key:'a'.repeat(64),boundaryId:randomUUID(),configVersion:2,occurrenceId:'2026-10-09T09:00[Asia/Singapore]',scheduledAt:at,eventId:null,state:'available',claimId:null}],hasMore:false,previewHash:'b'.repeat(64)}
function result(c:PlanCatchupConfirm){return {id:randomUUID(),ownerId:owner,planId,planVersion:3,configVersion:2,requestId:c.requestId,createdAt:at,limits:c.request.limits,items:preview.items.map(({state:_state,...i})=>({...i,claimId:randomUUID()}))}}
test('补跑丢回包和页面重建保持同一请求与上限；未先写恢复记录不发请求',async()=>{
 let saved:string|null=null,calls=0,original:PlanCatchupConfirm|undefined,receipt:ReturnType<typeof result>|undefined
 const journal={read:()=>saved,write:(s:string)=>{saved=s},clear:()=>{saved=null}},call=async(_endpoint:string,payload:unknown)=>{calls++;const c=payload as PlanCatchupConfirm;original??=structuredClone(c);assert.deepEqual(c,original);receipt??=result(c);if(calls===1)throw Error('响应丢失');return receipt}
 const api=createPlanCatchupApi(call,journal);await assert.rejects(api.confirm(owner,preview,[preview.items[0]!.key]),/响应丢失/);assert.ok(saved);assert.ok(api.pending())
 const recovered=createPlanCatchupApi(call,journal);await assert.rejects(recovered.recover(owner,randomUUID()),/原计划/);assert.equal(calls,1)
 assert.deepEqual(await recovered.recover(owner,planId),receipt);assert.equal(calls,2);assert.equal(saved,null);assert.equal(recovered.pending(),undefined)
 const blocked=createPlanCatchupApi(call,{...journal,write:()=>{throw Error('存储不可写')}})
 await assert.rejects(blocked.confirm(owner,preview,[preview.items[0]!.key]),/存储不可写/);assert.equal(calls,2)
})
test('坏回包保留确认，确定性版本拒绝清除；不同范围不能使用同一确认',async()=>{
 let original:PlanCatchupConfirm|undefined
 const api=createPlanCatchupApi(async(_e,p)=>{original=p as PlanCatchupConfirm;return {...result(original),ownerId:'other'}})
 await assert.rejects(api.confirm(owner,preview,[preview.items[0]!.key]),/不一致/);assert.deepEqual(api.pending()?.request,original)
 assert.throws(()=>api.confirm(owner,{...preview,request:{...preview.request,limit:2}},[preview.items[0]!.key]),/原补跑/)
 const rejected=createPlanCatchupApi(async()=>{throw Object.assign(Error('已改变'),{code:'teloa/version-conflict',rejected:true})})
 await assert.rejects(rejected.confirm(owner,preview,[preview.items[0]!.key]),/已改变/);assert.equal(rejected.pending(),undefined)
})

test('补跑恢复记录静默写入或清除失败不得发送或误报成功；明确清除只改本地',async()=>{
 let saved:string|null=null,write=true,clear=false,calls=0
 const journal={read:()=>saved,write:(value:string)=>{if(write)saved=value},clear:()=>{if(clear)saved=null}}
 const call=async(_endpoint:string,payload:unknown)=>{calls++;return result(payload as PlanCatchupConfirm)}
 write=false;const unpersisted=createPlanCatchupApi(call,journal)
 await assert.rejects(unpersisted.confirm(owner,preview,[preview.items[0]!.key]),{code:'teloa/recovery-write-failed'});assert.equal(calls,0);assert.ok(unpersisted.pending())
 write=true;const api=createPlanCatchupApi(call,journal)
 await assert.rejects(api.confirm(owner,preview,[preview.items[0]!.key]),{code:'teloa/recovery-clear-failed'});assert.equal(calls,1);assert.ok(api.pending());assert.ok(saved)
 assert.throws(()=>api.discard(),{code:'teloa/recovery-clear-failed'});assert.ok(api.pending());assert.equal(calls,1)
 clear=true;api.discard();assert.equal(saved,null);assert.equal(api.pending(),undefined);assert.equal(calls,1,'清除不重发或取消已提交批次')
 saved='{broken';const corrupt=createPlanCatchupApi(call,journal);assert.ok(corrupt.recoveryMessage());corrupt.discard();assert.equal(corrupt.recoveryMessage(),undefined);assert.equal(calls,1)
})
test('另一页面改写补跑记录后，旧恢复、清除和迟到成功均保留新记录',async()=>{
 let saved:string|null=null,resolve!:(value:unknown)=>void,calls=0,request:PlanCatchupConfirm|undefined
 const api=createPlanCatchupApi(async(_endpoint,payload)=>{calls++;request=payload as PlanCatchupConfirm;return new Promise(r=>{resolve=r})},{read:()=>saved,write:value=>{saved=value},clear:()=>{saved=null}})
 const sending=api.confirm(owner,preview,[preview.items[0]!.key]);assert.ok(saved)
 const replacement=JSON.stringify({schema:'teloa.plan-catchup-command/v1',command:{ownerId:owner,request:{...request,requestId:randomUUID()}}});saved=replacement
 resolve(result(request!));await assert.rejects(sending,{code:'teloa/conflict'});assert.equal(saved,replacement)
 await assert.rejects(api.recover(owner,planId),{code:'teloa/conflict'});assert.throws(()=>api.discard(),{code:'teloa/conflict'});assert.equal(saved,replacement);assert.equal(calls,1)
 saved=null;api.discard();assert.equal(api.pending(),undefined);assert.equal(calls,1,'另一页面已清除后，本页可明确放弃旧内存记录')
})
