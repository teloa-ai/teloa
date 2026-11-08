import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createPlanCatchupHandler} from '../src/plan-catchup.ts'
import type {WorkAccessLease,PlanCatchupService} from '@teloa/backend'
test('补跑本人处理器在读取服务前检查连接封印，并在异步返回前复核',async()=>{
 let gets=0,checks=0
 const handler=createPlanCatchupHandler('owner',async()=>{gets++;return {history:async()=>({items:[],cursor:null})} as unknown as PlanCatchupService})
 const input={planId:randomUUID(),cursor:null}
 await assert.rejects(handler('plans/catchup/history',input,undefined as unknown as WorkAccessLease),{code:'teloa/forbidden'});assert.equal(gets,0)
 await assert.rejects(handler('plans/catchup/history',input,{assertCurrent(){if(++checks>1)throw Error('连接变化')}}),/连接变化/)
 assert.equal(gets,1);assert.deepEqual(await handler('plans/catchup/history',input,{assertCurrent(){}}),{items:[],cursor:null})
 await assert.rejects(handler('plans/catchup/confirm',{...input,authorized:true},{assertCurrent(){}}),{code:'teloa/invalid-input'})
})
