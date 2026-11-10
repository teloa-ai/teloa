import test,{before,after} from 'node:test'
import assert from 'node:assert/strict'
import {createHash,randomUUID} from 'node:crypto'
import {PostgreSqlContainer,type StartedPostgreSqlContainer} from '@testcontainers/postgresql'
import type {SkillProgramOperation} from '@teloa/contract'
import {Pool} from './postgres-test-lifecycle.ts'
import {useLocalContainerRuntime} from './testcontainers-env.ts'
import {initializeApplicationAccess,ApplicationAccessService,type ApplicationCaller} from '../src/work/application-access.ts'
import {initializeMarketContents,MarketContentStore} from '../src/market/content-store.ts'
import {MarketLibraryService} from '../src/market/library.ts'
import {SkillInstallationService,type SkillInstallationFilesPort} from '../src/market/skill-installations.ts'
import {SkillProgramPermissionService} from '../src/market/skill-program-permissions.ts'
import {SkillSelectionService} from '../src/market/skill-selection-changes.ts'
import {readSkillProgramConversation} from '../src/work/skill-program-conversations.ts'
import type {SkillInstallSourceBundle} from '../src/market/skill-install-source.ts'
import {applicationPackage} from './fixtures/application-package.ts'

let pool:Pool,container:StartedPostgreSqlContainer
const identity={id:randomUUID,now:()=>new Date().toISOString()},sha=(value:string|Uint8Array)=>createHash('sha256').update(value).digest('hex')
before(async()=>{useLocalContainerRuntime();container=await new PostgreSqlContainer('postgres:17-alpine').start();pool=new Pool({connectionString:container.getConnectionUri()});await initializeMarketContents(pool);await initializeApplicationAccess(pool)},{timeout:180000})
after(async()=>{await pool?.end();await container?.stop()})
async function fixture(options:{owner?:string;granted?:boolean;modelInvocable?:boolean;applications?:SkillProgramOperation[]}={}){
 const owner=options.owner??randomUUID(),contentId=randomUUID(),texts={'SKILL.md':'---\nname: owner-check\ndescription: check\n---\nRun the main script.','teloa.skill-program.json':JSON.stringify({format:'teloa.skill-program/v1',runtime:'node',scripts:[{id:'main',entry:'main.mjs',applications:options.applications??[]}]}),'main.mjs':'export default input=>input'}
 const files=Object.entries(texts).sort(([a],[b])=>a<b?-1:a>b?1:0).map(([path,value])=>({path,hash:sha(value),bytes:Buffer.from(value)})),bundle:SkillInstallSourceBundle={ownerId:owner,entryPath:'SKILL.md',source:{kind:'atomic',contentId,contentHash:sha(contentId),resourceId:'owner-check',resourceVersion:'1.0.0'},files,bundleHash:sha(JSON.stringify(files.map(file=>[file.path,file.hash])))}
 const port:SkillInstallationFilesPort={inspect:async()=>({name:'owner-check',description:'check',bodyHash:sha('Run the main script.'),modelInvocable:options.modelInvocable??true,userInvocable:true}),publish:async()=>{},verify:async()=>{},remove:async()=>{}}
 const installs=new SkillInstallationService(pool,identity,{read:async()=>bundle},port),installed=(await installs.install(owner,{requestId:randomUUID(),source:{kind:'atomic',contentId},expectedBundleHash:bundle.bundleHash})).installation,permissions=new SkillProgramPermissionService(pool,identity.now)
 const change=async(action:'grant'|'revoke')=>{const view=await permissions.get(owner,{installationId:installed.id});return permissions.change(owner,{requestId:randomUUID(),installationId:installed.id,digest:view.definition!.digest,expectedVersion:view.permission?.version??0,action})}
 if(options.granted!==false)await change('grant')
 const market=new MarketContentStore(pool,identity),app=new ApplicationAccessService(pool,market,{put:async()=>{},read:async()=>{throw Error('准备与授权核验不能读取密钥')}},identity),call={skill:'owner-check',script:'main',parameters:'{}'}
 const input=()=>({sessionId:'owner-'+owner,conversation:{messageId:randomUUID(),seq:1,contextFingerprint:'a'.repeat(64)}}),prepare=(value=input())=>app.prepareConversation(owner,value)
 const history=async(caller:ApplicationCaller)=>{const db=await pool.connect();try{return await readSkillProgramConversation(db,owner,caller)}finally{db.release()}}
 return {owner,installed,bundle,permissions,change,market,app,call,input,prepare,history,authorize:(caller:ApplicationCaller)=>app.authorizeSkillProgram(owner,caller,call)}
}
test('真实本人指令固定代码许可；并发准备幂等，初始化不会重写历史',async()=>{
 const f=await fixture(),input=f.input(),[caller,retry]=await Promise.all([f.prepare(input),f.prepare(input)]),permit=await f.authorize(caller)
 assert.deepEqual(caller,retry);assert.deepEqual(permit,await f.permissions.current(f.owner,f.installed.id))
 assert.equal((await pool.query('select count(*) from teloa_skill_program_conversation_permits where owner_id=$1',[f.owner])).rows[0].count,'1')
 const fixed=await f.history(caller);await initializeApplicationAccess(pool);assert.deepEqual(await f.history(caller),fixed);assert.deepEqual(await f.authorize(caller),permit)
})
test('空快照不随授权扩张；未开放给模型的 Skill 也不能执行',async()=>{
 const f=await fixture({granted:false}),input=f.input(),caller=await f.prepare(input)
 assert.deepEqual(await f.history(caller),[]);await f.change('grant');await f.prepare(input)
 await assert.rejects(f.authorize(caller),{code:'teloa/forbidden'});assert.equal((await f.authorize(await f.prepare())).permissionVersion,1)
 const hidden=await fixture({modelInvocable:false}),hiddenCaller=await hidden.prepare();assert.deepEqual(await hidden.history(hiddenCaller),[]);await assert.rejects(hidden.authorize(hiddenCaller),{code:'teloa/forbidden'})
})
test('第一次脚本调用之前撤权再允许不能复活原指令；历史仍可读',async()=>{
 const f=await fixture(),input=f.input(),caller=await f.prepare(input),fixed=await f.history(caller)
 await f.change('revoke');await f.change('grant');await f.prepare(input)
 await assert.rejects(f.authorize(caller),{code:'teloa/forbidden'});assert.deepEqual(await f.history(caller),fixed)
 assert.equal((await f.authorize(await f.prepare())).permissionVersion,3)
})
test('停用再启用、改选再切回均不恢复原指令',async()=>{
 const f=await fixture(),caller=await f.prepare()
 await pool.query("update teloa_skill_install_availability set availability='disabled',version=version+1 where installation_id=$1",[f.installed.id]);await assert.rejects(f.authorize(caller))
 await pool.query("update teloa_skill_install_availability set availability='enabled',version=version+1 where installation_id=$1",[f.installed.id]);await assert.rejects(f.authorize(caller),{code:'teloa/forbidden'})
 const current=await f.prepare(),other=await fixture({owner:f.owner}),selections=new SkillSelectionService(pool,identity)
 const select=async(from:typeof f,to:typeof f)=>{const preview=await selections.preview(f.owner,{currentInstallationId:from.installed.id,targetInstallationId:to.installed.id});await selections.change(f.owner,{requestId:randomUUID(),nativeName:'owner-check',currentInstallationId:from.installed.id,targetInstallationId:to.installed.id,expectedSelectionVersion:preview.selection.version,expectedCurrentBundleHash:from.bundle.bundleHash,expectedTargetBundleHash:to.bundle.bundleHash,expectedImpactDigest:preview.impactDigest,industryUsages:[]})}
 await select(f,other);await assert.rejects(f.authorize(current),{code:'teloa/forbidden'});assert.equal((await f.authorize(await f.prepare())).source.installationId,other.installed.id)
 await select(other,f);await assert.rejects(f.authorize(current),{code:'teloa/forbidden'});assert.equal((await f.authorize(await f.prepare())).source.installationId,f.installed.id)
})
test('快照缺失、改写和跨本人伪造身份不走当前许可兜底',async()=>{
 const f=await fixture(),input=f.input(),caller=await f.prepare(input)
 await assert.rejects(f.app.authorizeSkillProgram(randomUUID(),caller,f.call),{code:'teloa/forbidden'})
 for(const forged of [{...caller,roleId:randomUUID()},{...caller,sessionId:'other'},{...caller,id:randomUUID()}])await assert.rejects(f.authorize(forged),{code:'teloa/forbidden'})
 await assert.rejects(f.app.authorizeSkillProgram(f.owner,caller,{...f.call,script:'absent'}),{code:'teloa/forbidden'})
 await assert.rejects(f.app.authorizeSkillProgram(f.owner,caller,{...f.call,installationId:f.installed.id}),{code:'teloa/invalid-input'})
 await assert.rejects(pool.query("update teloa_skill_program_conversation_permits set value='{}' where owner_id=$1",[f.owner]),/immutable/)
 await pool.query('delete from teloa_skill_program_conversation_permits where owner_id=$1',[f.owner]);await assert.rejects(f.authorize(caller),{code:'teloa/storage-corrupt'});await assert.rejects(f.prepare(input),{code:'teloa/storage-corrupt'})
 assert.equal((await pool.query('select count(*) from teloa_skill_program_conversation_permits where owner_id=$1',[f.owner])).rows[0].count,'0')
})
test('程序声明不授予应用权限；绑定撤销重授使原指令失效，检查不读取密钥',async()=>{
 const f=await fixture({applications:[{application:'example.apps/logs',operation:'search'}]}),unconfigured=await f.prepare()
 await assert.rejects(f.authorize(unconfigured),{code:'teloa/dependency-unavailable'})
 const pack=applicationPackage({skill:false}),content=(await f.market.import({ownerId:f.owner,kind:'human'},{kind:'industry-template',requestId:randomUUID(),source:{kind:'upload',name:'测试应用'},manifestPath:'teloa.json',files:pack.files,references:[]})).content
 const entry=(await new MarketLibraryService(pool,f.market,identity).install(f.owner,{requestId:randomUUID(),contentId:content.id,contentHash:content.hash,resourceIds:['app']})).resources[0]!.entry
 const connection=await f.app.saveConnection(f.owner,{requestId:randomUUID(),expectedVersion:0,libraryEntryId:entry.id,name:'日志',environment:'测试',baseUrl:'https://example.com',network:'public',state:'active'})
 const credential=await f.app.saveCredential(f.owner,{requestId:randomUUID(),expectedVersion:0,connectionId:connection.id,name:'本人',upstreamSubject:'owner',action:'replace',accountConfirmed:true,material:{token:'test-only'}})
 const binding=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:0,subject:{kind:'owner'},connectionId:connection.id,credentialId:credential.id,state:'active'})
 await f.app.saveOwnerPermissions(f.owner,{requestId:randomUUID(),expectedVersion:0,grants:[{application:'example.apps/logs',connectionId:connection.id,operation:'search',parameterLimits:'{}',confirmation:'always'}]})
 const caller=await f.prepare();assert.equal((await f.authorize(caller)).source.installationId,f.installed.id)
 const revoked=await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:binding.version,subject:binding.subject,connectionId:binding.connectionId,credentialId:binding.credentialId,state:'revoked'})
 await f.app.saveBinding(f.owner,{requestId:randomUUID(),expectedVersion:revoked.version,subject:revoked.subject,connectionId:revoked.connectionId,credentialId:revoked.credentialId,state:'active'})
 await assert.rejects(f.authorize(caller),{code:'teloa/version-conflict'});assert.equal((await f.authorize(await f.prepare())).source.installationId,f.installed.id)
})
