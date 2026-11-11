import type {PoolClient} from 'pg'
import {WorkError} from '@teloa/contract'
import {teamPurgeArtifactAdapters} from './team-purge-artifact-adapters.ts'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifest,type TeamPurgeManifestBody} from './team-purge-manifests.ts'

export type TeamPurgeArtifactDependency=Readonly<{table:string;key:TeamPurgeDatabaseRow['key'];rowHash:string;artifactId:string}>
type Publication=TeamPurgeArtifactDependency
export type TeamPurgeArtifactReferences=Readonly<{publications:readonly Publication[];dependencies:readonly TeamPurgeArtifactDependency[];schemaIssues:readonly string[];blockedBy:TeamPurgeManifestBody['database']['blockedBy']}>
// 同名表新增列引用或 CASCADE 也必须显式适配；不能只核对表名而意外级联删除原清单之外的行。
const expectedForeignKeys=new Set([
 ...([
  ['teloa_artifact_feedback','version'],['teloa_artifact_files','number'],['teloa_artifact_input_backfills','number'],['teloa_artifact_input_versions','version'],
  ['teloa_artifact_messages','number'],['teloa_artifact_publication_jobs','artifact_version'],['teloa_artifact_revision_producers','number'],
  ['teloa_artifact_revision_requests','base_version'],['teloa_artifact_source_snapshots','number'],['teloa_method_reuse_requests','artifact_version'],['teloa_task_completions','artifact_version'],
 ] as const).map(([table,version])=>[table,['owner_id','artifact_id',version],'teloa_artifact_versions',['owner_id','artifact_id','number']]),
 ...['teloa_artifact_input_sources','teloa_artifact_publications','teloa_artifact_versions','teloa_artifact_withdrawals'].map(table=>[table,['owner_id','artifact_id'],'teloa_artifacts',['owner_id','id']]),
 ['teloa_employee_api_round_deliveries',['artifact_id'],'teloa_artifacts',['id']],
 ['teloa_artifact_publication_jobs',['owner_id','publication_id'],'teloa_artifact_publications',['owner_id','artifact_id']],
 ['teloa_artifact_revision_producers',['owner_id','revision_id'],'teloa_artifact_revision_requests',['owner_id','id']],
].map(fk=>JSON.stringify(fk)))
const dependencySql=`with dependency_facts as (
 select 'teloa_task_completions' table_name,jsonb_build_object('owner_id',d.owner_id,'task_id',d.task_id) key,d.artifact_id,
 encode(sha256(convert_to(to_jsonb(d)::text,'UTF8')),'hex') row_hash
 from teloa_task_completions d where d.owner_id=$1 and d.artifact_id=any($2::uuid[])
 union all
 select 'teloa_method_reuse_requests',jsonb_build_object('owner_id',d.owner_id,'request_id',d.request_id),d.artifact_id,
 encode(sha256(convert_to(to_jsonb(d)::text,'UTF8')),'hex')
 from teloa_method_reuse_requests d where d.owner_id=$1 and d.artifact_id=any($2::uuid[])
 union all
 select 'teloa_employee_api_round_deliveries',jsonb_build_object('work_id',d.work_id,'round',d.round),d.artifact_id,
 encode(sha256(convert_to(to_jsonb(d)::text,'UTF8')),'hex')
 from teloa_employee_api_round_deliveries d join teloa_artifacts a on a.id=d.artifact_id where a.owner_id=$1 and a.id=any($2::uuid[])
 union all
 select 'teloa_artifact_publication_jobs',jsonb_build_object('owner_id',d.owner_id,'id',d.id),d.publication_id,
 encode(sha256(convert_to(to_jsonb(d)::text,'UTF8')),'hex')
 from teloa_artifact_publication_jobs d where d.owner_id=$1 and d.publication_id=any($2::uuid[]) and not(d.artifact_id=any($2::uuid[]))
) select * from dependency_facts order by table_name,artifact_id,key::text limit 10001`

/** 读取当前成果步骤之外的真实外键依赖及独立发布审计；不扩张删除集合、不读取正文到应用内存。 */
export async function readTeamPurgeArtifactReferences(db:PoolClient,owner:string,ids:readonly string[],check:()=>void):Promise<TeamPurgeArtifactReferences>{
 check();if(!ids.length)return {publications:[],dependencies:[],schemaIssues:[],blockedBy:[]}
 const schema=(await db.query(`select n.nspname schema_name,c.relname table_name,target.relname target_name,
  array(select a.attname::text from unnest(fk.conkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=c.oid and a.attnum=k.attnum order by k.ord) columns,
  array(select a.attname::text from unnest(fk.confkey) with ordinality k(attnum,ord) join pg_attribute a on a.attrelid=target.oid and a.attnum=k.attnum order by k.ord) target_columns,
  fk.confdeltype,fk.confupdtype,fk.condeferrable,fk.convalidated,fk.confmatchtype from pg_constraint fk
  join pg_class c on c.oid=fk.conrelid join pg_namespace n on n.oid=c.relnamespace
  join pg_class target on target.oid=fk.confrelid join pg_namespace tn on tn.oid=target.relnamespace
  where fk.contype='f' and tn.nspname='public' and target.relname=any($1::text[]) order by n.nspname,c.relname,fk.conname`,[teamPurgeArtifactAdapters.map(([table])=>table)])).rows
 check()
 const actual=new Set<string>(),schemaIssues:string[]=[]
 for(const row of schema){const key=JSON.stringify([row.table_name,row.columns,row.target_name,row.target_columns]);actual.add(key)
  if(row.schema_name!=='public'||!expectedForeignKeys.has(key)||row.confdeltype!=='a'||row.confupdtype!=='a'||row.condeferrable||!row.convalidated||row.confmatchtype!=='s')schemaIssues.push('unhandled:'+row.schema_name+'.'+key)
 }
 for(const key of expectedForeignKeys)if(!actual.has(key))schemaIssues.push('missing:'+key)
 if(schemaIssues.length)return {publications:[],dependencies:[],schemaIssues:schemaIssues.sort(),blockedBy:['unknown-reference']}
 const publications=(await db.query(`select 'teloa_artifact_publications' table_name,jsonb_build_object('owner_id',p.owner_id,'artifact_id',p.artifact_id) key,
  p.source_artifact_id artifact_id,encode(sha256(convert_to(to_jsonb(p)::text,'UTF8')),'hex') row_hash
  from teloa_artifact_publications p where p.owner_id=$1 and p.source_artifact_id=any($2::uuid[]) and not(p.artifact_id=any($2::uuid[])) order by p.artifact_id limit 10001`,[owner,ids])).rows
 check();if(publications.length>10000)return {publications:[],dependencies:[],schemaIssues,blockedBy:['limit']}
 const dependencies=(await db.query(dependencySql,[owner,ids])).rows
 check();if(dependencies.length+publications.length>10000)return {publications:[],dependencies:[],schemaIssues,blockedBy:['limit']}
 const row=(r:Record<string,unknown>):TeamPurgeArtifactDependency=>({table:r.table_name as string,key:r.key as TeamPurgeDatabaseRow['key'],rowHash:r.row_hash as string,artifactId:r.artifact_id as string})
 return {publications:publications.map(row),dependencies:dependencies.map(row),schemaIssues,blockedBy:[]}
}

// 外键依赖由协调器的前序步骤移除；原成果删除时独立发布副本仍须与原清单完全一致。
export function teamPurgeArtifactReferenceHashes(ownerId:string,scope:string,artifactIds:readonly string[],references:TeamPurgeArtifactReferences):Map<string,string>{
 const groups=new Map<string,Publication[]>()
 for(const row of references.publications){const group=groups.get(row.artifactId)??[];group.push(row);groups.set(row.artifactId,group)}
 return new Map(artifactIds.map(artifactId=>[artifactId,hash({schema:'teloa.artifact-purge-references/v1',ownerId,scope,artifactId,publications:groups.get(artifactId)??[]})]))
}

/** 调用方已锁定成果头和版本。全局引用与当前授权仍由团队协调器核验，本函数不能替代它。 */
export async function verifyTeamPurgeArtifactReferences(db:PoolClient,manifest:TeamPurgeManifest,check:()=>void):Promise<void>{
 const {ownerId,scope,database}=manifest.body,roots=database.rows.filter(row=>row.table==='teloa_artifacts'&&row.action==='purge')
 const references=await readTeamPurgeArtifactReferences(db,ownerId,roots.map(row=>row.key.id as string),check)
 if(references.blockedBy.length)throw new WorkError('teloa/dependency-unavailable','成果引用尚未完整核对。',{blockedBy:references.blockedBy})
 if(references.dependencies.length)throw new WorkError('teloa/conflict','请先完成原清单中依赖成果的记录清除步骤。',{reason:'artifact-purge-dependencies',count:references.dependencies.length})
 const hashes=teamPurgeArtifactReferenceHashes(ownerId,scope,roots.map(row=>row.key.id as string),references)
 for(const root of roots)if(root.referenceHash!==hashes.get(root.key.id as string))throw new WorkError('teloa/version-conflict','原清单之外的发布引用发生变化。')
 const fixed=new Map(database.rows.filter(row=>row.table==='teloa_artifact_publications'&&row.action==='retain').map(row=>[hash(row.key),row]))
 for(const publication of references.publications)if(fixed.get(hash(publication.key))?.rowHash!==publication.rowHash)throw new WorkError('teloa/version-conflict','原清单未保留对应的独立发布审计。')
 check()
}
