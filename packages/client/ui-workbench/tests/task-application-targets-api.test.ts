import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createTaskApplicationTargetsApi} from '../src/client/task-application-targets-api.ts'

test('任务目标断线恢复固定原任务版本和原请求；回执不覆盖后来配置或任务版本',async()=>{
 const taskId=randomUUID(),targets=[{application:'example/logs',connectionId:randomUUID()}],calls:{endpoint:string;input:unknown}[]=[];let raw:string|null=null,drop=true
 const journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}},call=async(endpoint:string,input:unknown)=>{calls.push({endpoint,input});if(endpoint.endsWith('/get'))return {configuration:{taskId,version:2,targets:[]},taskVersion:5,candidates:[]};if(drop){drop=false;throw Error('response lost')}return {taskId,version:1,targets}}
 const first=createTaskApplicationTargetsApi(call,journal);await assert.rejects(first.change(taskId,3,0,targets));assert.ok(raw)
 const reopened=createTaskApplicationTargetsApi(call,journal);assert.equal(reopened.pending()!.expectedTaskVersion,3);assert.deepEqual(reopened.pending(),first.pending())
 await assert.rejects(async()=>reopened.change(taskId,5,2,[]),{code:'teloa/conflict'});await reopened.retry();assert.deepEqual(calls[1],calls[0]);assert.equal(raw,null)
 const current=await reopened.get(taskId);assert.equal(current.taskVersion,5);assert.equal(current.configuration.version,2);assert.deepEqual(current.configuration.targets,[])
 await assert.rejects(reopened.get(randomUUID()),{code:'teloa/invalid-host-response'})
})
test('错误任务回执保留待核对记录，明确任务版本冲突才允许重新选择',async()=>{
 const taskId=randomUUID();let reject=false
 const api=createTaskApplicationTargetsApi(async()=>{if(reject)throw Object.assign(Error('task changed'),{rejected:true,code:'teloa/version-conflict'});return {taskId:randomUUID(),version:1,targets:[]}})
 await assert.rejects(api.change(taskId,1,0,[]),{code:'teloa/invalid-host-response'});assert.ok(api.pending());reject=true
 await assert.rejects(api.retry(),{code:'teloa/version-conflict'});assert.equal(api.pending(),undefined)
})
test('任务目标记录未落盘不发送；另一窗口的待核对请求不被迟到回执清除',async()=>{
 let calls=0,raw:string|null=null,writable=false,interfere=false
 const journal={read:()=>raw,write:(value:string)=>{if(writable)raw=value},clear:()=>{raw=null}},taskId=randomUUID()
 const api=createTaskApplicationTargetsApi(async()=>{calls++;if(interfere)raw='another-window';return {taskId,version:1,targets:[]}},journal)
 await assert.rejects(api.change(taskId,1,0,[]));assert.equal(calls,0);assert.ok(api.pending())
 writable=true;interfere=true;await assert.rejects(api.retry());assert.equal(calls,1);assert.equal(raw,'another-window');assert.ok(api.pending())
})
