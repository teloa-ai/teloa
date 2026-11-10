import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {brandString} from '@deepseek-ai/dsh-brand'
import type {SessionId} from '@deepseek-ai/dsh-session'
import {readApplicationConnection,encodeApplicationTargetReference} from '@teloa/contract'
import {applicationTargetSource} from '../src/client/application-target-source.ts'

const connection=readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'生产日志',environment:'生产',baseUrl:'https://logs.example.com',network:'public',state:'active',definition:{format:'teloa.application/v1',identity:{namespace:'example.apps',name:'logs'},version:'1.0.0',title:'日志应用',description:'查询日志',authentication:{kind:'none'},capabilities:{kind:'http',restrictedHttp:false,operations:[{id:'search',title:'查询',description:'读取日志',effect:'read',method:'GET',path:'/search',parameters:[]}]},companionSkills:[]}})
const session={sessionId:brandString<SessionId>('owner-session')},signal=new AbortController().signal,query={query:'',position:'inline' as const,drilled:false,signal}
function setup(){
 let current:string=session.sessionId,generation=1,now=0,drop=false,hold:Promise<void>=Promise.resolve(),mutate=(value:unknown)=>value
 const calls:{endpoint:string;input:any}[]=[],source=applicationTargetSource({currentSession:()=>current,generation:()=>generation,now:()=>now,call:async(endpoint,input)=>{calls.push({endpoint,input});await hold;if(endpoint.endsWith('/list'))return {sessionId:current,candidates:[connection]};if(drop){drop=false;throw Error('回包丢失')}return mutate(input)}})
 const pick=async()=>{const rows=await source.candidates(session,query),outcome=source.onPick({candidate:rows[0]!,session,position:'inline',via:'menu',action:'pick',span:{start:0,end:1,draftRev:1}});assert.ok(outcome&&typeof outcome==='object'&&'insert'in outcome);return outcome.insert}
 return {source,calls,pick,setCurrent:(value:string)=>{current=value},nextGeneration:()=>generation++,advance:()=>{now+=5001},drop:()=>{drop=true},hold:(value:Promise<void>)=>{hold=value},mutate:(fn:typeof mutate)=>{mutate=fn}}
}
test('原生应用候选按需读取并合并同轮搜索；选项只在提交序列化时持久化',async()=>{
 const f=setup();assert.equal(f.calls.length,0)
 const [first,second]=await Promise.all([f.source.candidates(session,query),f.source.candidates(session,{...query,query:'生产'})]);assert.equal(first.length,1);assert.equal(second.length,1);assert.equal(f.calls.length,1)
 const selected=await f.pick();assert.equal(selected.label,'日志应用 · 生产日志（生产）');assert.equal(f.calls.length,1)
 const ref=JSON.parse(selected.ref);f.drop();await assert.rejects(f.source.codec!.serialize(selected.ref,signal),/回包丢失/)
 assert.equal(await f.source.codec!.serialize(selected.ref,signal),encodeApplicationTargetReference(ref.requestId))
 assert.deepEqual(f.calls.slice(1).map(row=>row.input),[ref,ref],'重复序列化沿同一选择请求')
 f.advance();await f.source.candidates(session,query);assert.equal(f.calls.filter(row=>row.endpoint.endsWith('/list')).length,2)
})
test('两个原生引用各自保存选择，跨会话、换宿主和不匹配回执均不提交',async()=>{
 const f=setup(),first=await f.pick(),second=await f.pick();assert.notEqual(first.ref,second.ref)
 f.setCurrent('other');await assert.rejects(f.source.codec!.serialize(first.ref,signal),{code:'teloa/version-conflict'});assert.equal(f.calls.length,1)
 f.setCurrent(session.sessionId);f.mutate(value=>({...value as object,requestId:randomUUID()}));await assert.rejects(f.source.codec!.serialize(first.ref,signal),{code:'teloa/invalid-host-response'})
 f.mutate(value=>value);let release=()=>{};f.hold(new Promise<void>(resolve=>{release=resolve}));const pending=f.source.codec!.serialize(second.ref,signal);f.nextGeneration();release();await assert.rejects(pending,{code:'teloa/version-conflict'})
 const aborted=new AbortController();aborted.abort();await assert.rejects(f.source.codec!.serialize(first.ref,aborted.signal))
})
test('取消旧查询不取消共用读取；员工等不可选会话不出现本人候选',async()=>{
 const f=setup(),old=new AbortController();let release=()=>{};f.hold(new Promise<void>(resolve=>{release=resolve}))
 const cancelled=f.source.candidates(session,{...query,signal:old.signal});old.abort();f.advance();const fresh=f.source.candidates(session,query);release();await assert.rejects(cancelled);assert.equal((await fresh).length,1);assert.equal(f.calls.length,1)
 const source=applicationTargetSource({currentSession:()=>session.sessionId,generation:()=>1,call:async()=>{throw Object.assign(Error('员工会话'),{code:'teloa/forbidden'})}})
 assert.deepEqual(await source.candidates(session,query),[]);assert.deepEqual(await f.source.candidates(session,{...query,quoted:true}),[])
})
