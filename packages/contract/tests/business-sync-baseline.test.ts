import test from 'node:test'
import assert from 'node:assert/strict'
import {readBusinessSyncBaselinePlan,type BusinessSyncBaselinePlan} from '../src/business-sync-baseline.ts'
import {readTeamConfigurationRestorePreview} from '../src/team-configuration-restore.ts'
import {readBusinessConfigurationPreviewResponse} from '../src/business-configuration-page.ts'
import {restoreBusinessFixture} from './fixtures/team-configuration-restore.ts'
const plan:BusinessSyncBaselinePlan={hash:'a'.repeat(64),changes:[{mappingId:'sync',action:'restart',generation:2,nextGeneration:3,observedRecords:10,hasCursor:true,automatic:'pause',ruleRevision:4}]}
test('同步预览只接受明确新基线或保留动作，不接受回拨代次、自动启用和游标明文',()=>{
 assert.deepEqual(readBusinessSyncBaselinePlan(plan),plan)
 for(const patch of [{action:'rollback'},{nextGeneration:1},{nextGeneration:2},{generation:-1},{observedRecords:-1},{ruleRevision:1.5},{automatic:'enable'},{cursor:'private-token'},{action:'create'},{hasCursor:1}])assert.throws(()=>readBusinessSyncBaselinePlan({...plan,changes:[{...plan.changes[0],...patch}]}))
 for(const p of [{...plan,hash:'bad'},{...plan,cursor:'private'},{...plan,changes:[...plan.changes,...plan.changes]}])assert.throws(()=>readBusinessSyncBaselinePlan(p))
 assert.doesNotThrow(()=>readBusinessSyncBaselinePlan({...plan,changes:[{...plan.changes[0]!,action:'retain',nextGeneration:2}]}))
})
test('恢复与业务采用共用基线预览契约，来源变化缺少准备结果仍不得标为可恢复',()=>{
 const f=restoreBusinessFixture(),business={...f.preview.businessConfiguration!,impact:{...f.preview.businessConfiguration!.impact,newSourceRequirements:['sync']}}
 assert.throws(()=>readTeamConfigurationRestorePreview({...f.preview,businessConfiguration:business}))
 const prepared={...f.preview,businessConfiguration:{...business,synchronization:plan}};assert.deepEqual(readTeamConfigurationRestorePreview(prepared),prepared)
 assert.throws(()=>readTeamConfigurationRestorePreview({...prepared,businessConfiguration:{...business,synchronization:{...plan,changes:[{...plan.changes[0],automatic:'enable'}]}}}))
 const preview={draftId:f.request.requestId,revision:1,candidateHash:'b'.repeat(64),baseVersion:1,dependencyHash:'c'.repeat(64),receipt:'d'.repeat(64),changes:{rows:[],truncated:false},issues:[],synchronization:plan}
 assert.deepEqual(readBusinessConfigurationPreviewResponse(preview),preview)
 assert.throws(()=>readBusinessConfigurationPreviewResponse({...preview,synchronization:{...plan,changes:[{...plan.changes[0],cursor:'private'}]}}))
})
