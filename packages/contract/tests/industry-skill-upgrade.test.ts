import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readIndustrySkillUpgradePreview,readIndustrySkillUpgradeSnapshot,industrySkillUpgradeFromError} from '../src/industry-skill-upgrade.ts'
const preview=()=>({loadId:randomUUID(),candidateContentId:randomUUID(),digest:'a'.repeat(64),items:[{localId:'brief',itemInstanceId:randomUUID(),title:'简报',packageVersion:'1.0.0',installationId:randomUUID(),installationVersion:2,resourceVersion:'2.0.0',bundleHash:'b'.repeat(64),nativeName:'research-brief',revision:randomUUID(),availability:'enabled',availabilityVersion:1,action:'keep'}]})

test('员工技能变化只接受固定员工版本、有效状态和不同的完整方法集合，旧快照保持可读',()=>{
 const old=preview(),change={roleId:randomUUID(),roleVersion:4,name:'分析员',state:'active',before:['old-method','personal-method'],after:['new-method','personal-method']},value={...old,roleChanges:[change]}
 assert.deepEqual(readIndustrySkillUpgradePreview(value),value);assert.deepEqual(readIndustrySkillUpgradePreview(old),old)
 for(const patch of [{roleId:'other'},{roleVersion:0},{state:'retired'},{before:['bad/name']},{after:['new-method','new-method']},{after:change.before},{execute:true}])assert.throws(()=>readIndustrySkillUpgradePreview({...value,roleChanges:[{...change,...patch}]}))
 assert.throws(()=>readIndustrySkillUpgradePreview({...value,roleChanges:[]}));assert.throws(()=>readIndustrySkillUpgradePreview({...value,roleChanges:[change,change]}))
 const snapshot={preview:{...value,items:[]},carried:[]};assert.deepEqual(readIndustrySkillUpgradeSnapshot(snapshot),snapshot)
})

test('升级采用清单拒绝未知字段、坏版本、重复项目及任意执行选择',()=>{
 const value=preview();assert.deepEqual(readIndustrySkillUpgradePreview(value),value)
 for(const patch of [{installationId:'bad'},{installationVersion:0},{availabilityVersion:1.1},{revision:'bad'},{bundleHash:'x'.repeat(64)},{action:'run'},{availability:'active'},{extra:'x'}])assert.throws(()=>readIndustrySkillUpgradePreview({...value,items:[{...value.items[0],...patch}]}))
 assert.throws(()=>readIndustrySkillUpgradePreview({...value,items:[value.items[0],value.items[0]]}));assert.throws(()=>readIndustrySkillUpgradePreview({...value,ownerId:'other'}))
})
test('固定清单仅为保留项建立新引用和新修订，读取时核对新旧包及真实映射',()=>{
 const p=preview(),item={localId:'brief',itemInstanceId:randomUUID(),revision:randomUUID()},snapshot={preview:p,carried:[item]},context={previousLoadId:p.loadId,contentId:p.candidateContentId,items:[{localId:item.localId,instanceId:item.itemInstanceId,kind:'skill'}]}
 assert.deepEqual(readIndustrySkillUpgradeSnapshot(snapshot,context),snapshot)
 for(const bad of [{...snapshot,carried:[]},{...snapshot,carried:[{...item,revision:p.items[0]!.revision}]},{...snapshot,carried:[{...item,itemInstanceId:p.items[0]!.itemInstanceId}]},{...snapshot,preview:{...p,items:[{...p.items[0],action:'candidate'}]}}])assert.throws(()=>readIndustrySkillUpgradeSnapshot(bad,context))
 assert.throws(()=>readIndustrySkillUpgradeSnapshot(snapshot,{...context,contentId:randomUUID()}));assert.throws(()=>readIndustrySkillUpgradeSnapshot(snapshot,{...context,items:[]}))
})
test('仅明确拒绝且类型正确的宿主错误能触发技能复核',()=>{
 const value=preview(),error=Object.assign(Error('review'),{rejected:true,code:'teloa/version-conflict',details:{reason:'industry-skill-adoption-review',skillAdoptions:value}})
 assert.deepEqual(industrySkillUpgradeFromError(error),value)
 assert.equal(industrySkillUpgradeFromError({...error,rejected:false}),undefined)
 assert.equal(industrySkillUpgradeFromError({...error,code:'teloa/forbidden'}),undefined)
 assert.throws(()=>industrySkillUpgradeFromError({...error,details:{reason:'industry-skill-adoption-review',skillAdoptions:{...value,items:'all'}}}))
})
