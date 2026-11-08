import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {readFile} from 'node:fs/promises'
import {WorkError,type ManagedMcpUsage} from '@teloa/contract'
import type {ManagedMcpConnectionRecord} from '../src/managed-mcp-connections.ts'
import {mcpCredentialKey} from '../src/managed-mcp-credentials.ts'
import {customMcpAuthorizationFixture as fixture} from './fixtures/custom-mcp-authorization.ts'

const use=(scope:string):ManagedMcpUsage=>({serverName:'reuse_source',kind:'team',id:scope,scope,title:scope,state:'ready',revision:'1'})
const record=(f:Awaited<ReturnType<typeof fixture>>)=>f.managed.handler('mcp-connections/get',{id:f.saved.id}) as Promise<ManagedMcpConnectionRecord>

test('凭据写入期间使用方变化：保留真实新凭据与新身份，明确部分生效并停止连接',{timeout:30000},async t=>{
 const usages=[use('SOC')],f=await fixture(t,'bearer',{list:async()=>structuredClone(usages)}),before=await f.state(),entered=f.holdNextWrite()
 const pending=f.authorize(f.managed,{bearer:'synthetic-two'}),rejected=assert.rejects(pending,{code:'teloa/version-conflict',details:{effectApplied:true}})
 await entered;usages.push(use('AppSec'));f.releaseWrite();await rejected
 const current=await record(f)
 assert.equal(current.status,'saved');assert.equal(current.tools,undefined);assert.equal(f.managed.isConnected('reuse_source'),false)
 assert.notEqual((await f.state())._customAuthorization.generation,before._customAuthorization.generation)
 assert.deepEqual(await f.provider.readRecord(mcpCredentialKey('reuse_source')),{kind:'grant',payload:{bearer:'synthetic-two'}})
 assert.doesNotMatch(await readFile(f.statePath,'utf8'),/synthetic-one|synthetic-two/)
 assert.equal(f.ctx.tools.schemas().some(row=>row.name.startsWith('mcp__reuse_source__')),false)
 await f.managed.handler('mcp-connections/connect',{id:f.saved.id,expectedImpactDigest:current.impact!.digest})
 assert.equal(f.managed.isConnected('reuse_source'),true)
})

test('真实客户端已启动但最终保存前影响变化：释放工具且不留 connected 状态',{timeout:30000},async t=>{
 const usages=[use('SOC')];let armed=false,f:Awaited<ReturnType<typeof fixture>>
 f=await fixture(t,'none',{list:async()=>{if(armed&&f.managed.isConnected('reuse_source')){armed=false;usages.push(use('AppSec'))}return structuredClone(usages)}})
 await f.managed.handler('mcp-connections/disconnect',{id:f.saved.id,expectedImpactDigest:(await record(f)).impact!.digest})
 const reviewed=await record(f);armed=true
 await assert.rejects(f.managed.handler('mcp-connections/connect',{id:f.saved.id,expectedImpactDigest:reviewed.impact!.digest}),{code:'teloa/version-conflict'})
 assert.equal(f.managed.isConnected('reuse_source'),false);assert.equal((await record(f)).status,'saved')
 assert.equal(f.ctx.tools.schemas().some(row=>row.name.startsWith('mcp__reuse_source__')),false)
})

test('修改定义释放旧客户端后影响变化：保留旧定义并如实标记断开',{timeout:30000},async t=>{
 const usages=[use('SOC')];let armed=false,f:Awaited<ReturnType<typeof fixture>>
 f=await fixture(t,'none',{list:async()=>{if(armed&&!f.managed.isConnected('reuse_source')){armed=false;usages.push(use('AppSec'))}return structuredClone(usages)}})
 const reviewed=await record(f);armed=true
 await assert.rejects(f.managed.handler('mcp-connections/update-custom',{id:f.saved.id,requestId:randomUUID(),definition:{...f.definition,title:'过期修改'},expectedDefinitionHash:f.preview.definitionHash,expectedImpactDigest:reviewed.impact!.digest}),{code:'teloa/version-conflict',details:{effectApplied:true}})
 assert.equal((await record(f)).status,'saved');assert.equal((await record(f)).custom!.title,'原只读来源')
 assert.equal(f.managed.isConnected('reuse_source'),false);assert.equal(f.ctx.tools.schemas().some(row=>row.name.startsWith('mcp__reuse_source__')),false)
})

test('保存已落盘后业务上下文变化：不回传迟到内容，明确告知部分生效以便读取现状',{timeout:30000},async t=>{
 const f=await fixture(t,'none',{list:async names=>names.includes('reuse_source')?[use('SOC')]:[]}),definition={...f.definition,serverName:'late_saved'}
 const preview=await f.managed.handler('mcp-connections/preview-custom',{definition}) as {definitionHash:string}
 const management={scope:'SOC',assertCurrent:async()=>{if((await readFile(f.statePath,'utf8')).includes('late_saved'))throw new WorkError('teloa/forbidden','业务上下文已变化。')}}
 await assert.rejects(f.managed.handler('mcp-connections/save-custom',{requestId:randomUUID(),definition,expectedDefinitionHash:preview.definitionHash},undefined,management),{code:'teloa/forbidden',details:{effectApplied:true}})
 const actual=JSON.parse(await readFile(f.statePath,'utf8')).connections.find((row:{serverName:string})=>row.serverName==='late_saved')
 assert.ok(actual);assert.equal(actual.status,'saved');assert.equal(f.managed.isConnected('late_saved'),false)
})

test('读取影响期间另一次修改已提交：定义、记录和摘要仍来自同一个文件快照',{timeout:30000},async t=>{
 let held=false,entered:()=>void=()=>{},release:()=>void=()=>{}
 const f=await fixture(t,'none',{list:async()=>{if(held){held=false;entered();await new Promise<void>(done=>{release=done})}return [use('SOC')]}}),before=await record(f)
 const waiting=new Promise<void>(done=>{entered=done});held=true
 const pending=f.managed.handler('mcp-connections/get-custom',{id:f.saved.id}) as Promise<{definition:{title:string};connection:ManagedMcpConnectionRecord}>
 await waiting
 await f.managed.handler('mcp-connections/update-custom',{id:f.saved.id,requestId:randomUUID(),definition:{...f.definition,title:'并发修改'},expectedDefinitionHash:f.preview.definitionHash,expectedImpactDigest:before.impact!.digest})
 release();const read=await pending
 assert.equal(read.definition.title,'原只读来源');assert.equal(read.connection.custom!.title,read.definition.title);assert.equal(read.connection.impact!.digest,before.impact!.digest)
 const current=await record(f);assert.equal(current.custom!.title,'并发修改');assert.notEqual(current.impact!.digest,read.connection.impact!.digest)
})
