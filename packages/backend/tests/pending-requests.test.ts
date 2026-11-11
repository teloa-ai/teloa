import test,{after,before} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {Pool,stopTestContainer} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {PendingRequestService,initializePendingRequests} from '../src/work/pending-requests.ts'

let container:StartedPostgreSqlContainer,pool:Pool
const now='2026-09-18T00:00:00.000Z'
before(async()=>{
 useLocalContainerRuntime()
 container=await new PostgreSqlContainer('postgres:17-alpine').start()
 pool=new Pool({connectionString:container.getConnectionUri()})
 await initializePendingRequests(pool)
},{timeout:180_000})
after(async()=>{await pool?.end();await stopTestContainer(container)})

const input=(requestId=randomUUID())=>({requestId,fields:{name:'待核对数字员工'}})
const fixture=()=>({owner:randomUUID(),service:new PendingRequestService(pool)})

test('原请求预览只读本人冻结内容，不执行、不确认；摘要可区分且疑似凭据脱敏',async()=>{
 const {owner,service}=fixture(),request={requestId:randomUUID(),groupId:randomUUID(),text:'请整理合成告警，凭据 sk-proj-AbCdEfGhIjKlMnOpQrStUvWxYz0123456789'}
 await service.reserve(owner,'groups/messages/send',request,now)
 const preview=await service.preview(owner,request.requestId.toUpperCase())
 assert.equal(preview.requestId,request.requestId);assert.equal(preview.endpoint,'groups/messages/send')
 assert.equal(preview.payload.groupId,request.groupId);assert.match(String(preview.payload.text),/合成告警/);assert.doesNotMatch(JSON.stringify(preview),/sk-proj-/)
 assert.match(preview.summary!,/合成告警/)
 assert.equal((await service.list(owner)).length,1,'查看不会确认或移除待核对请求')
 await assert.rejects(service.acknowledge(owner,request.requestId,now),{code:'teloa/conflict'},'查看不能标记成功执行结果')
 await assert.rejects(service.preview(randomUUID(),request.requestId),{code:'teloa/not-found'})
 await service.complete(owner,request.requestId,now)
 await assert.rejects(service.preview(owner,request.requestId),{code:'teloa/not-found'})
})

test('结构化成果请求用内容标题区分，预览保留固定来源与各段原文',async()=>{
 const {owner,service}=fixture(),request={requestId:randomUUID(),source:{kind:'session',id:'test-original',title:'合成原会话'},content:{title:'合成成果第二版',sections:[{title:'事实',text:'只展示这段合成内容'}]}}
 await service.reserve(owner,'artifacts/create',request,now)
 assert.equal((await service.list(owner))[0]!.summary,request.content.title)
 const preview=await service.preview(owner,request.requestId)
 assert.deepEqual(preview.payload,request);assert.equal((await service.list(owner)).length,1)
})

test('服务端待恢复目录只暴露元数据，并按本人隔离',async()=>{
 const {owner,service}=fixture(),request=input()
 await service.reserve(owner,'roles/create',request,now)
 const rows=await service.list(owner)
 assert.equal(rows.length,1)
 assert.deepEqual(Object.keys(rows[0]!).sort(),['createdAt','endpoint','requestId','summary','updatedAt'])
 assert.equal(rows[0]!.summary,'待核对数字员工');assert.equal(Object.hasOwn(rows[0]!,'payload'),false)
 assert.equal(rows[0]!.requestId,request.requestId.toLowerCase())
 assert.equal(rows[0]!.endpoint,'roles/create')
 assert.deepEqual(await service.list(randomUUID()),[])
})

test('同一身份只能登记同一命令与不可变载荷，原请求只从服务端读取',async()=>{
 const {owner,service}=fixture(),request=input()
 await service.reserve(owner,'roles/create',request,now)
 await service.reserve(owner,'roles/create',{...request,requestId:request.requestId.toUpperCase()},now)
 await assert.rejects(service.reserve(owner,'tasks/create',request,now),{code:'teloa/conflict'})
 await assert.rejects(service.reserve(owner,'roles/create',{...request,fields:{name:'被替换'}},now),{code:'teloa/conflict'})
 const stored=await service.readForRecovery(owner,request.requestId)
 assert.equal(stored.endpoint,'roles/create')
 assert.deepEqual(stored.payload,{...request,requestId:request.requestId.toLowerCase()})
 await assert.rejects(service.readForRecovery(randomUUID(),request.requestId),{code:'teloa/not-found'})
})

test('浏览器确认、完成和确定性拒绝不再作为待恢复项，未知错误码保留给操作者核对',async()=>{
 const {owner,service}=fixture(),completed=input(),rejected=input(),pending=input()
 await service.reserve(owner,'roles/create',completed,now)
 await service.reserve(owner,'roles/create',rejected,now)
 await service.reserve(owner,'roles/create',pending,now)
 await assert.rejects(service.acknowledge(owner,completed.requestId,'2026-09-18T00:01:00.000Z'),{code:'teloa/conflict'})
 await service.markResponseReady(owner,completed.requestId,'2026-09-18T00:01:00.000Z')
 assert.equal((await service.list(owner)).length,3,'产出成功结果仍须等待客户端收讫确认')
 await service.acknowledge(owner,completed.requestId,'2026-09-18T00:01:00.000Z')
 await service.acknowledge(owner,completed.requestId,'2026-09-18T00:01:00.000Z')
 await service.reject(owner,rejected.requestId,'teloa/version-conflict','2026-09-18T00:02:00.000Z')
 assert.deepEqual((await service.list(owner)).map(row=>row.requestId),[pending.requestId.toLowerCase()])
 await assert.rejects(service.readForRecovery(owner,completed.requestId),{code:'teloa/not-found'})
 await assert.rejects(service.readForRecovery(owner,rejected.requestId),{code:'teloa/not-found'})
 await assert.rejects(service.acknowledge(owner,rejected.requestId,now),{code:'teloa/conflict'})
 await assert.rejects(service.acknowledge(randomUUID(),pending.requestId,now),{code:'teloa/not-found'})
})

test('白名单、请求身份、大小和凭据字段都在入库前拒绝',async()=>{
 const {owner,service}=fixture(),request=input()
 await assert.rejects(service.reserve(owner,'roles/list' as never,request,now),{code:'teloa/invalid-input'})
 await assert.rejects(service.reserve(owner,'roles/create',{fields:{}},now),{code:'teloa/invalid-input'})
 await assert.rejects(service.reserve(owner,'roles/create',{...request,fields:{apiKey:'never-store-me'}},now),{code:'teloa/invalid-input'})
 await assert.rejects(service.reserve(owner,'roles/create',{...request,fields:{note:'x'.repeat(100_001)}},now),{code:'teloa/invalid-input'})
 assert.deepEqual(await service.list(owner),[])
})

test('凭据键按子串拦截：嵌套 credentials、*_TOKEN、privateKey 等一律拒绝入表；im/channels/save 不在白名单',async()=>{
 const {owner,service}=fixture(),request=input()
 await assert.rejects(service.reserve(owner,'im/channels/save' as never,{requestId:randomUUID(),channelId:'telegram',kind:'telegram',credentials:{TELEGRAM_BOT_TOKEN:'x'}},now),{code:'teloa/invalid-input'})
 await assert.rejects(service.reserve(owner,'im/channels/enable',{requestId:randomUUID(),channelId:'telegram',credentials:{TELEGRAM_BOT_TOKEN:'x'}},now),{code:'teloa/invalid-input'})
 for(const key of ['TELEGRAM_BOT_TOKEN','FEISHU_APP_SECRET','accessToken','dbPassword','credentialsRef','Proxy-Authorization','EXA_API_KEY','api-key','privateKey','PRIVATE_KEY'])
  await assert.rejects(service.reserve(owner,'roles/create',{...request,fields:{[key]:'x'}},now),{code:'teloa/invalid-input'},key)
 assert.deepEqual(await service.list(owner),[])
})

const completionPolicy={kind:'verified',verifier:'system-digest',verifierVersion:1,authorizationVersion:1} as const
test('整包升级可登记名称含凭据字样的资源选择，仅保存契约允许的枚举和摘要',async()=>{
 const {owner,service}=fixture(),endpoint='industry-loads/upgrade'
 const request={requestId:randomUUID(),loadId:randomUUID(),candidateContentId:randomUUID(),expectedMappingHash:'a'.repeat(64),
  choices:{resources:{'api-key-settings':'candidate'},roles:{},relations:'keep',entrypoints:'keep',positioning:'keep'},
  configurationReview:{basis:'b'.repeat(64),choices:{'page:api-key-settings':'keep-local'},digest:'c'.repeat(64)},
 }
 await service.reserve(owner,endpoint,request,now)
 assert.deepEqual((await service.readForRecovery(owner,request.requestId)).payload,request)
 await service.reject(owner,request.requestId,'teloa/conflict',now)
 await assert.rejects(service.reserve(owner,endpoint,{...request,configurationReview:{...request.configurationReview,digest:'d'.repeat(64)}},now),{code:'teloa/conflict'})
 for(const changes of [
  {choices:{...request.choices,resources:{'api-key-settings':'unexpected'}}},
  {configurationReview:{...request.configurationReview,choices:{'page:api-key-settings':'unexpected'}}},
  {configurationReview:{...request.configurationReview,apiKey:'synthetic'}},
  {fields:{configurationReview:{'api-key-settings':'synthetic'}}},
 ]){
  const requestId=randomUUID()
  await assert.rejects(service.reserve(owner,endpoint,{...request,...changes,requestId},now),{code:'teloa/invalid-input'})
  await assert.rejects(service.readForRecovery(owner,requestId),{code:'teloa/not-found'})
 }
})
const planInput=()=>({requestId:randomUUID(),planId:randomUUID(),expectedVersion:7,expectedConfigVersion:3,action:'update',fields:{title:'每日合成小结',goal:'整理本岗位当天的合成证据',dataScope:'当天本岗位',delivery:'私有日志',trigger:{kind:'schedule',cadence:'daily',weekday:1,time:'09:00',timezone:'Asia/Singapore'},notificationPolicy:'silent',completionPolicy}})

test('计划完成策略版本按既有契约冻结：幂等恢复、预览与成功收讫保留原值',async()=>{
 const {owner,service}=fixture()
 for(const endpoint of ['plans/create','plans/change'] as const)for(const verifier of ['system-digest','material-version-summary'] as const){
  const base=planInput(),fields={...base.fields,completionPolicy:{...completionPolicy,verifier}}
  const request=endpoint==='plans/create'?{requestId:base.requestId,fields:{...fields,scope:'SOC',roleId:randomUUID(),expectedRoleVersion:5},source:{kind:'manual'}}:{...base,fields}
  await service.reserve(owner,endpoint,request,now)
  await service.reserve(owner,endpoint,{...request,requestId:request.requestId.toUpperCase()},now)
  const frozen=(await pool.query("select request_spec,encode(sha256(convert_to(request_spec::text,'UTF8')),'hex') as digest from teloa_pending_request_registry where owner_id=$1 and request_id=$2",[owner,request.requestId])).rows[0]!
  assert.deepEqual(frozen.request_spec,request,'持久原spec不能因类型校验被重写')
  const recovered=await service.readForRecovery(owner,request.requestId)
  assert.equal(recovered.endpoint,endpoint);assert.deepEqual(recovered.payload,request)
  assert.deepEqual((await service.preview(owner,request.requestId)).payload,request)
  assert.equal((await pool.query('select count(*)::int as count from teloa_pending_request_registry where owner_id=$1 and request_id=$2',[owner,request.requestId])).rows[0].count,1)
  await assert.rejects(service.reserve(owner,endpoint,{...request,fields:{...request.fields,completionPolicy:{...request.fields.completionPolicy,authorizationVersion:2}}},now),{code:'teloa/conflict'})
  await service.markResponseReady(owner,request.requestId,now)
  assert.ok((await service.list(owner)).some(row=>row.requestId===request.requestId),'回包可恢复，未收讫不能消失')
  assert.deepEqual((await service.readForRecovery(owner,request.requestId)).payload,request)
  const afterRecovery=(await pool.query("select encode(sha256(convert_to(request_spec::text,'UTF8')),'hex') as digest from teloa_pending_request_registry where owner_id=$1 and request_id=$2",[owner,request.requestId])).rows[0]!
  assert.equal(afterRecovery.digest,frozen.digest,'list、preview、recover和结果就绪不得改变冻结spec摘要')
  await service.acknowledge(owner,request.requestId,now);await service.acknowledge(owner,request.requestId,now)
  await assert.rejects(service.readForRecovery(owner,request.requestId),{code:'teloa/not-found'})
 }
 assert.deepEqual(await service.list(owner),[])
})

test('完成策略例外只认正式计划精确对象，坏版本、额外键、数组与其它路径仍拒绝',async()=>{
 const {owner,service}=fixture(),request=planInput()
 const badPolicies=[
  ...[0,-1,1.5,Number.MAX_SAFE_INTEGER+1,'1','Bearer synthetic',null,true,{},[]].map(authorizationVersion=>({...completionPolicy,authorizationVersion})),
  {...completionPolicy,verifierVersion:'1'}, {...completionPolicy,verifier:'unknown'},
  {...completionPolicy,credentials:'synthetic'}, {...completionPolicy,Authorization:'synthetic'},
  {kind:'manual',authorizationVersion:1}, [completionPolicy],
 ]
 for(const policy of badPolicies)await assert.rejects(service.reserve(owner,'plans/change',{...request,fields:{...request.fields,completionPolicy:policy}},now),{code:'teloa/invalid-input'})
 await assert.rejects(service.reserve(owner,'roles/create',request,now),{code:'teloa/invalid-input'})
 await assert.rejects(service.reserve(owner,'plans/change',{...request,fields:{metadata:{completionPolicy}}},now),{code:'teloa/invalid-input'})
 await assert.rejects(service.reserve(owner,'plans/change',{...request,completionPolicy,fields:{}},now),{code:'teloa/invalid-input'})
 for(const key of ['Authorization','credentials','accessToken','EXA_API_KEY','authorizationVersion'])for(const value of [1,'synthetic'])
  await assert.rejects(service.reserve(owner,'plans/change',{...request,fields:{...request.fields,[key]:value}},now),{code:'teloa/invalid-input'})
 assert.deepEqual(await service.list(owner),[])
})

test('恢复再次校验完成策略的真实endpoint和类型，不把旧目录任意对象当成安全元数据',async()=>{
 const {owner,service}=fixture(),request=planInput()
 for(const [endpoint,payload]of [
  ['roles/create',request],
  ['plans/change',{...request,fields:{...request.fields,completionPolicy:{...completionPolicy,authorizationVersion:'1'}}}],
 ] as const){
  const id=randomUUID(),stored={...payload,requestId:id}
  await pool.query("insert into teloa_pending_request_registry(owner_id,request_id,endpoint,request_spec,state,created_at,updated_at) values($1,$2,$3,$4,'pending',$5,$5)",[owner,id,endpoint,JSON.stringify(stored),now])
  await assert.rejects(service.readForRecovery(owner,id),{code:'teloa/invalid-input'})
 }
})

test('初始化清除旧版登记的 im/channels/save 行（请求体含凭据原值）',async()=>{
 const {owner,service}=fixture()
 await pool.query("insert into teloa_pending_request_registry(owner_id,request_id,endpoint,request_spec,state,created_at,updated_at) values($1,$2,'im/channels/save',$3,'pending',$4,$4)",[owner,randomUUID(),JSON.stringify({credentials:{TELEGRAM_BOT_TOKEN:'x'}}),now])
 await initializePendingRequests(pool)
 assert.equal((await pool.query("select 1 from teloa_pending_request_registry where endpoint='im/channels/save'")).rowCount,0)
 assert.deepEqual(await service.list(owner),[])
})

test('重复初始化为旧登记表补齐收讫状态且不丢原请求',async()=>{
 const {owner,service}=fixture(),request=input()
 await service.reserve(owner,'tasks/create',request,now)
 await initializePendingRequests(pool)
 await initializePendingRequests(pool)
 assert.equal((await service.list(owner)).length,1)
 await assert.rejects(service.acknowledge(owner,request.requestId,now),{code:'teloa/conflict'})
 await service.markResponseReady(owner,request.requestId,now)
 await service.acknowledge(owner,request.requestId,now)
 assert.deepEqual(await service.list(owner),[])
})

test('discard 删除本人该请求的整行（任何状态），不动他人同身份记录',async()=>{
 const {owner,service}=fixture(),other=randomUUID(),request=input()
 await service.reserve(owner,'roles/create',request,now)
 await service.reserve(other,'roles/create',request,now)
 await service.reject(owner,request.requestId,'teloa/invalid-input',now)
 await service.discard(owner,request.requestId.toUpperCase())
 assert.equal(Number((await pool.query('select count(*)::int as count from teloa_pending_request_registry where owner_id=$1 and request_id=$2',[owner,request.requestId])).rows[0].count),0)
 assert.equal((await service.list(other)).length,1)
 const pending=input()
 await service.reserve(owner,'roles/create',pending,now)
 await service.discard(owner,pending.requestId)
 await assert.rejects(service.readForRecovery(owner,pending.requestId),{code:'teloa/not-found'})
 await service.discard(owner,randomUUID())
 await assert.rejects(service.discard(owner,'not-a-uuid'),{code:'teloa/invalid-input'})
})
