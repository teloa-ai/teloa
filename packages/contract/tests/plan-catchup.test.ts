import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readPlanCatchupRequest,readPlanCatchupConfirm,readPlanCatchupPreview,readPlanCatchupProgress,readPlanCatchupReceipt,type PlanCatchupRequest} from '../src/plan-catchup.ts'
const request:PlanCatchupRequest={planId:randomUUID(),kind:'schedule',fromAt:'2026-10-09T00:00:00.000Z',throughAt:'2026-10-10T00:00:00.000Z',limit:10,limits:{maxTokens:1000,maxGoalRounds:4,maxElapsedMs:1000,maxConcurrent:1}}
const item={key:'a'.repeat(64),boundaryId:randomUUID(),configVersion:2,occurrenceId:'2026-10-09T09:00[Asia/Singapore]',scheduledAt:'2026-10-09T01:00:00.000Z',eventId:null,state:'available',claimId:null}
const preview={planId:request.planId,planTitle:'核对',planVersion:3,configVersion:2,request,items:[item],hasMore:false,previewHash:'f'.repeat(64)}
test('补跑必须明确有限范围、次数与额度，拒绝无限和客户端额外授权字段',()=>{
 assert.deepEqual(readPlanCatchupRequest(request),request)
 for(const invalid of [{...request,limit:0},{...request,limit:101},{...request,throughAt:'2026-10-08T00:00:00.000Z'},{...request,fromAt:'2026-02-30T00:00:00.000Z'},{...request,authorized:true},...Object.keys(request.limits).map(key=>({...request,limits:{...request.limits,[key]:null}}))])assert.throws(()=>readPlanCatchupRequest(invalid),{code:'teloa/invalid-input'})
 for(const selectedKeys of [[],[item.key,item.key],['bad']])assert.throws(()=>readPlanCatchupConfirm({requestId:randomUUID(),request,previewHash:preview.previewHash,selectedKeys}),{code:'teloa/invalid-input'})
})
test('预览不允许已有领取冒充可执行、跨配置可用或事件冒充日程',()=>{
 assert.deepEqual(readPlanCatchupPreview(preview),preview)
 for(const bad of [{...item,claimId:randomUUID()},{...item,configVersion:1},{...item,eventId:randomUUID()},{...item,scheduledAt:'2026-10-11T01:00:00.000Z'},{...item,state:'done'}])assert.throws(()=>readPlanCatchupPreview({...preview,items:[bad]}),{code:'teloa/invalid-input'})
})
test('回执与进度必须保留全部原领取，不可删掉失败项后声称完成',()=>{
 const {state:_state,...origin}=item,receipt=readPlanCatchupReceipt({id:randomUUID(),ownerId:'owner',planId:request.planId,planVersion:3,configVersion:2,requestId:randomUUID(),createdAt:request.throughAt,limits:request.limits,items:[{...origin,claimId:randomUUID()}]})
 const progress={receipt,items:[{claimId:receipt.items[0]!.claimId,task:null,run:null,invalidated:false,failure:null}]}
 assert.deepEqual(readPlanCatchupProgress(progress),progress)
 for(const bad of [{...progress,items:[]},{...progress,items:[{...progress.items[0],claimId:randomUUID()}]},{...progress,items:[{...progress.items[0],run:{id:randomUUID(),state:'ended'}}]},{...progress,completed:true}])assert.throws(()=>readPlanCatchupProgress(bad),{code:'teloa/invalid-input'})
})
