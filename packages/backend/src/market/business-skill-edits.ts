import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,isRecord,isBusinessScopeKey,taskInput,readSkillAdoptionState,readSkillAdoptionCommand,skillAdoptionCanonical as stable,type SkillAdoptionState,type SkillAdoptionCommand} from '@teloa/contract'
import {MarketContentStore,validateManifest,normalizeMarketSourceTrust,type MarketSourceTrust} from './content-store.ts'
import {SkillInstallationService,type SkillInstallation,type SkillInstallationFilesPort} from './skill-installations.ts'
import {SkillInstallSource} from './skill-install-source.ts'
import {SkillAdoptionService,type SkillAdoptionManagement} from './skill-adoptions.ts'

export type BusinessSkillEditInput={requestId:string;installationId:string;expectedBundleHash:string;expectedAdoptionDigest:string;title:string;description:string;body:string;apply:boolean}
export type SkillMarkdownPort={read:(bytes:Uint8Array)=>{name:string;description:string;body:string};rewrite:(bytes:Uint8Array,change:{description:string;version:string;body:string})=>Uint8Array}
type Basis={installationId:string;bundleHash:string;states:SkillAdoptionState[]}
type Journal={requestId:string;scope:string;input:BusinessSkillEditInput;basis:Basis;branchId:string;revision:number;targetInstallationId:string|null;adoptionCommand:SkillAdoptionCommand|null;phase:'prepared'|'saved'|'applied';createdAt:string}
export type BusinessSkillEditSnapshot={installation:SkillInstallation;title:string;description:string;body:string;business:{scope:string;title:string;adopted:boolean;expectedAdoptionDigest:string;usages:number};requestId?:string}
type Ports={market:MarketContentStore;installations:SkillInstallationService;source:SkillInstallSource;files:Pick<SkillInstallationFilesPort,'verify'>;adoptions:SkillAdoptionService;markdown:SkillMarkdownPort}
// 跨阶段请求锁占用一个连接；同一池的编辑先排队，避免并发等待锁耗尽池而饿死后续事务。
const editsByPool=new WeakMap<Pool,Promise<void>>()
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const sha=(v:unknown)=>createHash('sha256').update(stable(v)).digest('hex')
const text=(v:unknown,max:number):v is string=>typeof v==='string'&&!!v.trim()&&v.length<=max&&!/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(v)
const conflict=()=>new WorkError('teloa/version-conflict','本业务采用的技能或员工状态已变化，请重新读取后修改。')
const denied=()=>new WorkError('teloa/forbidden','此技能未被当前业务采用，也不是该业务保存的修订。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','业务技能修订记录不一致。')
const child=(id:string,phase:string)=>{const h=sha(['business-skill-edit',id,phase]);return `${h.slice(0,8)}-${h.slice(8,12)}-5${h.slice(13,16)}-a${h.slice(17,20)}-${h.slice(20,32)}`}
export function readBusinessSkillEditInput(v:unknown):BusinessSkillEditInput{
 const r=taskInput(v,['requestId','installationId','expectedBundleHash','expectedAdoptionDigest','title','description','body','apply'])
 if(!uuid(r.requestId)||!uuid(r.installationId)||!hash(r.expectedBundleHash)||!hash(r.expectedAdoptionDigest)||!text(r.title,120)||!text(r.description,2000)||!text(r.body,2*1024*1024)||Buffer.byteLength(r.body)>2*1024*1024||r.apply!==undefined&&typeof r.apply!=='boolean')throw new WorkError('teloa/invalid-input','技能修订需要原安装、业务采用摘要和完整正文。')
 return {requestId:r.requestId,installationId:r.installationId,expectedBundleHash:r.expectedBundleHash,expectedAdoptionDigest:r.expectedAdoptionDigest,title:r.title,description:r.description,body:r.body,apply:r.apply===true}
}
function stored(row:Record<string,unknown>):Journal{
 try{
  const input=readBusinessSkillEditInput(row.request_spec),basis=row.basis
  if(!isRecord(basis)||!uuid(basis.installationId)||!hash(basis.bundleHash)||!Array.isArray(basis.states)||!basis.states.length||basis.states.length>100||!isBusinessScopeKey(row.scope)||row.scope==='general'||!text(row.branch_id,120)||!Number.isSafeInteger(row.revision)||Number(row.revision)<1||row.target_installation_id!==null&&!uuid(row.target_installation_id)||!['prepared','saved','applied'].includes(String(row.phase))||!(row.created_at instanceof Date))throw corrupt()
  const states=basis.states.map(readSkillAdoptionState),result:Journal={requestId:input.requestId,scope:row.scope,input,basis:{installationId:basis.installationId,bundleHash:basis.bundleHash,states},branchId:row.branch_id,revision:Number(row.revision),targetInstallationId:row.target_installation_id as string|null,adoptionCommand:row.adoption_command===null?null:readSkillAdoptionCommand(row.adoption_command),phase:row.phase as Journal['phase'],createdAt:row.created_at.toISOString()}
  if(row.request_id!==input.requestId||row.source_installation_id!==input.installationId||basis.installationId!==input.installationId||basis.bundleHash!==input.expectedBundleHash||states.some(s=>s.scope!==row.scope||s.current.installationId!==input.installationId)||sha([row.scope,basis])!==input.expectedAdoptionDigest||sha(result)!==row.record_hash||(result.phase==='prepared')!==(result.targetInstallationId===null)||result.phase==='applied'&&!result.adoptionCommand)throw corrupt()
  if(!/^derived-[a-f0-9]{32}$/.test(result.branchId)||new Set(states.map(s=>s.loadId+':'+s.itemInstanceId)).size!==states.length)throw corrupt()
  if(result.adoptionCommand&&(!input.apply||!result.targetInstallationId||result.adoptionCommand.requestId!==child(input.requestId,'adopt')||stable(result.adoptionCommand.source)!==stable({kind:'select',changes:states.map(s=>({loadId:s.loadId,itemInstanceId:s.itemInstanceId,targetInstallationId:result.targetInstallationId}))})))throw corrupt()
  return result
 }catch{throw corrupt()}
}

/** 私有派生工件、可恢复准备记录与当前业务采用分别持久化；不改原包或全局选择。 */
export class BusinessSkillEditService{
 readonly pool:Pool;readonly identity:{now:()=>string};readonly ports:Ports
 constructor(pool:Pool,identity:{now:()=>string},ports:Ports){this.pool=pool;this.identity=identity;this.ports=ports}
 private async tx<T>(fn:(db:PoolClient)=>Promise<T>,check:()=>Promise<void>):Promise<T>{const db=await this.pool.connect();try{await db.query('begin');const result=await fn(db);await check();await db.query('commit');return result}catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}}
 private async authority(owner:string,m:SkillAdoptionManagement){if(!text(owner,128)||!isBusinessScopeKey(m.scope)||m.scope==='general'||typeof m.assertCurrent!=='function')throw denied();await m.assertCurrent()}
 private async journal(owner:string,id:string,db:Pick<PoolClient,'query'>=this.pool){const row=(await db.query('select * from teloa_business_skill_edits where owner_id=$1 and request_id=$2',[owner,id])).rows[0];return row?stored(row):undefined}
 private async adopted(owner:string,id:string,m:SkillAdoptionManagement){return (await this.ports.adoptions.directory(owner,{targetInstallationId:id},m)).items.filter(s=>s.current.installationId===id)}
 async basisInTransaction(db:PoolClient,owner:string,input:BusinessSkillEditInput,management:SkillAdoptionManagement):Promise<SkillAdoptionState[]>{
  const {items}=await this.ports.adoptions.directoryInTransaction(db,owner,input.installationId,management)
  const states=items.filter(item=>item.current.installationId===input.installationId)
  const basis={installationId:input.installationId,bundleHash:input.expectedBundleHash,states}
  if(!states.length||states.some(state=>state.current.bundleHash!==basis.bundleHash)||sha([management.scope,basis])!==input.expectedAdoptionDigest)throw conflict()
  return states
 }
 private async source(owner:string,id:string){
  const installation=await this.ports.installations.get(owner,{installationId:id}),s=installation.source
  if(installation.state!=='installed')throw new WorkError('teloa/source-unavailable','原技能尚未安装完成。')
  const bundle=await this.ports.source.read(owner,s.kind==='atomic'?{kind:'atomic',contentId:s.contentId}:{kind:'industry',loadId:s.loadId,itemInstanceId:s.itemInstanceId})
  if(bundle.ownerId!==owner||stable(bundle.source)!==stable(s)||bundle.bundleHash!==installation.bundleHash||bundle.trustHash!==installation.trustHash)throw corrupt()
  await this.ports.files.verify(id,bundle,installation.native)
  const content=await this.ports.market.get({ownerId:owner,kind:'human'},{contentId:s.kind==='industry-public'?s.sourceContentId:s.contentId})
  const metadata=s.kind==='industry-local'?validateManifest(content.metadata).resources.find(r=>r.id===s.resourceId):content.metadata
  if(!metadata||!isRecord(metadata)||typeof metadata.title!=='string')throw corrupt()
  const entry=bundle.files.find(f=>f.path==='SKILL.md');if(!entry)throw corrupt()
  const parsed=this.ports.markdown.read(entry.bytes)
  if(parsed.name!==installation.native.name)throw corrupt()
  return {installation,bundle,metadata:metadata as Record<string,unknown>,entry,parsed}
 }
 async read(owner:string,value:unknown,m:SkillAdoptionManagement):Promise<BusinessSkillEditSnapshot>{
  await this.authority(owner,m);const row=taskInput(value,['installationId']);if(!uuid(row.installationId))throw denied()
  const states=await this.adopted(owner,row.installationId,m)
  if(!states.length){const known=(await this.pool.query('select * from teloa_business_skill_edits where owner_id=$1 and scope=$2 and target_installation_id=$3',[owner,m.scope,row.installationId])).rows;if(!known.length)throw denied();for(const r of known)stored(r)}
  const source=await this.source(owner,row.installationId),basis={installationId:row.installationId,bundleHash:source.installation.bundleHash,states}
  await m.assertCurrent()
  return {installation:source.installation,title:source.metadata.title as string,description:source.parsed.description,body:source.parsed.body,business:{scope:m.scope,title:states[0]?.teamTitle??m.scope,adopted:states.length>0,expectedAdoptionDigest:sha([m.scope,basis]),usages:states.length}}
 }
 private async current(owner:string,j:Journal,m:SkillAdoptionManagement){
  await this.authority(owner,m);if(j.scope!==m.scope)throw denied()
  const states=await this.adopted(owner,j.input.installationId,m)
  if(sha([m.scope,{...j.basis,states}])!==j.input.expectedAdoptionDigest)throw conflict()
 }
 private async saveJournal(owner:string,j:Journal,m:SkillAdoptionManagement){
  await this.tx(async db=>{const prior=await this.journal(owner,j.requestId,db);if(!prior||prior.scope!==m.scope||stable(prior.input)!==stable(j.input))throw corrupt();const saved=await db.query('update teloa_business_skill_edits set target_installation_id=$3,adoption_command=$4,phase=$5,record_hash=$6,updated_at=$7 where owner_id=$1 and request_id=$2',[owner,j.requestId,j.targetInstallationId,j.adoptionCommand?JSON.stringify(j.adoptionCommand):null,j.phase,sha(j),this.identity.now()]);if(saved.rowCount!==1)throw corrupt()},()=>m.assertCurrent())
 }
 async save(owner:string,value:unknown,m:SkillAdoptionManagement):Promise<BusinessSkillEditSnapshot>{
  const result=(editsByPool.get(this.pool)??Promise.resolve()).then(()=>this.saveCurrent(owner,value,m)),marker=result.then(()=>{},()=>{})
  editsByPool.set(this.pool,marker)
  try{return await result}finally{if(editsByPool.get(this.pool)===marker)editsByPool.delete(this.pool)}
 }
 private async saveCurrent(owner:string,value:unknown,m:SkillAdoptionManagement):Promise<BusinessSkillEditSnapshot>{
  await this.authority(owner,m);const input=readBusinessSkillEditInput(value)
  // 会话级 advisory lock 跨已提交的准备、安装与采用阶段串行同一请求；断线自动释放。
  const lock=await this.pool.connect(),lockKey=stable(['business-skill-edit',owner,input.requestId])
  try{
   await lock.query('select pg_advisory_lock(hashtextextended($1,0))',[lockKey])
   let j=await this.journal(owner,input.requestId)
   if(j){if(j.scope!==m.scope||stable(j.input)!==stable(input))throw new WorkError('teloa/conflict','原技能修订请求不能更换业务、正文或采用意图。')}
   else{
    const read=await this.read(owner,{installationId:input.installationId},m),states=await this.adopted(owner,input.installationId,m)
    if(!states.length||read.business.expectedAdoptionDigest!==input.expectedAdoptionDigest||read.installation.bundleHash!==input.expectedBundleHash)throw conflict()
    const basis={installationId:input.installationId,bundleHash:input.expectedBundleHash,states}
    if(sha([m.scope,basis])!==input.expectedAdoptionDigest)throw conflict()
    j=await this.tx(async db=>{
     const parents=(await db.query('select * from teloa_business_skill_edits where owner_id=$1 and scope=$2 and target_installation_id=$3',[owner,m.scope,input.installationId])).rows
     const branchId=parents[0]?stored(parents[0]).branchId:'derived-'+sha([owner,m.scope,read.installation.source]).slice(0,32)
     await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[stable(['business-skill-branch',owner,m.scope,branchId])])
     const revision=Number((await db.query('select coalesce(max(revision),0)+1 n from teloa_business_skill_edits where owner_id=$1 and scope=$2 and branch_id=$3',[owner,m.scope,branchId])).rows[0].n)
     const journal:Journal={requestId:input.requestId,scope:m.scope,input,basis,branchId,revision,targetInstallationId:null,adoptionCommand:null,phase:'prepared',createdAt:this.identity.now()}
     await db.query('insert into teloa_business_skill_edits(owner_id,request_id,scope,source_installation_id,request_spec,basis,branch_id,revision,phase,record_hash,created_at,updated_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$11)',[owner,input.requestId,m.scope,input.installationId,JSON.stringify(input),JSON.stringify(basis),branchId,revision,'prepared',sha(journal),journal.createdAt])
     return journal
    },()=>m.assertCurrent())
   }
   if(j.phase==='prepared'){
    const fixed=j,check=()=>this.current(owner,fixed,m);await check()
    const original=await this.source(owner,input.installationId),version='1.0.'+j.revision
    const metadata={id:j.branchId,identity:{namespace:'local.'+sha(owner).slice(0,16)+'.'+sha(m.scope).slice(0,16),name:j.branchId},version,title:input.title,categories:Array.isArray(original.metadata.categories)?original.metadata.categories:[],...(original.metadata.taxonomy?{taxonomy:original.metadata.taxonomy}:{}),...(original.metadata.modelDependencies?{modelDependencies:original.metadata.modelDependencies}:{})}
    const trust:MarketSourceTrust={...normalizeMarketSourceTrust(original.bundle.trust),publisher:'本人业务修订',repository:null,signature:{status:'unverified',signer:null},review:{conclusion:'needs-review',summary:'本业务派生版本，未继承原内容审核结论'}}
    const files=original.bundle.files.map(file=>({path:file.path,bytes:file.path==='SKILL.md'?this.ports.markdown.rewrite(file.bytes,{description:input.description,body:input.body,version}):file.bytes}))
    const imported=await this.ports.market.import({ownerId:owner,kind:'human'},{kind:'atomic-skill',requestId:child(input.requestId,'import'),source:{kind:'upload',name:'业务技能修订'},metadata,trust,files},check)
    const source={kind:'atomic' as const,contentId:imported.content.id},preview=await this.ports.installations.preview(owner,{source})
    if(preview.native.name!==original.installation.native.name||preview.native.modelInvocable!==original.installation.native.modelInvocable||preview.native.userInvocable!==original.installation.native.userInvocable)throw new WorkError('teloa/forbidden','技能修订不能改变原名称或调用策略。')
    const installed=await this.ports.installations.install(owner,{requestId:child(input.requestId,'install'),source,expectedBundleHash:preview.bundleHash,...(preview.trustHash?{expectedTrustHash:preview.trustHash}:{})},check)
    j={...j,targetInstallationId:installed.installation.id,phase:'saved'};await check();await this.saveJournal(owner,j,m)
   }
   if(input.apply&&j.phase!=='applied'){
    if(!j.adoptionCommand){
     await this.current(owner,j,m)
     const source={kind:'select' as const,changes:j.basis.states.map(s=>({loadId:s.loadId,itemInstanceId:s.itemInstanceId,targetInstallationId:j!.targetInstallationId!}))},preview=await this.ports.adoptions.preview(owner,{source},m)
     if(stable(preview.changes.map(({target:_target,...state})=>state))!==stable(j.basis.states))throw conflict()
     j={...j,adoptionCommand:{requestId:child(input.requestId,'adopt'),source,expectedImpactDigest:preview.impactDigest}};await this.saveJournal(owner,j,m)
    }
    await this.ports.adoptions.change(owner,j.adoptionCommand,m)
    j={...j,phase:'applied'};await this.saveJournal(owner,j,m)
   }
   const result=await this.read(owner,{installationId:j.targetInstallationId},m);return {...result,requestId:input.requestId}
  }finally{await lock.query('select pg_advisory_unlock(hashtextextended($1,0))',[lockKey]).catch(()=>{});lock.release()}
 }
}
