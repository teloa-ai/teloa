import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,industryUpdateCanonical,readMarketLibraryTarget,readMarketLibraryInstallRequest,readMarketLibraryList,readMarketLibraryReceiptRequest,readMarketLibraryEntry,readMarketLibraryInstallReceipt,readMarketTaxonomy,readMarketResourceIdentity,type MarketLibraryEntry,type MarketLibraryItem,type MarketLibraryInspection,type MarketLibraryReceipt,type MarketLibraryInstall,type MarketLibraryBatchInstall,type MarketLibraryInstallRequest,type MarketLibraryBatchReceipt,type MarketLibraryInstallReceipt,type MarketLibraryPage,type MarketLibraryKind,type MarketResourceIdentity} from '@teloa/contract'
import {validateManifest,type MarketContent,type MarketContentStore} from './content-store.ts'
import {prepareMarketKnowledgeInTransaction} from '../capabilities/market-knowledge.ts'

type Candidate=Omit<MarketLibraryItem,'installed'>&{source:MarketLibraryEntry['source']}
type LibraryAdoptions=Pick<MarketLibraryPage,'configurationAdoptions'|'moduleAdoptions'>
const digest=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
const corrupt=()=>new WorkError('teloa/storage-corrupt','个人资源库记录与固定安装身份不一致。')
const keyOf=(row:Pick<MarketLibraryEntry,'identity'|'kind'|'version'|'artifactHash'|'source'>)=>digest(row.identity?{identity:row.identity,kind:row.kind,version:row.version,artifactHash:row.artifactHash}:{legacy:row.source,kind:row.kind,version:row.version,artifactHash:row.artifactHash})
function stored(row:Record<string,unknown>,owner:string):MarketLibraryEntry{
 try{
  const value=readMarketLibraryEntry(row.entry)
  if(row.owner_id!==owner||row.id!==value.id||row.resource_key!==value.resourceKey||row.kind!==value.kind||row.title!==value.title||row.content_id!==value.source.contentId||!(row.installed_at instanceof Date)||row.installed_at.toISOString()!==value.installedAt||keyOf(value)!==value.resourceKey)throw corrupt()
  return value
 }catch{throw corrupt()}
}

export async function readInstalledMarketLibraryEntries(db:Pick<Pool,'query'>,owner:string,ids:readonly string[]):Promise<MarketLibraryEntry[]>{
 const {rows}=await db.query('select * from teloa_market_library_entries where owner_id=$1 and id=any($2::uuid[]) order by id',[owner,ids])
 if(rows.length!==ids.length)throw new WorkError('teloa/not-found','所选资源尚未安装到本人的资源库。')
 return rows.map(row=>stored(row,owner))
}

export async function readInstalledMarketReleases(db:Pick<Pool,'query'>,owner:string,identities:readonly MarketResourceIdentity[]):Promise<MarketLibraryEntry[]>{
 if(!identities.length)return []
 const {rows}=await db.query("select * from teloa_market_library_entries where owner_id=$1 and entry->'identity'=any($2::jsonb[]) order by installed_at desc,id desc",
  [owner,identities.map(identity=>JSON.stringify(identity))])
 return rows.map(row=>stored(row,owner))
}

export async function initializeMarketLibrary(pool:Pool):Promise<void>{
 await pool.query(`
 create table if not exists teloa_market_library_entries(
  owner_id text not null,id uuid not null,resource_key text not null check(resource_key ~ '^[0-9a-f]{64}$'),
  kind text not null,title text not null,content_id uuid not null,entry jsonb not null check(jsonb_typeof(entry)='object'),installed_at timestamptz not null,
  primary key(owner_id,id),unique(owner_id,resource_key),foreign key(owner_id,content_id) references teloa_market_contents(owner_id,id));
 create index if not exists teloa_market_library_order on teloa_market_library_entries(owner_id,installed_at desc,id desc);
 create index if not exists teloa_market_library_kind_order on teloa_market_library_entries(owner_id,kind,installed_at desc,id desc);
 create index if not exists teloa_market_library_application_identity on teloa_market_library_entries(owner_id,(entry->'identity'),id) where kind='application';
 create table if not exists teloa_market_library_receipts(
  owner_id text not null,request_id uuid not null,spec_hash text not null check(spec_hash ~ '^[0-9a-f]{64}$'),
  result jsonb not null check(jsonb_typeof(result)='object'),created_at timestamptz not null,primary key(owner_id,request_id));
 do $$ declare relation text; begin
 foreach relation in array array['teloa_market_library_entries','teloa_market_library_receipts'] loop
 if not exists(select 1 from pg_trigger where tgrelid=relation::regclass and tgname='teloa_market_resource_immutable') then
 execute format('create trigger teloa_market_resource_immutable before update or delete on %I for each row execute function teloa_market_resource_immutable()',relation);
 end if; end loop; end $$;
 `)
}

/** 保存个人安装记录，并按明确选择准备业务所用的固定资源。 */
export class MarketLibraryService{
 private readonly pool:Pool;private readonly market:Pick<MarketContentStore,'getInTransaction'>;private readonly identity:{id:()=>string;now:()=>string}
 private readonly listAdoptions:((db:PoolClient,owner:string)=>Promise<LibraryAdoptions>)|undefined
 constructor(pool:Pool,market:Pick<MarketContentStore,'getInTransaction'>,identity:{id:()=>string;now:()=>string},listAdoptions?:MarketLibraryService['listAdoptions']){
  this.pool=pool;this.market=market;this.identity=identity;this.listAdoptions=listAdoptions
 }
 async prepareKnowledge(owner:string,input:unknown,assertCurrent:()=>void){
  assertCurrent()
  return this.tx(owner,false,db=>prepareMarketKnowledgeInTransaction(db,this.market,owner,input,this.identity,assertCurrent))
 }
 private async tx<T>(owner:string,readOnly:boolean,operation:(db:PoolClient)=>Promise<T>):Promise<T>{
  if(typeof owner!=='string'||!owner.trim()||owner.length>128)throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  const db=await this.pool.connect().catch(()=>{throw new WorkError('teloa/storage-unavailable','个人资源库暂不可用。')})
  try{await db.query(readOnly?'begin isolation level repeatable read read only':'begin');const result=await operation(db);await db.query('commit');return result}
  catch(error){await db.query('rollback').catch(()=>{});if(error instanceof WorkError)throw error;throw new WorkError('teloa/storage-unavailable','个人资源库操作未完成。')}
  finally{db.release()}
 }
 private async candidates(db:PoolClient,owner:string,target:{contentId:string;contentHash:string},lock:boolean):Promise<Candidate[]>{
  const actor={ownerId:owner,kind:'human'} as const,content=await this.market.getInTransaction(db,actor,{contentId:target.contentId},lock)
  if(content.ownerId!==owner||content.id.toLowerCase()!==target.contentId)throw new WorkError('teloa/forbidden','安装来源不属于当前本人。')
  if(content.hash!==target.contentHash)throw new WorkError('teloa/source-unavailable','资源库安装必须使用已核对的固定内容。')
  const definitions=content.kind==='atomic-skill'?[{id:content.logicalId,kind:'skill' as const,title:content.metadata.title as string,version:content.version,taxonomy:content.metadata.taxonomy}]:validateManifest(content.metadata).resources
  const sources=new Map<string,MarketContent>([[content.id,content]]),resolved:{definition:typeof definitions[number];content:MarketContent;resourceId:string}[]=[]
  for(const definition of definitions){
   const ref=content.references.find(row=>row.resourceId===definition.id)
   if(ref){
    const sourceId=ref.sourceContentId.toLowerCase();let source=sources.get(sourceId)
    if(!source){source=await this.market.getInTransaction(db,actor,{contentId:sourceId},lock);if(source.ownerId!==owner||source.id.toLowerCase()!==sourceId)throw new WorkError('teloa/forbidden','模块来源不属于当前本人。');sources.set(sourceId,source)}
    resolved.push({definition,content:source,resourceId:ref.sourceResourceId})
   }else if(content.provides.some(row=>row.resourceId===definition.id))resolved.push({definition,content,resourceId:definition.id})
  }
  const releases=(await db.query(`select s.content_id,s.local_id,s.namespace,s.name,s.version,i.kind,r.artifact_hash
   from teloa_market_resource_sources s join teloa_market_resource_releases r using(owner_id,namespace,name,version)
   join teloa_market_resource_identities i using(owner_id,namespace,name)
   where s.owner_id=$1 and s.content_id=any($2::uuid[])`,[owner,[...sources.keys()]])).rows
  return resolved.map(({definition,content:sourceContent,resourceId})=>{
   const release=releases.find(row=>row.content_id===sourceContent.id&&row.local_id===resourceId)
   if(release&&(release.kind!==definition.kind||release.version!==definition.version))throw corrupt()
   const source={contentId:sourceContent.id,contentHash:sourceContent.hash,resourceId},fixed={kind:definition.kind as MarketLibraryKind,version:definition.version,artifactHash:release?.artifact_hash??sourceContent.hash,source,...(release?{identity:readMarketResourceIdentity({namespace:release.namespace,name:release.name})}:{})}
   return {localId:definition.id,title:definition.title,...(definition.taxonomy===undefined?{}:{taxonomy:readMarketTaxonomy(definition.taxonomy)}),...fixed,resourceKey:keyOf(fixed)}
  })
 }
 private async installed(db:PoolClient,owner:string,keys:string[]):Promise<Map<string,MarketLibraryEntry>>{
  const rows=(await db.query('select * from teloa_market_library_entries where owner_id=$1 and resource_key=any($2::text[])',[owner,keys])).rows
  return new Map(rows.map(row=>{const entry=stored(row,owner);return [entry.resourceKey,entry]}))
 }
 async inspect(owner:string,input:unknown):Promise<MarketLibraryInspection>{
  const target=readMarketLibraryTarget(input)
  return this.tx(owner,true,async db=>{
   const candidates=await this.candidates(db,owner,target,false),installed=await this.installed(db,owner,candidates.map(row=>row.resourceKey))
   return {...target,items:candidates.map(({source:_source,...row})=>({...row,installed:installed.get(row.resourceKey)??null}))}
  })
 }
 private readInstallReceipt(row:Record<string,unknown>,owner:string,requestId:string):MarketLibraryInstallReceipt{
  try{
   const result=readMarketLibraryInstallReceipt(row.result)
   const selection=({contentId,contentHash,resources}:Pick<MarketLibraryReceipt,'contentId'|'contentHash'|'resources'>)=>
    ({contentId,contentHash,resourceIds:resources.map(resource=>resource.localId)})
   const spec=readMarketLibraryInstallRequest('targets'in result
    ?{requestId:result.requestId,targets:result.targets.map(selection)}
    :{requestId:result.requestId,...selection(result)})
   if(row.owner_id!==owner||row.request_id!==requestId||result.requestId!==requestId||row.spec_hash!==digest(spec)||!(row.created_at instanceof Date)||row.created_at.toISOString()!==result.createdAt)throw corrupt()
   return result
  }catch{throw corrupt()}
 }
 async install(owner:string,input:MarketLibraryInstall,assertCurrent?:()=>void):Promise<MarketLibraryReceipt>
 async install(owner:string,input:MarketLibraryBatchInstall,assertCurrent?:()=>void):Promise<MarketLibraryBatchReceipt>
 async install(owner:string,input:MarketLibraryInstallRequest,assertCurrent?:()=>void):Promise<MarketLibraryInstallReceipt>
 async install(owner:string,input:unknown,assertCurrent?:()=>void):Promise<MarketLibraryInstallReceipt>
 async install(owner:string,input:unknown,assertCurrent:()=>void=()=>{}):Promise<MarketLibraryInstallReceipt>{
  const request=readMarketLibraryInstallRequest(input),specHash=digest(request)
  return this.tx(owner,false,async db=>{
   assertCurrent()
   await db.query("select pg_advisory_xact_lock(hashtextextended('teloa.market-library:'||$1,0))",[owner])
   assertCurrent()
   const prior=(await db.query('select * from teloa_market_library_receipts where owner_id=$1 and request_id=$2',[owner,request.requestId])).rows[0]
   if(prior){if(prior.spec_hash!==specHash)throw new WorkError('teloa/conflict','同一安装请求不能更换模块或来源。');return this.readInstallReceipt(prior,owner,request.requestId)}
   const targets='targets'in request?request.targets:[request],selected:{contentId:string;contentHash:string;candidates:Candidate[]}[]=[]
   for(const target of targets){
    const rows=new Map((await this.candidates(db,owner,target,true)).map(row=>[row.localId,row]))
    const candidates=target.resourceIds.map(id=>{
     const row=rows.get(id)
     if(!row)throw new WorkError('teloa/source-unavailable','所选模块没有可安装的固定内容。')
     return row
    })
    selected.push({contentId:target.contentId,contentHash:target.contentHash,candidates})
   }
   const now=this.identity.now(),existing=await this.installed(db,owner,selected.flatMap(group=>group.candidates.map(row=>row.resourceKey)))
   const created:MarketLibraryEntry[]=[]
   const installed=selected.map(({candidates,...target})=>({...target,resources:candidates.map(candidate=>{
     let entry=existing.get(candidate.resourceKey)
     if(!entry){
      const {localId:_localId,...fields}=candidate
      entry=readMarketLibraryEntry({id:this.identity.id(),...fields,installedAt:now})
      created.push(entry)
      existing.set(entry.resourceKey,entry)
     }
     return {localId:candidate.localId,entry}
    }),
   }))
   const common={requestId:request.requestId,createdAt:now}
   const result='targets'in request?{...common,targets:installed}:{...common,...installed[0]!}
   assertCurrent()
   if(created.length)await db.query(`insert into teloa_market_library_entries(owner_id,id,resource_key,kind,title,content_id,entry,installed_at)
    select $1,(x->>'id')::uuid,x->>'resourceKey',x->>'kind',x->>'title',(x->'source'->>'contentId')::uuid,x,(x->>'installedAt')::timestamptz
    from jsonb_array_elements($2::jsonb) x`,[owner,JSON.stringify(created)])
   assertCurrent()
   await db.query('insert into teloa_market_library_receipts(owner_id,request_id,spec_hash,result,created_at) values($1,$2,$3,$4,$5)',[owner,request.requestId,specHash,JSON.stringify(result),now])
   assertCurrent();return result
  })
 }
 async receipt(owner:string,input:unknown):Promise<MarketLibraryInstallReceipt>{
  const {requestId}=readMarketLibraryReceiptRequest(input)
  return this.tx(owner,true,async db=>{const row=(await db.query('select * from teloa_market_library_receipts where owner_id=$1 and request_id=$2',[owner,requestId])).rows[0];if(!row)throw new WorkError('teloa/not-found','未找到该资源库安装请求。');return this.readInstallReceipt(row,owner,requestId)})
 }
 async list(owner:string,input:unknown):Promise<MarketLibraryPage>{
  const request=readMarketLibraryList(input)
  return this.tx(owner,true,async db=>{
   const filter="owner_id=$1 and ($2::text is null or kind=$2) and ($3='' or position(lower($3) in lower(title||' '||coalesce(entry->'identity'->>'namespace','')||' '||coalesce(entry->'identity'->>'name',''))) > 0)",params=[owner,request.kind??null,request.query]
   let before:Record<string,unknown>|undefined
   if(request.cursor){before=(await db.query('select * from teloa_market_library_entries where '+filter+' and id=$4',[...params,request.cursor])).rows[0];if(!before)throw new WorkError('teloa/not-found','资源库分页位置不属于当前筛选。');stored(before,owner)}
   const total=Number((await db.query('select count(*) total from teloa_market_library_entries where '+filter,params)).rows[0].total)
   const rows=(await db.query('select * from teloa_market_library_entries where '+filter+' and ($4::timestamptz is null or (installed_at,id)<($4,$5::uuid)) order by installed_at desc,id desc limit $6',[...params,before?.installed_at??null,before?.id??null,request.limit+1])).rows
   const items=rows.slice(0,request.limit).map(row=>stored(row,owner))
   const adoptions=!request.cursor&&!request.kind&&!request.query?await this.listAdoptions?.(db,owner):undefined
   return {items,total,nextCursor:rows.length>request.limit?items.at(-1)!.id:null,...adoptions}
  })
 }
}
