import test from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {createApplicationAccessApi} from '../src/client/application-access-api.ts'
import {httpScope} from '../../../contract/tests/fixtures/application-http-scope.ts'
import {applicationPackage} from '../../../backend/tests/fixtures/application-package.ts'
import {applicationProgramDigest,type ApplicationProgramPermission} from '@teloa/contract'

test('运行节点检查合并并发读取并缓存，失败不保留旧就绪状态，不重读应用或市场',async()=>{
 let reads=0,release:(value:unknown)=>void=()=>{}
 const api=createApplicationAccessApi(async(endpoint,input)=>{assert.equal(endpoint,'applications/executor');assert.deepEqual(input,{});reads++;return new Promise(resolve=>{release=resolve})},{} as never,{} as never)
 const first=api.executorStatus(),second=api.executorStatus(true);assert.equal(reads,1);assert.equal(api.getSnapshot().executorLoading,true)
 release({state:'ready'});await Promise.all([first,second]);await api.executorStatus();assert.equal(reads,1)
 const failed=api.executorStatus(true);release({state:'ready',token:'must-not-reach-view'});await assert.rejects(failed);assert.equal(api.getSnapshot().executor,undefined);assert.equal(api.getSnapshot().executorLoading,false)
 const retry=api.executorStatus();release({state:'unavailable'});assert.deepEqual(await retry,{state:'unavailable'});assert.equal(reads,3)
})

test('允许程序的回包丢失不开始发现；核对后须明确再发现，撤销后普通刷新不重新授予许可',async()=>{
 const connection={id:randomUUID(),version:1,libraryEntryId:randomUUID(),name:'local',environment:'test',baseUrl:'https://example.test',network:'public' as const,state:'active' as const,definition:applicationPackage({stdio:true,skill:false}).definition},digest=applicationProgramDigest(connection)!
 let permission:ApplicationProgramPermission|undefined,drop=true,ready=false,roleReads=0,libraryReads=0;const requests:{endpoint:string;input:any}[]=[]
 const api=createApplicationAccessApi(async(endpoint,input)=>{
  if(endpoint==='applications/list')return {connections:[connection],credentials:[],bindings:[],defaults:[],ownerPermissions:[],ownerPermissionVersion:0,catalogs:[],programPermissions:permission?[permission]:[]}
  if(endpoint==='market-library/list'){libraryReads++;return {items:[],total:0,nextCursor:null}}
  if(endpoint==='applications/executor')return {state:ready?'ready':'unconfigured'}
  requests.push({endpoint,input});const row=input as any
  if(endpoint==='applications/program-permission'){permission??={connectionId:connection.id,digest,version:1,state:'granted'};if(drop){drop=false;throw Error('response lost')}return permission}
  assert.equal(endpoint,'applications/discover');throw Object.assign(Error('discovery failed'),{code:'teloa/dependency-unavailable',rejected:true})
 },{list:async()=>{roleReads++;return []}} as never,{} as never,randomUUID)
 await api.refresh();await assert.rejects(api.discover({kind:'owner'},connection.id,true),{code:'teloa/dependency-unavailable'});assert.equal(requests.length,0)
 ready=true;await assert.rejects(api.discover({kind:'owner'},connection.id,true),/response lost/);assert.equal(api.getSnapshot().pending,true);assert.deepEqual(requests.map(r=>r.endpoint),['applications/program-permission'])
 await api.retry();assert.deepEqual(requests[0],requests[1]);assert.equal(api.getSnapshot().pending,false)
 await assert.rejects(api.discover({kind:'owner'},connection.id),/discovery failed/);assert.equal(requests.filter(r=>r.endpoint==='applications/program-permission').length,2);assert.equal(api.getSnapshot().value!.programPermissions![0]!.state,'granted')
 permission={...permission!,state:'revoked',version:2};await api.refresh(true,true)
 await assert.rejects(api.discover({kind:'owner'},connection.id),{code:'teloa/dependency-unavailable'});assert.equal(requests.length,3);assert.equal(roleReads,1);assert.equal(libraryReads,1)
})

test('程序运行许可回执必须对应原连接、摘要、动作和版本，不匹配时保留请求供核对',async()=>{
 const connectionId=randomUUID(),digest='b'.repeat(64),input={connectionId,digest,expectedVersion:0,action:'grant'},valid={connectionId,digest,version:1,state:'granted'},requests:unknown[]=[]
 for(const mismatch of [{connectionId:randomUUID()},{digest:'a'.repeat(64)},{state:'revoked'},{version:2},{material:{token:'no-key-in-receipt'}}]){
  let response:unknown={...valid,...mismatch}
  const api=createApplicationAccessApi(async(endpoint,input)=>{if(endpoint==='applications/list')return {connections:[],credentials:[],bindings:[],defaults:[],ownerPermissions:[],ownerPermissionVersion:0,catalogs:[],programPermissions:[valid]};if(endpoint==='market-library/list')return {items:[],total:0,nextCursor:null};requests.push(input);return response},{list:async()=>[]} as never,{} as never,randomUUID)
  await api.refresh();await assert.rejects(api.change('applications/program-permission',input));assert.equal(api.getSnapshot().pending,true)
  response=valid;await api.retry();assert.equal(api.getSnapshot().pending,false);assert.deepEqual(requests.at(-2),requests.at(-1))
 }
})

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

test('应用选用保存原请求跨页面恢复，旧成功结果不覆盖后来的选择，只重读应用配置',async()=>{
 const owner='owner',roleId=randomUUID(),connectionId=randomUUID(),nextId=randomUUID(),requests:Record<string,any>[]=[],saved=new Map<string,unknown>();let raw:string|null=null,drop=true,roleReads=0,libraryReads=0,selection={roleId,version:0,connectionIds:[connectionId]}
 const journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}},call=async(endpoint:string,input:unknown)=>{
  if(endpoint==='applications/list')return {connections:[],credentials:[],bindings:[],defaults:[],ownerPermissions:[],ownerPermissionVersion:0,catalogs:[],selections:selection.version?[selection]:[]}
  if(endpoint==='market-library/list'){libraryReads++;return {items:[],total:0,nextCursor:null}}
  assert.equal(endpoint,'applications/selections');const request=input as Record<string,any>;requests.push(request);if(!saved.has(request.requestId)){selection={roleId,version:1,connectionIds:request.changes[0].connectionIds};saved.set(request.requestId,[selection])}if(drop){drop=false;throw Error('response lost')}return saved.get(request.requestId)
 }
 const create=()=>createApplicationAccessApi(call,{list:async()=>{roleReads++;return []}} as never,{} as never,randomUUID,{owner,journal}),first=create();await first.refresh();await assert.rejects(first.change('applications/selections',{changes:[{roleId,expectedVersion:0,connectionIds:[]}]}),/response lost/);assert.ok(raw)
 selection={roleId,version:2,connectionIds:[nextId]};const reopened=create();assert.equal(reopened.getSnapshot().pending,true);await reopened.refresh();const before={roleReads,libraryReads};await reopened.retry();assert.equal(raw,null);assert.equal(reopened.getSnapshot().pending,false);assert.deepEqual(requests[0],requests[1]);assert.deepEqual(reopened.getSnapshot().value!.selections,[selection]);assert.deepEqual({roleReads,libraryReads},before)
})
test('选用日志拒绝跨本人、损坏和密钥字段，未持久保存或回包不符时不能丢掉原请求',async()=>{
 const roleId=randomUUID(),input={changes:[{roleId,expectedVersion:0,connectionIds:[]}]};let raw:string|null=null,calls=0
 const journal={read:()=>raw,write:(value:string)=>{raw=value},clear:()=>{raw=null}},create=(call:()=>Promise<unknown>,owner='owner')=>createApplicationAccessApi(async()=>{calls++;return call()},{list:async()=>[]} as never,{} as never,randomUUID,{owner,journal})
 const api=create(async()=>[{roleId,version:2,connectionIds:[]}]);await assert.rejects(api.change('applications/selections',{...input,material:{token:'must-not-persist'}}));assert.equal(calls,0);assert.equal(raw,null)
 await assert.rejects(api.change('applications/selections',input),/原请求不一致/);assert.equal(calls,1);assert.ok(raw);assert.equal(api.getSnapshot().pending,true)
 const other=create(async()=>[], 'other');assert.equal(other.getSnapshot().pending,true);await assert.rejects(other.retry());assert.equal(calls,1)
 raw='broken';const broken=create(async()=>[]);await assert.rejects(broken.change('applications/selections',input));assert.equal(calls,1);broken.discard();assert.equal(raw,null)
 const unwritable=createApplicationAccessApi(async()=>{calls++;return []},{list:async()=>[]} as never,{} as never,randomUUID,{owner:'owner',journal:{read:()=>null,write:()=>{},clear:()=>{}}});await assert.rejects(unwritable.change('applications/selections',input));assert.equal(calls,1)
})

test('选用提交期间较早的刷新迟到不能覆盖已确认结果，也不能阻止后续读取',async()=>{
 const roleId=randomUUID(),connectionId=randomUUID();let version=0,reads=0,release:(value:unknown)=>void=()=>{};const view=()=>({connections:[],credentials:[],bindings:[],defaults:[],ownerPermissions:[],ownerPermissionVersion:0,catalogs:[],selections:version?[{roleId,version,connectionIds:[connectionId]}]:[]})
 const api=createApplicationAccessApi(async(endpoint)=>{if(endpoint==='market-library/list')return {items:[],total:0,nextCursor:null};if(endpoint==='applications/list'){reads++;if(reads===2)return new Promise(resolve=>{release=resolve});return view()}assert.equal(endpoint,'applications/selections');version=1;return view().selections},{list:async()=>[]} as never,{} as never,randomUUID)
 await api.refresh();const old=view(),late=api.refresh(true);await api.change('applications/selections',{changes:[{roleId,expectedVersion:0,connectionIds:[connectionId]}]});assert.equal(api.getSnapshot().value!.selections![0]!.version,1);release(old);await late;assert.equal(api.getSnapshot().value!.selections![0]!.version,1);await api.refresh(true);assert.equal(reads,4)
})


test('绑定和本人授权的写后刷新不重新读取资源库或员工目录，刷新失败仍发布确认事实',async()=>{
 const connectionId=randomUUID(),subject={kind:'owner'},binding={id:randomUUID(),version:1,connectionId,subject,credentialId:null,state:'active'};let roles=0,library=0,fail=false
 const api=createApplicationAccessApi(async(endpoint)=>{
  if(endpoint==='market-library/list'){library++;return {items:[],total:0,nextCursor:null}}
  if(endpoint==='applications/list'){if(fail)throw Error('refresh failed');return {connections:[],credentials:[],bindings:[],defaults:[],ownerPermissions:[],ownerPermissionVersion:0,catalogs:[]}}
  if(endpoint==='applications/binding')return binding
  if(endpoint==='applications/permissions')return {version:1,grants:[]}
  throw Error(endpoint)
 },{list:async()=>{roles++;return []}} as never,{} as never,randomUUID)
 await api.refresh();await api.change('applications/binding',{})
 assert.deepEqual({roles,library},{roles:1,library:1});assert.equal(api.getSnapshot().lastChange?.endpoint,'applications/binding')
 fail=true;await assert.rejects(api.permissions({kind:'owner'},connectionId,[],undefined,0),/refresh failed/)
 assert.equal(api.getSnapshot().lastChange?.endpoint,'applications/permissions');assert.equal(api.getSnapshot().pending,false);assert.deepEqual({roles,library},{roles:1,library:1})
})
