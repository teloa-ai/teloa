import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {WorkError,industryUpdateCanonical,teamConfigurationSummary,compareTeamConfiguration,type TeamConfigurationRevision} from '@teloa/contract'
import {createTeamConfigurationHandler} from '../src/team-configuration.ts'
import {createTeamConfigurationApi} from '../../client/ui-workbench/src/client/team-configuration-api.ts'
const digest=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
function revision(ownerId='owner',scope='SOC'):TeamConfigurationRevision{
 const snapshot={format:'teloa.team-configuration/v1' as const,packages:[],skills:[],businessConfiguration:null}
 const body={ownerId,scope,version:1,parentHash:null,snapshot,snapshotHash:digest(snapshot),change:{kind:'package-unload' as const,requestId:randomUUID()},createdAt:'2026-11-08T00:00:00.000Z'}
 return {...body,hash:digest(body)}
}
function fixture(){const saved=revision(),calls:{method:string;actor:unknown;input:unknown}[]=[],service={
 compare:async(actor:unknown,input:unknown)=>{calls.push({method:'compare',actor,input});return comparison(saved)},
 current:async(actor:unknown,input:unknown)=>{calls.push({method:'current',actor,input});return {revision:saved,matchesCurrent:true}},
 get:async(actor:unknown,input:unknown)=>{calls.push({method:'get',actor,input});return saved},
 history:async(actor:unknown,input:unknown)=>{calls.push({method:'history',actor,input});return {items:[teamConfigurationSummary(saved)],nextBefore:null}},
 };return {saved,calls,service}}
function comparison(target=revision()){
 const body={ownerId:target.ownerId,scope:target.scope,target,current:target.snapshot,currentRevisionHash:target.hash,matchesCurrentRevision:true,...compareTeamConfiguration(target.snapshot,target.snapshot)}
 return {...body,comparisonHash:digest(body)}
}
test('组合历史只读入口固定本人并查询实际业务目录，不接受页面提交身份或恢复命令',async()=>{
 const f=fixture();let directory=0
 const handler=createTeamConfigurationHandler('owner',async()=>{directory++;return ['SOC']},async()=>f.service)
 const client=createTeamConfigurationApi(handler,'owner')
 assert.deepEqual(await client.current('SOC'),{revision:f.saved,matchesCurrent:true});assert.deepEqual(await client.get('SOC',1),f.saved);assert.equal((await client.history('SOC')).items[0]?.version,1)
 assert.equal(directory,3);assert.ok(f.calls.every(call=>JSON.stringify(call.actor)===JSON.stringify({ownerId:'owner',scopeIds:['SOC']})))
 await assert.rejects(handler('team-configuration/current',{scope:'SOC',ownerId:'another'}),{code:'teloa/invalid-input'})
 await assert.rejects(handler('team-configuration/get',{scope:'AppSec',version:1}),{code:'teloa/forbidden'})
 await assert.rejects(handler('team-configuration/restore',{scope:'SOC',version:1}),{code:'teloa/not-found'})
 assert.equal(f.calls.length,3)
})
test('比较接口和客户端核对当前组合、历史摘要及实际差异，不能伪造身份或夹带执行指令',async()=>{
 const f=fixture(),handler=createTeamConfigurationHandler('owner',async()=>['SOC'],async()=>f.service),api=createTeamConfigurationApi(handler,'owner')
 assert.deepEqual(await api.compare('SOC',1),comparison(f.saved));assert.equal(f.calls[0]?.method,'compare')
 await assert.rejects(handler('team-configuration/compare',{scope:'SOC',version:1,restore:true}),{code:'teloa/invalid-input'})
 await assert.rejects(handler('team-configuration/compare',{scope:'AppSec',version:1}),{code:'teloa/forbidden'})
 for(const wrong of [comparison(revision('another')),comparison(revision('owner','AppSec')),{...comparison(f.saved),currentRevisionHash:'0'.repeat(64)},{...comparison(f.saved),differences:[{layer:'employee-definitions',action:'remove'}]},{...comparison(f.saved),unrecordedLayers:[]}]){
  await assert.rejects(createTeamConfigurationApi(async()=>wrong,'owner').compare('SOC',1),{code:'teloa/invalid-host-response'})
  await assert.rejects(createTeamConfigurationHandler('owner',async()=>['SOC'],async()=>({...f.service,compare:async()=>wrong as never}))('team-configuration/compare',{scope:'SOC',version:1}),{code:'teloa/invalid-host-response'})
 }
 let called=0;await assert.rejects(createTeamConfigurationApi(async()=>{called++;return null},'owner').compare('SOC',0),{code:'teloa/invalid-input'});assert.equal(called,0)
})
test('宿主拒绝跨本人、跨业务、错误版本及摘要损坏，客户端再次核对固定读取结果',async()=>{
 const f=fixture()
 for(const wrong of [revision('another'),revision('owner','AppSec'),{...f.saved,snapshotHash:'0'.repeat(64)},{...f.saved,version:2}]){
  const handler=createTeamConfigurationHandler('owner',async()=>['SOC'],async()=>({...f.service,get:async()=>wrong}))
  await assert.rejects(handler('team-configuration/get',{scope:'SOC',version:1}),{code:'teloa/invalid-host-response'})
  await assert.rejects(createTeamConfigurationApi(async()=>wrong,'owner').get('SOC',1),{code:'teloa/invalid-host-response'})
 }
 for(const value of [{revision:null,matchesCurrent:true},{revision:f.saved,matchesCurrent:'true'},{revision:f.saved,matchesCurrent:true,credentials:'must-not-return'}])await assert.rejects(createTeamConfigurationApi(async()=>value,'owner').current('SOC'),{code:'teloa/invalid-host-response'})
})
test('历史分页不能混入其它范围、越过游标或遗漏版本，输入错误和存储失败保持原错误',async()=>{
 const f=fixture(),summary=teamConfigurationSummary(f.saved)
 for(const response of [{items:[{...summary,scope:'AppSec'}],nextBefore:null},{items:[summary,summary],nextBefore:null},{items:[summary],nextBefore:1},{items:[{...summary,coverage:[]}],nextBefore:null}]){
  const handler=createTeamConfigurationHandler('owner',async()=>['SOC'],async()=>({...f.service,history:async()=>response as never}))
  await assert.rejects(handler('team-configuration/history',{scope:'SOC'}),{code:'teloa/invalid-host-response'})
  await assert.rejects(createTeamConfigurationApi(async()=>response,'owner').history('SOC'),{code:'teloa/invalid-host-response'})
 }
 const handler=createTeamConfigurationHandler('owner',async()=>['SOC'],async()=>({...f.service,history:async()=>{throw new WorkError('teloa/invalid-input','invalid page')}}))
 await assert.rejects(handler('team-configuration/history',{scope:'SOC',limit:0}),{code:'teloa/invalid-input'})
 let called=0;const api=createTeamConfigurationApi(async()=>{called++;throw new WorkError('teloa/storage-unavailable','offline')},'owner')
 await assert.rejects(api.history('SOC',{limit:0}),{code:'teloa/invalid-input'});await assert.rejects(api.get('SOC',0),{code:'teloa/invalid-input'});assert.equal(called,0)
 await assert.rejects(api.current('SOC'),{code:'teloa/storage-unavailable'})
 await assert.rejects(createTeamConfigurationApi(async()=>({items:[summary],nextBefore:null}),'owner').history('SOC',{before:1}),{code:'teloa/invalid-host-response'})
})
