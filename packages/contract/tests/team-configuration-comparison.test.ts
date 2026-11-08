import test from 'node:test'
import assert from 'node:assert/strict'
import {compareTeamConfiguration,readTeamConfigurationComparison} from '../src/team-configuration-comparison.ts'
import {readTeamConfigurationComposition,readTeamConfigurationRevision,teamConfigurationCoverage,type TeamConfigurationComposition} from '../src/team-configuration.ts'
const id=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
function snapshot():Extract<TeamConfigurationComposition,{format:'teloa.team-configuration/v7'}>{return {
 format:'teloa.team-configuration/v7',packages:[{loadId:id(1),contentId:id(2),contentHash:'a'.repeat(64),templateId:'research',templateVersion:'1.0.0',mappingHash:'b'.repeat(64),items:[{localId:'method',instanceId:id(3),kind:'skill',version:'1.0.0',required:true,skipped:false,carriedFrom:null}],relations:[],entrypoints:[id(3)]}],skills:[{loadId:id(1),itemInstanceId:id(3),installationId:id(4),revision:id(5),bundleHash:'c'.repeat(64)}],businessConfiguration:{version:1,hash:'d'.repeat(64)},employees:[{roleId:id(20),definition:{name:'分析员',kind:'employee',scopes:['SOC'],duty:'核对',dataScope:'资料',executionScope:'只读',skills:[],knowledge:[]}}],knowledge:{resources:[],packages:[],employees:[]},applications:{connections:[],employees:[]},packageInstances:[],plans:[],applicationAdoptions:[],
}}
const revision=(value:TeamConfigurationComposition)=>readTeamConfigurationRevision({ownerId:'owner',scope:'SOC',version:1,parentHash:null,snapshot:value,snapshotHash:'a'.repeat(64),change:{kind:'observed',requestId:null},hash:'b'.repeat(64),createdAt:'2026-11-08T00:00:00.000Z'})
const comparison=(current:TeamConfigurationComposition,target:TeamConfigurationComposition)=>({ownerId:'owner',scope:'SOC',target:revision(target),current,currentRevisionHash:'c'.repeat(64),matchesCurrentRevision:true,...compareTeamConfiguration(current,target),comparisonHash:'d'.repeat(64)})
test('配置比较按当前到历史给出新增、移出和替换，忽略采用回执与配置序号',()=>{
 const current=snapshot(),target=snapshot();target.skills[0]!.revision=id(6);target.businessConfiguration!.version=12
 assert.deepEqual(compareTeamConfiguration(current,target),{differences:[],unrecordedLayers:[]})
 target.skills[0]!.bundleHash='e'.repeat(64);target.employees[0]!.definition.duty='先核对';target.employees.push({...target.employees[0]!,roleId:id(21)});target.businessConfiguration=null
 const result=compareTeamConfiguration(readTeamConfigurationComposition(current),readTeamConfigurationComposition(target))
 assert.deepEqual(result.differences.map(item=>[item.layer,item.action]),[['business-configuration','remove'],['employee-definitions','replace'],['employee-definitions','add'],['skill-adoptions','replace']])
 assert.equal(result.differences.at(-1)?.label,'method');assert.deepEqual(readTeamConfigurationComparison(comparison(current,target)).differences,result.differences)
})
test('v1-v6未记录的层保留未知状态，不把旧快照当作删除员工、资料、连接和计划',()=>{
 const current=snapshot(),legacy={format:'teloa.team-configuration/v1' as const,packages:current.packages,skills:current.skills,businessConfiguration:current.businessConfiguration}
 for(const [a,b] of [[current,legacy],[legacy,current]] as const){const result=compareTeamConfiguration(a,b);assert.deepEqual(result.differences,[]);assert.deepEqual(result.unrecordedLayers,teamConfigurationCoverage.slice(3))}
 const {applicationAdoptions:_,...v6}=current;assert.deepEqual(compareTeamConfiguration(current,readTeamConfigurationComposition({...v6,format:'teloa.team-configuration/v6'})).unrecordedLayers,['application-adoptions'])
 const {plans:__,...v5}=v6;assert.deepEqual(compareTeamConfiguration(current,readTeamConfigurationComposition({...v5,format:'teloa.team-configuration/v5'})).unrecordedLayers,['automation-definitions','application-adoptions'])
})
test('比较结果重新推导全部差异，拒绝遗漏、夹带、错误方向以及跨业务身份',()=>{
 const current=snapshot(),target=snapshot();target.employees[0]!.definition.duty='先核对';const value=comparison(current,target)
 for(const patch of [{differences:[]},{differences:[...value.differences,...value.differences]},{differences:[{...value.differences[0],action:'remove'}]},{differences:[{...value.differences[0],after:null}]},{unrecordedLayers:['employee-definitions']},{ownerId:'another'},{scope:'AppSec'},{currentRevisionHash:null},{currentRevisionHash:'bad'},{comparisonHash:'bad'},{credentials:[]}])assert.throws(()=>readTeamConfigurationComparison({...value,...patch}))
 const other=snapshot();other.employees[0]!.definition.scopes=['AppSec'];assert.throws(()=>readTeamConfigurationComparison(comparison(other,target)))
})
test('共享实体在多个包采用中仍逐项比较，不被相同实体 ID 合并',()=>{
 const current=snapshot(),pack=current.packages[0]!,item={localId:'source',instanceId:id(30),kind:'data-source' as const,version:'1.0.0',required:false,skipped:false,carriedFrom:null};pack.items.push(item)
 const source={loadId:pack.loadId,itemInstanceId:item.instanceId,itemLocalId:item.localId,contentId:pack.contentId,contentHash:pack.contentHash,itemVersion:item.version},binding={sourceId:'alerts',scopes:['SOC'],definitionHash:'f'.repeat(64)}
 current.packageInstances.push({kind:'data-source',loadId:pack.loadId,itemInstanceId:item.instanceId,instanceId:id(31),source,binding})
 const other={...pack,loadId:id(40),items:[{...item,instanceId:id(41),carriedFrom:item.instanceId}],entrypoints:[]};current.packages.push(other)
 current.packageInstances.push({...current.packageInstances[0]!,loadId:other.loadId,itemInstanceId:id(41)})
 const target=structuredClone(current);target.packageInstances.splice(0,1)
 const changes=compareTeamConfiguration(readTeamConfigurationComposition(current),readTeamConfigurationComposition(target)).differences
 assert.equal(changes.length,1);assert.equal(changes[0]!.key,'package-instances:'+pack.loadId+':'+item.instanceId);assert.equal(changes[0]!.action,'remove')
})
test('知识副本重存相同正文不制造差异，原资料版本与副本正文改变仍可见',()=>{
 const current=snapshot(),employee=current.employees[0]!,spec={title:'指南',sourceId:'guide',sourceVersion:'e'.repeat(64),scopeIds:['SOC']};employee.definition.knowledge=[id(50)]
 current.knowledge={resources:[{resourceId:id(50),spec},{resourceId:id(51),spec:{...spec,sourceId:'knowledge_'+id(52),sourceVersion:'f'.repeat(64)}}],packages:[],employees:[{roleId:employee.roleId,originResourceId:id(50),baselineResourceId:id(50),resourceId:id(51),copy:{knowledgeId:id(52),version:2,bytes:100},removed:false}]}
 const target=structuredClone(current);target.knowledge.employees[0]!.copy!.version=3
 assert.deepEqual(compareTeamConfiguration(readTeamConfigurationComposition(current),readTeamConfigurationComposition(target)).differences,[])
 target.knowledge.resources[1]!.spec.sourceVersion='a'.repeat(64);const changes=compareTeamConfiguration(current,target).differences
 assert.equal(changes.length,1);assert.equal(changes[0]!.layer,'knowledge-adoptions');assert.equal(changes[0]!.action,'replace')
})
