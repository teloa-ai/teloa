import test from 'node:test'
import assert from 'node:assert/strict'
import {readPlanMissedWork} from '../src/plan-missed-work.ts'

test('遗漏摘要区分日程窗口和未领取事件，不推导执行次数或补跑成功',()=>{
 const fromAt='2026-10-01T01:00:00.000Z',throughAt='2026-10-12T00:00:00.000Z',value={schedule:{fromAt,throughAt,windows:2},events:{fromAt,throughAt,count:5}}
 assert.deepEqual(readPlanMissedWork(value),value);assert.deepEqual(readPlanMissedWork({schedule:null,events:null}),{schedule:null,events:null})
 for(const invalid of [null,{}, {...value,completed:true},{...value,schedule:{fromAt,throughAt,count:2}},{...value,events:{fromAt,throughAt,count:0}},{...value,events:{fromAt:throughAt,throughAt:fromAt,count:1}},{...value,schedule:{fromAt:'2026-10-01',throughAt,windows:2}},{...value,schedule:{fromAt,throughAt,windows:1.2}}])assert.throws(()=>readPlanMissedWork(invalid))
})
