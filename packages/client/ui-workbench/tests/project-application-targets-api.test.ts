import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createProjectApplicationTargetsApi} from '../src/client/project-application-targets-api.ts'
test('保存回包丢失后重开沿原请求核对；旧回执不作为当前配置，跨项目不能误读',async()=>{
 const projectId=randomUUID(),targets=[{application:'example/logs',connectionId:randomUUID()}],calls:any[]=[];let raw:string|null=null,drop=true
 const journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}},call=async(endpoint:string,input:any)=>{calls.push({endpoint,input});if(endpoint.endsWith('/get'))return {configuration:{projectId,version:2,targets:[]},candidates:[]};if(drop){drop=false;throw Error('response lost')}return {projectId,version:1,targets}}
 const first=createProjectApplicationTargetsApi(call,journal);await assert.rejects(first.change(projectId,0,targets));assert.ok(raw)
 const reopened=createProjectApplicationTargetsApi(call,journal);assert.deepEqual(reopened.pending(),first.pending());await assert.rejects(async()=>reopened.change(randomUUID(),0,[]))
 await reopened.retry();assert.deepEqual(calls[1],calls[0]);assert.equal(raw,null);assert.equal((await reopened.get(projectId)).configuration.version,2)
 await assert.rejects(reopened.get(randomUUID()),{code:'teloa/invalid-host-response'})
})
test('未核验的错误回包保留原请求，明确版本冲突后可以重新选择',async()=>{
 const projectId=randomUUID();let reject=false
 const api=createProjectApplicationTargetsApi(async()=>{if(reject)throw Object.assign(Error('stale'),{rejected:true,code:'teloa/version-conflict'});return {projectId:randomUUID(),version:1,targets:[]}})
 await assert.rejects(api.change(projectId,0,[]),{code:'teloa/invalid-host-response'});assert.ok(api.pending());reject=true
 await assert.rejects(api.retry(),{code:'teloa/version-conflict'});assert.equal(api.pending(),undefined)
})
test('恢复记录写入失败不发送；成功期间其他窗口的记录不会被清除',async()=>{
 let calls=0,raw:string|null=null,writable=false,interfere=false
 const journal={read:()=>raw,write:(value:string)=>{if(writable)raw=value},clear:()=>{raw=null}},projectId=randomUUID()
 const api=createProjectApplicationTargetsApi(async()=>{calls++;if(interfere)raw='another-window';return {projectId,version:1,targets:[]}},journal)
 await assert.rejects(api.change(projectId,0,[]));assert.equal(calls,0);assert.ok(api.pending())
 writable=true;interfere=true;await assert.rejects(api.retry());assert.equal(calls,1);assert.equal(raw,'another-window');assert.ok(api.pending())
})
