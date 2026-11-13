import type {Pool,PoolClient} from 'pg'
import {artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'
import {createHash} from 'node:crypto'
import {WorkError,isRecord,isResourceSpec,isWorkResource,readKnowledgeAdoptionState,type KnowledgeAdoptionItem,type KnowledgeAdoptionState,type WorkResource} from '@teloa/contract'
import {industryKnowledgeDigests} from './industry-knowledge.ts'
import {preparedIndustryKnowledgeResource} from './industry-knowledge-dependencies.ts'
import {readMarketKnowledgeSources} from '../capabilities/market-knowledge.ts'

const corrupt=()=>new WorkError('teloa/storage-corrupt','包内知识采用与固定资源不一致。')
/** 一键准备只需当前采用的元数据；不发现候选、不读取正文。 */
export async function packageKnowledgeReadiness(db:Pick<PoolClient,'query'>,owner:string,loadId:string):Promise<Record<string,{state:string;revision:number;fingerprint:string}>>{
 const states=await packageKnowledgeStates(db,owner,[loadId])
 const retired=await retiredKnowledgeResourceIds(db,owner,states.map(s=>s.current.id))
 return Object.fromEntries(states.map(s=>[s.itemInstanceId,{state:retired.has(s.current.id)?'withdrawn':s.current.status,revision:s.revision,fingerprint:createHash('sha256').update(JSON.stringify([s.revision,s.current,retired.has(s.current.id)])).digest('hex')}]))
}

export async function retiredKnowledgeResourceIds(db:Pick<PoolClient,'query'>,owner:string,ids:readonly string[]):Promise<Set<string>>{
 if(!ids.length)return new Set()
 const {rows}=await db.query(`select r.id from teloa_resources r join teloa_employee_knowledge_source_retirements s
  on s.owner_id=r.owner_id and s.source_id=r.spec->>'sourceId' and s.source_version=r.spec->>'sourceVersion'
  where r.owner_id=$1 and r.id=any($2::uuid[])`,[owner,ids])
 return new Set(rows.map(row=>row.id))
}
export async function initializeKnowledgeAdoptions(pool:Pool):Promise<void>{await pool.query(`
 create table if not exists teloa_package_knowledge_adoptions(
  owner_id text not null,load_id uuid not null references teloa_industry_loads(id),item_instance_id uuid not null references teloa_industry_load_items(instance_id),
  original_resource_id uuid not null references teloa_resources(id),resource_id uuid not null references teloa_resources(id),spec jsonb not null,digest text not null,
  revision integer not null check(revision>0),updated_at timestamptz not null,primary key(owner_id,load_id,item_instance_id),
  check(jsonb_typeof(spec)='object'),check(digest~'^[a-f0-9]{64}$')
 );
 create index if not exists teloa_package_knowledge_adoption_resource on teloa_package_knowledge_adoptions(owner_id,resource_id);
 create table if not exists teloa_package_knowledge_adoption_history(
  owner_id text not null,load_id uuid not null,item_instance_id uuid not null,revision integer not null,
  original_resource_id uuid not null references teloa_resources(id),resource_id uuid not null references teloa_resources(id),spec jsonb not null,digest text not null,updated_at timestamptz not null,
  primary key(owner_id,load_id,item_instance_id,revision),foreign key(owner_id,load_id,item_instance_id) references teloa_package_knowledge_adoptions(owner_id,load_id,item_instance_id)
 );
 create table if not exists teloa_knowledge_adoption_requests(owner_id text not null,request_id uuid not null,request_spec jsonb not null,receipt jsonb not null,created_at timestamptz not null,primary key(owner_id,request_id));
 create or replace function teloa_keep_package_knowledge_adoption() returns trigger language plpgsql as $$ begin
  ${artifactPurgeDeleteAdmission(['owner_id','load_id','item_instance_id'])}
  if TG_OP='DELETE' or TG_OP='UPDATE' and (new.owner_id,new.load_id,new.item_instance_id,new.original_resource_id,new.revision) is distinct from (old.owner_id,old.load_id,old.item_instance_id,old.original_resource_id,old.revision+1) then raise exception 'package knowledge adoption must advance'; end if;
  insert into teloa_package_knowledge_adoption_history values(new.owner_id,new.load_id,new.item_instance_id,new.revision,new.original_resource_id,new.resource_id,new.spec,new.digest,new.updated_at);return new;
 end $$;
 drop trigger if exists teloa_package_knowledge_adoption_history on teloa_package_knowledge_adoptions;
 create trigger teloa_package_knowledge_adoption_history after insert or update or delete on teloa_package_knowledge_adoptions for each row execute function teloa_keep_package_knowledge_adoption();
 create or replace function teloa_package_knowledge_adoption_immutable() returns trigger language plpgsql as $$ begin
  if TG_TABLE_NAME='teloa_package_knowledge_adoption_history' then
   ${artifactPurgeDeleteAdmission(['owner_id','load_id','item_instance_id','revision'])}
  else
   ${artifactPurgeDeleteAdmission(['owner_id','request_id'])}
  end if;
  raise exception 'knowledge adoption history is immutable';end $$;
 do $$ declare relation text;begin foreach relation in array array['teloa_package_knowledge_adoption_history','teloa_knowledge_adoption_requests'] loop
  if not exists(select 1 from pg_trigger where tgrelid=relation::regclass and tgname='teloa_package_knowledge_adoption_immutable') then execute format('create trigger teloa_package_knowledge_adoption_immutable before update or delete on %I for each row execute function teloa_package_knowledge_adoption_immutable()',relation);end if;
 end loop;end $$;
 `)}
export function knowledgeResourceRow(value:unknown):WorkResource{
 if(!isRecord(value)||!isResourceSpec(value.spec))throw corrupt()
 const stamp=(v:unknown)=>v instanceof Date?v.toISOString():v
 const result={...value.spec,id:value.id,ownerId:value.owner_id,version:value.revision,status:value.status,createdAt:stamp(value.created_at),updatedAt:stamp(value.updated_at)}
 if(!isWorkResource(result))throw corrupt();return result
}
export function adoptedKnowledgeResource(adoption:unknown,original:{id:string;digest:string},owner:string,loadId:string,itemId:string):{id:string;digest:string}{
 if(adoption===null||adoption===undefined)return original
 if(!isRecord(adoption)||adoption.owner_id!==owner||adoption.load_id!==loadId||adoption.item_instance_id!==itemId||adoption.original_resource_id!==original.id||typeof adoption.resource_id!=='string'||!isResourceSpec(adoption.spec)||industryKnowledgeDigests.spec(adoption.spec)!==adoption.digest||!Number.isSafeInteger(adoption.revision)||Number(adoption.revision)<1)throw corrupt()
 return {id:adoption.resource_id,digest:adoption.digest as string}
}
/** 采用关系可以保留已卸载或被替换加载上的固定正文来源。 */
export async function readPackageKnowledgeSources(db:Pick<PoolClient,'query'>,owner:string,ids:readonly string[]){
 if(!ids.length)return []
 const {rows}=await db.query(`select coalesce(k.resource_id,d.resource_id) resource_id,k.item_local_id,k.load_id,k.scope,l.content_id,l.content_hash,
  s.namespace,s.name,i.version release_version,to_jsonb(k) knowledge,to_jsonb(d) draft,to_jsonb(r) resource
  from teloa_industry_knowledge_instances k join teloa_industry_loads l on l.owner_id=k.owner_id and l.id=k.load_id
  join teloa_industry_load_items i on i.instance_id=k.item_instance_id and i.load_id=l.id and i.local_id=k.item_local_id and i.kind='knowledge'
  left join teloa_resource_drafts d on d.owner_id=k.owner_id and d.request_id=k.downstream_request_id and d.status='applied'
  join teloa_resources r on r.owner_id=k.owner_id and r.id=coalesce(k.resource_id,d.resource_id)
  left join teloa_market_resource_sources s on s.owner_id=l.owner_id and s.content_id=l.content_id and s.local_id=k.item_local_id
  where k.owner_id=$1 and coalesce(k.resource_id,d.resource_id)=any($2::uuid[])`,[owner,ids])
 for(const row of rows){
  const fixed=preparedIndustryKnowledgeResource(row.knowledge,row.draft,owner,row.scope),resource=knowledgeResourceRow(row.resource)
  if(!fixed||fixed.id!==resource.id||industryKnowledgeDigests.spec(resource)!==fixed.digest)throw corrupt()
 }
 const found=new Set(rows.map(row=>row.resource_id))
 const prepared=await readMarketKnowledgeSources(db,owner,ids.filter(id=>!found.has(id)))
 return [...rows,...prepared]
}
/** 元数据按所选加载一次读取，不读正文、不改变原导入实例。 */
export async function packageKnowledgeStates(db:Pick<PoolClient,'query'>,owner:string,loadIds:readonly string[],options:{includeInactive?:boolean}={}):Promise<KnowledgeAdoptionState[]>{
 if(!loadIds.length)return []
 const rows=(await db.query(`select l.id load_id,l.scope,l.template_title,i.instance_id,i.title,to_jsonb(k) knowledge,to_jsonb(d) draft,to_jsonb(a) adoption,to_jsonb(original) original,to_jsonb(current) current
 from teloa_industry_loads l join teloa_industry_load_items i on i.load_id=l.id and i.kind='knowledge' and i.status<>'skipped'
 join teloa_industry_knowledge_instances k on k.owner_id=l.owner_id and k.item_instance_id=coalesce(i.carried_from,i.instance_id)
 left join teloa_resource_drafts d on d.owner_id=k.owner_id and d.request_id=k.downstream_request_id
 left join teloa_package_knowledge_adoptions a on a.owner_id=l.owner_id and a.load_id=l.id and a.item_instance_id=i.instance_id
 left join teloa_resources original on original.owner_id=l.owner_id and original.id=coalesce(k.resource_id,d.resource_id)
 left join teloa_resources current on current.owner_id=l.owner_id and current.id=coalesce(a.resource_id,k.resource_id,d.resource_id)
 where l.owner_id=$1 and l.id=any($2::uuid[]) and ($3 or l.status='active') order by l.id,i.instance_id`,[owner,loadIds,!!options.includeInactive])).rows
 return rows.flatMap(row=>{
  const fixed=preparedIndustryKnowledgeResource(row.knowledge,row.draft,owner,row.scope);if(!fixed)return []
  const selected=adoptedKnowledgeResource(row.adoption,fixed,owner,row.load_id,row.instance_id),original=knowledgeResourceRow(row.original),current=knowledgeResourceRow(row.current)
  if(original.id!==fixed.id||industryKnowledgeDigests.spec(original)!==fixed.digest||current.id!==selected.id||industryKnowledgeDigests.spec(current)!==selected.digest)throw corrupt()
  return [readKnowledgeAdoptionState({loadId:row.load_id,itemInstanceId:row.instance_id,scope:row.scope,teamTitle:row.template_title,title:row.title,revision:row.adoption?.revision??0,original,current})]
 })
}
export async function writePackageKnowledgeAdoptions(db:PoolClient,owner:string,changes:readonly (KnowledgeAdoptionItem&{original:WorkResource;target:WorkResource;revision:number})[],now:string):Promise<void>{
 if(!changes.length)return
 const inputs=changes.map(c=>({loadId:c.loadId,itemInstanceId:c.itemInstanceId,originalId:c.original.id,resourceId:c.target.id,spec:{title:c.target.title,sourceId:c.target.sourceId,sourceVersion:c.target.sourceVersion,scopeIds:c.target.scopeIds},digest:industryKnowledgeDigests.spec(c.target),revision:c.revision}))
 const rows=(await db.query(`insert into teloa_package_knowledge_adoptions(owner_id,load_id,item_instance_id,original_resource_id,resource_id,spec,digest,revision,updated_at)
 select $1,"loadId","itemInstanceId","originalId","resourceId",spec,digest,1,$3 from jsonb_to_recordset($2::jsonb) c("loadId" uuid,"itemInstanceId" uuid,"originalId" uuid,"resourceId" uuid,spec jsonb,digest text,revision integer)
 on conflict(owner_id,load_id,item_instance_id) do update set resource_id=excluded.resource_id,spec=excluded.spec,digest=excluded.digest,revision=teloa_package_knowledge_adoptions.revision+1,updated_at=excluded.updated_at
 where teloa_package_knowledge_adoptions.revision<2147483647 and teloa_package_knowledge_adoptions.revision=(select revision from jsonb_to_recordset($2::jsonb) c("loadId" uuid,"itemInstanceId" uuid,revision integer) where c."loadId"=excluded.load_id and c."itemInstanceId"=excluded.item_instance_id)
 returning load_id,item_instance_id,revision`,[owner,JSON.stringify(inputs),now])).rows
 if(rows.length!==changes.length||rows.some(row=>changes.find(c=>c.loadId===row.load_id&&c.itemInstanceId===row.item_instance_id)!.revision+1!==row.revision))throw new WorkError('teloa/version-conflict','包内知识采用已变化，请重新核对。')
}
/** 沿用资源时复制实际采用，原加载及其历史记录保持不变。 */
export async function carryPackageKnowledgeAdoptions(db:PoolClient,owner:string,previous:string|undefined,next:string,now:string):Promise<void>{
 if(!previous||!(await db.query("select to_regclass('teloa_package_knowledge_adoptions') present")).rows[0]?.present)return
 await db.query(`insert into teloa_package_knowledge_adoptions(owner_id,load_id,item_instance_id,original_resource_id,resource_id,spec,digest,revision,updated_at)
 select a.owner_id,$3,n.instance_id,a.original_resource_id,a.resource_id,a.spec,a.digest,1,$4
 from teloa_industry_load_items n join teloa_industry_load_items old on old.load_id=$2 and n.carried_from=coalesce(old.carried_from,old.instance_id)
 join teloa_package_knowledge_adoptions a on a.owner_id=$1 and a.load_id=old.load_id and a.item_instance_id=old.instance_id
 where n.load_id=$3 and n.kind='knowledge' and n.status<>'skipped'`,[owner,previous,next,now])
}
