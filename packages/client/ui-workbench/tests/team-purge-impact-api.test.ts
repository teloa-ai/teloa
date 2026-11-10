import test from 'node:test'
import assert from 'node:assert/strict'
import {createTeamPurgeImpactApi} from '../src/client/team-purge-impact-api.ts'
import {purgeImpactFixture,purgeHash} from '../../../contract/tests/fixtures/team-purge-impact.ts'
test('影响盘点发出只读请求，拒绝通用范围、错身份、错业务和内容摘要不符',async()=>{
 const f=purgeImpactFixture();let response=f,calls=0
 const api=createTeamPurgeImpactApi(async(endpoint,payload)=>{calls++;assert.equal(endpoint,'team-work/purge/impact');assert.deepEqual(payload,{scope:'SOC'});return response},'owner')
 await assert.rejects(api.inspect('general'),{code:'teloa/invalid-input'});assert.equal(calls,0)
 assert.deepEqual(await api.inspect('SOC'),f);assert.equal(calls,1)
 const rehash=(value:typeof f)=>{const {impactHash,...body}=value;return {...body,impactHash:purgeHash(body)}}
 for(const value of [{...f,evidenceHash:'c'.repeat(64)},rehash({...f,ownerId:'other'}),rehash({...f,scope:'AppSec'})]){response=value;await assert.rejects(api.inspect('SOC'),{code:'teloa/invalid-host-response'})}
})
