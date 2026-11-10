import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readIndustryUnloadProgress} from '../src/industry-unload.ts'

test('待归档进度保留原请求和四类工作身份，拒绝重复、越界或损坏进度',()=>{
 const id=randomUUID(),requestId=randomUUID(),stamp='2026-11-11T00:00:00.000Z'
 const value={requestId,startedAt:stamp,checkedAt:stamp,blockers:[{kind:'task',id},{kind:'conversation-work',id},{kind:'plan-occurrence',id},{kind:'task-run',id},{kind:'native-input',id}]}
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
