import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createArtifactPublicationRuleApi} from '../src/client/artifact-publication-rule-api.ts'
const ruleId=randomUUID(),at='2026-11-09T00:00:00Z',definition={name:'发布规则',enabled:true,source:{projectId:randomUUID(),scope:'SOC'},target:{kind:'team' as const,scope:'SOC'}}
const stored={...definition,id:ruleId,ownerId:'self',version:1,createdAt:at,updatedAt:at}
function journal(){let raw:string|null=null;return {read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null},exclusive:async<T>(work:()=>T)=>work()}}
test('规则确认先持久化，丢回包后刷新沿原请求恢复，不修改目标或重复创建',async()=>{
 const storage=journal(),requests:unknown[]=[];let lost=true
 const call=async(endpoint:string,input:unknown)=>{assert.ok(storage.read());assert.equal(endpoint,'artifacts/publication/rules/save');requests.push(input);if(lost){lost=false;throw Error('回包丢失')}return stored}
 const first=createArtifactPublicationRuleApi(call,storage)
 await assert.rejects(first.save(ruleId,0,definition),/回包丢失/);assert.equal(first.pending()?.kind,'save')
 const restored=createArtifactPublicationRuleApi(call,storage)
 await assert.rejects(restored.save(ruleId,0,{...definition,name:'不能换请求'}),/原规则请求/)
 assert.deepEqual(await restored.recover(),stored);assert.deepEqual(requests[0],requests[1]);assert.equal(storage.read(),null)
})
test('规则恢复共享锁与写入失败均阻止发送，未确定回执保留原请求，明确拒绝才清除',async()=>{
 let calls=0
 await assert.rejects(createArtifactPublicationRuleApi(async()=>{calls++;return stored}).save(ruleId,0,definition));assert.equal(calls,0)
 const broken={...journal(),write:()=>{throw Error('存储不可用')}}
 await assert.rejects(createArtifactPublicationRuleApi(async()=>{calls++;return stored},broken).save(ruleId,0,definition));assert.equal(calls,0)
 const storage=journal(),wrong=createArtifactPublicationRuleApi(async()=>({...stored,id:randomUUID()}),storage)
 await assert.rejects(wrong.save(ruleId,0,definition),/回执/);assert.ok(storage.read())
 const denied=createArtifactPublicationRuleApi(async()=>{throw Object.assign(Error('原修订已变化'),{code:'teloa/version-conflict',rejected:true})},storage)
 await assert.rejects(denied.recover());assert.equal(storage.read(),null)
})
test('同一份本机恢复记录不能由第二个标签覆盖，损坏记录只可明确清理',async()=>{
 const storage=journal();let release!:(value:unknown)=>void,started!:()=>void;const waiting=new Promise<void>(resolve=>{started=resolve})
 const first=createArtifactPublicationRuleApi(async()=>{started();return new Promise(resolve=>{release=resolve})},storage),second=createArtifactPublicationRuleApi(async()=>{throw Error('不应发送')},storage)
 const sent=first.save(ruleId,0,definition);await waiting
 await assert.rejects(second.save(randomUUID(),0,definition),/原规则请求/);release(stored);await sent
 storage.write('broken');assert.ok(second.recoveryError());await assert.rejects(second.save(ruleId,0,definition));await second.clearCorrupt();assert.equal(storage.read(),null)
})
test('规则与执行记录按固定身份解析，分页不得夹带其他规则或伪造游标',async()=>{
 const job={id:randomUUID(),ruleId,ruleVersion:1,ruleName:definition.name,source:{artifactId:randomUUID(),version:1},state:'completed',attempts:1,publicationId:randomUUID(),error:null,createdAt:at,updatedAt:at}
 const api=createArtifactPublicationRuleApi(async endpoint=>endpoint.endsWith('/list')?[stored]:{items:[job],nextCursor:{id:job.id,createdAt:at}})
 assert.deepEqual(await api.list(),[stored]);assert.equal((await api.jobs({ruleId})).items[0]?.state,'completed')
 await assert.rejects(api.jobs({ruleId:randomUUID()}),/目录与请求/)
 await assert.rejects(createArtifactPublicationRuleApi(async()=>[stored,stored]).list(),/身份/)
 await assert.rejects(createArtifactPublicationRuleApi(async()=>({items:[job],nextCursor:{id:randomUUID(),createdAt:at}})).jobs(),/目录与请求/)
})
test('失败待办重试持久化原尝试次数，恢复不会用新版本或新的发布请求',async()=>{
 const storage=journal(),jobId=randomUUID(),requests:unknown[]=[],job={id:jobId,ruleId,ruleVersion:1,ruleName:definition.name,source:{artifactId:randomUUID(),version:1},state:'pending',attempts:2,publicationId:null,error:null,createdAt:at,updatedAt:at}
 let lost=true;const call=async(endpoint:string,input:unknown)=>{assert.equal(endpoint,'artifacts/publication/rules/retry');requests.push(input);if(lost){lost=false;throw Error('丢回包')}return job}
 await assert.rejects(createArtifactPublicationRuleApi(call,storage).retry(jobId,2));assert.deepEqual(await createArtifactPublicationRuleApi(call,storage).recover(),job);assert.deepEqual(requests[0],requests[1])
})
