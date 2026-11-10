import test from 'node:test'
import assert from 'node:assert/strict'
import {WorkError} from '@teloa/contract'
import type {WorkAccessLease} from '@teloa/backend'
import {createTeamPurgeImpactHandler} from '../src/team-purge-impact.ts'
import {purgeImpactFixture,purgeHash} from '../../contract/tests/fixtures/team-purge-impact.ts'
test('清除影响只供本人已有业务页面读取，检查断开、跨范围与夹带权限字段',async()=>{
 const f=purgeImpactFixture();let calls=0,valid=true
 const seal={assertCurrent(){if(!valid)throw new WorkError('teloa/forbidden','页面断开')}}
 const handler=createTeamPurgeImpactHandler('owner',async()=>['SOC'],async()=>{calls++;return {inspect:async(actor,input)=>{assert.deepEqual(actor,{ownerId:'owner',scopeIds:['SOC']});assert.deepEqual(input,{scope:'SOC'});return f}}})
 await assert.rejects(handler({scope:'SOC'},undefined as unknown as WorkAccessLease),{code:'teloa/forbidden'})
 await assert.rejects(handler({scope:'AppSec'},seal),{code:'teloa/forbidden'})
 await assert.rejects(handler({scope:'SOC',authorized:true},seal),{code:'teloa/invalid-input'});assert.equal(calls,0)
 assert.deepEqual(await handler({scope:'SOC'},seal),f);valid=false;await assert.rejects(handler({scope:'SOC'},seal),{code:'teloa/forbidden'});assert.equal(calls,1)
 const disconnected=createTeamPurgeImpactHandler('owner',async()=>['SOC'],async()=>({inspect:async()=>{valid=false;return f}}));valid=true
 await assert.rejects(disconnected({scope:'SOC'},seal),{code:'teloa/forbidden'})
})
test('宿主拒绝内容摘要失配及摘要正确但身份或业务错误的影响清单',async()=>{
 const f=purgeImpactFixture(),seal={assertCurrent(){}}
 for(const value of [{...f,impactHash:'0'.repeat(64)},...['ownerId','scope'].map(key=>{const {impactHash,...body}={...f,[key]:'other'};return {...body,impactHash:purgeHash(body)}})]){
  const handler=createTeamPurgeImpactHandler('owner',async()=>['SOC'],async()=>({inspect:async()=>value}))
  await assert.rejects(handler({scope:'SOC'},seal),{code:'teloa/invalid-host-response'})
 }
})
