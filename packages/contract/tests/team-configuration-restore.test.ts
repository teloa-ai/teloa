import test from 'node:test'
import assert from 'node:assert/strict'
import {readTeamConfigurationRestoreRequest,readTeamConfigurationRestoreConfirm,readTeamConfigurationRestorePreview,readTeamConfigurationRestoreReceipt} from '../src/team-configuration-restore.ts'
import {compareTeamConfiguration,selectTeamConfigurationSnapshot} from '../src/team-configuration-comparison.ts'
import {restoreFixture,restoreBusinessFixture,restoreSkillsFixture,restoreKnowledgeFixture,restorePackageKnowledgeFixture,restoreApplicationsFixture,restoreApplicationAdoptionsFixture,restoreId,restoreHash} from './fixtures/team-configuration-restore.ts'
test('应用恢复准备准确覆盖连接与默认选择，缺失员工影响、跨目标或夹带授权均拒绝',()=>{
 const f=restoreApplicationsFixture(2),plan=f.preview.applicationConfiguration!;assert.deepEqual(readTeamConfigurationRestorePreview(f.preview),f.preview)
 const {applicationConfiguration:_,...missing}=f.preview;assert.throws(()=>readTeamConfigurationRestorePreview(missing))
 for(const mutate of [(p:any)=>p.keys.pop(),(p:any)=>p.keys.push(p.keys[0]),(p:any)=>p.defaults[0].after=restoreId(900),(p:any)=>p.defaults.pop(),(p:any)=>p.employees.pop(),(p:any)=>p.employees[0].pause='false',(p:any)=>p.connections[0].version=0,(p:any)=>p.credentialId=restoreId(900)]){
  const copy=structuredClone(plan);mutate(copy);assert.throws(()=>readTeamConfigurationRestorePreview({...f.preview,applicationConfiguration:copy}))
 }
 assert.deepEqual(readTeamConfigurationRestoreReceipt(f.receipt(f.request)).target,f.target)
 const compatible=structuredClone(f.preview);for(const employee of compatible.applicationConfiguration!.employees)employee.pause=false
 assert.deepEqual(readTeamConfigurationRestorePreview(compatible),compatible,'新名称恢复不暂停；旧回执保留已执行的暂停事实')
})
test('包知识恢复逐项闭合到当前和历史资源，员工层单独恢复，不接受遗漏或夹带员工跟随',()=>{
 const f=restorePackageKnowledgeFixture(2),plans=f.preview.packageKnowledgeAdoptions!;assert.deepEqual(readTeamConfigurationRestorePreview(f.preview),f.preview)
 const {packageKnowledgeAdoptions:_,...missing}=f.preview;assert.throws(()=>readTeamConfigurationRestorePreview(missing))
 for(const value of [[],[plans[0],plans[0]]])assert.throws(()=>readTeamConfigurationRestorePreview({...f.preview,packageKnowledgeAdoptions:value}))
 for(const mutate of [(p:any)=>p.ownerId='other',(p:any)=>p.changes[0].current.sourceVersion='f'.repeat(64),(p:any)=>p.changes[0].target.sourceVersion='f'.repeat(64),(p:any)=>p.changes.pop(),(p:any)=>p.changes[0].employees=[{roleId:f.roleId,name:'分析员',originResourceId:p.changes[0].original.id,currentResourceId:p.changes[0].current.id,targetResourceId:p.changes[0].target.id,action:'follow',selectionRevision:0}]]){
  const copy=structuredClone(plans);mutate(copy[0]);assert.throws(()=>readTeamConfigurationRestorePreview({...f.preview,packageKnowledgeAdoptions:copy}))
 }
 assert.deepEqual(readTeamConfigurationRestoreReceipt(f.receipt(f.request)).target,f.target)
})
test('知识恢复预览闭合到真实目标，不能遗漏采用、伪造版本、重复准备或把资源替换为另一份',()=>{
 const f=restoreKnowledgeFixture('SOC',2);assert.deepEqual(readTeamConfigurationRestorePreview(f.preview),f.preview)
 const first=f.preview.knowledgeSelections![0]!
 for(const patch of [{roleId:restoreId(99)},{resourceId:restoreId(99)},{revision:-1},{stateHash:'bad'},{available:'yes'},{revision:2147483648}])assert.throws(()=>readTeamConfigurationRestorePreview({...f.preview,knowledgeSelections:[{...first,...patch},f.preview.knowledgeSelections![1]]}))
 for(const value of [[],[first],[first,first]])assert.throws(()=>readTeamConfigurationRestorePreview({...f.preview,knowledgeSelections:value}))
 const {knowledgeSelections:_,...missing}=f.preview;assert.throws(()=>readTeamConfigurationRestorePreview(missing))
 assert.deepEqual(readTeamConfigurationRestoreReceipt(f.receipt(f.request)).target,f.target)
 const bindings=restoreKnowledgeFixture('SOC',2,true),changes=bindings.preview.knowledgeSelections!
 assert.deepEqual(readTeamConfigurationRestorePreview(bindings.preview),bindings.preview)
 const removed=changes.find(row=>bindings.comparison.differences.some(d=>d.action==='remove'&&d.key==='knowledge-adoptions:employee:'+row.roleId+':'+row.originResourceId))!
 assert.equal(removed.available,false)
 assert.throws(()=>readTeamConfigurationRestorePreview({...bindings.preview,knowledgeSelections:changes.map(row=>row===removed?{...row,available:true}:row)}))
})
test('恢复请求仅绑定业务、历史修订、原请求与预览摘要，不接受调用方夹带授权或身份',()=>{
 const f=restoreFixture();assert.deepEqual(readTeamConfigurationRestoreConfirm(f.request),f.request)
 for(const patch of [{ownerId:'other'},{authorized:true},{version:0},{version:2147483648},{previewHash:'bad'},{requestId:'bad'}])assert.throws(()=>readTeamConfigurationRestoreConfirm({...f.request,...patch}))
 assert.throws(()=>readTeamConfigurationRestoreRequest({scope:'SOC',version:1,fields:{}}))
})
test('所选恢复与完整恢复分别核验，禁止夹带未选变化、缺失依赖或更换基线',()=>{
 const f=restoreBusinessFixture(),selection=[`employee-definitions:${f.roleId}`],snapshot=selectTeamConfigurationSnapshot(f.current.snapshot,f.target.snapshot,selection)
 const body={comparison:f.comparison,selection,employees:f.preview.employees,blockers:[]},preview={...body,previewHash:restoreHash(body)}
 assert.deepEqual(readTeamConfigurationRestorePreview(preview),preview)
 assert.throws(()=>readTeamConfigurationRestorePreview({...preview,businessConfiguration:f.preview.businessConfiguration}))
 const request={...f.request,previewHash:preview.previewHash,selection},whole=f.receipt(f.request),{hash:_,...old}=whole.result
 const revision={...old,change:{kind:'configuration-restore-selection',requestId:request.requestId},snapshot,snapshotHash:restoreHash(snapshot)},result={...revision,hash:restoreHash(revision)}
 const {receiptHash:__,...full}=whole,receipt={...full,request,result,selectionBase:f.current},checked={...receipt,receiptHash:restoreHash(receipt)}
 assert.deepEqual(readTeamConfigurationRestoreReceipt(checked),checked)
 for(const change of [{selectionBase:f.target},{result:whole.result},{result:{...result,snapshot:f.target.snapshot}},{request:f.request}])assert.throws(()=>readTeamConfigurationRestoreReceipt({...checked,...change}))
 for(const invalid of [[],[selection[0],selection[0]],['employee-definitions:x','business-configuration:configuration'],['unbounded:key:with spaces']])assert.throws(()=>readTeamConfigurationRestoreConfirm({...request,selection:invalid}))
 const knowledge=restoreKnowledgeFixture('SOC',2,true),employee=knowledge.comparison.differences.find(row=>row.layer==='employee-definitions')!
 assert.throws(()=>selectTeamConfigurationSnapshot(knowledge.current.snapshot,knowledge.target.snapshot,[employee.key]),{code:'teloa/conflict',details:{reason:'team-restore-selection-dependencies'}})
})
test('恢复预览不得遗漏员工状态、阻塞项或未知覆盖，不允许假的暂停及未接通层继续确认',()=>{
 const f=restoreFixture();assert.deepEqual(readTeamConfigurationRestorePreview(f.preview),f.preview)
 for(const patch of [{employees:[]},{employees:[...f.preview.employees,...f.preview.employees]},{employees:[{...f.preview.employees[0],state:'paused',pause:true}]},{blockers:[{layer:'employee-definitions',key:'unrelated',code:'unsupported-change'}]}])assert.throws(()=>readTeamConfigurationRestorePreview({...f.preview,...patch}))
 const legacy={...f.comparison.target,snapshot:{format:'teloa.team-configuration/v1' as const,packages:[],skills:[],businessConfiguration:null}},diff=compareTeamConfiguration(f.current.snapshot,legacy.snapshot)
 const preview={...f.preview,comparison:{...f.comparison,target:legacy,...diff},employees:[]}
 assert.throws(()=>readTeamConfigurationRestorePreview(preview));assert.doesNotThrow(()=>readTeamConfigurationRestorePreview({...preview,blockers:diff.unrecordedLayers.map(layer=>({layer,key:layer,code:'unrecorded-layer'}))}))
 const target=structuredClone(f.target);if(target.snapshot.format!=='teloa.team-configuration/v7')throw Error();target.snapshot.employees.push({...target.snapshot.employees[0]!,roleId:restoreId(9)})
 const added={...f.preview,comparison:{...f.comparison,target,...compareTeamConfiguration(f.current.snapshot,target.snapshot)},employees:[...f.preview.employees,{roleId:restoreId(9),version:1,state:'active',pause:false}]}
 assert.throws(()=>readTeamConfigurationRestorePreview(added))
})
test('恢复结果必须完整匹配历史定义并追加原请求修订，不能部分成功、跨本人或夹带暂停身份',()=>{
 const f=restoreFixture('SOC',true),receipt=f.receipt(f.request);assert.deepEqual(readTeamConfigurationRestoreReceipt(receipt),receipt)
 for(const patch of [{ownerId:'other'},{result:f.current},{pausedRoleIds:[restoreId(9)]},{pausedRoleIds:[f.roleId,f.roleId]},{request:{...f.request,requestId:restoreId(11)}},{base:{...receipt.base,snapshotHash:'bad'}}])assert.throws(()=>readTeamConfigurationRestoreReceipt({...receipt,...patch}))
 assert.throws(()=>readTeamConfigurationRestoreReceipt({...receipt,result:{...receipt.result,snapshot:f.current.snapshot}}))
})
test('业务配置准备绑定比较中的版本和数据修订，差异与兼容报告严格校验，缺失检查不能假装可恢复',()=>{
 const f=restoreBusinessFixture(),business=f.preview.businessConfiguration!;assert.deepEqual(readTeamConfigurationRestorePreview(f.preview),f.preview);assert.deepEqual(readTeamConfigurationRestoreReceipt(f.receipt(f.request)),f.receipt(f.request))
 const {businessConfiguration,...without}=f.preview;assert.throws(()=>readTeamConfigurationRestorePreview(without))
 for(const patch of [{currentVersion:1},{targetVersion:2},{dataRevision:'-1'},{dataRevision:'01'},{dataRevision:'9223372036854775808'},{dataRevision:4},{changes:{rows:[...business.changes.rows,...business.changes.rows],truncated:false}},{changes:{rows:[],truncated:true}},{impact:{...business.impact,blocked:true,affectedRecords:1}},{impact:{...business.impact,newSourceRequirements:['source']}},{impact:{...business.impact,fields:[{objectType:'ticket',field:'',reason:'changed-source',affectedRecords:0}]}}])assert.throws(()=>readTeamConfigurationRestorePreview({...f.preview,businessConfiguration:{...business,...patch}}))
 assert.throws(()=>readTeamConfigurationRestorePreview({...restoreFixture().preview,businessConfiguration:business}),'没有业务变化时不能夹带准备结果')
 const blocked=restoreBusinessFixture('SOC',true);assert.deepEqual(readTeamConfigurationRestorePreview(blocked.preview),blocked.preview);assert.throws(()=>readTeamConfigurationRestorePreview({...blocked.preview,blockers:[]}))
 assert.throws(()=>readTeamConfigurationRestorePreview({...f.preview,blockers:[{layer:'employee-definitions',key:'employee-definitions:'+f.roleId,code:'business-data-incompatible'}]}))
})


test('技能恢复准备必须逐项覆盖真实差异并绑定当前采用、目标工件和业务，不得以旧采用修订冒充新结果',()=>{
 const f=restoreSkillsFixture('SOC',101);assert.deepEqual(readTeamConfigurationRestorePreview(f.preview),f.preview)
 const {skillAdoptions,...missing}=f.preview;assert.throws(()=>readTeamConfigurationRestorePreview(missing))
 for(const plans of [[],skillAdoptions!.slice(0,1),[...skillAdoptions!,skillAdoptions![0]!]])assert.throws(()=>readTeamConfigurationRestorePreview({...f.preview,skillAdoptions:plans}))
 for(const mutate of [(p:any)=>p.ownerId='other',(p:any)=>p.changes[0].scope='AppSec',(p:any)=>p.changes[0].revision=restoreId(700),(p:any)=>p.changes[0].target.bundleHash='f'.repeat(64),(p:any)=>p.changes[0].current.installationId=restoreId(701)]){
  const plans=structuredClone(skillAdoptions!);mutate(plans[0]);assert.throws(()=>readTeamConfigurationRestorePreview({...f.preview,skillAdoptions:plans}))
 }
 const blocked={...missing,blockers:f.comparison.differences.filter(d=>d.layer==='skill-adoptions').map(d=>({layer:d.layer,key:d.key,code:'skill-unavailable'}))};assert.doesNotThrow(()=>readTeamConfigurationRestorePreview(blocked))
 const receipt=f.receipt(f.request);assert.deepEqual(readTeamConfigurationRestoreReceipt(receipt),receipt)
})

test('连接使用关系的增减也必须有完整准备，选择不允许夹带密钥或伪造就绪',()=>{
 const f=restoreApplicationsFixture(2,true),plan=f.preview.applicationConfiguration!;assert.deepEqual(readTeamConfigurationRestorePreview(f.preview),f.preview);assert.ok(f.comparison.differences.some(d=>d.action==='add'));assert.equal(plan.employees.some(e=>e.pause),false)
 for(const mutate of [(p:any)=>delete p.selections,(p:any)=>p.selections.pop(),(p:any)=>p.selections[0].version=-1,(p:any)=>p.selections[0].after=[],(p:any)=>p.selections[0].credentialId=restoreId(99),(p:any)=>p.selections[0].ready='yes']){const value=structuredClone(f.preview);mutate(value.applicationConfiguration);assert.throws(()=>readTeamConfigurationRestorePreview(value))}
 assert.deepEqual(readTeamConfigurationRestoreReceipt(f.receipt(f.request)).result.snapshot,f.target.snapshot)
})

test('应用定义采用的增加、移除和替换闭合到整包差异，不得遗漏来源或伪造员工及授权',()=>{
 for(const mode of ['add','remove','replace'] as const){
  const f=restoreApplicationAdoptionsFixture(101,mode);assert.deepEqual(readTeamConfigurationRestorePreview(f.preview),f.preview);assert.equal(f.comparison.differences.length,101);assert.ok(f.comparison.differences.every(d=>d.action===mode))
  const {applicationAdoptions:_,...missing}=f.preview;assert.throws(()=>readTeamConfigurationRestorePreview(missing))
  for(const mutate of [(p:any)=>p.applicationAdoptions.pop(),(p:any)=>p.applicationAdoptions.push(p.applicationAdoptions[0]),(p:any)=>p.applicationAdoptions[0].target.definition.version='9.0.0',(p:any)=>p.applicationAdoptions[0].current.contentHash='f'.repeat(64),(p:any)=>p.applicationAdoptions[0].scope='other',(p:any)=>p.applicationAdoptions[0].employees[0].roleId=restoreId(900),(p:any)=>p.applicationAdoptions[0].target.credentialId=restoreId(900)]){const value=structuredClone(f.preview);mutate(value);assert.throws(()=>readTeamConfigurationRestorePreview(value))}
  assert.deepEqual(readTeamConfigurationRestoreReceipt(f.receipt(f.request)).result.snapshot,f.target.snapshot)
 }
})
