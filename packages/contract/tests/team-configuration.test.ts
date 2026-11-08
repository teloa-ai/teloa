import test from 'node:test'
import assert from 'node:assert/strict'
import {readTeamConfigurationComposition,readTeamConfigurationRevision,readTeamConfigurationHistory,readTeamConfigurationChange,teamConfigurationSummary,type TeamConfigurationComposition} from '../src/team-configuration.ts'
import type {ApplicationDefinition} from '../src/application-definition.ts'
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
const knowledgeComposition=()=>{
 const base=composition();base.packages[0]!.items.push({localId:'guide',instanceId:id(30),kind:'knowledge',version:'1.0.0',required:true,skipped:false,carriedFrom:null})
 const spec={title:'指南',sourceId:'package-guide',sourceVersion:'e'.repeat(64),scopeIds:['SOC']}
 return {...base,format:'teloa.team-configuration/v3' as const,employees:[{roleId:id(20),definition:{name:'分析员',kind:'employee' as const,scopes:['SOC'],duty:'核对',dataScope:'资料',executionScope:'只读',skills:[],knowledge:[id(15)]}}],knowledge:{
  resources:[{resourceId:id(15),spec},{resourceId:id(16),spec:{...spec,sourceId:'knowledge_'+id(17),sourceVersion:'f'.repeat(64)}}],
  packages:[{loadId:id(1),itemInstanceId:id(30),resourceId:id(15)}],
  employees:[{roleId:id(20),originResourceId:id(15),baselineResourceId:id(15),resourceId:id(16),copy:{knowledgeId:id(17),version:2,bytes:100},removed:false}],
 }}
}
test('v3固定知识来源、基线和副本版本，排序不依赖输入顺序，摘要明确标识新覆盖层',()=>{
 const value=knowledgeComposition(),expected=readTeamConfigurationComposition(value);value.knowledge.resources.reverse()
 assert.deepEqual(readTeamConfigurationComposition(value),expected)
 const revision=readTeamConfigurationRevision({ownerId:'owner',scope:'SOC',version:1,parentHash:null,snapshot:value,snapshotHash:'a'.repeat(64),change:{kind:'knowledge-edit',requestId:id(40)},hash:'b'.repeat(64),createdAt:'2026-11-08T00:00:00.000Z'})
 const summary=teamConfigurationSummary(revision);assert.equal(summary.knowledgeAdoptions,2);assert.equal(summary.employees,1);assert.equal(summary.coverage.at(-1),'knowledge-adoptions')
 assert.deepEqual(readTeamConfigurationHistory({items:[summary],nextBefore:null}).items,[summary])
 const {knowledgeAdoptions:_,...missing}=summary;assert.throws(()=>readTeamConfigurationHistory({items:[missing],nextBefore:null}))
 for(const kind of ['knowledge-adoption','knowledge-edit','knowledge-restore'])assert.deepEqual(readTeamConfigurationChange({kind,requestId:id(40)}),{kind,requestId:id(40)})
 const legacy=knowledgeComposition();legacy.employees[0]!.definition.knowledge.push('早期文字声明')
 const saved=readTeamConfigurationComposition(legacy);assert.equal(saved.format,'teloa.team-configuration/v3');if(saved.format==='teloa.team-configuration/v3'){assert.ok(saved.employees[0]!.definition.knowledge.includes('早期文字声明'));assert.equal(saved.knowledge.employees.length,1)}
})
test('知识组合必须闭合到实际包项和员工定义，拒绝缺失引用、假副本和夹带当前权限',()=>{
 for(const change of [
  (v:ReturnType<typeof knowledgeComposition>)=>v.knowledge.resources.pop(),
  (v:ReturnType<typeof knowledgeComposition>)=>v.knowledge.resources.push({resourceId:id(99),spec:v.knowledge.resources[0]!.spec}),
  (v:ReturnType<typeof knowledgeComposition>)=>v.knowledge.employees.splice(0),
  (v:ReturnType<typeof knowledgeComposition>)=>v.knowledge.employees[0]!.roleId=id(99),
  (v:ReturnType<typeof knowledgeComposition>)=>v.knowledge.employees[0]!.originResourceId=id(16),
  (v:ReturnType<typeof knowledgeComposition>)=>v.knowledge.employees[0]!.copy.knowledgeId=id(99),
  (v:ReturnType<typeof knowledgeComposition>)=>v.knowledge.employees[0]!.copy.version=0,
  (v:ReturnType<typeof knowledgeComposition>)=>v.knowledge.packages[0]!.itemInstanceId=id(3),
  (v:ReturnType<typeof knowledgeComposition>)=>v.knowledge.packages.push(v.knowledge.packages[0]!),
  (v:ReturnType<typeof knowledgeComposition>)=>Object.assign(v.knowledge.resources[0]!,{status:'active'}),
  (v:ReturnType<typeof knowledgeComposition>)=>Object.assign(v.knowledge.employees[0]!,{authorized:true}),
 ]){const value=knowledgeComposition();change(value);assert.throws(()=>readTeamConfigurationComposition(value))}
 const value=knowledgeComposition();assert.throws(()=>readTeamConfigurationComposition({...value,knowledge:{...value.knowledge,employees:[{...value.knowledge.employees[0],copy:null}]}}))
})

const applicationComposition=()=>{
 const definition:ApplicationDefinition={format:'teloa.application/v1',identity:{namespace:'example.apps',name:'logs'},version:'1.0.0',title:'日志',description:'日志核对',authentication:{kind:'bearer'},capabilities:{kind:'mcp',transport:'http',discovery:'per-identity',requiredTools:[]},companionSkills:[]}
 const connection={id:id(50),libraryEntryId:id(51),name:'日志连接',environment:'测试',baseUrl:'https://logs.example.com',network:'public' as const,definition}
 return {...knowledgeComposition(),format:'teloa.team-configuration/v4' as const,applications:{connections:[connection,{...connection,id:id(52),name:'另一个连接'}],employees:[{roleId:id(20),connections:[id(50),id(52)],defaults:[{application:'example.apps/logs',connectionId:id(50)}],skillHttpMappings:[{id:id(53),skill:'legacy-search',installationId:id(54),bundleHash:'b'.repeat(64),declarationHash:'d'.repeat(64),origin:'https://logs.example.com',connectionId:id(50),application:'example.apps/logs'}]}]}}
}
test('v4固定员工应用选择及原定义，混合历史保留各版本真实覆盖范围',()=>{
 const value=applicationComposition(),expected=readTeamConfigurationComposition(value);value.applications.connections.reverse();value.applications.employees[0]!.connections.reverse()
 assert.deepEqual(readTeamConfigurationComposition(value),expected)
 const base={ownerId:'owner',scope:'SOC',version:1,parentHash:null,snapshot:knowledgeComposition(),snapshotHash:'a'.repeat(64),change:{kind:'knowledge-edit',requestId:id(40)},hash:'b'.repeat(64),createdAt:'2026-11-08T00:00:00.000Z'}
 const previous=teamConfigurationSummary(readTeamConfigurationRevision(base)),next=teamConfigurationSummary(readTeamConfigurationRevision({...base,version:2,parentHash:base.hash,snapshot:value,change:{kind:'application-configuration',requestId:id(55)},hash:'c'.repeat(64)}))
 assert.equal(next.applicationConnections,2);assert.equal(next.coverage.at(-1),'application-connections');assert.ok(!('applicationConnections' in previous))
 assert.deepEqual(readTeamConfigurationHistory({items:[next,previous],nextBefore:null}).items,[next,previous])
 for(const patch of [{applicationConnections:undefined},{applicationConnections:-1},{coverage:previous.coverage}])assert.throws(()=>readTeamConfigurationHistory({items:[{...next,...patch},previous],nextBefore:null}))
 const {applications:_,...missing}=value;assert.throws(()=>readTeamConfigurationComposition(missing))
 assert.throws(()=>readTeamConfigurationComposition({...value,format:'teloa.team-configuration/v3'}))
})
test('应用配置拒绝凭据及当前授权，不能用错误员工、连接或应用拼接选择',()=>{
 for(const mutate of [
  (v:ReturnType<typeof applicationComposition>)=>Object.assign(v.applications.connections[0]!,{state:'active'}),
  (v:ReturnType<typeof applicationComposition>)=>Object.assign(v.applications.connections[0]!,{version:1}),
  (v:ReturnType<typeof applicationComposition>)=>Object.assign(v.applications.employees[0]!,{credentialId:id(99)}),
  (v:ReturnType<typeof applicationComposition>)=>Object.assign(v.applications.employees[0]!,{permissions:[]}),
  (v:ReturnType<typeof applicationComposition>)=>Object.assign(v.applications.employees[0]!.skillHttpMappings[0]!,{state:'active'}),
  (v:ReturnType<typeof applicationComposition>)=>Object.assign(v.applications.employees[0]!.defaults[0]!,{version:1}),
  (v:ReturnType<typeof applicationComposition>)=>v.applications.employees[0]!.roleId=id(99),
  (v:ReturnType<typeof applicationComposition>)=>v.applications.employees[0]!.connections.push(id(99)),
  (v:ReturnType<typeof applicationComposition>)=>v.applications.employees[0]!.connections.push(id(50)),
  (v:ReturnType<typeof applicationComposition>)=>v.applications.employees[0]!.connections.splice(0),
  (v:ReturnType<typeof applicationComposition>)=>v.applications.employees[0]!.defaults[0]!.connectionId=id(99),
  (v:ReturnType<typeof applicationComposition>)=>v.applications.employees[0]!.defaults[0]!.application='other.apps/logs',
  (v:ReturnType<typeof applicationComposition>)=>v.applications.employees[0]!.skillHttpMappings[0]!.application='other.apps/logs',
  (v:ReturnType<typeof applicationComposition>)=>v.applications.connections.push({...v.applications.connections[0]!,id:id(99)}),
  (v:ReturnType<typeof applicationComposition>)=>v.applications.connections.pop(),
  (v:ReturnType<typeof applicationComposition>)=>v.applications.employees[0]!.skillHttpMappings.push({...v.applications.employees[0]!.skillHttpMappings[0]!,id:id(99)}),
  (v:ReturnType<typeof applicationComposition>)=>{v.employees.push({...v.employees[0]!,roleId:id(99)});v.applications.employees.push({...v.applications.employees[0]!,roleId:id(99)})},
 ]){const value=applicationComposition();mutate(value);assert.throws(()=>readTeamConfigurationComposition(value))}
})
