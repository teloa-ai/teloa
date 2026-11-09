import type {PoolClient} from 'pg'
import {WorkError,roleMemorySource,projectRuntimeUuid,type RoleMemorySource} from '@teloa/contract'
import {readDerivedResourceSource,uniqueDerivedResources,type DerivedResourceSource} from './derived-resource-sources.ts'
import type {ArtifactProvenance} from './artifact-provenance.ts'

type Db=Pick<PoolClient,'query'>
const unavailable=()=>new WorkError('teloa/source-unavailable','员工经验的原知识版本无法核验。')
export async function captureRoleMemoryKnowledgeSource(db:Db,owner:string,source:RoleMemorySource,scopes:string[],at:Date,title?:string):Promise<DerivedResourceSource>{
 if(source.kind!=='knowledge')throw unavailable()
 const row=(await db.query(`select i.title,v.content_hash from teloa_knowledge_items i join teloa_knowledge_versions v
  on v.owner_id=i.owner_id and v.knowledge_id=i.id and v.number=$3 where i.owner_id=$1 and i.id=$2 and v.created_at<=$4`,[owner,source.id,source.version,at])).rows[0]
 if(!row)throw unavailable()
 const id=projectRuntimeUuid(source.id)
 return readDerivedResourceSource({kind:'knowledge',id,version:source.version,title:title??row.title,sourceId:'knowledge_'+id,sourceVersion:row.content_hash,scopeIds:scopes})
}
/** 旧基础快照不覆盖；按原知识身份、不可变版本和候选时间追加可核对的依据。 */
export async function migrateRoleMemoryKnowledgeSources(db:Db){
 await db.query(`create table if not exists teloa_role_memory_knowledge_sources(
  owner_id text not null,memory_id uuid not null,resource jsonb,
  primary key(owner_id,memory_id),foreign key(owner_id,memory_id) references teloa_role_memories(owner_id,id)
 );
 drop trigger if exists teloa_role_memory_knowledge_sources_immutable on teloa_role_memory_knowledge_sources;
 create trigger teloa_role_memory_knowledge_sources_immutable before update or delete on teloa_role_memory_knowledge_sources for each row execute function teloa_reject_memory_source_mutation();`)
 await db.query(`declare teloa_memory_knowledge_sources no scroll cursor for select m.* from teloa_role_memories m
  where m.source_snapshot->'source'->>'kind'='knowledge' and not exists(select 1 from teloa_role_memory_knowledge_sources s where s.owner_id=m.owner_id and s.memory_id=m.id) order by m.candidate_at,m.id`)
 for(;;){
  const rows=(await db.query('fetch forward 100 from teloa_memory_knowledge_sources')).rows;if(!rows.length)break
  for(const row of rows){
   let resource:DerivedResourceSource|null=null
   try{resource=await captureRoleMemoryKnowledgeSource(db,row.owner_id,roleMemorySource(row.source_snapshot.source),row.source_snapshot.scopeIds,row.candidate_at,row.source_snapshot.title)}catch(error){if(!(error instanceof WorkError&&error.code==='teloa/source-unavailable'))throw error}
   await db.query('insert into teloa_role_memory_knowledge_sources values($1,$2,$3)',[row.owner_id,row.id,resource===null?null:JSON.stringify(resource)])
  }
 }
 await db.query('close teloa_memory_knowledge_sources')
}
type Snapshot={source:RoleMemorySource;title:string;scopeIds:string[]}
export function mergeRoleMemoryKnowledgeSource(snapshot:Snapshot,base:ArtifactProvenance,stored:unknown):ArtifactProvenance{
 const source=roleMemorySource(snapshot.source),id=projectRuntimeUuid(source.id)
 const ref=base.resources?.find(ref=>ref.kind==='knowledge'&&ref.id===id&&ref.version===source.version)??(stored==null?undefined:readDerivedResourceSource(stored))
 if(!ref||ref.kind!=='knowledge'||ref.id!==id||ref.version!==source.version||ref.title!==snapshot.title||JSON.stringify(ref.scopeIds)!==JSON.stringify([...snapshot.scopeIds].sort()))throw unavailable()
 return {...base,resources:uniqueDerivedResources([...base.resources??[],ref])}
}
export async function readRoleMemoryKnowledgeSources(db:Db,owner:string,memoryId:string,snapshot:Snapshot,base:ArtifactProvenance):Promise<ArtifactProvenance>{
 const source=snapshot.source
 const ref=base.resources?.find(ref=>ref.kind==='knowledge'&&ref.id===projectRuntimeUuid(source.id)&&ref.version===source.version)
 let resource:unknown
 if(!ref){
  const stored=(await db.query('select resource from teloa_role_memory_knowledge_sources where owner_id=$1 and memory_id=$2',[owner,memoryId])).rows[0]
  resource=stored?.resource
 }
 return mergeRoleMemoryKnowledgeSource(snapshot,base,resource)
}
