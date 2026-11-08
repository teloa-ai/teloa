import test from 'node:test'
import assert from 'node:assert/strict'
import {readTeamConfigurationComposition,readTeamConfigurationRevision,readTeamConfigurationHistory,readTeamConfigurationChange,teamConfigurationSummary,type TeamConfigurationComposition} from '../src/team-configuration.ts'
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
const composition=():TeamConfigurationComposition=>({format:'teloa.team-configuration/v1',packages:[{loadId:id(1),contentId:id(2),contentHash:'a'.repeat(64),templateId:'research',templateVersion:'1.0.0',mappingHash:'b'.repeat(64),items:[{localId:'method',instanceId:id(3),kind:'skill',version:'1.0.0',required:true,skipped:false,carriedFrom:null},{localId:'work',instanceId:id(4),kind:'work-template',version:'1.0.0',required:true,skipped:false,carriedFrom:null}],relations:[{kind:'work-skill',from:id(4),to:id(3)}],entrypoints:[id(4),id(3)]}],skills:[{loadId:id(1),itemInstanceId:id(3),installationId:id(5),revision:id(6),bundleHash:'c'.repeat(64)}],businessConfiguration:{version:1,hash:'d'.repeat(64)}})
test('团队组合固定真实采用和包布局，规范无序引用但保留入口顺序',()=>{
 const value=composition(),reordered=structuredClone(value);reordered.packages[0]!.items.reverse()
 assert.deepEqual(readTeamConfigurationComposition(reordered),value)
 assert.deepEqual(readTeamConfigurationComposition(value).packages[0]!.entrypoints,[id(4),id(3)])
 const mixed=composition();mixed.packages[0]!.items[0]!.localId='a';mixed.packages[0]!.items[1]!.localId='Z'
 assert.deepEqual(readTeamConfigurationComposition(mixed).packages[0]!.items.map(item=>item.localId),['Z','a'],'摘要采用固定字节顺序，不依赖服务端或浏览器语言')
 const revision=readTeamConfigurationRevision({ownerId:'owner',scope:'SOC',version:1,parentHash:null,snapshot:value,snapshotHash:'a'.repeat(64),change:{kind:'package-load',requestId:id(10)},hash:'b'.repeat(64),createdAt:'2026-11-08T00:00:00.000Z'})
 const summary=teamConfigurationSummary(revision)
 assert.deepEqual(summary.coverage,['package-layout','skill-adoptions','business-configuration']);assert.equal(summary.packages,1);assert.equal(summary.skills,1);assert.ok(!('snapshot' in summary))
})
test('组合不能夹带凭据、成员或启停，采用必须属于真实包中的可用技能项',()=>{
 const value=composition()
 for(const extra of ['credentials','members','roleState','permissions'])assert.throws(()=>readTeamConfigurationComposition({...value,[extra]:{}}))
 for(const mutate of [
  (v:TeamConfigurationComposition)=>v.skills[0]!.loadId=id(99),
  (v:TeamConfigurationComposition)=>v.skills[0]!.itemInstanceId=id(4),
  (v:TeamConfigurationComposition)=>v.packages[0]!.items[0]!.skipped=true,
  (v:TeamConfigurationComposition)=>v.packages.push(v.packages[0]!),
  (v:TeamConfigurationComposition)=>v.packages[0]!.relations[0]!.to=id(99),
  (v:TeamConfigurationComposition)=>v.packages[0]!.entrypoints.push(id(99)),
  (v:TeamConfigurationComposition)=>v.skills.push(v.skills[0]!),
 ]){const changed=structuredClone(value);mutate(changed);assert.throws(()=>readTeamConfigurationComposition(changed))}
})
test('观察到的旧组合与真实操作分开记录，不能伪造操作来源或断开修订链',()=>{
 assert.deepEqual(readTeamConfigurationChange({kind:'observed',requestId:null}),{kind:'observed',requestId:null})
 for(const change of [{kind:'observed',requestId:id(1)},{kind:'skill-adoption',requestId:null},{kind:'other',requestId:id(1)},{kind:'package-load',requestId:id(1),approved:true}])assert.throws(()=>readTeamConfigurationChange(change))
 const revision={ownerId:'owner',scope:'SOC',version:1,parentHash:null,snapshot:composition(),snapshotHash:'a'.repeat(64),change:{kind:'package-load',requestId:id(10)},hash:'b'.repeat(64),createdAt:'2026-11-08T00:00:00.000Z'}
 assert.throws(()=>readTeamConfigurationRevision({...revision,version:2}));assert.throws(()=>readTeamConfigurationRevision({...revision,parentHash:'c'.repeat(64)}));assert.throws(()=>readTeamConfigurationRevision({...revision,scope:'bad scope'}))
})
test('v2固定员工定义并隔离业务；授权、运行版本与状态不能夹入历史',()=>{
 const definition={name:'分析员',kind:'employee',scopes:['SOC'],duty:'核对',dataScope:'资料',executionScope:'只读',skills:['research-brief'],knowledge:[id(15)]}
 const value={...composition(),format:'teloa.team-configuration/v2',employees:[{roleId:id(20),definition}]}
 assert.deepEqual(readTeamConfigurationComposition(value),value)
 for(const key of ['state','version','credentials','permissions','projectMembers']){
  assert.throws(()=>readTeamConfigurationComposition({...value,employees:[{...value.employees[0],[key]:'active'}]}))
  assert.throws(()=>readTeamConfigurationComposition({...value,employees:[{roleId:id(20),definition:{...definition,[key]:'active'}}]}))
 }
 assert.throws(()=>readTeamConfigurationComposition({...value,employees:[...value.employees,...value.employees]}))
 assert.throws(()=>readTeamConfigurationComposition({...value,employees:[{roleId:id(20),definition:{...definition,kind:'twin'}}]}))
 const revision={ownerId:'owner',scope:'SOC',version:1,parentHash:null,snapshot:value,snapshotHash:'a'.repeat(64),change:{kind:'employee-create',requestId:id(10)},hash:'b'.repeat(64),createdAt:'2026-11-08T00:00:00.000Z'}
 assert.throws(()=>readTeamConfigurationRevision({...revision,scope:'AppSec'}))
 const summary=teamConfigurationSummary(readTeamConfigurationRevision(revision));assert.equal(summary.employees,1)
 assert.deepEqual(readTeamConfigurationHistory({items:[summary],nextBefore:null}).items,[summary])
 assert.throws(()=>readTeamConfigurationHistory({items:[{...summary,coverage:['package-layout','skill-adoptions','business-configuration']}],nextBefore:null}))
 const {employees:_,...missing}=value;assert.throws(()=>readTeamConfigurationComposition(missing))
 assert.throws(()=>readTeamConfigurationComposition({...value,format:'teloa.team-configuration/v1'}))
})
