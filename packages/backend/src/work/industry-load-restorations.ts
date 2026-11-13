import type {Pool,PoolClient} from 'pg'
import {WorkError,isRecord,readIndustryLoadRestoration,readTeamConfigurationRevision,readTeamConfigurationComposition,readTeamConfigurationRestoreRequest,readTeamPackageConfigurationAdoption,selectTeamConfigurationSnapshot,materializeTeamPackageRestoration,teamConfigurationPackageInstanceKinds,type IndustryLoadRestoration,type TeamConfigurationPackage,type TeamPackageRestoration} from '@teloa/contract'
import {teamConfigurationHash as hash} from './team-configuration-composition.ts'
import {readIndustryDefinitionPins} from './industry-definition-artifact.ts'
import {initializeTeamPurgeDatabaseAdmission,artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'

export async function initializeIndustryLoadRestorations(pool:Pool):Promise<void>{await initializeTeamPurgeDatabaseAdmission(pool);await pool.query(`
 alter table teloa_industry_loads add column if not exists restores uuid references teloa_industry_loads(id);
 create table if not exists teloa_industry_load_restorations(
  owner_id text not null,load_id uuid primary key references teloa_industry_loads(id),source_load_id uuid not null references teloa_industry_loads(id),
  scope text not null,target_version integer not null,target_hash text not null,request_id uuid not null,mapping jsonb not null,record_hash text not null,
  foreign key(owner_id,scope,target_version) references teloa_team_configuration_revisions(owner_id,scope,version),
  check(load_id<>source_load_id),check(target_hash~'^[a-f0-9]{64}$' and record_hash~'^[a-f0-9]{64}$'),check(jsonb_typeof(mapping)='object')
 );
 create or replace function teloa_industry_load_restoration_immutable() returns trigger language plpgsql as $$ begin
 ${artifactPurgeDeleteAdmission(['load_id'])}
 raise exception 'industry load restorations are immutable'; end $$;
 drop trigger if exists teloa_industry_load_restoration_immutable on teloa_industry_load_restorations;
 create trigger teloa_industry_load_restoration_immutable before update or delete on teloa_industry_load_restorations for each row execute function teloa_industry_load_restoration_immutable();
`)}
const corrupt=()=>new WorkError('teloa/storage-corrupt','业务包恢复来源或映射记录不一致。')
export type IndustryLoadRestorationProof={ownerId:string;scope:string;loadId:string;sourceLoadId:string;targetVersion:number;targetHash:string;requestId:string;mapping:TeamPackageRestoration['restored'][number];selection?:{baseVersion:number;baseHash:string;keys:readonly string[]}}
export async function recordIndustryLoadRestoration(db:PoolClient,body:IndustryLoadRestorationProof){
 const mapping=body.selection?{...body.mapping,selection:body.selection}:body.mapping
 await db.query('insert into teloa_industry_load_restorations(owner_id,load_id,source_load_id,scope,target_version,target_hash,request_id,mapping,record_hash) values($1,$2,$3,$4,$5,$6,$7,$8,$9)',[body.ownerId,body.loadId,body.sourceLoadId,body.scope,body.targetVersion,body.targetHash,body.requestId,JSON.stringify(mapping),hash(body)])
}

function fixedRevision(owner:string,scope:string,version:number,expectedHash:string,row:Record<string,any>){
 const revision=readTeamConfigurationRevision({ownerId:owner,scope,version,parentHash:row.parent_hash,snapshot:row.snapshot,snapshotHash:row.snapshot_hash,change:row.change,hash:row.revision_hash,createdAt:new Date(row.revision_created_at).toISOString()})
 const {hash:digest,...body}=revision
 if(digest!==expectedHash||hash(body)!==digest||hash(revision.snapshot)!==revision.snapshotHash)throw corrupt()
 return revision
}
/** 独立读取恢复血缘，核对不可变团队修订及新旧资源映射，不递归激活历史加载。 */
export async function readIndustryLoadRestorationInTransaction(db:PoolClient,owner:string,row:Record<string,any>,items:Record<string,any>[]):Promise<IndustryLoadRestoration|undefined>{
 if(row.restores==null){if(row.has_restoration)throw corrupt();return}
 const r=(await db.query(`select p.*,s.owner_id source_owner,s.scope source_scope,s.space_id source_space,s.content_id source_content,s.content_hash source_hash,s.source_snapshot,s.status source_status,s.configuration_adoption source_configuration_adoption,
  v.parent_hash,v.snapshot,v.snapshot_hash,v.change,v.record_hash revision_hash,v.created_at revision_created_at
  from teloa_industry_load_restorations p join teloa_industry_loads s on s.id=p.source_load_id
  join teloa_team_configuration_revisions v on v.owner_id=p.owner_id and v.scope=p.scope and v.version=p.target_version where p.load_id=$1`,[row.id])).rows[0]
 try{
  if(!r||row.supersedes!==null||row.reloads!==null||r.owner_id!==owner||r.scope!==row.scope||r.source_load_id!==row.restores||r.source_owner!==owner||r.source_scope!==row.scope||r.source_space!==row.space_id||r.source_content!==row.content_id||r.source_hash!==row.content_hash||r.source_status==='active'||hash(r.source_snapshot)!==hash(row.source_snapshot))throw corrupt()
  const {selection,...mapping}=r.mapping
  const body:IndustryLoadRestorationProof={ownerId:r.owner_id,scope:r.scope,loadId:r.load_id,sourceLoadId:r.source_load_id,targetVersion:r.target_version,targetHash:r.target_hash,requestId:r.request_id,mapping,...selection!==undefined?{selection}:{}}
  if(hash(body)!==r.record_hash||body.loadId!==row.id||body.mapping.sourceLoadId!==body.sourceLoadId||body.mapping.loadId!==body.loadId||body.mapping.mappingHash!==row.mapping_hash)throw corrupt()
  const revision=fixedRevision(owner,r.scope,r.target_version,r.target_hash,r)
  let snapshot=revision.snapshot
  if(selection!==undefined){
   if(!isRecord(selection)||Object.keys(selection).length!==3||typeof selection.baseHash!=='string'||!Object.hasOwn(selection,'keys'))throw corrupt()
   const {version,selection:keys}=readTeamConfigurationRestoreRequest({scope:r.scope,version:selection.baseVersion,selection:selection.keys})
   if(version<=revision.version)throw corrupt()
   const row=(await db.query(`select parent_hash,snapshot,snapshot_hash,change,record_hash revision_hash,created_at revision_created_at
    from teloa_team_configuration_revisions where owner_id=$1 and scope=$2 and version=$3`,[owner,r.scope,version])).rows[0]
   if(!row)throw corrupt()
   const base=fixedRevision(owner,r.scope,version,selection.baseHash,row)
   snapshot=selectTeamConfigurationSnapshot(base.snapshot,snapshot,keys!)
  }
  const source=snapshot.packages.find(p=>p.loadId===row.restores);if(!source)throw corrupt()
  if('knowledge'in snapshot)for(const item of source.items.filter(i=>i.kind==='knowledge')){const prepared=snapshot.knowledge.packages.some(k=>k.loadId===source.loadId&&k.itemInstanceId===item.instanceId),mapping=body.mapping.items.find(i=>i.sourceItemId===item.instanceId);if(!mapping||mapping.carriedFrom!==(prepared?(item.carriedFrom??item.instanceId):null))throw corrupt()}
  if('packageInstances'in snapshot){
   const selected=new Set(snapshot.packageInstances.filter(item=>item.loadId===source.loadId).map(item=>item.itemInstanceId))
   const mapping=new Map(body.mapping.items.map(item=>[item.sourceItemId,item.carriedFrom]))
   for(const item of source.items)if((teamConfigurationPackageInstanceKinds as readonly string[]).includes(item.kind)){
    const carried=mapping.get(item.instanceId)
    if(carried!==null&&(!selected.has(item.instanceId)||carried!==(item.carriedFrom??item.instanceId)))throw corrupt()
   }
  }
  if(hash(r.source_configuration_adoption)!==hash(source.configurationAdoption??null))throw corrupt()
  const base={format:'teloa.team-configuration/v1' as const,packages:[],skills:[],businessConfiguration:snapshot.businessConfiguration},expected=materializeTeamPackageRestoration(base,{...base,packages:[source]},{removedLoadIds:[],restored:[body.mapping],stateHash:r.record_hash}).packages[0]
  const pins=readIndustryDefinitionPins(row.source_snapshot)
  const actual:TeamConfigurationPackage={loadId:row.id,contentId:row.content_id,contentHash:row.content_hash,templateId:row.template_id,templateVersion:row.template_version,mappingHash:row.mapping_hash,
   items:items.map(i=>({localId:i.local_id,instanceId:i.instance_id,kind:i.kind,version:i.version,required:i.required,skipped:i.status==='skipped',carriedFrom:i.carried_from,...pins.has(i.local_id)?{definitionSource:pins.get(i.local_id)!}:{}})),
   relations:row.relations,entrypoints:row.entrypoints,...row.configuration_adoption==null?{}:{configurationAdoption:readTeamPackageConfigurationAdoption(row.configuration_adoption)}}
  if(hash(readTeamConfigurationComposition({...base,packages:[actual]}).packages[0])!==hash(expected))throw corrupt()
  return readIndustryLoadRestoration({loadId:row.restores,configurationVersion:r.target_version,configurationHash:r.target_hash,requestId:r.request_id})
 }catch{throw corrupt()}
}
