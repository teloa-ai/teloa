import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {
 WorkError,isBusinessScopeKey,isResourceSpec,resourceId,marketResourceIdentityKey,readMarketLibraryEntry,
 readMarketKnowledgePreparation,readMarketKnowledgePreparationReceipt,isMarketKnowledgeSourceId,marketKnowledgeSourcePrefix as prefix,
 type MarketKnowledgePreparationReceipt,type MarketLibraryEntry,type ResourceSpec,
} from '@teloa/contract'
import {validateManifest,type MarketContent,type MarketContentStore} from '../market/content-store.ts'
import {readInstalledMarketLibraryEntries} from '../market/library.ts'
import {marketResourceArtifactHash} from '../market/resource-releases.ts'
import {lockBusinessConfiguration} from '../work/business-configuration-lock.ts'
import {assertTeamHistoryChange,assertTeamLoadChange} from '../work/team-work-lifecycle.ts'
import {artifactPurgeDeleteAdmission} from '../work/team-purge-database-admission.ts'
import {authorizeResourceActor,type ResourceSourceCatalog,type ResourceSourceContext} from './resources.ts'

const unavailable=()=>new WorkError('teloa/source-unavailable','资源库知识的固定版本或正文当前不可用。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','资源库知识与固定采用来源不一致。')
const forbidden=()=>new WorkError('teloa/forbidden','请选择本人已有的目标业务及已安装知识。')
const digest=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex')

export async function initializeMarketKnowledge(pool:Pool){
 await pool.query(`
  select pg_advisory_xact_lock(hashtextextended('teloa-market-knowledge:'||current_schema(),0));
  create table if not exists teloa_market_knowledge_versions(
   owner_id text not null,scope text not null,library_entry_id uuid not null,resource_id uuid not null unique references teloa_resources(id),
   content_id uuid not null,file_path text not null,file_hash text not null check(file_hash~'^[a-f0-9]{64}$'),
   bytes integer not null check(bytes between 0 and 131072),
   primary key(owner_id,scope,library_entry_id),
   foreign key(owner_id,library_entry_id) references teloa_market_library_entries(owner_id,id),
   foreign key(content_id,file_path) references teloa_market_files(content_id,path)
  );
  create table if not exists teloa_market_knowledge_preparations(
   owner_id text not null,request_id uuid not null,request_spec jsonb not null,receipt jsonb not null,primary key(owner_id,request_id)
  );
  create or replace function teloa_keep_market_knowledge_versions() returns trigger language plpgsql as $$
  begin
   if TG_TABLE_NAME='teloa_market_knowledge_versions' then
    ${artifactPurgeDeleteAdmission(['owner_id','scope','library_entry_id'])}
   else
    ${artifactPurgeDeleteAdmission(['owner_id','request_id'])}
   end if;
   raise exception 'market knowledge versions are immutable'; end $$;
  do $$ declare relation text;begin foreach relation in array array['teloa_market_knowledge_versions','teloa_market_knowledge_preparations'] loop
   if not exists(select 1 from pg_trigger where tgrelid=relation::regclass and tgname='teloa_keep_market_knowledge_versions') then
    execute format('create trigger teloa_keep_market_knowledge_versions before update or delete on %I for each row execute function teloa_keep_market_knowledge_versions()',relation);
   end if;
  end loop;end $$;
 `)
}

function decode(bytes:Uint8Array,hash:string,length:number){
 if(!(bytes instanceof Uint8Array)||bytes.byteLength!==length||length>128*1024||digest(bytes)!==hash)throw corrupt()
 try{return new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(bytes)}catch{throw unavailable()}
}
function fixedFile(content:MarketContent,entry:MarketLibraryEntry){
 if(content.kind!=='industry-template'||content.id!==entry.source.contentId||content.hash!==entry.source.contentHash)throw unavailable()
 const manifest=validateManifest(content.metadata),resource=manifest.resources.find(row=>row.id===entry.source.resourceId)
 if(manifest.format!=='teloa.business-package/v5'||resource?.kind!=='knowledge'||resource.source.kind!=='local'||
  resource.version!==entry.version||!resource.identity||!entry.identity||
  marketResourceIdentityKey(resource.identity)!==marketResourceIdentityKey(entry.identity))throw unavailable()
 const path=content.manifestPath.slice(0,content.manifestPath.lastIndexOf('/')+1)+resource.source.path
 const file=content.files.find(row=>row.path===path)
 if(!file||!content.provides.some(row=>row.resourceId===resource.id&&row.kind==='knowledge'&&row.version===entry.version&&row.path===path)||
  marketResourceArtifactHash('knowledge',[file],path,resource.modelDependencies)!==entry.artifactHash)throw unavailable()
 decode(file.bytes,file.hash,file.bytes.byteLength)
 return file
}

const versionJoin=`
 from teloa_market_knowledge_versions k
 join teloa_market_library_entries e on e.owner_id=k.owner_id and e.id=k.library_entry_id and e.content_id=k.content_id and e.kind='knowledge'
 join teloa_market_contents c on c.owner_id=k.owner_id and c.id=k.content_id
 join teloa_resources r on r.owner_id=k.owner_id and r.id=k.resource_id`
const versionFields='select k.*,e.entry,r.spec,r.status,c.content_hash'+versionJoin

function versionRow(row:Record<string,unknown>){
 let entry:MarketLibraryEntry
 try{entry=readMarketLibraryEntry(row.entry)}catch{throw corrupt()}
 const {identity}=entry
 if(!identity||entry.kind!=='knowledge'||entry.id!==row.library_entry_id||entry.source.contentId!==row.content_id||entry.source.contentHash!==row.content_hash||
  !resourceId(row.resource_id)||!isBusinessScopeKey(row.scope)||row.scope==='general'||!isResourceSpec(row.spec)||row.spec.title!==entry.title.trim()||
  row.spec.sourceId!==prefix+row.resource_id||row.spec.scopeIds.length!==1||row.spec.scopeIds[0]!==row.scope||row.spec.sourceVersion!==row.file_hash||
  typeof row.bytes!=='number'||!Number.isSafeInteger(row.bytes)||row.bytes<0||row.bytes>128*1024||
  row.status!=='active'&&row.status!=='withdrawn')throw corrupt()
 return {entry,identity,resourceId:row.resource_id,scope:row.scope,bytes:row.bytes,hash:row.spec.sourceVersion,status:row.status}
}

/** 包内采用也可以使用从个人资源库加入本业务的固定发行。 */
export async function readMarketKnowledgeSources(db:Pick<PoolClient,'query'>,owner:string,ids:readonly string[]){
 if(!ids.length)return []
 if(!(await db.query("select to_regclass('teloa_market_knowledge_versions') present")).rows[0]?.present)return []
 const {rows}=await db.query(versionFields+' where k.owner_id=$1 and k.resource_id=any($2::uuid[])',[owner,ids])
 return rows.map(row=>{
  const {entry,identity,resourceId,scope}=versionRow(row)
  return {resource_id:resourceId,item_local_id:entry.source.resourceId,load_id:null,scope,
   content_id:entry.source.contentId,content_hash:entry.source.contentHash,namespace:identity.namespace,name:identity.name,release_version:entry.version}
 })
}

/** 业务资料读取只取所采用的固定文件。不同团队可复用同一发行工件。 */
export class MarketKnowledgeCatalog implements ResourceSourceCatalog{
 private readonly pool:Pool
 constructor(pool:Pool){this.pool=pool}
 private actor(context?:ResourceSourceContext){
  if(!context)throw forbidden()
  authorizeResourceActor(context.actor)
  return context
 }
 private reference(row:Record<string,unknown>,context:ResourceSourceContext){
  const fixed=versionRow(row)
  authorizeResourceActor(context.actor,context.actor.ownerId,[fixed.scope])
  if(!(context.scopeIds??context.actor.scopeIds).includes(fixed.scope))throw forbidden()
  if(fixed.status==='withdrawn')throw new WorkError('teloa/resource-withdrawn','资料已撤回。')
  const {entry}=fixed
  return {id:prefix+fixed.resourceId,title:entry.title,version:fixed.hash,bytes:fixed.bytes,
   source:'market:'+entry.source.contentId+'/'+entry.source.resourceId}
 }
 async list(input?:ResourceSourceContext){
  const context=this.actor(input),scopes=(context.scopeIds??context.actor.scopeIds).filter(scope=>context.actor.scopeIds.includes(scope))
  const {rows}=await (context.client??this.pool).query(versionFields+" where k.owner_id=$1 and k.scope=any($2::text[]) and r.status='active' order by r.created_at,r.id",[context.actor.ownerId,scopes])
  return {schema:'teloa.reference-list/v1' as const,references:rows.map(row=>this.reference(row,context))}
 }
 async current(id:string,input:ResourceSourceContext){
  const context=this.actor(input)
  if(!isMarketKnowledgeSourceId(id))throw unavailable()
  const {rows}=await (context.client??this.pool).query(versionFields+' where k.owner_id=$1 and k.resource_id=$2',[context.actor.ownerId,id.slice(prefix.length)])
  if(!rows[0])throw unavailable()
  return this.reference(rows[0],context)
 }
 async read(id:string,version:string,input?:ResourceSourceContext){
  const context=this.actor(input)
  if(!isMarketKnowledgeSourceId(id))throw unavailable()
  const {rows}=await (context.client??this.pool).query(`select k.*,e.entry,r.spec,r.status,c.content_hash,f.file_hash stored_hash,f.bytes body${versionJoin}
   join teloa_market_files f on f.content_id=k.content_id and f.path=k.file_path
   where k.owner_id=$1 and k.resource_id=$2`,[context.actor.ownerId,id.slice(prefix.length)])
  const row=rows[0]
  if(!row)throw unavailable()
  const reference=this.reference(row,context)
  if(reference.version!==version)throw new WorkError('teloa/version-conflict','已加入业务的知识版本不一致。')
  if(row.stored_hash!==version)throw corrupt()
  return {schema:'teloa.reference/v1' as const,...reference,text:decode(row.body,version,reference.bytes)}
 }
 async sizes(refs:readonly {id:string;version:string}[],input:ResourceSourceContext){
  const context=this.actor(input),wanted=new Map(refs.filter(ref=>isMarketKnowledgeSourceId(ref.id)).map(ref=>[ref.id,ref.version]))
  const scopes=(context.scopeIds??context.actor.scopeIds).filter(scope=>context.actor.scopeIds.includes(scope))
  const {rows}=await (context.client??this.pool).query(versionFields+" where k.owner_id=$1 and k.scope=any($2::text[]) and r.status='active' and k.resource_id=any($3::uuid[])",
   [context.actor.ownerId,scopes,[...wanted.keys()].map(id=>id.slice(prefix.length))])
  const result=new Map<string,number>()
  for(const row of rows){
   const ref=this.reference(row,context)
   if(wanted.get(ref.id)===ref.version)result.set(ref.id+'@'+ref.version,ref.bytes)
  }
  return result
 }
}

/** 将所选固定发行加入一个现有业务，员工授权沿独立绑定管理。 */
export async function prepareMarketKnowledgeInTransaction(db:PoolClient,market:Pick<MarketContentStore,'getInTransaction'>,owner:string,input:unknown,identity:{id:()=>string;now:()=>string},assertCurrent:()=>void):Promise<MarketKnowledgePreparationReceipt>{
 const command=readMarketKnowledgePreparation(input),{scope,requestId,entryIds}=command
 await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['market-knowledge',owner,requestId])])
 assertCurrent()
 const prior=(await db.query('select receipt,request_spec=$3::jsonb same from teloa_market_knowledge_preparations where owner_id=$1 and request_id=$2',
  [owner,requestId,JSON.stringify(command)])).rows[0]
 if(prior){
  if(!prior.same)throw new WorkError('teloa/conflict','同一加入请求不能更换资料或业务。')
  await assertTeamHistoryChange(db,owner,[scope])
 }else{
  await assertTeamLoadChange(db,owner,scope)
  await lockBusinessConfiguration(db,owner,scope)
 }
 if(!(await db.query('select 1 from teloa_business_scopes where owner_id=$1 and scope=$2 for share',[owner,scope])).rowCount)throw forbidden()
 const existing=(await db.query(versionFields+' where k.owner_id=$1 and k.scope=$2 and k.library_entry_id=any($3::uuid[]) for share of r',[owner,scope,entryIds])).rows.map(versionRow)
 const byEntry=new Map(existing.map(row=>[row.entry.id,row]))
 let result:MarketKnowledgePreparationReceipt
 if(prior){
  try{result=readMarketKnowledgePreparationReceipt(prior.receipt)}catch{throw corrupt()}
  if(result.requestId!==requestId||result.scope!==scope||result.items.length!==entryIds.length||
   result.items.some((item,index)=>item.entryId!==entryIds[index]||byEntry.get(item.entryId)?.resourceId!==item.resourceId))throw corrupt()
 }else{
  const entries=await readInstalledMarketLibraryEntries(db,owner,entryIds)
  if(entries.some(entry=>entry.kind!=='knowledge'||!entry.identity))throw forbidden()
  const contents=new Map<string,MarketContent>(),items:MarketKnowledgePreparationReceipt['items']=[]
  for(const entry of entries){
   const saved=byEntry.get(entry.id)
   if(saved){
    if(saved.status==='withdrawn')throw new WorkError('teloa/resource-withdrawn','该业务中的固定知识已撤回。')
    items.push({entryId:entry.id,resourceId:saved.resourceId})
    continue
   }
   let content=contents.get(entry.source.contentId)
   if(!content){
    content=await market.getInTransaction(db,{ownerId:owner,kind:'human'},{contentId:entry.source.contentId})
    contents.set(content.id,content)
   }
   const file=fixedFile(content,entry),resourceId=identity.id()
   const value:ResourceSpec={title:entry.title.trim(),sourceId:prefix+resourceId,sourceVersion:file.hash,scopeIds:[scope]}
   await db.query("insert into teloa_resources(id,owner_id,revision,status,spec,created_at,updated_at) values($1,$2,1,'active',$3,$4,$4)",
    [resourceId,owner,JSON.stringify(value),identity.now()])
   await db.query('insert into teloa_market_knowledge_versions values($1,$2,$3,$4,$5,$6,$7,$8)',
    [owner,scope,entry.id,resourceId,content.id,file.path,file.hash,file.bytes.byteLength])
   items.push({entryId:entry.id,resourceId})
  }
  result=readMarketKnowledgePreparationReceipt({requestId,scope,items})
  await db.query('insert into teloa_market_knowledge_preparations values($1,$2,$3,$4)',
   [owner,requestId,JSON.stringify(command),JSON.stringify(result)])
 }
 assertCurrent()
 return result
}
