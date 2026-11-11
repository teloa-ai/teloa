import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {
 WorkError,compareSemver,industryAutomaticUpdateAllowsVersion,industryAutomaticUpdateReasons,
 industryAutomaticUpdateUuid as uuid,industryUpdateCanonical,marketResourceIdentityKey,readIndustryAutomaticUpdatePolicy,
 readIndustryAutomaticUpdateView,taskInput,
 type IndustryAutomaticUpdateObservation,type IndustryAutomaticUpdatePolicy,type IndustryAutomaticUpdateReason,type IndustryAutomaticUpdateView,
} from '@teloa/contract'
import {validateManifest,type MarketContent,type MarketContentStore,type MarketImportSource} from '../market/content-store.ts'
import type {IndustryLoadRecord,IndustryLoadService} from './industry-loads.ts'
import {automaticIndustryUpgradeChoices,automaticUpgradeReview} from './industry-automatic-update-checks.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {planSelectedLoad} from './plan-industry-selection.ts'

type PolicyRow={owner_id:string;scope:string;package_key:string;revision:number;anchor_load_id:string;policy:unknown;observation:unknown}
type Target=Pick<IndustryLoadRecord,'id'|'scope'|'mappingHash'|'templateVersion'|'templateId'|'contentId'>
type Candidate={id:string;version:string}
type Ports={
 loads:Pick<IndustryLoadService,'source'|'getInTransaction'|'upgrade'>
 market:Pick<MarketContentStore,'getInTransaction'|'importSourcesInTransaction'>
 readiness:(db:PoolClient,owner:string,scope:string)=>Promise<readonly {message:string}[]>
}
const stable=industryUpdateCanonical
const hash=(v:unknown)=>createHash('sha256').update(stable(v)).digest('hex')
const human=(ownerId:string)=>({ownerId,kind:'human' as const})
const stale=()=>new WorkError('teloa/version-conflict','自动采用设置或目标加载已变化，请重新读取。')
const missing=()=>new WorkError('teloa/forbidden','所选团队包不属于当前本人或已经不可用。')
function requestId(policy:PolicyRow,loadId:string,candidateId:string){
 const value=hash(['teloa.industry-automatic-update/v1',policy.owner_id,policy.scope,policy.package_key,policy.revision,loadId,candidateId])
 return `${value.slice(0,8)}-${value.slice(8,12)}-5${value.slice(13,16)}-a${value.slice(17,20)}-${value.slice(20,32)}`
}
function upstream(source:MarketImportSource){
 if(source.kind==='github'){
  const owner=source.owner.toLowerCase(),repo=source.repo.toLowerCase(),path=source.path??''
  return {key:stable(['github',owner,repo,path]),label:owner+'/'+repo+(path?'/'+path:'')}
 }
 if(source.kind==='catalog')return {key:stable(['catalog',source.entryId]),label:'Teloa · '+source.entryId}
 return undefined
}
function packageKey(content:MarketContent){
 if(content.kind!=='industry-template')return undefined
 const manifest=validateManifest(content.metadata)
 return manifest.format==='teloa.business-package/v5'&&manifest.purpose==='team'&&manifest.identity?
  marketResourceIdentityKey(manifest.identity):undefined
}

export async function initializeIndustryAutomaticUpdates(pool:Pool):Promise<void>{
 await pool.query(`create table if not exists teloa_industry_automatic_update_policies(
  owner_id text not null,scope text not null,package_key text not null,revision integer not null check(revision>0),
  anchor_load_id uuid not null,policy jsonb,request_id uuid not null,request_hash text not null,
  observation jsonb,checked_at timestamptz,
  primary key(owner_id,scope,package_key,revision),unique(owner_id,request_id)
 );
 create index if not exists teloa_industry_upgrade_successors on teloa_industry_loads(owner_id,supersedes) where supersedes is not null;
 create index if not exists teloa_market_import_content_sources on teloa_market_imports(owner_id,content_id);`)
}

/** 自动采用仅消费已取得且可核对来源的固定发布版本。批准范围和采用回执均持久保存。 */
export class IndustryAutomaticUpdateService{
 readonly pool:Pool
 readonly ports:Ports
 constructor(pool:Pool,ports:Ports){this.pool=pool;this.ports=ports}
 private async tx<T>(operation:(db:PoolClient)=>Promise<T>,assertCurrent?:()=>void):Promise<T>{
  const db=await this.pool.connect()
  try{await db.query('begin');const result=await operation(db);assertCurrent?.();await db.query('commit');return result}
  catch(error){await db.query('rollback').catch(()=>{});throw error}
  finally{db.release()}
 }
 private async content(db:PoolClient,owner:string,load:IndustryLoadRecord){
  const value=await this.ports.market.getInTransaction(db,human(owner),{contentId:load.contentId})
  if(value.hash!==load.contentHash)throw new WorkError('teloa/source-unavailable','团队包的固定内容已变化。')
  return value
 }
 private async sources(db:PoolClient,owner:string,content:MarketContent){
  const sources=(await this.ports.market.importSourcesInTransaction(db,human(owner),content)).flatMap(source=>{
   const value=upstream(source)
   return value?[value]:[]
  })
  return [...new Map(sources.map(value=>[value.key,value])).values()].sort((a,b)=>a.label.localeCompare(b.label))
 }
 private async policy(db:PoolClient,owner:string,scope:string,key:string):Promise<PolicyRow|undefined>{
  return (await db.query(`select * from teloa_industry_automatic_update_policies where owner_id=$1 and scope=$2 and package_key=$3
   order by revision desc limit 1`,[owner,scope,key])).rows[0] as PolicyRow|undefined
 }
 // 恢复和重新安装使用不同血缘。原自动采用设置不会覆盖本人执行的回滚。
 private async target(db:PoolClient,policy:PolicyRow,selectedLoadId?:string):Promise<Target|undefined>{
  const rows=(await db.query(`with recursive lineage(id) as (
   select $3::uuid
   union
   select l.id from teloa_industry_loads l join lineage p on l.supersedes=p.id
    where l.owner_id=$1 and l.scope=$2 and l.restores is null
  )
  select l.id,l.scope,l.mapping_hash as "mappingHash",l.template_version as "templateVersion",l.template_id as "templateId",l.content_id as "contentId"
  from lineage p join teloa_industry_loads l on l.id=p.id where l.owner_id=$1 and l.scope=$2 and l.status='active'
   and ($4::uuid is null or exists(select 1 from lineage where id=$4))
  order by l.id limit 2`,[policy.owner_id,policy.scope,policy.anchor_load_id,selectedLoadId??null])).rows as Target[]
  return rows.length===1?rows[0]:undefined
 }
 async get(owner:string,value:unknown):Promise<IndustryAutomaticUpdateView>{
  const row=taskInput(value,['loadId'])
  if(!uuid(row.loadId))throw missing()
  return this.tx(async db=>{
   const load=await this.ports.loads.getInTransaction(db,owner,{loadId:row.loadId}),content=await this.content(db,owner,load)
   const key=packageKey(content),sources=key?(await this.sources(db,owner,content)).map(({key,label})=>({key,label})):[]
   const saved=key?await this.policy(db,owner,load.scope,key):undefined
   const applies=saved?.policy?await this.target(db,saved,load.id):undefined
   const activeLoadId=applies?.id??(load.status==='active'?load.id:null)
   return readIndustryAutomaticUpdateView({loadId:load.id,activeLoadId,version:saved?.revision??0,sources,
    policy:applies&&applies.id===load.id?saved!.policy:null,observation:applies?saved!.observation:null})
  })
 }
 async set(owner:string,value:unknown,assertCurrent?:()=>void):Promise<{loadId:string;version:number;policy:IndustryAutomaticUpdatePolicy|null}>{
  const row=taskInput(value,['requestId','loadId','expectedVersion','policy'])
  if(!uuid(row.loadId)||!uuid(row.requestId)||!Number.isSafeInteger(row.expectedVersion)||Number(row.expectedVersion)<0)throw stale()
  const policy=row.policy===null?null:readIndustryAutomaticUpdatePolicy(row.policy),spec=hash({...row,policy})
  return this.tx(async db=>{
   const scope=(await db.query('select scope from teloa_industry_loads where owner_id=$1 and id=$2',[owner,row.loadId])).rows[0]?.scope
   if(!scope)throw missing()
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[stable(['industry-automatic-update-request',owner,row.requestId])])
   await lockBusinessConfiguration(db,owner,scope)
   const previous=(await db.query('select * from teloa_industry_automatic_update_policies where owner_id=$1 and request_id=$2',[owner,row.requestId])).rows[0]
   if(previous){
    if(previous.request_hash!==spec||previous.anchor_load_id!==row.loadId)throw stale()
    return {loadId:previous.anchor_load_id,version:previous.revision,policy:previous.policy===null?null:readIndustryAutomaticUpdatePolicy(previous.policy)}
   }
   const load=await this.ports.loads.getInTransaction(db,owner,{loadId:row.loadId})
   if(load.status!=='active'||load.scope!==scope)throw stale()
   const content=await this.content(db,owner,load),key=packageKey(content)
   if(!key)throw new WorkError('teloa/invalid-input','请选择有固定发行身份的 v5 团队包。')
   const current=await this.policy(db,owner,scope,key)
   if((current?.revision??0)!==row.expectedVersion)throw stale()
   if(policy&&(!(await this.sources(db,owner,content)).some(source=>source.key===policy.sourceKey)||compareSemver(policy.maximumVersion,load.templateVersion)<=0))
    throw new WorkError('teloa/invalid-input','请选择原包的已核对上游，并设置包含更高版本的范围。')
   const revision=Number(row.expectedVersion)+1
   await db.query(`insert into teloa_industry_automatic_update_policies(owner_id,scope,package_key,revision,anchor_load_id,policy,request_id,request_hash)
    values($1,$2,$3,$4,$5,$6,$7,$8)`,[owner,scope,key,revision,load.id,policy?JSON.stringify(policy):null,row.requestId,spec])
   return {loadId:load.id,version:revision,policy}
  },assertCurrent)
 }

 private async candidate(db:PoolClient,load:Target,saved:PolicyRow,policy:IndustryAutomaticUpdatePolicy){
  const {owner_id:owner,package_key:key}=saved,[namespace,name]=key.split('/')
  // 已保存的来源用于低成本筛选。实际提交重新读取两端工件并核对原导入回执。
  const [kind,first,second='',path='']=JSON.parse(policy.sourceKey) as string[]
  if((kind!=='github'&&kind!=='catalog')||!first)throw new WorkError('teloa/storage-corrupt','自动采用保存的来源不一致。')
  const rows=(await db.query(`select c.id,c.version from teloa_market_contents c join teloa_market_resource_sources r
    on r.owner_id=c.owner_id and r.content_id=c.id and r.local_id='$package'
   where c.owner_id=$1 and c.logical_id=$2 and c.kind='industry-template' and c.metadata->>'format'='teloa.business-package/v5' and c.metadata->>'purpose'='team'
    and c.metadata->>'scope'=$7 and r.namespace=$8 and r.name=$9
   and exists(select 1 from teloa_market_imports i where i.owner_id=c.owner_id and i.content_id=c.id and i.source->>'kind'=$3
    and case when $3='github' then lower(i.source->>'owner')=$4 and lower(i.source->>'repo')=$5 and coalesce(i.source->>'path','')=$6
    else i.source->>'entryId'=$4 end)
   order by c.created_at desc,c.id limit 501`,[owner,load.templateId,kind,first,second,path,saved.scope,namespace,name])).rows as Candidate[]
  if(rows.length>500)throw new WorkError('teloa/conflict','此上游的固定候选版本超过单次核对上限。')
  const eligible=rows.filter(row=>industryAutomaticUpdateAllowsVersion(policy,row.version,load.templateVersion))
   .sort((a,b)=>compareSemver(b.version,a.version))
  if(!eligible.length)return undefined
  const next=eligible[0]!,ambiguous=!!eligible[1]&&compareSemver(next.version,eligible[1].version)===0
  return {next,ambiguous}
 }
 private async observe(db:Pick<PoolClient,'query'>,saved:PolicyRow,observation?:IndustryAutomaticUpdateObservation,loadId?:string){
  await db.query(`update teloa_industry_automatic_update_policies p set checked_at=now(),
   observation=case when $5::jsonb is not null and ($6::uuid is null or exists(select 1 from teloa_industry_loads where owner_id=$1 and id=$6 and status='active'))
    then $5 else observation end
   where p.owner_id=$1 and p.scope=$2 and p.package_key=$3 and p.revision=$4`,
  [saved.owner_id,saved.scope,saved.package_key,saved.revision,observation?JSON.stringify(observation):null,loadId??null])
 }
 private async adopt(saved:PolicyRow,load:Target,candidate:Candidate,policy:IndustryAutomaticUpdatePolicy,signal:AbortSignal){
  const {owner_id:owner,scope,package_key:key}=saved
  const read=this.ports.loads.source.content
  if(!read)throw automaticUpgradeReview('dependencies','团队包固定内容读取暂不可用。')
  const [before,after]=await Promise.all([read(owner,load.contentId),read(owner,candidate.id)])
  const choices=automaticIndustryUpgradeChoices(before,after,policy)
  const command={requestId:requestId(saved,load.id,candidate.id),loadId:load.id,candidateContentId:candidate.id,expectedMappingHash:load.mappingHash,choices}
  signal.throwIfAborted()
  await this.ports.loads.upgrade(owner,command,{policyVersion:saved.revision,policy,
   beforeUpgrade:async(db,current,next)=>{
    signal.throwIfAborted()
    const active=await this.policy(db,owner,scope,key)
    if(active?.revision!==saved.revision||stable(active.policy)!==stable(policy)||(await this.target(db,active))?.id!==current.id||
     current.id!==load.id||next.id!==candidate.id||!industryAutomaticUpdateAllowsVersion(policy,next.version,current.templateVersion))throw stale()
    const original=await this.content(db,owner,current),incoming=await this.ports.market.getInTransaction(db,human(owner),{contentId:next.id})
    if(incoming.hash!==next.hash||packageKey(incoming)!==key||packageKey(original)!==key||
     !(await this.sources(db,owner,incoming)).some(source=>source.key===policy.sourceKey)||
     !(await this.sources(db,owner,original)).some(source=>source.key===policy.sourceKey))throw automaticUpgradeReview('source','原包与候选无法核对到同一个已允许的上游。')
    if(original.trustHash!==incoming.trustHash||incoming.trust.signature.status==='invalid'||incoming.trust.review.conclusion==='rejected')
     throw automaticUpgradeReview('permissions','信任说明或权限需求发生变化，需要人工核对。')
    const blockers=await this.ports.readiness(db,owner,scope)
    if(blockers.length)throw automaticUpgradeReview('dependencies','团队的必需资源、凭据或员工授权尚未就绪。')
    if((await db.query(`select 1 from teloa_plans p join teloa_industry_plan_sources s on s.plan_id=p.id and s.owner_id=p.owner_id
     where p.owner_id=$1 and ${planSelectedLoad()}=$2 and p.state<>'archived' and p.trigger_retirement is null limit 1`,[owner,current.id])).rowCount)
     throw automaticUpgradeReview('plans','升级将影响包内已有计划的触发，需要人工核对。')
   },
   afterUpgrade:async(db,successor)=>{
    signal.throwIfAborted()
    await this.observe(db,saved,{candidateVersion:successor.templateVersion,state:'adopted'})
   },
  })
 }
 async pump(owner:string,signal:AbortSignal):Promise<void>{
  signal.throwIfAborted()
  const rows=(await this.pool.query(`select * from (
    select distinct on (scope,package_key) * from teloa_industry_automatic_update_policies
     where owner_id=$1 order by scope,package_key,revision desc
   ) current where policy is not null order by checked_at nulls first,scope,package_key limit 16`,[owner])).rows as PolicyRow[]
  const failures:unknown[]=[]
  for(const saved of rows){
   signal.throwIfAborted()
   try{
    const policy=readIndustryAutomaticUpdatePolicy(saved.policy)
    const pending=await this.tx(async db=>{
     const load=await this.target(db,saved)
     const found=load?await this.candidate(db,load,saved,policy):undefined
     return load&&found?{load,...found}:undefined
    })
    if(!pending){await this.observe(this.pool,saved);continue}
    const {load,next,ambiguous}=pending
    try{
     if(ambiguous)throw automaticUpgradeReview('ambiguous','同版本存在多个固定工件，请人工选择。')
     await this.adopt(saved,load,next,policy,signal)
    }catch(error){
     if(signal.aborted||!(error instanceof WorkError))throw error
     const detail=error.details?.automaticUpdateReason
     const reason=typeof detail==='string'&&(industryAutomaticUpdateReasons as readonly string[]).includes(detail)?detail as IndustryAutomaticUpdateReason:
      error.code==='teloa/dependency-unavailable'?'dependencies':error.code==='teloa/source-unavailable'?'source':'conflict'
     await this.observe(this.pool,saved,{candidateVersion:next.version,state:'review',reason},load.id)
    }
   }catch(error){
    if(signal.aborted)throw error
    failures.push(error)
    await this.observe(this.pool,saved).catch(()=>{})
   }
  }
  if(failures.length)throw failures[0]
 }
}
