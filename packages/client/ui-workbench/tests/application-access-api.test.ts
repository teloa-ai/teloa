import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createApplicationAccessApi} from '../src/client/application-access-api.ts'
import {httpScope} from '../../../contract/tests/fixtures/application-http-scope.ts'

test('本人授权草稿保留开始编辑的版本，后台刷新不会让旧范围覆盖新授权',async()=>{
 const connectionId=randomUUID(),grant={application:'example.apps/logs',connectionId,operation:'@http',parameterLimits:'{}',confirmation:'always' as const,httpScope:JSON.stringify(httpScope())}
 let version=1
 const requests:Record<string,unknown>[]=[],view=()=>({connections:[],credentials:[],bindings:[],defaults:[],ownerPermissions:[grant],ownerPermissionVersion:version,catalogs:[]})
 const api=createApplicationAccessApi(async(endpoint,input)=>{if(endpoint==='applications/list')return view();if(endpoint==='market-library/list')return {items:[],total:0,nextCursor:null};assert.equal(endpoint,'applications/permissions');const row=input as Record<string,unknown>;requests.push(row);if(row.expectedVersion!==version)throw Object.assign(Error('changed'),{rejected:true,code:'teloa/version-conflict'});return {version:++version,grants:[grant]}},{list:async()=>[]} as never,{} as never,randomUUID)
 await api.refresh();const editingVersion=api.getSnapshot().value!.ownerPermissionVersion
 version=2;await api.refresh(true)
 await assert.rejects(api.permissions({kind:'owner'},connectionId,[grant],undefined,editingVersion),{code:'teloa/version-conflict'})
 assert.equal(requests[0]!.expectedVersion,1);assert.equal(version,2);assert.equal(api.getSnapshot().pending,false);assert.deepEqual(requests[0]!.grants,[grant])
})
