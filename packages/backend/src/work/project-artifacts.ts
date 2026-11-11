import type {Pool,PoolClient} from 'pg'
import {
 WorkError,artifactContent,artifactContentSnapshotIds,artifactFileMaxBytes,artifactFilePath,isRecord,readArtifactMessageImageSnapshots,readProjectContextUseSource,
 resourceId,savedArtifactSource,type ArtifactContent,type ProjectArtifactAttachment,type ProjectArtifactEntry,
 type ProjectArtifactReference,type ProjectContextUseSource,type ProjectDefinition,type SavedArtifactSource,
} from '@teloa/contract'
import {assertArtifactAvailable} from './artifact-availability.ts'
import {authorizeArtifactProjectSources} from './artifact-provenance.ts'
import {ArtifactMessageStore} from './artifact-messages.ts'
import {ArtifactSnapshotStore} from './artifact-snapshots.ts'
import {BusinessScopeService} from './business-scopes.ts'
import {projectDerivedItems,readProjectRelations} from './project-items.ts'

export type ProjectMaterialContext={projectId:string;sessionId:string;generation:number}
export type ProjectArtifactSource=ProjectContextUseSource&{kind:'artifact'}
type ProjectArtifactCandidate=Pick<ProjectArtifactReference,'artifactId'>&{title:string}
const unavailable=()=>new WorkError('teloa/source-unavailable','成果已撤回、移出项目或不再满足来源权限。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','项目成果的固定版本或附件记录损坏。')
const hash=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value)
export const projectMaterialUnavailable=(error:unknown)=>error instanceof WorkError&&['teloa/resource-withdrawn','teloa/source-unavailable','teloa/not-found','teloa/forbidden'].includes(error.code)

export async function projectArtifactCandidates(db:PoolClient,owner:string,projectId:string,project:ProjectDefinition):Promise<ProjectArtifactCandidate[]>{
 const relations=await readProjectRelations(db,owner,project.scope,
  project.links.filter(link=>link.kind==='artifact'||link.kind==='task'||link.kind==='plan'),
  (project.references??[]).filter(link=>link.kind==='artifact'))
 const items=await projectDerivedItems(db,owner,project.scope,relations.items)
 const published=(await db.query(`select p.artifact_id id,v.content->>'title' title,1 version,true available from teloa_artifact_publications p
  join teloa_artifact_versions v on v.owner_id=p.owner_id and v.artifact_id=p.artifact_id and v.number=1
  where p.owner_id=$1 and p.request_spec#>>'{target,kind}'='project' and p.request_spec#>>'{target,projectId}'=$2 and p.request_spec#>>'{target,scope}'=$3
   and not exists(select 1 from teloa_artifact_withdrawals w where w.owner_id=p.owner_id and w.artifact_id=p.artifact_id)
  order by p.artifact_id limit 10001`,[owner,projectId,project.scope])).rows as Array<{id:string;title:string;version:number;available:boolean}>
 if(published.length>10000)throw new WorkError('teloa/conflict','当前项目的发布资料超过目录上限。')
 const artifacts=[...items.filter(item=>item.kind==='artifact'),...relations.references,...published]
 return [...new Map(artifacts.filter(item=>item.available&&item.title!==null&&item.version!==null)
  .map(item=>[item.id,{artifactId:item.id,title:item.title!}])).values()]
}

/** 继承只使用父指令实际读取的版本。失效后换代不带入旧成果。 */
export async function projectArtifactPins(db:PoolClient,owner:string,context:ProjectMaterialContext):Promise<Map<string,ProjectArtifactSource>>{
 const rows=(await db.query(`select distinct value from (
  select sources from teloa_project_context_uses where owner_id=$1 and session_id=$2 and project_id=$3 and generation=$4 and stage='dispatched'
  union all select inherited_sources from teloa_project_conversation_memberships
   where owner_id=$1 and session_id=$2 and project_id=$3 and generation=$4 and generation=1
 ) recorded cross join lateral jsonb_array_elements(recorded.sources) source(value) where value->>'kind'='artifact'`,
 [owner,context.sessionId,context.projectId,context.generation])).rows
 const pinned=new Map<string,ProjectArtifactSource>()
 for(const {value} of rows){
  const source=readProjectContextUseSource(value)
  if(source.kind!=='artifact')throw corrupt()
  const existing=pinned.get(source.id)
  if(existing&&(existing.version!==source.version||existing.hash!==source.hash))throw corrupt()
  if(!existing||source.usedAt!<existing.usedAt!)pinned.set(source.id,{...source,kind:'artifact'})
 }
 return pinned
}

/** 直接关联与跨域引用只开放一份成果；任务产物沿项目的真实任务或计划关系。 */
async function isLinked(db:PoolClient,owner:string,projectId:string,project:ProjectDefinition,id:string,source:SavedArtifactSource):Promise<boolean>{
 if(source.scope===project.scope&&project.links.some(link=>link.kind==='artifact'&&link.id===id))return true
 if((project.references??[]).some(link=>link.kind==='artifact'&&link.id===id&&link.scope===source.scope))return BusinessScopeService.registered(db,owner,source.scope)
 if(source.kind==='publication'&&source.scope===project.scope)return !!(await db.query(`select 1 from teloa_artifact_publications
  where owner_id=$1 and artifact_id=$2 and request_spec#>>'{target,kind}'='project' and request_spec#>>'{target,projectId}'=$3 and request_spec#>>'{target,scope}'=$4`,
 [owner,id,projectId,project.scope])).rowCount
 if(source.kind!=='task'||source.scope!==project.scope||!resourceId(source.id))return false
 const tasks=project.links.filter(link=>link.kind==='task').map(link=>link.id),plans=project.links.filter(link=>link.kind==='plan').map(link=>link.id)
 if(tasks.includes(source.id))return !!(await db.query("select 1 from teloa_tasks where owner_id=$1 and id=$2 and definition->>'scope'=$3 for share",[owner,source.id,project.scope])).rowCount
 if(!plans.length)return false
 return !!(await db.query(`select 1 from teloa_plan_task_links l
  join teloa_plan_occurrences o on o.id=l.claim_id and o.owner_id=l.owner_id
  join teloa_plans p on p.id=o.plan_id and p.owner_id=o.owner_id
  join teloa_tasks t on t.id=l.task_id and t.owner_id=l.owner_id
  where l.owner_id=$1 and t.id=$2 and p.scope=$3 and t.definition->>'scope'=$3 and p.id=any($4::uuid[]) limit 1`,
 [owner,source.id,project.scope,plans])).rowCount
}

async function artifactHeader(db:PoolClient,owner:string,projectId:string,project:ProjectDefinition,artifactId:string,version?:number){
 const row=(await db.query(`select v.number,v.source,v.content->>'title' title,encode(sha256(convert_to(v.content::text,'UTF8')),'hex') hash
  from teloa_artifacts a join teloa_artifact_versions v on v.owner_id=a.owner_id and v.artifact_id=a.id and v.number=coalesce($3,a.current_version)
  where a.owner_id=$1 and a.id=$2 for share of a`,[owner,artifactId,version??null])).rows[0]
 if(!row)throw unavailable()
 if(typeof row.title!=='string'||!row.title.trim()||row.title.length>200||!hash(row.hash))throw corrupt()
 if(!await isLinked(db,owner,projectId,project,artifactId,savedArtifactSource(row.source)))throw unavailable()
 return {kind:'artifact' as const,id:artifactId,version:Number(row.number),title:row.title as string,hash:row.hash}
}

export async function assertProjectArtifactSource(db:PoolClient,owner:string,projectId:string,project:ProjectDefinition,source:ProjectArtifactSource){
 const current=await artifactHeader(db,owner,projectId,project,source.id,source.version)
 if(current.hash!==source.hash||current.title!==source.title)throw corrupt()
}

export async function authorizeProjectArtifact(db:PoolClient,pool:Pool,owner:string,context:ProjectMaterialContext,project:ProjectDefinition,
 artifactId:string,pin?:Pick<ProjectArtifactSource,'version'|'hash'|'usedAt'>,expectedVersion?:number):Promise<ProjectArtifactSource>{
 const source=await artifactHeader(db,owner,context.projectId,project,artifactId,pin?.version)
 const admitted=await assertArtifactAvailable(db,owner,artifactId,source.version)
 if(pin&&source.hash!==pin.hash)throw corrupt()
 await authorizeArtifactProjectSources(pool,db,owner,{...admitted,sessionId:context.sessionId,materialProjectId:context.projectId})
 if(expectedVersion!==undefined&&source.version!==expectedVersion)throw new WorkError('teloa/version-conflict','项目成果版本已变化，请重新读取目录。')
 return {...source,...pin?.usedAt?{usedAt:pin.usedAt}:{}}
}

export async function projectArtifactPinsCurrent(db:PoolClient,pool:Pool,owner:string,context:ProjectMaterialContext,project:ProjectDefinition,pins:ReadonlyMap<string,ProjectArtifactSource>):Promise<boolean>{
 for(const pin of pins.values()){
  try{await authorizeProjectArtifact(db,pool,owner,context,project,pin.id,pin)}
  catch(error){if(projectMaterialUnavailable(error))return false;throw error}
 }
 return true
}

export async function projectArtifactEntry(db:PoolClient,owner:string,source:ProjectArtifactSource,pinned:boolean):Promise<ProjectArtifactEntry>{
 const row=(await db.query(`select v.content->'snapshotIds' files,v.content->'messageImages' images,
  coalesce((select jsonb_agg(jsonb_build_object('snapshot_id',f.snapshot_id,'path',s.content->>'path','sha256',s.content->>'sha256','bytes',s.content->'bytes') order by f.snapshot_id)
    from teloa_artifact_files f left join teloa_artifact_snapshots s on s.owner_id=f.owner_id and s.snapshot_id=f.snapshot_id
    where f.owner_id=v.owner_id and f.artifact_id=v.artifact_id and f.number=v.number),'[]'::jsonb) attachments
  from teloa_artifact_versions v where v.owner_id=$1 and v.artifact_id=$2 and v.number=$3`,[owner,source.id,source.version])).rows[0]
 if(!row||!Array.isArray(row.files)||row.files.some((id:unknown)=>!hash(id))||!Array.isArray(row.attachments))throw corrupt()
 let images:ReturnType<typeof readArtifactMessageImageSnapshots>
 try{images=readArtifactMessageImageSnapshots(row.images??[])}catch{throw corrupt()}
 const expected=new Set([...row.files,...images.map(image=>image.snapshotId)])
 const attachments=row.attachments.map((file:unknown):ProjectArtifactAttachment=>{
  if(!isRecord(file)||!hash(file.snapshot_id)||!expected.delete(file.snapshot_id)||!artifactFilePath(file.path)||!hash(file.sha256)||
   typeof file.bytes!=='number'||!Number.isSafeInteger(file.bytes)||file.bytes<0||file.bytes>artifactFileMaxBytes)throw corrupt()
  return {snapshotId:file.snapshot_id,path:file.path,sha256:file.sha256,bytes:file.bytes}
 })
 if(expected.size)throw corrupt()
 return {artifactId:source.id,version:source.version,title:source.title,pinned,attachments}
}

export async function projectArtifactContent(db:PoolClient,owner:string,source:ProjectArtifactSource):Promise<ArtifactContent>{
 const row=(await db.query('select content from teloa_artifact_versions where owner_id=$1 and artifact_id=$2 and number=$3',[owner,source.id,source.version])).rows[0]
 if(!row)throw unavailable()
 try{return artifactContent(row.content)}catch{throw corrupt()}
}

export async function projectArtifactText(db:PoolClient,owner:string,source:ProjectArtifactSource,content:ArtifactContent):Promise<string>{
 const paragraphs=content.sections.map(section=>section.title+'\n'+section.text)
 if(content.messageSnapshotIds?.length){
  const links=(await db.query('select snapshot_id from teloa_artifact_messages where owner_id=$1 and artifact_id=$2 and number=$3',[owner,source.id,source.version])).rows
  const ids=new Set(links.map(row=>row.snapshot_id))
  if(ids.size!==content.messageSnapshotIds.length||content.messageSnapshotIds.some(id=>!ids.has(id)))throw corrupt()
  const messages=new ArtifactMessageStore(db)
  for(const id of content.messageSnapshotIds){const message=await messages.read(owner,id);if(message.text)paragraphs.push(message.text)}
 }
 return paragraphs.join('\n\n')
}

export async function projectArtifactFile(db:PoolClient,owner:string,source:ProjectArtifactSource,content:ArtifactContent,snapshotId:string):Promise<{attachment:ProjectArtifactAttachment;bytes:Buffer;text:string|null}>{
 if(!artifactContentSnapshotIds(content).includes(snapshotId))throw unavailable()
 if(!(await db.query('select 1 from teloa_artifact_files where owner_id=$1 and artifact_id=$2 and number=$3 and snapshot_id=$4',[owner,source.id,source.version,snapshotId])).rowCount)throw corrupt()
 const file=await new ArtifactSnapshotStore(db).read(owner,snapshotId),bytes=Buffer.from(file.contentBase64,'base64')
 let text:string|null=null
 try{const decoded=new TextDecoder('utf-8',{fatal:true}).decode(bytes);if(!/[\x00-\x08\x0b\x0c\x0e-\x1f]/.test(decoded))text=decoded}catch{/* 二进制附件按字节读取。 */}
 return {attachment:{snapshotId,path:file.path,bytes:file.bytes,sha256:file.sha256},bytes,text}
}
