import test from 'node:test'
import assert from 'node:assert/strict'
import {readBusinessSetupRestoreSelection,readBusinessSetupRestoration,readBusinessSetupHistoryVersion} from '../src/business-setup-restoration.ts'
import {readBusinessSetupHistory} from '../src/business-setup-plan.ts'
const ref={kind:'object-type',localId:'ticket'},hash='a'.repeat(64)
test('恢复范围拒绝重复、未知类型、伪造授权和空批次；顺序不改变选择身份',()=>{
 assert.deepEqual(readBusinessSetupRestoreSelection({kind:'all'}),{kind:'all'})
 for(const invalid of [null,{kind:'all',resources:[]},{kind:'resources',resources:[]},{kind:'resources',resources:[ref,ref]},{kind:'resources',resources:[{kind:'credential',localId:'key'}]},{kind:'resources',resources:[{...ref,localId:'../x'}]},{kind:'resources',resources:[{...ref,grant:true}]}])assert.throws(()=>readBusinessSetupRestoreSelection(invalid),{code:'teloa/invalid-input'})
 const page={kind:'page',localId:'tickets'}
 assert.deepEqual(readBusinessSetupRestoreSelection({kind:'resources',resources:[page,ref]}),readBusinessSetupRestoreSelection({kind:'resources',resources:[ref,page]}))
})
test('部分恢复不能冒充完整恢复；历史来源必须早于新修订',()=>{
 const restoration={sourceVersion:1,sourceHash:hash,selection:{kind:'resources',resources:[ref]},status:'customized'}
 assert.equal(readBusinessSetupRestoration(restoration).status,'customized')
 assert.throws(()=>readBusinessSetupRestoration({...restoration,status:'exact'}),{code:'teloa/invalid-input'})
 const history={scope:'support',currentVersion:2,beforeVersion:null,items:[{version:2,hash,title:'配置',pages:1,createdAt:'2026-11-08T00:00:00Z',restoration}]}
 assert.equal(readBusinessSetupHistory(history).items[0]!.restoration!.sourceVersion,1)
 assert.throws(()=>readBusinessSetupHistory({...history,items:[{...history.items[0],restoration:{...restoration,sourceVersion:2}}]}),{code:'teloa/invalid-input'})
})
test('懒加载历史资源身份有界、唯一，且不能凭空制造可恢复资源',()=>{
 const detail={scope:'support',version:1,hash,currentVersion:2,currentHash:hash,resources:[{...ref,title:'工单',inTarget:true,inCurrent:false}]}
 assert.equal(readBusinessSetupHistoryVersion(detail).resources[0]!.inTarget,true)
 for(const resources of [[{...detail.resources[0],inTarget:false}],[...detail.resources,...detail.resources],[{...detail.resources[0],credential:'secret'}]])assert.throws(()=>readBusinessSetupHistoryVersion({...detail,resources}),{code:'teloa/invalid-input'})
})
