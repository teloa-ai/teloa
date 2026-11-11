import test from 'node:test'
import assert from 'node:assert/strict'
import {readTeamPackageRestoration,materializeTeamPackageRestoration,type TeamPackageRestoration} from '../src/team-configuration-package-restore.ts'
import {readTeamConfigurationComposition,type TeamConfigurationComposition} from '../src/team-configuration.ts'
import {restoreApplicationAdoptionsFixture,restorePackageKnowledgeFixture,restoreSkillsFixture,restoreId as id} from './fixtures/team-configuration-restore.ts'
import {restorePackagesFixture} from './fixtures/team-configuration-packages.ts'
import {readTeamConfigurationRestorePreview,readTeamConfigurationRestoreReceipt} from '../src/team-configuration-restore.ts'

function fixture(){
 const original=restoreApplicationAdoptionsFixture(1,'add').target.snapshot;if(original.format!=='teloa.team-configuration/v7')throw Error()
 const value=structuredClone(original),pack=value.packages[0]!,roles=['role','knowledge','skill','data-source','plan'] as const
 pack.items.push(...roles.map((kind,i)=>({localId:kind,instanceId:id(110+i),kind,version:'1.0.0',required:true,skipped:false,carriedFrom:null})));pack.relations=[{kind:'role-connection',from:id(110),to:pack.items[0]!.instanceId}];pack.entrypoints=[id(112)]
 const knowledge=restorePackageKnowledgeFixture(1).target.snapshot;if(!('knowledge'in knowledge))throw Error();value.knowledge={...knowledge.knowledge,packages:knowledge.knowledge.packages.map(p=>({...p,loadId:pack.loadId,itemInstanceId:id(111)}))}
 value.skills=restoreSkillsFixture('SOC',1).target.snapshot.skills.map(s=>({...s,loadId:pack.loadId,itemInstanceId:id(112)}))
 value.packageInstances=[{kind:'data-source',loadId:pack.loadId,itemInstanceId:id(113),instanceId:id(600),source:{loadId:pack.loadId,itemInstanceId:id(113),itemLocalId:'data-source',contentId:pack.contentId,contentHash:pack.contentHash,itemVersion:'1.0.0'},binding:null}]
 value.plans=[{planId:id(700),fields:{title:'每日检查',goal:'核对记录',scope:'SOC',roleId:id(1),dataScope:'既有资料',delivery:'报告',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Shanghai'},notificationPolicy:null,groupId:null,completion:{kind:'manual'}},source:{kind:'market-content',contentId:pack.contentId,contentHash:pack.contentHash,resourceId:'plan',resourceVersion:'1.0.0'},work:null,packageSource:{loadId:pack.loadId,itemInstanceId:id(114),snapshotDigest:'f'.repeat(64)}}]
 const target=readTeamConfigurationComposition(value) as Extract<TeamConfigurationComposition,{format:'teloa.team-configuration/v7'}>,current=readTeamConfigurationComposition({...target,packages:[],skills:[],knowledge:{resources:[],packages:[],employees:[]},applicationAdoptions:[],packageInstances:[]})
 const plan:TeamPackageRestoration={removedLoadIds:[],restored:[{sourceLoadId:pack.loadId,loadId:id(900),mappingHash:'d'.repeat(64),items:pack.items.map((i,index)=>({sourceItemId:i.instanceId,itemInstanceId:id(1000+index),carriedFrom:['role','knowledge','data-source'].includes(i.kind)?i.instanceId:null})).sort((a,b)=>a.sourceItemId.localeCompare(b.sourceItemId))}],stateHash:'c'.repeat(64)}
 return {current,target,plan}
}
test('包恢复只映射新的加载采用，员工、知识、应用、实例、计划和原始来源身份保持不变',()=>{
 const {current,target,plan}=fixture(),before=structuredClone(target),restored=materializeTeamPackageRestoration(current,target,plan);if(restored.format!=='teloa.team-configuration/v7')throw Error()
 assert.deepEqual(target,before);assert.equal(restored.packages[0]!.loadId,id(900));assert.notEqual(restored.packages[0]!.items[0]!.instanceId,target.packages[0]!.items[0]!.instanceId)
 assert.deepEqual(restored.employees,target.employees);assert.deepEqual(restored.applications,target.applications);assert.deepEqual(restored.knowledge.resources,target.knowledge.resources)
 const {packageSource:adopted,...restoredPlan}=restored.plans[0]!,{packageSource:original,...originalPlan}=target.plans[0]!
 assert.deepEqual(restoredPlan,originalPlan);assert.equal(adopted!.loadId,id(900));assert.equal(adopted!.snapshotDigest,original!.snapshotDigest);assert.equal(adopted!.itemInstanceId,plan.restored[0]!.items.find(i=>i.sourceItemId===original!.itemInstanceId)!.itemInstanceId)
 assert.equal(restored.skills[0]!.installationId,target.skills[0]!.installationId);assert.equal(restored.skills[0]!.loadId,id(900));assert.equal(restored.knowledge.packages[0]!.resourceId,target.knowledge.packages[0]!.resourceId);assert.equal(restored.knowledge.packages[0]!.loadId,id(900))
 assert.equal(restored.packageInstances[0]!.instanceId,target.packageInstances[0]!.instanceId);assert.deepEqual(restored.packageInstances[0]!.source,target.packageInstances[0]!.source);assert.equal(restored.packageInstances[0]!.loadId,id(900));assert.deepEqual(restored.applicationAdoptions[0]!.target,target.applicationAdoptions[0]!.target)
 const mapped=plan.restored[0]!.items.find(i=>i.sourceItemId===id(110))!,skill=plan.restored[0]!.items.find(i=>i.sourceItemId===id(112))!;assert.equal(restored.packages[0]!.entrypoints[0],skill.itemInstanceId);assert.equal(restored.packages[0]!.relations[0]!.from,mapped.itemInstanceId)
})
test('恢复计划必须逐项闭合，不能复活历史加载、丢失条目、借用其他运行实例或夹带授权',()=>{
 const {current,target,plan}=fixture();assert.deepEqual(readTeamPackageRestoration(plan,current,target),plan)
 for(const mutate of [(p:any)=>p.restored[0].loadId=p.restored[0].sourceLoadId,(p:any)=>p.restored[0].items.pop(),(p:any)=>p.restored[0].items[0].carriedFrom=id(9999),(p:any)=>p.restored[0].items[0].itemInstanceId=p.restored[0].items[1].itemInstanceId,(p:any)=>p.restored[0].items[0].itemInstanceId=target.packages[0]!.items[0]!.instanceId,(p:any)=>p.removedLoadIds=[id(123)],(p:any)=>p.grant=true,(p:any)=>p.restored[0].credentials=[]]){const changed=structuredClone(plan);mutate(changed);assert.throws(()=>readTeamPackageRestoration(changed,current,target))}
 const changed=structuredClone(target);changed.packages[0]!.templateVersion='9.0.0';assert.throws(()=>readTeamPackageRestoration(plan,target,changed),'同一加载身份不能被改造成另一个版本')
})
test('包内实例恢复只接受历史采用，并核对待准备及待解除的实例',()=>{
 const {current,target,plan}=fixture(),instance=target.packageInstances[0]!
 plan.instanceAdoptions={detachInstanceIds:[],needsPreparation:[instance.instanceId],stateHash:'e'.repeat(64)}
 assert.deepEqual(readTeamPackageRestoration(plan,current,target),plan)
 const unselected=structuredClone(plan)
 unselected.restored[0]!.items.find(item=>item.sourceItemId===instance.itemInstanceId)!.carriedFrom=null
 assert.deepEqual(readTeamPackageRestoration(unselected,current,target),unselected)
 const restored=materializeTeamPackageRestoration(current,target,unselected)
 assert.ok('packageInstances'in restored)
 assert.deepEqual(restored.packageInstances,[])
 assert.throws(()=>readTeamPackageRestoration({...unselected,instanceAdoptions:{...plan.instanceAdoptions,needsPreparation:[]}},current,target))
 for(const needsPreparation of [[id(9999)],[instance.instanceId,instance.instanceId]]){
  assert.throws(()=>readTeamPackageRestoration({...plan,instanceAdoptions:{...plan.instanceAdoptions,needsPreparation}},current,target))
 }
 const remove:TeamPackageRestoration={removedLoadIds:[instance.loadId],restored:[],stateHash:plan.stateHash,
  instanceAdoptions:{detachInstanceIds:[instance.instanceId],needsPreparation:[],stateHash:plan.instanceAdoptions.stateHash}}
 assert.deepEqual(readTeamPackageRestoration(remove,target,current),remove)
 assert.throws(()=>readTeamPackageRestoration({...remove,instanceAdoptions:{...remove.instanceAdoptions,detachInstanceIds:[]}},target,current))
})
test('同一加载的绑定差异必须产生新采用并重新准备，回包不得将旧绑定伪装为沿用',()=>{
 const {target,plan}=fixture(),instance=target.packageInstances[0]!
 assert.equal(instance.kind,'data-source')
 const current=readTeamConfigurationComposition({...target,packageInstances:[{...instance,binding:{sourceId:'security-alert-http',scopes:['SOC'],definitionHash:'a'.repeat(64)}}]})
 const changed=structuredClone(plan),item=changed.restored[0]!.items.find(item=>item.sourceItemId===instance.itemInstanceId)!
 changed.removedLoadIds=[instance.loadId]
 changed.instanceAdoptions={detachInstanceIds:[instance.instanceId],needsPreparation:[instance.instanceId],stateHash:'e'.repeat(64)}
 item.carriedFrom=null
 assert.deepEqual(readTeamPackageRestoration(changed,current,target),changed)
 const snapshot=materializeTeamPackageRestoration(current,target,changed)
 assert.ok('packageInstances'in snapshot)
 assert.deepEqual(snapshot.packageInstances,[])
 assert.throws(()=>readTeamPackageRestoration({...changed,instanceAdoptions:{...changed.instanceAdoptions,detachInstanceIds:[]}},current,target))
 const forged=structuredClone(changed)
 forged.restored[0]!.items.find(row=>row.sourceItemId===item.sourceItemId)!.carriedFrom=instance.itemInstanceId
 forged.instanceAdoptions!.detachInstanceIds=[]
 assert.throws(()=>readTeamPackageRestoration(forged,current,target))
})
test('跨布局应用版本必须覆盖全部变化，并固定历史选择、员工身份及新映射',()=>{
 const f=restorePackagesFixture(1,true,21),plan=f.preview.packageLayout!,versions=plan.applicationVersions!
 assert.equal(versions.before.length,21);assert.equal(versions.after.length,21);assert.deepEqual(readTeamConfigurationRestorePreview(f.preview),f.preview)
 assert.deepEqual(readTeamConfigurationRestoreReceipt(f.receipt(f.request)),f.receipt(f.request))
 for(const mutate of [(v:any)=>v.after.pop(),(v:any)=>v.before.push(v.before[0]),(v:any)=>v.after[0].resource=versions.before[0]!.resource,(v:any)=>v.after[0].loadId=plan.restored[0]!.loadId,(v:any)=>v.after[0].employees[0].roleId=id(999),(v:any)=>v.after[0].employees[0].name='其他员工',(v:any)=>v.after[0].token='secret',(v:any)=>v.after[0].loadId=[v.after[0].loadId],(v:any)=>v.before[0].itemInstanceId=[v.before[0].itemInstanceId]]){const changed=structuredClone(plan);mutate(changed.applicationVersions);assert.throws(()=>readTeamPackageRestoration(changed,f.current.snapshot,f.target.snapshot))}
 const missing=structuredClone(f.preview);delete missing.packageLayout!.applicationVersions;assert.throws(()=>readTeamConfigurationRestorePreview(missing))
 const receipt=f.receipt(f.request);receipt.packageLayout!.plan.applicationVersions!.after[0]!.resource.definition.version='9.0.0';assert.throws(()=>readTeamConfigurationRestoreReceipt(receipt))
})
test('无关联采用变更的包布局可以提交，缺少映射或未接通的关联仍须阻止恢复',()=>{
 const f=restorePackagesFixture();assert.deepEqual(readTeamConfigurationRestorePreview(f.preview),f.preview)
 assert.deepEqual(readTeamConfigurationRestorePreview({...f.preview,blockers:[]}).blockers,[])
 assert.throws(()=>readTeamConfigurationRestorePreview({...f.preview,packageLayout:undefined,blockers:[]}))
 const altered=structuredClone(f.preview);altered.packageLayout!.restored[0]!.items[0]!.carriedFrom=id(9000);assert.throws(()=>readTeamConfigurationRestorePreview(altered))
 const absent=structuredClone(f.preview);delete absent.packageLayout;assert.deepEqual(readTeamConfigurationRestorePreview(absent),absent)
 assert.throws(()=>readTeamConfigurationRestorePreview({...f.preview,packageLayout:undefined}))
})
test('恢复回执必须按保存的基线和新映射完整核对结果，不能只按包版本宣称成功',()=>{
 const f=restorePackagesFixture(2,true),receipt=f.receipt(f.request);assert.deepEqual(readTeamConfigurationRestoreReceipt(receipt),receipt)
 for(const mutate of [(r:any)=>delete r.packageLayout,(r:any)=>r.packageLayout.base=f.target,(r:any)=>r.result.snapshot=f.target.snapshot,(r:any)=>r.packageLayout.plan.restored[0].loadId=f.target.snapshot.packages[0]!.loadId,(r:any)=>r.packageLayout.plan.restored.pop(),(r:any)=>r.result.parentHash='0'.repeat(64)]){const r=structuredClone(receipt);mutate(r);assert.throws(()=>readTeamConfigurationRestoreReceipt(r))}
})

test('跨布局技能版本必须完整覆盖、固定安装和员工，不得把已停用伪装为可用',()=>{
 const f=restorePackagesFixture(1,true,0,21),plan=f.preview.packageLayout!,versions=plan.skillVersions!
 assert.equal(versions.before.length,21);assert.equal(versions.after.length,21);assert.deepEqual(readTeamConfigurationRestorePreview(f.preview),f.preview);assert.deepEqual(readTeamConfigurationRestoreReceipt(f.receipt(f.request)),f.receipt(f.request))
 for(const mutate of [(v:any)=>v.after.pop(),(v:any)=>v.before.push(v.before[0]),(v:any)=>v.after[0].version=versions.before[0]!.version,(v:any)=>v.after[0].loadId=plan.restored[0]!.loadId,(v:any)=>v.after[0].employees[0].id=id(999),(v:any)=>v.after[0].employees[0].name='其他员工',(v:any)=>v.after[0].token='secret',(v:any)=>v.after[0].loadId=[v.after[0].loadId],(v:any)=>v.before[0].itemInstanceId=[v.before[0].itemInstanceId],(v:any)=>v.after[0].ready=true,(v:any)=>v.after[0].version.availability=['enabled'],(v:any)=>v.after[0].employees.push(v.after[0].employees[0])]){const changed=structuredClone(plan);mutate(changed.skillVersions);assert.throws(()=>readTeamPackageRestoration(changed,f.current.snapshot,f.target.snapshot))}
 const missing=structuredClone(f.preview);delete missing.packageLayout!.skillVersions;assert.throws(()=>readTeamConfigurationRestorePreview(missing))
 const receipt=f.receipt(f.request);receipt.result.snapshot.skills[0]!.installationId=id(999);assert.throws(()=>readTeamConfigurationRestoreReceipt(receipt))
})

test('跨布局资料采用固定原身份、正文版本与当前撤回，遗漏或伪造关联拒绝',()=>{
 const f=restorePackagesFixture(1,true,0,0,21),plan=f.preview.packageLayout!,versions=plan.knowledgeVersions!
 assert.equal(versions.before.length,21);assert.equal(versions.after.length,21);assert.deepEqual(readTeamConfigurationRestorePreview(f.preview),f.preview);assert.deepEqual(readTeamConfigurationRestoreReceipt(f.receipt(f.request)),f.receipt(f.request))
 for(const mutate of [(v:any)=>v.after.pop(),(v:any)=>v.before.push(v.before[0]),(v:any)=>v.after[0].resourceId=versions.before[0]!.resourceId,(v:any)=>v.after[0].loadId=plan.restored[0]!.loadId,(v:any)=>v.after[0].employees[0].roleId=id(999),(v:any)=>v.after[0].employees[0].name='其他员工',(v:any)=>v.after[0].token='secret',(v:any)=>v.after[0].loadId=[v.after[0].loadId],(v:any)=>v.after[0].available=true,(v:any)=>v.after[0].status=['active'],(v:any)=>v.after[0].employees.push(v.after[0].employees[0])]){const changed=structuredClone(plan);mutate(changed.knowledgeVersions);assert.throws(()=>readTeamPackageRestoration(changed,f.current.snapshot,f.target.snapshot))}
 const missing=structuredClone(f.preview);delete missing.packageLayout!.knowledgeVersions;assert.throws(()=>readTeamConfigurationRestorePreview(missing))
 const lost=structuredClone(plan);lost.restored[0]!.items.find(i=>i.carriedFrom&&i.sourceItemId!==f.target.snapshot.packages[0]!.items[0]!.instanceId)!.carriedFrom=null;assert.throws(()=>readTeamPackageRestoration(lost,f.current.snapshot,f.target.snapshot))
})
