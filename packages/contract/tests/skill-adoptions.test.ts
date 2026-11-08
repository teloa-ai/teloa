import test from 'node:test'
import assert from 'node:assert/strict'
import {readSkillAdoptionSource,readSkillAdoptionCommand,readSkillAdoptionPreview,readSkillAdoptionReceipt,skillAdoptionCanonical} from '../src/skill-adoptions.ts'
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const a={loadId:id(1),itemInstanceId:id(2),targetInstallationId:id(3)},b={loadId:id(4),itemInstanceId:id(5),targetInstallationId:id(6)}
test('单项与批量采用使用同一规范化范围，拒绝重复、空集合、身份或授权字段',()=>{
 assert.deepEqual(readSkillAdoptionSource({kind:'select',changes:[b,a]}),{kind:'select',changes:[a,b]})
 for(const value of [{kind:'select',changes:[]},{kind:'select',changes:[a,a]},{kind:'select',changes:[{...a,ownerId:'owner'}]},{kind:'select',changes:[{...a,scope:'other'}]},{kind:'restore',requestId:id(1),changes:[a]},{kind:'restore',requestId:'bad'},{kind:'restore',requestId:id(1),approved:true}])assert.throws(()=>readSkillAdoptionSource(value))
 assert.deepEqual(readSkillAdoptionCommand({requestId:id(7),source:{kind:'restore',requestId:id(8)},expectedImpactDigest:'a'.repeat(64)}).source,{kind:'restore',requestId:id(8)})
 assert.throws(()=>readSkillAdoptionCommand({requestId:id(7),source:{kind:'select',changes:[a]},expectedImpactDigest:'a'.repeat(64),ownerId:'owner'}))
})
test('采用回执必须一一对应预览对象和新修订，不能借恢复回执混入其他团队',()=>{
 const version={installationId:id(8),nativeName:'review',resourceId:'review',resourceVersion:'1.0.0',installationVersion:2,bundleHash:'a'.repeat(64),trustHash:null,publisher:null,availability:'enabled',availabilityVersion:1}
 const preview={ownerId:'owner',source:{kind:'select',changes:[a]},changes:[{loadId:a.loadId,itemInstanceId:a.itemInstanceId,scope:'SOC',teamTitle:'团队',title:'核对',revision:id(9),current:version,target:{...version,installationId:a.targetInstallationId,resourceVersion:'2.0.0'},employees:[]}],impactDigest:'b'.repeat(64)}
 assert.equal(readSkillAdoptionPreview(preview).changes.length,1)
 const receipt={ownerId:'owner',requestId:id(10),preview,results:[{loadId:a.loadId,itemInstanceId:a.itemInstanceId,revision:id(11)}],createdAt:'2026-11-08T00:00:00.000Z'}
 assert.equal(readSkillAdoptionReceipt(receipt).requestId,id(10))
 for(const changed of [{...receipt,ownerId:'other'},{...receipt,results:[{...receipt.results[0],itemInstanceId:b.itemInstanceId}]},{...receipt,results:[{...receipt.results[0],revision:id(9)}]},{...receipt,results:[]},{...receipt,results:[...receipt.results,...receipt.results]}])assert.throws(()=>readSkillAdoptionReceipt(changed))
 assert.throws(()=>readSkillAdoptionPreview({...preview,source:{kind:'select',changes:[b]}}))
 assert.equal(skillAdoptionCanonical({b:1,a:2}),skillAdoptionCanonical({a:2,b:1}))
})
