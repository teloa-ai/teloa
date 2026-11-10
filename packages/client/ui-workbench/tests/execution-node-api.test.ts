import test from 'node:test'
import assert from 'node:assert/strict'
import {createExecutionNodeApi} from '../src/client/execution-node-api.ts'
import {createSkillProgramPermissionApi} from '../src/client/skill-program-permission-api.ts'
import {createApplicationAccessApi} from '../src/client/application-access-api.ts'
import type {createRoleApi} from '../src/client/role-api.ts'
import type {RoleToolGrantApi} from '../src/client/role-tool-grant-api.ts'

const deferred=()=>{let resolve!:(value:unknown)=>void;const promise=new Promise<unknown>(done=>{resolve=done});return {promise,resolve}}

test('Skill 与本地 MCP 共用状态及并发检查，只过期或明确刷新才读取节点',async()=>{
 let time=100,reads=0;const pending:Array<ReturnType<typeof deferred>>=[]
 const call=async(endpoint:string,input:unknown)=>{assert.equal(endpoint,'applications/executor');assert.deepEqual(input,{});reads++;const value=deferred();pending.push(value);return value.promise}
 const node=createExecutionNodeApi(call,()=>time),skill=createSkillProgramPermissionApi(call,'owner',undefined,node),apps=createApplicationAccessApi(call,{} as ReturnType<typeof createRoleApi>,{} as RoleToolGrantApi,undefined,undefined,node)
 let notices=0;const stop=apps.subscribe(()=>notices++)
 const a=skill.executionNode.refresh(),b=apps.executorStatus(true)
 assert.equal(a,b);assert.equal(reads,1);assert.equal(apps.getSnapshot().executorLoading,true)
 pending[0]!.resolve({state:'ready'});await a;assert.equal(apps.getSnapshot().executor?.state,'ready');assert.equal(notices,2)
 const snapshot=apps.getSnapshot();assert.equal(apps.getSnapshot(),snapshot)
 time+=29999;await apps.executorStatus();assert.equal(reads,1)
 time++;const expired=node.refresh();assert.equal(reads,2);pending[1]!.resolve({state:'unavailable'});await expired
 stop();const forced=apps.executorStatus(true);pending[2]!.resolve({state:'unconfigured'});await forced;assert.equal(reads,3);assert.equal(notices,4)
})

test('断线或换连接清空旧就绪状态，迟到回包不能覆盖当前节点',async()=>{
 const calls:Array<ReturnType<typeof deferred>>=[]
 const node=createExecutionNodeApi(async()=>{const value=deferred();calls.push(value);return value.promise})
 const old=node.refresh();node.invalidate();const rejected=assert.rejects(old,{code:'teloa/host-unavailable'})
 assert.equal(node.getSnapshot().executor,undefined);const current=node.refresh();assert.equal(calls.length,2)
 calls[1]!.resolve({state:'unconfigured'});await current;const snapshot=node.getSnapshot()
 calls[0]!.resolve({state:'ready'});await rejected;assert.equal(node.getSnapshot(),snapshot)
 node.invalidate();assert.equal(node.getSnapshot().executor,undefined)
})

test('读取失败或非公开回包清除就绪，错误不被缓存；状态检查不暴露内部字段',async()=>{
 let value:unknown={state:'ready'},fail=false,reads=0
 const node=createExecutionNodeApi(async()=>{reads++;if(fail)throw Error('test unavailable');return value})
 await node.refresh();fail=true;await assert.rejects(node.refresh(true));assert.equal(node.getSnapshot().executor,undefined);assert.equal(node.getSnapshot().executorLoading,false)
 fail=false;value={state:'ready',token:'synthetic-internal-value'};await assert.rejects(node.refresh());assert.equal(node.getSnapshot().executor,undefined);assert.equal(JSON.stringify(node.getSnapshot()).includes('synthetic-internal-value'),false)
 value={state:'ready'};await node.refresh();assert.equal(reads,4)
})

test('挂钟倒退不会无限复用就绪结果，检查不触发任何配置命令',async()=>{
 let time=100,reads=0;const node=createExecutionNodeApi(async(endpoint,input)=>{assert.equal(endpoint,'applications/executor');assert.deepEqual(input,{});reads++;return {state:'ready'}},()=>time)
 await node.refresh();time=99;await node.refresh();assert.equal(reads,2)
})
