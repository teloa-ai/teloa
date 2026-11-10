import test from 'node:test'
import assert from 'node:assert/strict'
import {readTeamPurgeImpact,readTeamPurgeImpactRequest} from '../src/index.ts'
import {purgeImpactFixture} from './fixtures/team-purge-impact.ts'
test('清除影响只接受精确范围；回包必须保留分类、恢复点与外部核对边界',()=>{
 for(const total of [0,1,20,21,100]){const f=purgeImpactFixture('SOC',total);assert.deepEqual(readTeamPurgeImpact(f),f)}
 for(const request of [{scope:'general'},{scope:'SOC',authorized:true},{scope:''},null])assert.throws(()=>readTeamPurgeImpactRequest(request),{code:'teloa/invalid-input'})
 const f=purgeImpactFixture()
 for(const value of [
  {...f,cleared:true},{...f,externalChecks:[]},{...f,affected:f.affected.slice(1)},
  {...f,affected:[f.affected[1],f.affected[0],...f.affected.slice(2)]},
  {...f,retained:f.retained.map((row,i)=>i===0?{...row,count:-1}:row)},
  {...f,recoveryPoints:{...f.recoveryPoints,items:f.recoveryPoints.items.slice(1)}},
  {...f,recoveryPoints:{...f.recoveryPoints,items:[f.recoveryPoints.items[0],...f.recoveryPoints.items.slice(0,19)]}},
  {...f,pending:{...f.pending,openTasks:4}},{...f,references:{...f.references,projectShares:1.5}},
  {...f,archivedAt:'2030-01-01'},{...f,evidenceHash:'not-hashed'},
 ])assert.throws(()=>readTeamPurgeImpact(value),{code:'teloa/invalid-input'})
})
