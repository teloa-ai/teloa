import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readIndustryUnloadProgress,readIndustryUnloadRequest,readIndustryUnloadCancellation} from '../src/industry-unload.ts'

test('取消回执固定原请求、加载和映射，不携带新的启用或授权状态',()=>{
 const input={requestId:randomUUID(),loadId:randomUUID(),expectedMappingHash:'a'.repeat(64)},result={...input,cancelledAt:'2026-11-11T00:00:00.000Z'}
 assert.deepEqual(readIndustryUnloadRequest({...input,requestId:input.requestId.toUpperCase()}),input)
 assert.deepEqual(readIndustryUnloadCancellation(result),result)
 for(const value of [{...result,cancelledAt:undefined},{...result,cancelledAt:'2026-11-11'},{...result,scope:'general'},{...result,state:'active'},{...result,expectedMappingHash:'z'.repeat(64)}])assert.throws(()=>readIndustryUnloadCancellation(value))
 for(const value of [{...input,ownerId:'other'},{...input,requestId:'bad'},{...input,loadId:undefined}])assert.throws(()=>readIndustryUnloadRequest(value))
})

test('待归档进度保留原请求和原生／群工作身份，拒绝重复、越界或损坏进度',()=>{
 const id=randomUUID(),requestId=randomUUID(),stamp='2026-11-11T00:00:00.000Z'
 const value={requestId,startedAt:stamp,checkedAt:stamp,blockers:[{kind:'task',id},{kind:'conversation-work',id},{kind:'plan-occurrence',id},{kind:'task-run',id},{kind:'native-input',id},{kind:'group-routing',id},{kind:'group-dispatch',id},{kind:'group-input',id},{kind:'data-sync',id},{kind:'artifact-publication',id}]}
 assert.deepEqual(readIndustryUnloadProgress(value),value)
 assert.deepEqual(readIndustryUnloadProgress({...value,requestId:requestId.toUpperCase(),blockers:[{kind:'task',id:id.toUpperCase()}]}),{...value,blockers:[{kind:'task',id}]})
 for(const bad of [
  {...value,requestId:'wrong'},{...value,checkedAt:'2026-11-10T00:00:00.000Z'},
  {...value,startedAt:'2026-11-11'},{...value,extra:true},{...value,blockers:undefined},
  {...value,blockers:[{kind:'task',id},{kind:'task',id:id.toUpperCase()}]},
  ...[{kind:'other',id},{kind:'task',id,secret:'hidden'},{kind:'task',id:'wrong'}].map(item=>({...value,blockers:[item]})),
  {...value,blockers:Array.from({length:101},()=>({kind:'task',id:randomUUID()}))}
 ])assert.throws(()=>readIndustryUnloadProgress(bad),{code:'teloa/invalid-input'})
})
