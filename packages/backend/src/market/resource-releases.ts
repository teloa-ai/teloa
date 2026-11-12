import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,industryUpdateCanonical,readMarketResourceIdentity,marketResourceIdentityKey,type MarketResourceIdentity} from '@teloa/contract'
import type {MarketContent,MarketResourceKind} from './content-store.ts'

/** 不可变发行事实；既不是个人资源库安装，也不是团队采用或员工授权。 */
export type MarketResourceRelease={identity:MarketResourceIdentity;kind:MarketResourceKind|'business-package';version:string;artifactHash:string}
export type MarketResourceSource={contentId:string;contentHash:string;resourceId:string}
export const marketResourceSourceKey=(source:MarketResourceSource)=>source.contentId+':'+source.resourceId+':'+source.contentHash
type Claim=MarketResourceRelease&{localId:string;artifact:unknown}
type Reference={localId:string;identity:MarketResourceIdentity;kind:MarketResourceKind;version:string;sourceContentId:string;sourceResourceId:string}
type Definition={id:string;identity:MarketResourceIdentity;kind:MarketResourceKind;version:string;source:{kind:'local';path:string}|{kind:'public';id:string;version:string};modelDependencies?:unknown}
const corrupt=()=>new WorkError('teloa/storage-corrupt','资源不可变版本与固定来源不一致，已停止读取。')
const canonical=industryUpdateCanonical
const hash=(value:unknown)=>createHash('sha256').update(canonical(value)).digest('hex')
const order=(a:string,b:string)=>a<b?-1:a>b?1:0
const rootOf=(path:string)=>path.slice(0,path.lastIndexOf('/')+1)
const releaseKey=(row:{identity:MarketResourceIdentity;version:string})=>marketResourceIdentityKey(row.identity)+'@'+row.version

/** 仅接受已核验的文件摘要；导入登记与只读远程目录共用工件规范。 */
export function marketResourceArtifact(kind:MarketResourceKind,input:readonly {path:string;hash:string}[],entry:string,modelDependencies?:unknown){
 const root=rootOf(entry),selected=input.filter(file=>kind==='skill'?file.path.startsWith(root):file.path===entry)
 if(!selected.length||kind==='skill'&&(entry.slice(root.length)!=='SKILL.md'||selected.filter(file=>file.path.split('/').at(-1)==='SKILL.md').length!==1))throw new WorkError('teloa/invalid-input','有稳定身份的 Skill 必须使用独立目录，且该目录只含一个 SKILL.md 入口。')
 const files=selected.map(file=>[kind==='skill'?file.path.slice(root.length):'definition',file.hash]).sort(([a],[b])=>order(a!,b!))
 return {format:'teloa.resource-artifact/v1',kind,files,modelDependencies:modelDependencies??[]}
}
export const marketResourceArtifactHash=(...input:Parameters<typeof marketResourceArtifact>)=>hash(marketResourceArtifact(...input))

/** 输入须来自 content-store 已按原始字节复验的内容。旧格式只保留原有固定来源，不猜测稳定身份。 */
function candidates(content:MarketContent):{claims:Claim[];references:Reference[]}{
 const claims:Claim[]=[],references:Reference[]=[]
 const add=(localId:string,identity:MarketResourceIdentity,kind:Claim['kind'],version:string,artifact:unknown)=>claims.push({localId,identity:readMarketResourceIdentity(identity),kind,version,artifact,artifactHash:hash(artifact)})
 const resource=(localId:string,identity:MarketResourceIdentity,kind:MarketResourceKind,version:string,entry:string,modelDependencies?:unknown)=>{
  // 包内 localId、标题、展示分类及外层目录不是执行定义。Skill 的材料和模型要求属于固定工件。
  add(localId,identity,kind,version,marketResourceArtifact(kind,content.files,entry,modelDependencies))
 }
 if(content.kind==='atomic-skill'){
  if(content.metadata.identity!==undefined)resource(content.logicalId,readMarketResourceIdentity(content.metadata.identity),'skill',content.version,content.manifestPath,content.metadata.modelDependencies)
 }else if(content.metadata.format==='teloa.business-package/v5'){
  const identity=readMarketResourceIdentity(content.metadata.identity),root=rootOf(content.manifestPath)
  for(const definition of content.metadata.resources as Definition[]){
   if(definition.source.kind==='public'){
    const reference=content.references.find(row=>row.resourceId===definition.id)
    if(!reference)throw corrupt()
    references.push({localId:definition.id,identity:definition.identity,kind:definition.kind,version:definition.version,sourceContentId:reference.sourceContentId.toLowerCase(),sourceResourceId:reference.sourceResourceId})
   }else if(content.provides.some(row=>row.resourceId===definition.id))resource(definition.id,definition.identity,definition.kind,definition.version,root+definition.source.path,definition.modelDependencies)
  }
  add('$package',identity,'business-package',content.version,{format:'teloa.resource-artifact/v1',kind:'business-package',entry:content.manifestPath.slice(root.length),files:content.files.map(file=>[file.path.slice(root.length),file.hash]).sort(([a],[b])=>order(a!,b!)),references:references.map(row=>({localId:row.localId,identity:row.identity,version:row.version})).sort((a,b)=>order(a.localId,b.localId))})
 }
 return {claims:claims.sort((a,b)=>order(releaseKey(a),releaseKey(b))),references}
}

export async function initializeMarketResourceReleases(pool:Pool):Promise<void>{
 await pool.query(`
 create unique index if not exists teloa_market_contents_owner_identity on teloa_market_contents(owner_id,id);
 create table if not exists teloa_market_resource_identities(
  owner_id text not null,namespace text not null,name text not null,kind text not null,
  primary key(owner_id,namespace,name));
 create table if not exists teloa_market_resource_releases(
  owner_id text not null,namespace text not null,name text not null,version text not null,
  artifact_hash text not null check(artifact_hash ~ '^[0-9a-f]{64}$'),artifact jsonb not null check(jsonb_typeof(artifact)='object'),created_at timestamptz not null,
  primary key(owner_id,namespace,name,version),
  foreign key(owner_id,namespace,name) references teloa_market_resource_identities(owner_id,namespace,name));
 create table if not exists teloa_market_resource_sources(
  owner_id text not null,content_id uuid not null,local_id text not null,namespace text not null,name text not null,version text not null,
  primary key(owner_id,content_id,local_id),
  foreign key(owner_id,content_id) references teloa_market_contents(owner_id,id),
  foreign key(owner_id,namespace,name,version) references teloa_market_resource_releases(owner_id,namespace,name,version));
 create index if not exists teloa_market_resource_source_release on teloa_market_resource_sources(owner_id,namespace,name,version);
 create or replace function teloa_market_resource_immutable() returns trigger language plpgsql as $$
 begin raise exception 'market resource releases are immutable' using errcode='23514'; end $$;
 do $$ declare relation text; begin
 foreach relation in array array['teloa_market_resource_identities','teloa_market_resource_releases','teloa_market_resource_sources'] loop
 if not exists(select 1 from pg_trigger where tgrelid=relation::regclass and tgname='teloa_market_resource_immutable') then
 execute format('create trigger teloa_market_resource_immutable before update or delete on %I for each row execute function teloa_market_resource_immutable()',relation);
 end if; end loop; end $$;
 `)
}

async function referenced(db:PoolClient,owner:string,references:Reference[]):Promise<Claim[]>{
 if(!references.length)return []
 const rows=(await db.query(`select s.content_id,s.local_id,s.namespace,s.name,s.version,i.kind,r.artifact_hash,r.artifact
 from jsonb_to_recordset($2::jsonb) input("sourceContentId" uuid,"sourceResourceId" text)
 join teloa_market_resource_sources s on s.owner_id=$1 and s.content_id=input."sourceContentId" and s.local_id=input."sourceResourceId"
 join teloa_market_resource_identities i using(owner_id,namespace,name)
 join teloa_market_resource_releases r using(owner_id,namespace,name,version)`,[owner,JSON.stringify(references)])).rows
 return references.map(reference=>{
  const row=rows.find(row=>row.content_id===reference.sourceContentId&&row.local_id===reference.sourceResourceId)
  if(!row||row.namespace!==reference.identity.namespace||row.name!==reference.identity.name||row.kind!==reference.kind||row.version!==reference.version||hash(row.artifact)!==row.artifact_hash)throw corrupt()
  return {localId:reference.localId,identity:reference.identity,kind:reference.kind,version:reference.version,artifactHash:row.artifact_hash,artifact:row.artifact}
 })
}

/** 与导入回执同一事务；冲突时回滚整个导入，绝不覆盖先前发行。 */
export async function recordMarketResourceReleases(db:PoolClient,content:MarketContent):Promise<void>{
 const input=candidates(content)
 if(!input.claims.length&&!input.references.length){await verifyMarketResourceReleases(db,content);return}
 await db.query("select pg_advisory_xact_lock(hashtextextended('teloa.market-resource-releases:'||$1,0))",[content.ownerId])
 const claims=[...input.claims,...await referenced(db,content.ownerId,input.references)].sort((a,b)=>order(releaseKey(a),releaseKey(b)))
 const rows=JSON.stringify(claims.map(row=>({...row,...row.identity})))
 await db.query(`insert into teloa_market_resource_identities(owner_id,namespace,name,kind)
 select $1,namespace,name,kind from jsonb_to_recordset($2::jsonb) x(namespace text,name text,kind text)
 on conflict do nothing`,[content.ownerId,rows])
 const kinds=(await db.query(`select i.namespace,i.name,i.kind from teloa_market_resource_identities i
 join jsonb_to_recordset($2::jsonb) x(namespace text,name text) using(namespace,name) where owner_id=$1`,[content.ownerId,rows])).rows
 for(const claim of claims)if(kinds.find(row=>row.namespace===claim.identity.namespace&&row.name===claim.identity.name)?.kind!==claim.kind)throw conflict(claim,'kind')
 await db.query(`insert into teloa_market_resource_releases(owner_id,namespace,name,version,artifact_hash,artifact,created_at)
 select $1,namespace,name,version,"artifactHash",artifact,$3 from jsonb_to_recordset($2::jsonb) x(namespace text,name text,version text,"artifactHash" text,artifact jsonb)
 on conflict do nothing`,[content.ownerId,rows,content.createdAt])
 const releases=(await db.query(`select r.* from teloa_market_resource_releases r
 join jsonb_to_recordset($2::jsonb) x(namespace text,name text,version text) using(namespace,name,version) where owner_id=$1`,[content.ownerId,rows])).rows
 for(const claim of claims){
  const stored=releases.find(row=>row.namespace===claim.identity.namespace&&row.name===claim.identity.name&&row.version===claim.version)
  if(!stored||hash(stored.artifact)!==stored.artifact_hash)throw corrupt()
  if(stored.artifact_hash!==claim.artifactHash||canonical(stored.artifact)!==canonical(claim.artifact))throw conflict(claim,'content')
 }
 await db.query(`insert into teloa_market_resource_sources(owner_id,content_id,local_id,namespace,name,version)
 select $1,$2,"localId",namespace,name,version from jsonb_to_recordset($3::jsonb) x("localId" text,namespace text,name text,version text)
 on conflict do nothing`,[content.ownerId,content.id,rows])
 await verifyMarketResourceReleases(db,content)
}

function conflict(claim:Claim,reason:'kind'|'content'):WorkError{
 return new WorkError('teloa/conflict',reason==='kind'?'同一资源身份不能更换资源类型，请为新资源使用新的稳定身份。':'同一资源身份和版本已存在不同内容，请发布新版本或核对来源。',{reason:'resource-release-conflict',identity:claim.identity,version:claim.version,conflict:reason})
}

/** 读取同一业务事务中已固定的来源。未提供的可选发行没有登记行。 */
export async function readMarketResourceReleases(db:PoolClient,owner:string,sources:readonly MarketResourceSource[]):Promise<Map<string,MarketResourceRelease>>{
 if(!sources.length)return new Map()
 const unique=[...new Map(sources.map(source=>[marketResourceSourceKey(source),source])).values()]
 const rows=(await db.query(`select s.content_id,s.local_id,s.namespace,s.name,s.version,i.kind,r.artifact_hash,r.artifact,c.content_hash
  from jsonb_to_recordset($2::jsonb) input("contentId" uuid,"resourceId" text,"contentHash" text)
  join teloa_market_resource_sources s on s.owner_id=$1 and s.content_id=input."contentId" and s.local_id=input."resourceId"
  join teloa_market_resource_identities i using(owner_id,namespace,name)
  join teloa_market_resource_releases r using(owner_id,namespace,name,version)
  join teloa_market_contents c on c.owner_id=s.owner_id and c.id=s.content_id and c.content_hash=input."contentHash"`,[owner,JSON.stringify(unique)])).rows
 const releases=new Map<string,MarketResourceRelease>()
 for(const row of rows){
  if(hash(row.artifact)!==row.artifact_hash)throw corrupt()
  releases.set(row.content_id+':'+row.local_id+':'+row.content_hash,{
   identity:{namespace:row.namespace,name:row.name},kind:row.kind,version:row.version,artifactHash:row.artifact_hash,
  })
 }
 return releases
}

/** 每次实际读取重新对照工件，缓存行或原内容被改写都不能成为新的发行事实。 */
export async function verifyMarketResourceReleases(db:PoolClient,content:MarketContent):Promise<void>{
 const input=candidates(content)
 const claims=[...input.claims,...await referenced(db,content.ownerId,input.references)]
 const rows=(await db.query(`select s.local_id,s.namespace,s.name,s.version,i.kind,r.artifact_hash,r.artifact
 from teloa_market_resource_sources s join teloa_market_resource_identities i using(owner_id,namespace,name)
 join teloa_market_resource_releases r using(owner_id,namespace,name,version) where s.owner_id=$1 and s.content_id=$2`,[content.ownerId,content.id])).rows
 if(rows.length!==claims.length)throw corrupt()
 for(const claim of claims){
  const row=rows.find(row=>row.local_id===claim.localId)
  if(!row||row.namespace!==claim.identity.namespace||row.name!==claim.identity.name||row.version!==claim.version||row.kind!==claim.kind||row.artifact_hash!==claim.artifactHash||hash(row.artifact)!==row.artifact_hash||canonical(row.artifact)!==canonical(claim.artifact))throw corrupt()
 }
}
