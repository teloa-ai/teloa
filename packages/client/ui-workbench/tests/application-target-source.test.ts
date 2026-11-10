import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {brandString} from '@deepseek-ai/dsh-brand'
import type {SessionId} from '@deepseek-ai/dsh-session'
import {readApplicationConnection,encodeApplicationTargetReference,encodeEmployeeMention} from '@teloa/contract'
import {applicationTargetSource} from '../src/client/application-target-source.ts'

const connection=readApplicationConnection({id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'生产日志',environment:'生产',baseUrl:'https://logs.example.com',network:'public',state:'active',definition:{format:'teloa.application/v1',identity:{namespace:'example.apps',name:'logs'},version:'1.0.0',title:'日志应用',description:'查询日志',authentication:{kind:'none'},capabilities:{kind:'http',restrictedHttp:false,operations:[{id:'search',title:'查询',description:'读取日志',effect:'read',method:'GET',path:'/search',parameters:[]}]},companionSkills:[]}})
const session={sessionId:brandString<SessionId>('owner-session')},signal=new AbortController().signal,query={query:'',position:'inline' as const,drilled:false,signal}
function setup(){
 let current:string=session.sessionId,generation=1,now=0,draft='',drop=false,hold:Promise<void>=Promise.resolve(),mutate=(value:unknown)=>value
 const calls:{endpoint:string;input:any}[]=[],source=applicationTargetSource({currentSession:()=>current,generation:()=>generation,draft:()=>draft,now:()=>now,call:async(endpoint,input)=>{calls.push({endpoint,input});await hold;if(endpoint.endsWith('/list'))return mutate({...input as object,candidates:[connection]});if(drop){drop=false;throw Error('回包丢失')}return mutate(input)}})
 const pick=async()=>{const rows=await source.candidates(session,query),outcome=source.onPick({candidate:rows[0]!,session,position:'inline',via:'menu',action:'pick',span:{start:0,end:1,draftRev:1}});assert.ok(outcome&&typeof outcome==='object'&&'insert'in outcome);return outcome.insert}
 return {source,calls,pick,setDraft:(value:string)=>{draft=value},setCurrent:(value:string)=>{current=value},nextGeneration:()=>generation++,advance:()=>{now+=5001},drop:()=>{drop=true},hold:(value:Promise<void>)=>{hold=value},mutate:(fn:typeof mutate)=>{mutate=fn}}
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
 const source=applicationTargetSource({currentSession:()=>session.sessionId,generation:()=>1,draft:()=>'',call:async()=>{throw Object.assign(Error('员工会话'),{code:'teloa/forbidden'})}})
 assert.deepEqual(await source.candidates(session,query),[]);assert.deepEqual(await f.source.candidates(session,{...query,quoted:true}),[])
})

test('原生草稿中的员工决定候选，换员工或版本使缓存与旧菜单选择失效',async()=>{
 const f=setup(),a={roleId:randomUUID(),roleVersion:1},b={roleId:randomUUID(),roleVersion:1}
 const owner=(await f.source.candidates(session,query))[0]!
 f.setDraft(encodeEmployeeMention(a)+' 查询 ')
 assert.throws(()=>f.source.onPick({candidate:owner,session,position:'inline',via:'menu',action:'pick',span:{start:0,end:1,draftRev:2}}),{code:'teloa/version-conflict'})
 const employee=(await f.source.candidates(session,query))[0]!;assert.equal(employee.description,'所选员工 · 生产');assert.deepEqual(f.calls.at(-1)!.input,{sessionId:session.sessionId,employee:a})
 f.setDraft(encodeEmployeeMention(a)+' 修改查询正文 ');await f.source.candidates(session,query);assert.equal(f.calls.length,2,'正文变化不重新查询相同员工')
 f.setDraft(encodeEmployeeMention(b));await f.pick();assert.deepEqual(f.calls.at(-1)!.input.employee,b)
 f.setDraft(encodeEmployeeMention({...b,roleVersion:2}));await f.pick();assert.equal(f.calls.at(-1)!.input.employee.roleVersion,2)
 f.setDraft('普通本人消息');await f.pick();assert.deepEqual(f.calls.at(-1)!.input,{sessionId:session.sessionId})
 const calls=f.calls.length;f.setDraft(encodeEmployeeMention(a)+' '+encodeEmployeeMention(b));await assert.rejects(f.source.candidates(session,query),{code:'teloa/conflict'});assert.equal(f.calls.length,calls)
})

test('员工候选的迟到响应不跨草稿使用，清空可见草稿不改变已提交引用内的员工',async()=>{
 const f=setup(),employee={roleId:randomUUID(),roleVersion:3};f.setDraft(encodeEmployeeMention(employee))
 let release=()=>{};f.hold(new Promise<void>(resolve=>{release=resolve}));const old=f.source.candidates(session,query);f.setDraft('本人消息');release()
 await assert.rejects(old,{code:'teloa/version-conflict'})
 f.setDraft(encodeEmployeeMention(employee));const selected=await f.pick();f.setDraft('')
 const request=JSON.parse(selected.ref);assert.deepEqual(request.employee,employee)
 assert.equal(await f.source.codec!.serialize(selected.ref,signal),encodeApplicationTargetReference(request.requestId));assert.deepEqual(f.calls.at(-1)!.input.employee,employee)
 f.mutate(value=>({...value as object,employee:undefined}));await assert.rejects(f.source.codec!.serialize(selected.ref,signal),{code:'teloa/invalid-host-response'})
 f.advance();f.setDraft(encodeEmployeeMention(employee));await assert.rejects(f.source.candidates(session,query),{code:'teloa/invalid-host-response'})
})
