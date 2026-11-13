import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,applicationKey,applicationAdoptionKey,readApplicationAdoptionResource,readApplicationAdoptionState,readMarketLibraryEntry,industryUpdateCanonical,type ApplicationAdoptionResource,type ApplicationAdoptionState,type ApplicationAdoptionItem,type TeamConfigurationApplicationAdoption,type IndustryUpdateChoices} from '@teloa/contract'
import {readApplicationPresetDirectory} from '@teloa/contract'
import {initializeTeamPurgeDatabaseAdmission,artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'
import {readMarketApplicationResource,validateManifest,type MarketContentStore,type MarketContent} from '../market/content-store.ts'
export type ApplicationAdoptionMarket=Pick<MarketContentStore,'getInTransaction'>
export const applicationAdoptionHash=(v:unknown)=>createHash('sha256').update(industryUpdateCanonical(v)).digest('hex')
const corrupt=()=>new WorkError('teloa/storage-corrupt','应用采用与固定来源记录不一致。')
export async function initializeApplicationAdoptions(pool:Pool):Promise<void>{await initializeTeamPurgeDatabaseAdmission(pool);await pool.query(`
 create table if not exists teloa_application_adoptions(
  owner_id text not null,load_id uuid not null references teloa_industry_loads(id),item_instance_id uuid not null references teloa_industry_load_items(instance_id),
  revision integer not null check(revision>0),target jsonb,digest text not null,updated_at timestamptz not null,
  primary key(owner_id,load_id,item_instance_id),check(target is null or jsonb_typeof(target)='object'),check(digest~'^[a-f0-9]{64}$')
 );
 create table if not exists teloa_application_adoption_history(
  owner_id text not null,load_id uuid not null,item_instance_id uuid not null,revision integer not null,target jsonb,digest text not null,updated_at timestamptz not null,
  content_id uuid references teloa_market_contents(id),library_entry_id uuid,
  primary key(owner_id,load_id,item_instance_id,revision),foreign key(owner_id,load_id,item_instance_id) references teloa_application_adoptions(owner_id,load_id,item_instance_id),foreign key(owner_id,library_entry_id) references teloa_market_library_entries(owner_id,id)
 );
 create table if not exists teloa_application_adoption_lineage(
  owner_id text not null,load_id uuid not null,item_instance_id uuid not null,from_load_id uuid not null,from_item_id uuid not null,from_revision integer not null,
  primary key(owner_id,load_id,item_instance_id),foreign key(owner_id,load_id,item_instance_id) references teloa_application_adoptions(owner_id,load_id,item_instance_id),
  foreign key(owner_id,from_load_id,from_item_id,from_revision) references teloa_application_adoption_history(owner_id,load_id,item_instance_id,revision)
 );
 create table if not exists teloa_application_adoption_requests(owner_id text not null,request_id uuid not null,request_spec jsonb not null,receipt jsonb not null,created_at timestamptz not null,primary key(owner_id,request_id));
 create index if not exists teloa_application_adoption_lineage_previous on teloa_application_adoption_lineage(owner_id,from_load_id,from_item_id);
 create or replace function teloa_keep_application_adoption() returns trigger language plpgsql as $$ begin
  ${artifactPurgeDeleteAdmission(['owner_id','load_id','item_instance_id'])}
  if TG_OP='DELETE' or TG_OP='UPDATE' and (new.owner_id,new.load_id,new.item_instance_id,new.revision) is distinct from (old.owner_id,old.load_id,old.item_instance_id,old.revision+1) then raise exception 'application adoption must advance';end if;
  insert into teloa_application_adoption_history values(new.owner_id,new.load_id,new.item_instance_id,new.revision,new.target,new.digest,new.updated_at,(new.target->>'contentId')::uuid,(new.target->>'libraryEntryId')::uuid);return new;
 end $$;
 drop trigger if exists teloa_application_adoption_history on teloa_application_adoptions;
 create trigger teloa_application_adoption_history after insert or update or delete on teloa_application_adoptions for each row execute function teloa_keep_application_adoption();
 create or replace function teloa_application_adoption_immutable() returns trigger language plpgsql as $$ begin
  if TG_TABLE_NAME='teloa_application_adoption_requests' then
   ${artifactPurgeDeleteAdmission(['owner_id','request_id'])}
  elsif TG_TABLE_NAME='teloa_application_adoption_lineage' then
   ${artifactPurgeDeleteAdmission(['owner_id','load_id','item_instance_id'])}
  else
   ${artifactPurgeDeleteAdmission(['owner_id','load_id','item_instance_id','revision'])}
  end if;
  raise exception 'application adoption history is immutable';end $$;
 do $$ declare relation text;begin foreach relation in array array['teloa_application_adoption_history','teloa_application_adoption_lineage','teloa_application_adoption_requests'] loop
  if not exists(select 1 from pg_trigger where tgrelid=relation::regclass and tgname='teloa_application_adoption_immutable') then execute format('create trigger teloa_application_adoption_immutable before update or delete on %I for each row execute function teloa_application_adoption_immutable()',relation);end if;
 end loop;end $$;
 `)}
export function storedApplicationAdoption(row:Record<string,any>,owner:string,item:ApplicationAdoptionItem):{revision:number;target:ApplicationAdoptionResource|null}{
 try{if(row.owner_id!==owner||row.load_id!==item.loadId||row.item_instance_id!==item.itemInstanceId||!Number.isSafeInteger(row.revision)||row.revision<1||row.revision>2147483647)throw corrupt();const target=row.target===null?null:readApplicationAdoptionResource(row.target);if(applicationAdoptionHash(target)!==row.digest)throw corrupt();return {revision:row.revision,target}}catch{throw corrupt()}
}
/** 一轮核验复用同一来源正文；来源身份、摘要及安装引用都在调用者的事务中读取。 */
export class ApplicationAdoptionSources{
 readonly cache=new Map<string,MarketContent>()
 readonly entries=new Map<string,ApplicationAdoptionResource>()
 readonly db:PoolClient;readonly owner:string;readonly market:ApplicationAdoptionMarket
 constructor(db:PoolClient,owner:string,market:ApplicationAdoptionMarket){this.db=db;this.owner=owner;this.market=market}
 async content(id:string,hash:string){let content=this.cache.get(id);if(!content){content=await this.market.getInTransaction(this.db,{ownerId:this.owner,kind:'human'},{contentId:id},true);this.cache.set(id,content)}if(content.hash!==hash)throw corrupt();return content}
 async original(row:{content_id:string;content_hash:string;local_id:string}):Promise<ApplicationAdoptionResource>{
  const content=await this.content(row.content_id,row.content_hash),ref=content.references.find(r=>r.resourceId===row.local_id),source=ref?await this.content(ref.sourceContentId,ref.sourceHash):content,resourceId=ref?.sourceResourceId??row.local_id
  return {contentId:source.id,contentHash:source.hash,resourceId,libraryEntryId:null,definition:readMarketApplicationResource(source,resourceId)}
 }
 async entry(row:Record<string,any>):Promise<ApplicationAdoptionResource>{
  const e=readMarketLibraryEntry(row.entry);if(row.owner_id!==this.owner||row.id!==e.id||e.kind!=='application'||row.kind!=='application'||row.content_id!==e.source.contentId)throw corrupt()
  const content=await this.content(e.source.contentId,e.source.contentHash),definition=readMarketApplicationResource(content,e.source.resourceId)
  if(e.version!==definition.version||e.identity&&applicationAdoptionHash(e.identity)!==applicationAdoptionHash(definition.identity))throw corrupt();const result={contentId:content.id,contentHash:content.hash,resourceId:e.source.resourceId,libraryEntryId:e.id,definition};this.entries.set(e.id,result);return result
 }
 async entriesFor(values:readonly ApplicationAdoptionResource[]){
  const ids=[...new Set(values.flatMap(v=>v.libraryEntryId&&!this.entries.has(v.libraryEntryId)?[v.libraryEntryId]:[]))].sort();if(!ids.length)return
  const rows=(await this.db.query('select * from teloa_market_library_entries where owner_id=$1 and id=any($2::uuid[]) order by id',[this.owner,ids])).rows
  if(rows.length!==ids.length)throw corrupt();for(const row of rows)await this.entry(row)
 }
 async verify(value:ApplicationAdoptionResource){
  const content=await this.content(value.contentId,value.contentHash);if(applicationAdoptionHash(readMarketApplicationResource(content,value.resourceId))!==applicationAdoptionHash(value.definition))throw corrupt()
  if(value.libraryEntryId){let installed=this.entries.get(value.libraryEntryId);if(!installed){const row=(await this.db.query('select * from teloa_market_library_entries where owner_id=$1 and id=$2',[this.owner,value.libraryEntryId])).rows[0];if(!row)throw corrupt();installed=await this.entry(row)}if(applicationAdoptionHash(installed)!==applicationAdoptionHash(value))throw corrupt()}
  return value
 }
}
export async function packageApplicationStates(db:PoolClient,owner:string,loadIds:readonly string[],market:ApplicationAdoptionMarket,options:{includeInactive?:boolean;itemInstanceIds?:readonly string[];sources?:ApplicationAdoptionSources}={}):Promise<ApplicationAdoptionState[]>{
 if(!loadIds.length)return []
 const present=(await db.query("select to_regclass('teloa_application_adoptions') is not null present")).rows[0]?.present
 const rows=(await db.query(`select l.id load_id,l.scope,l.template_title,l.content_id,l.content_hash,i.instance_id,i.local_id,i.title,${present?'to_jsonb(a)':'null::jsonb'} adoption
  from teloa_industry_loads l join teloa_industry_load_items i on i.load_id=l.id and i.kind='application' and i.status<>'skipped'
  ${present?'left join teloa_application_adoptions a on a.owner_id=l.owner_id and a.load_id=l.id and a.item_instance_id=i.instance_id':''}
  where l.owner_id=$1 and l.id=any($2::uuid[]) and ($3 or l.status='active') and ($4::uuid[] is null or i.instance_id=any($4::uuid[])) order by l.id,i.instance_id`,[owner,[...new Set(loadIds)],!!options.includeInactive,options.itemInstanceIds??null])).rows
 const source=options.sources??new ApplicationAdoptionSources(db,owner,market),result:ApplicationAdoptionState[]=[],savedRows=rows.map(row=>({row,key:{loadId:row.load_id,itemInstanceId:row.instance_id},saved:row.adoption?storedApplicationAdoption(row.adoption,owner,{loadId:row.load_id,itemInstanceId:row.instance_id}):{revision:0,target:null}}))
 await source.entriesFor(savedRows.flatMap(({saved})=>saved.target?[saved.target]:[]))
 for(const {row,key,saved} of savedRows){const original=await source.original(row),current=saved.target?await source.verify(saved.target):original
  if(applicationKey(original.definition)!==applicationKey(current.definition))throw corrupt()
  result.push(readApplicationAdoptionState({...key,scope:row.scope,teamTitle:row.template_title,title:row.title,revision:saved.revision,original,current}))
 }
 return result
}
/** 预设来自团队的固定清单，按实际准备的员工匹配。单独切换应用契约后需重新核对授权。 */
export async function packageApplicationPresets(db:PoolClient,owner:string,key:ApplicationAdoptionItem,market:ApplicationAdoptionMarket){
 const item=(await db.query(`select l.content_id,l.content_hash,i.local_id from teloa_industry_loads l
  join teloa_industry_load_items i on i.load_id=l.id and i.kind='application' and i.status<>'skipped'
  where l.owner_id=$1 and l.id=$2 and l.status='active' and i.instance_id=$3 for share of l,i`,[owner,key.loadId,key.itemInstanceId])).rows[0]
 if(!item)throw new WorkError('teloa/not-found','当前团队应用不可用。')
 const sources=new ApplicationAdoptionSources(db,owner,market)
 const content=await sources.content(item.content_id,item.content_hash)
 const [app]=await packageApplicationStates(db,owner,[key.loadId],market,{itemInstanceIds:[key.itemInstanceId],sources})
 if(!app)throw corrupt()
 const definitionHash=applicationAdoptionHash(app.current.definition)
 const presets=definitionHash===applicationAdoptionHash(app.original.definition)?validateManifest(content.metadata).applicationPresets?.filter(preset=>preset.application===item.local_id)??[]:[]
 const roles=presets.length?(await db.query(`select i.local_id,r.role_id from teloa_industry_loads l
  join teloa_industry_load_items i on i.load_id=l.id and i.kind='role' and i.status<>'skipped'
  join teloa_industry_role_instances r on r.owner_id=l.owner_id and r.item_instance_id=coalesce(i.carried_from,i.instance_id)
  where l.owner_id=$1 and l.id=$2 and i.local_id=any($3::text[]) and r.phase in ('prepared','needs-recovery') and r.role_id is not null
  and l.relations @> jsonb_build_array(jsonb_build_object('kind','role-connection','from',i.instance_id::text,'to',$4::text))`,[owner,key.loadId,presets.map(p=>p.role),key.itemInstanceId])).rows:[]
 const ids=new Map(roles.map(role=>[role.local_id,role.role_id])),items=presets.flatMap(({role,credentialSlot,operations})=>{
  const roleId=ids.get(role);return roleId?[{roleId,credentialSlot,operations}]:[]
 })
 return {directory:readApplicationPresetDirectory({contentHash:content.hash,definitionHash,items}),contentId:content.id,resourceId:item.local_id,scope:app.scope}
}
export async function writeApplicationAdoptions(db:PoolClient,owner:string,changes:(ApplicationAdoptionItem&{revision:number;target:ApplicationAdoptionResource|null})[],now:string){
 if(!changes.length)return
 if(changes.some(c=>c.revision>=2147483647))throw new WorkError('teloa/conflict','应用采用版本已达上限。')
 const input=changes.map(c=>({load_id:c.loadId,item_instance_id:c.itemInstanceId,revision:c.revision+1,target:c.target,digest:applicationAdoptionHash(c.target)}))
 const result=await db.query(`insert into teloa_application_adoptions(owner_id,load_id,item_instance_id,revision,target,digest,updated_at)
  select $1,i.load_id,i.item_instance_id,i.revision,i.target,i.digest,$3 from jsonb_to_recordset($2::jsonb) i(load_id uuid,item_instance_id uuid,revision integer,target jsonb,digest text)
  on conflict(owner_id,load_id,item_instance_id) do update set revision=excluded.revision,target=excluded.target,digest=excluded.digest,updated_at=excluded.updated_at where teloa_application_adoptions.revision=excluded.revision-1 returning item_instance_id`,[owner,JSON.stringify(input),now])
 if(result.rowCount!==input.length)throw new WorkError('teloa/version-conflict','应用采用已变化，请重新预览。')
}
/** 团队组合只记显式定义采用；未覆盖的项继续由固定包布局表达。空选择保留代次但不伪造覆盖。 */
export const teamApplicationAdoptionsProjection=`coalesce((select jsonb_agg(to_jsonb(a)) from teloa_application_adoptions a join teloa_industry_loads l on l.id=a.load_id and l.owner_id=a.owner_id join teloa_industry_load_items i on i.load_id=l.id and i.instance_id=a.item_instance_id and i.kind='application' and i.status<>'skipped' where l.owner_id=$1 and l.scope=$2 and l.status='active'),'[]'::jsonb)`
export function readTeamApplicationAdoptions(rows:Record<string,any>[],owner:string):TeamConfigurationApplicationAdoption[]{return rows.flatMap(row=>{const key={loadId:row.load_id,itemInstanceId:row.item_instance_id},value=storedApplicationAdoption(row,owner,key);return value.target?[{...key,target:value.target}]:[]})}
export async function roleApplicationDependencies(db:PoolClient,owner:string,roleIds:string[],market:ApplicationAdoptionMarket,sources?:ApplicationAdoptionSources){
 if(!roleIds.length||!(await db.query("select to_regclass('teloa_industry_role_instances') present")).rows[0]?.present)return []
 const rows=(await db.query(`select distinct r.role_id,l.id load_id,i.instance_id,i.required,i.status from teloa_industry_loads l
  join teloa_industry_load_items ri on ri.load_id=l.id and ri.kind='role'
  join teloa_industry_role_instances r on r.owner_id=l.owner_id and r.item_instance_id=coalesce(ri.carried_from,ri.instance_id)
  join teloa_industry_load_items i on i.load_id=l.id and i.kind='application' and (i.status<>'skipped' or i.required)
  where l.owner_id=$1 and r.role_id=any($2::uuid[]) and l.status='active' and r.phase in ('prepared','needs-recovery')
   and l.relations @> jsonb_build_array(jsonb_build_object('kind','role-connection','from',ri.instance_id::text,'to',i.instance_id::text)) order by r.role_id,l.id,i.instance_id`,[owner,roleIds])).rows
 if(rows.some(r=>r.required&&r.status==='skipped'))throw new WorkError('teloa/dependency-unavailable','员工必需应用已被跳过，请先恢复包内依赖。')
 const states=await packageApplicationStates(db,owner,[...new Set(rows.map(r=>r.load_id))],market,{itemInstanceIds:rows.map(r=>r.instance_id),...sources?{sources}:{}}),byKey=new Map(states.map(s=>[applicationAdoptionKey(s),s]))
 return rows.map(r=>{const state=byKey.get(applicationAdoptionKey({loadId:r.load_id,itemInstanceId:r.instance_id}));if(!state||typeof r.required!=='boolean')throw corrupt();return {roleId:String(r.role_id),required:r.required as boolean,state}})
}
export async function carryApplicationAdoptions(db:PoolClient,owner:string,previousId:string,nextId:string,choices:IndustryUpdateChoices,market:ApplicationAdoptionMarket,now:string){
 if(!(await db.query("select to_regclass('teloa_application_adoptions') present")).rows[0]?.present)return
 const sources=new ApplicationAdoptionSources(db,owner,market),states=await packageApplicationStates(db,owner,[previousId],market,{includeInactive:true,sources}),byItem=new Map(states.map(s=>[s.itemInstanceId,s]))
 const rows=(await db.query(`select old.instance_id previous_id,next.instance_id,next.local_id,l.content_id,l.content_hash from teloa_industry_load_items old join teloa_industry_load_items next on next.local_id=old.local_id and next.kind='application' and next.status<>'skipped' join teloa_industry_loads l on l.id=next.load_id and l.owner_id=$3 where old.load_id=$1 and next.load_id=$2 and old.kind='application' and old.status<>'skipped' order by next.instance_id`,[previousId,nextId,owner])).rows
 const kept=rows.filter(r=>(choices.resources[r.local_id]??'keep')==='keep').flatMap(r=>{const s=byItem.get(r.previous_id);return s?[{...r,state:s}]:[]})
 if(!kept.length)return
 // 首次沿用时也建立原代次，确保后续批次恢复能证明每一步都保留了同一选择。
 const originals=kept.filter(r=>!r.state.revision).map(r=>({loadId:previousId,itemInstanceId:r.previous_id,revision:0,target:null}))
 const next=[]
 for(const r of kept){const original=await sources.original(r);if(applicationKey(original.definition)!==applicationKey(r.state.current.definition))throw new WorkError('teloa/conflict','应用身份已变化，不能把保留版本当作另一应用的采用。');next.push({loadId:nextId,itemInstanceId:r.instance_id,revision:0,target:applicationAdoptionHash(original)===applicationAdoptionHash(r.state.current)?null:r.state.current})}
 await writeApplicationAdoptions(db,owner,originals,now)
 await writeApplicationAdoptions(db,owner,next,now)
 await db.query(`insert into teloa_application_adoption_lineage(owner_id,load_id,item_instance_id,from_load_id,from_item_id,from_revision)
  select $1,$2,i.item_id,$3,i.previous_id,i.revision from jsonb_to_recordset($4::jsonb) i(item_id uuid,previous_id uuid,revision integer)`,[owner,nextId,previousId,JSON.stringify(kept.map(r=>({item_id:r.instance_id,previous_id:r.previous_id,revision:r.state.revision||1})))])
}
