import test,{after,before} from 'node:test'
import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {mkdtemp,rm,writeFile} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import {WorkError} from '@teloa/contract'
import {openResourceDatabase,initializeTeloaDatabase,MarketContentStore,IndustryLoadService,createIndustryLoadSource,IndustryKnowledgeService,IndustryRoleService,IndustryRoleSource,RoleService,PlanService,lockIndustryPreparationLoad} from '@teloa/backend'
import {useLocalContainerRuntime} from '../../backend/tests/testcontainers-env.ts'
import {createIndustryKnowledgeHandler} from '../src/industry-knowledge.ts'
import {createIndustryLoadsHandler} from '../src/industry-loads.ts'
import {createIndustryRolesHandler} from '../src/industry-roles.ts'
import {createIndustryPrepareHandler,type IndustryPreparePorts,type IndustryReadiness,type PrepareReceipt} from '../src/industry-prepare.ts'
import type {ResourceManagementAuthorization} from '../src/conversation-resource-management.ts'
import {createRoleHandler} from '../src/roles.ts'
import {testRoleResponsibility} from './role-test-fixture.ts'

// 实际端口：一键准备的方法绑定经真实 createRoleHandler + RoleService（PG 事务、CAS、编辑回执）保存；其余宿主端口为形状一致的替身。
const owner='local:teloa-owner',loadId='77777777-7777-4777-8777-777777777777',R='55555555-5555-4555-8555-555555555555',S1='22222222-2222-4222-8222-222222222222',INST='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const NATIVE='grok-0123456789abcdef01234567-skill-0001',BODY='3'.repeat(64),hex=(c:string)=>c.repeat(64)
const fields={name:'写作伙伴',kind:'employee',scopes:['general'],duty:'按原模板方法修改本人提供的文字。',dataScope:'仅本人提供的资料。',executionScope:'沿用当前会话与员工的真实授权。',skills:[] as string[],knowledge:[] as string[],responsibility:testRoleResponsibility}
let container:StartedPostgreSqlContainer,pool:RoleService['pool'],temporary:string
let database:Awaited<ReturnType<typeof openResourceDatabase>>
const identity={id:randomUUID,now:()=>new Date().toISOString()}
before(async()=>{
 useLocalContainerRuntime()
 container=await new PostgreSqlContainer('postgres@sha256:18cfe3ef5e6815560c98237d6216d1e5119702fb0f3894c8785dd58b8bbe5d73').withDatabase('teloa').start()
 temporary=await mkdtemp(join(tmpdir(),'teloa-method-binding-'));const config=join(temporary,'database.json')
 await writeFile(config,JSON.stringify({connectionString:container.getConnectionUri()}),{mode:0o600})
 database=await openResourceDatabase(config,identity)
 pool=database.pool
 await initializeTeloaDatabase(pool)
},{timeout:120000})
after(async()=>{await database?.close();await container?.stop();if(temporary)await rm(temporary,{recursive:true,force:true})})

test('业务会话一键准备在资料或员工提交前失权，已完成的步骤可由新确认继续',async()=>{
 const actor=randomUUID(),scope='research',version='1.0.0'
 const market=new MarketContentStore(pool,identity),loads=new IndustryLoadService(pool,identity,createIndustryLoadSource(market))
 const knowledge=new IndustryKnowledgeService(pool,identity,loads,database.sources,database.service)
 const roles=new IndustryRoleService(pool,identity,loads,new IndustryRoleSource(market,loads),knowledge,new RoleService(pool,identity,{plans:new PlanService(pool,identity,market)}))
 const file=(path:string,value:string)=>({path,bytes:Buffer.from(value)})
 const manifest={
  format:'teloa.business-package/v5',purpose:'team',id:'research-team',identity:{namespace:'example.team',name:'research'},
  title:'研究团队',version,domain:'research',scope,description:'核对资料',entrypoints:[],
  resources:[
   {id:'guide',identity:{namespace:'example.team',name:'guide'},kind:'knowledge',title:'指南',version,required:true,source:{kind:'local',path:'guide.md'}},
   {id:'analyst',identity:{namespace:'example.team',name:'analyst'},kind:'role',title:'分析员',version,required:true,source:{kind:'local',path:'role.json'}},
  ],
  relations:[{kind:'role-knowledge',from:'analyst',to:'guide'}],
 }
 const {content}=await market.import({ownerId:actor,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'研究团队'},manifestPath:'teloa.json',references:[],files:[
  file('teloa.json',JSON.stringify(manifest)),file('guide.md','# 指南'),
  file('role.json',JSON.stringify({format:'teloa.role/v1',name:'分析员',kind:'employee',duty:'核对指南',dataScope:'本团队资料',executionScope:'拟定核对结果',responsibility:testRoleResponsibility})),
 ]})
 const load=await loads.create(actor,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,target:{kind:'new',spaceId:randomUUID(),name:'研究团队'}})
 const knowledgeHandler=createIndustryKnowledgeHandler(actor,async()=>knowledge),rolesHandler=createIndustryRolesHandler(actor,async()=>roles)
 const loadsHandler=createIndustryLoadsHandler(actor,async()=>loads)
 const empty=async()=>({items:[]})
 const handler=createIndustryPrepareHandler(actor,async management=>({
  skillPrograms:async()=>[],executor:async()=>({state:'ready'}),
  loads:(endpoint,payload,signal)=>loadsHandler(endpoint,payload,signal,management),
  knowledge:(endpoint,payload,signal)=>knowledgeHandler(endpoint,payload,signal,management),
  roles:(endpoint,payload,signal)=>rolesHandler(endpoint,payload,signal,management),
  skills:async()=>({items:[],usages:[]}),mcp:empty,dataSources:empty,executionTools:empty,plugins:empty,
  lifecycle:async()=>assert.fail('目录员工准备后应保持暂停'),
 }))
 const counts=async()=> (await pool.query(`select
  (select count(*)::int from teloa_resources where owner_id=$1) knowledge,
  (select count(*)::int from teloa_roles where owner_id=$1) employees,
  (select count(*)::int from teloa_plans where owner_id=$1) plans`,[actor])).rows[0]
 function options(table?:'teloa_resources'|'teloa_roles'){
  let revoked=false
  const management:ResourceManagementAuthorization={scope:load.scope,sessionId:'research-session',fingerprint:randomUUID(),assertCurrent:async value=>{
   if(value){
    const db=value as Parameters<typeof lockIndustryPreparationLoad>[0]
    await lockIndustryPreparationLoad(db,actor,load.id,load.scope)
    if(table&&(await db.query(`select 1 from ${table} where owner_id=$1`,[actor])).rowCount)revoked=true
   }
   if(revoked)throw new WorkError('teloa/version-conflict','本人会话已切换。')
  }}
  return {activate:false,management}
 }
 const preview=async(config:ReturnType<typeof options>)=>handler('industry-loads/readiness',{loadId:load.id},undefined,'session',config) as Promise<IndustryReadiness>
 const prepare=(digest:string,config:ReturnType<typeof options>)=>handler('industry-loads/prepare',{loadId:load.id,expectedDigest:digest},undefined,'session',config) as Promise<PrepareReceipt>
 const publishing=options('teloa_resources')
 await assert.rejects(prepare((await preview(publishing)).digest,publishing),{code:'teloa/version-conflict'})
 assert.deepEqual(await counts(),{knowledge:0,employees:0,plans:0})
 const creating=options('teloa_roles')
 await assert.rejects(prepare((await preview(creating)).digest,creating),{code:'teloa/version-conflict'})
 assert.deepEqual(await counts(),{knowledge:1,employees:0,plans:0})
 const renewed=options(),receipt=await prepare((await preview(renewed)).digest,renewed)
 assert.ok(receipt.results.some(row=>row.step==='role'&&row.outcome==='done'))
 assert.equal((await counts()).employees,1)
 const [instance]=(await roles.list(actor,{},renewed.management)).items
 assert.equal(instance!.role?.state,'paused')
 assert.equal(instance!.role?.knowledge.length,1)
 assert.deepEqual((await knowledge.list(actor,{},renewed.management)).items.map(row=>row.resource?.id),instance!.role?.knowledge)
})

/** 加载、行业员工投影、安装与观测按原宿主回包形状提供；员工的建立与编辑全部落在真实 RoleService。 */
function host(options:{userEdits?:boolean}={}){
 const service=new RoleService(pool,identity),roleHandler=createRoleHandler(owner,async()=>service)
 const edits:unknown[]=[],resumes:unknown[]=[]
 let roleId:string|undefined
 const load={id:loadId,status:'active',templateTitle:'writing-bot',templateVersion:'1.0.0',mappingHash:hex('a'),relations:[{kind:'role-skill',from:R,to:S1}],
  items:[{instanceId:R,kind:'role',title:'写作伙伴',required:true,status:'pending-adapter'},{instanceId:S1,kind:'skill',title:'Writing revision',required:true,status:'pending-adapter'}]}
 const installation={id:INST,ownerId:owner,source:{kind:'industry-local',loadId,itemInstanceId:S1,contentId:'c0000000-0000-4000-8000-000000000000',contentHash:hex('e'),resourceId:'skill-0001',resourceVersion:'1.0.0'},bundleHash:hex('d'),native:{name:NATIVE,description:'Writing revision',modelInvocable:true,userInvocable:true,bodyHash:BODY},state:'installed',version:1,createdAt:'2026-10-14T00:00:00.000Z',updatedAt:'2026-10-14T00:00:00.000Z'}
 const ports:IndustryPreparePorts={
  skillPrograms:async ids=>ids.map(installationId=>({installationId,availability:'enabled' as const,availabilityVersion:1,definition:null,permission:null})),executor:async()=>({state:'ready'}),
  loads:async()=>load,knowledge:async()=>({items:[]}),mcp:async()=>({items:[]}),dataSources:async()=>({items:[]}),executionTools:async()=>({items:[]}),plugins:async()=>({items:[]}),
  roles:async(endpoint)=>{
   if(endpoint==='industry-roles/instantiate'){
    // 与 industry-roles.ts:150 相同：以暂停态经原 RoleService 建员工
    roleId=(await service.create(owner,{requestId:randomUUID(),fields},{state:'paused'})).id
    if(options.userEdits){const created=(await service.list(owner,{})).find(row=>row.id===roleId)!;await roleHandler('roles/edit',{roleId,expectedVersion:created.version,fields:{...fields,duty:'本人改过的职责。'}})}
    return {}
   }
   const role=roleId?(await service.list(owner,{})).find(row=>row.id===roleId):undefined
   return {items:role?[{loadId,itemInstanceId:R,state:'paused',revision:2,role:{id:role.id,version:role.version,state:role.state}}]:[]}
  },
  roleRecords:async(endpoint,payload)=>{if(endpoint==='roles/edit')edits.push(structuredClone(payload));return roleHandler(endpoint,payload)},
  // 预览按原形状返回该加载条目的固定自装来源与正文（只读，不安装）
  skills:async(endpoint)=>endpoint==='skill-installations/list'?{items:[installation],usages:[{loadId,itemInstanceId:S1,installationId:INST}]}:endpoint==='skill-installations/preview'?{source:installation.source,bundleHash:installation.bundleHash,native:installation.native,files:[{path:'SKILL.md',hash:hex('1'),size:10}]}:{installationId:INST,scope:'default-workspace',state:'available',current:{name:NATIVE,description:'Writing revision',modelInvocable:true,userInvocable:true,bodyHash:BODY,provider:'teloa-market',source:'managed'}},
  lifecycle:async payload=>{resumes.push(structuredClone(payload));return {}},
  sleep:async()=>{},
 }
 return {service,roleHandler,edits,resumes,roleId:()=>roleId!,handler:createIndustryPrepareHandler(owner,async()=>ports)}
}

test('实际端口：一键准备经真实 roles/edit 把已装方法写回首建员工（v1→v2），重放命中编辑回执、不同修改冲突',async()=>{
 const h=host(),r:any=await h.handler('industry-loads/readiness',{loadId})
 await h.handler('industry-loads/prepare',{loadId,expectedDigest:r.digest})
 const role=(await h.service.list(owner,{})).find(row=>row.id===h.roleId())!
 assert.deepEqual([role.version,role.state,role.skills],[2,'paused',[NATIVE]])
 assert.deepEqual({name:role.name,duty:role.duty,dataScope:role.dataScope,executionScope:role.executionScope,scopes:role.scopes,knowledge:role.knowledge,responsibility:role.responsibility},{name:fields.name,duty:fields.duty,dataScope:fields.dataScope,executionScope:fields.executionScope,scopes:fields.scopes,knowledge:fields.knowledge,responsibility:fields.responsibility})
 assert.deepEqual(h.resumes,[{roleId:h.roleId(),expectedVersion:2,action:'resume',reason:'方案一键准备'}])
 const receipt=(await pool.query('select base_version from teloa_role_edits where role_id=$1',[h.roleId()])).rows
 assert.deepEqual(receipt,[{base_version:1}])
 // 同一请求重放：原编辑回执返回同一结果，不再写版本
 const replay:any=await h.roleHandler('roles/edit',h.edits[0])
 assert.deepEqual([replay.version,replay.skills],[2,[NATIVE]])
 assert.equal((await h.service.list(owner,{})).find(row=>row.id===h.roleId())!.version,2)
 await assert.rejects(h.roleHandler('roles/edit',{...(h.edits[0] as object),fields:{...fields,skills:['other-skill']}}),/原版本已保存不同修改/)
})

test('实际端口：本人在创建后已改过的员工不被方法绑定覆盖、不上岗',async()=>{
 const h=host({userEdits:true}),r:any=await h.handler('industry-loads/readiness',{loadId})
 const receipt:any=await h.handler('industry-loads/prepare',{loadId,expectedDigest:r.digest})
 assert.match(receipt.results.find((x:any)=>x.step==='role-resume').message,/已被修改/)
 const role=(await h.service.list(owner,{})).find(row=>row.id===h.roleId())!
 assert.deepEqual([role.version,role.duty,role.skills],[2,'本人改过的职责。',[]])
 assert.deepEqual([h.edits.length,h.resumes.length],[0,0])
})
