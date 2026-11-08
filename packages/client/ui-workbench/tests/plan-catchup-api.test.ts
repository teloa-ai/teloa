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
