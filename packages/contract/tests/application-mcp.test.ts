import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {applicationJson,readApplicationMcpCatalog,readApplicationMcpToolDefinition} from '../src/application-mcp.ts'
import {readApplicationCall,readApplicationOperationGrant,applicationCallAllowed,applicationGrantRule} from '../src/application-access.ts'
import {readTaskToolArgumentRules,readTaskToolArgumentCandidates,taskToolArgumentsAllowed} from '../src/task-tool-arguments.ts'

test('MCP 调用保留嵌套 JSON，参数授权精确比较，不把对象或类型转换当成许可',()=>{
 const grant={application:'example/apps',connectionId:randomUUID(),operation:'search',confirmation:'always',parameterLimits:'{"tenant":["security"]}',toolHash:'a'.repeat(64),toolRevision:2},rules=applicationGrantRule([readApplicationOperationGrant(grant)])
 const call={application:'example/apps',operation:'search',parameters:JSON.stringify({tenant:'security',filter:{ids:['one',2],enabled:true}})}
 assert.deepEqual(readApplicationCall(call).parameters,{tenant:'security',filter:{ids:['one',2],enabled:true}})
 assert.equal(applicationCallAllowed([rules],call),true)
 for(const tenant of [null,{value:'security'},['security'],1])assert.equal(applicationCallAllowed([rules],{...call,parameters:JSON.stringify({tenant})}),false)
 for(const patch of [{toolRevision:undefined},{toolHash:undefined},{toolRevision:0},{toolHash:'not-a-hash'},{toolRevision:1.5}])assert.throws(()=>readApplicationOperationGrant({...grant,...patch}),{code:'teloa/invalid-input'})
})

test('MCP JSON 拒绝原型字段、非有限值、深度节点及 UTF-8 字节超限',()=>{
 let deep:unknown=null;for(let i=0;i<26;i++)deep={value:deep}
 for(const value of [JSON.parse('{"nested":{"__proto__":{}}}'),{value:NaN},{value:undefined},deep,Array(10001).fill(0),{value:'汉'.repeat(22000)}])assert.throws(()=>applicationJson(value),{code:'teloa/invalid-input'})
 assert.doesNotThrow(()=>applicationJson({value:'汉'.repeat(10000),rows:[null,false,1]}))
})

test('MCP 目录未知、空、刷新和失败保留独立事实，拒绝不完整身份及重复工具',()=>{
 const definition=readApplicationMcpToolDefinition({name:'search_logs',inputSchema:{type:'object'},annotations:{readOnlyHint:true},ignored:'transport-only'}),tool={...definition,hash:'b'.repeat(64),revision:1,available:true}
 assert.equal('ignored' in definition,false)
 const catalog={connectionId:randomUUID(),connectionVersion:1,bindingId:randomUUID(),bindingVersion:1,credentialId:null,materialRevision:null,authorizationVersion:null,version:1,state:'ready',protocolVersion:'2025-11-25',checkedAt:'2026-11-08T00:00:00Z',tools:[]}
 assert.deepEqual(readApplicationMcpCatalog(catalog).tools,[])
 for(const state of ['refreshing','error'])assert.equal(readApplicationMcpCatalog({...catalog,state,tools:[tool]}).state,state)
 for(const patch of [{state:'unknown'},{credentialId:randomUUID()},{tools:[tool,tool]},{tools:[{...tool,revision:0}]},{protocolVersion:'latest'},{extra:'not-data'}])assert.throws(()=>readApplicationMcpCatalog({...catalog,...patch}),{code:'teloa/invalid-input'})
})

test('应用候选目录可大于单次授权范围，但不能直接成为运行许可',()=>{
 const connectionId=randomUUID(),grants=Array.from({length:130},(_,i)=>({application:'example/apps',connectionId,operation:'tool_'+i,confirmation:'always' as const,parameterLimits:'{}',toolHash:'a'.repeat(64),toolRevision:1})),rules=[applicationGrantRule(grants)]
 assert.equal(readTaskToolArgumentCandidates(rules)[0]!.allowed.length,130);assert.throws(()=>readTaskToolArgumentRules(rules))
 assert.equal(taskToolArgumentsAllowed(rules,'teloa_application_call',{application:'example/apps',operation:'tool_129',parameters:'{}'}),false)
 assert.equal(readTaskToolArgumentRules([applicationGrantRule([grants[129]!])])[0]!.allowed.length,1)
})
