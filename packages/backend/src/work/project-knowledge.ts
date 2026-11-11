import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,isResourceSpec,resourceId,resourceVersion,projectKnowledgeListInput,projectKnowledgeReadInput,projectArtifactReadInput,projectKnowledgeSearchInput,projectKnowledgeNotice,
 type ProjectKnowledgeEntry,type ProjectKnowledgePage,type ProjectKnowledgeSearchPage,type ProjectKnowledgeReference,type ProjectArtifactSegment,
 type ProjectContextUseSource,type WorkResource,type ProjectDefinition} from '@teloa/contract'
import type {ResourceService} from '../capabilities/resources.ts'
import type {ProjectRuntimeService,ProjectRuntimePrepared} from './project-runtime.ts'
import {readKnowledgeTextSegment,readRunKnowledgeSegment} from './task-run-context.ts'
import {normalizeRetrievalText} from '../capabilities/retrieval-chunker.ts'
import type {RunKnowledge} from './task-run-knowledge.ts'
import {BusinessScopeService} from './business-scopes.ts'
import {authorizeProjectArtifact,projectArtifactCandidates,projectArtifactContent,projectArtifactEntry,projectArtifactFile,projectArtifactPins,projectArtifactPinsCurrent,projectArtifactText,
 projectMaterialUnavailable,type ProjectArtifactSource,type ProjectMaterialContext} from './project-artifacts.ts'

type Resources=Pick<ResourceService,'getResourceInTransaction'|'readForIndexInTransaction'|'assertReadableSourceInTransaction'>
type Context=ProjectMaterialContext
type Link={id:string;scope:string}
export type ProjectKnowledgePin={project_resource_id:string;resource:Omit<RunKnowledge,'text'>}
type Pin=ProjectKnowledgePin&{text?:string}
const unavailable=()=>new WorkError('teloa/resource-withdrawn','项目资料已移除或来源不可用，请使用当前项目目录。')
const stale=()=>new WorkError('teloa/version-conflict','项目资料版本已变化，请重新读取目录并沿用本次工作已固定的版本。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','项目资料固定版本记录不完整。')
const sha=(value:string)=>createHash('sha256').update(value).digest('hex')
const entry=(id:string,resource:Omit<RunKnowledge,'text'>,pinned:boolean):ProjectKnowledgeEntry=>({projectResourceId:id,resourceId:resource.id,resourceVersion:resource.version,sourceVersion:resource.sourceVersion,title:resource.title,scopeIds:[...resource.scopeIds],pinned})
const snapshot=(resource:WorkResource):Omit<RunKnowledge,'text'>=>({id:resource.id,version:resource.version,title:resource.title,scopeIds:[...resource.scopeIds],sourceId:resource.sourceId,sourceVersion:resource.sourceVersion})

export async function initializeProjectKnowledge(pool:Pool|PoolClient){await pool.query(`create table if not exists teloa_project_knowledge_reads(
 owner_id text not null,session_id text not null,generation integer not null check(generation>0),
 project_id uuid not null references teloa_projects(id),project_resource_id uuid not null,
 resource jsonb not null,text text not null,content_hash text not null,created_at timestamptz not null,
 primary key(owner_id,session_id,generation,project_resource_id)
);create index if not exists teloa_project_knowledge_source on teloa_project_knowledge_reads(owner_id,project_id);`)}

async function projectDefinition(db:PoolClient,owner:string,projectId:string):Promise<ProjectDefinition>{
 const row=(await db.query('select definition from teloa_projects where owner_id=$1 and id=$2',[owner,projectId])).rows[0]
 if(!row)throw unavailable()
 return row.definition as ProjectDefinition
}
async function links(db:PoolClient,owner:string,projectId:string,project?:ProjectDefinition):Promise<Link[]>{
 project??=await projectDefinition(db,owner,projectId)
 const settings=(await db.query('select resources from teloa_project_runtime_settings where project_id=$1',[projectId])).rows[0]
 const all=[...project.links.filter(item=>item.kind==='resource').map(item=>({id:item.id,scope:project.scope})),...(project.references??[]).filter(item=>item.kind==='resource').map(item=>({id:item.id,scope:item.scope})),...(settings?.resources??[]).map((item:{resourceId:string})=>({id:item.resourceId,scope:project.scope}))]
 return [...new Map(all.map(item=>[item.id,item])).values()].sort((a,b)=>a.id.localeCompare(b.id))
}
/** 只沿知识服务的不可变改版账本跟随；撤回但没有后继不能被当成升级。 */
async function current(db:PoolClient,owner:string,link:Link,resources:Resources):Promise<WorkResource>{
 const visited=new Set<string>();let id=link.id
 while(!visited.has(id)&&visited.size<64){
  visited.add(id)
  const row=(await db.query('select spec from teloa_resources where owner_id=$1 and id=$2',[owner,id])).rows[0]
  if(!row||!isResourceSpec(row.spec)||!row.spec.scopeIds.includes(link.scope))throw unavailable()
  for(const scope of row.spec.scopeIds)if(!await BusinessScopeService.registered(db,owner,scope))throw unavailable()
  const actor={ownerId:owner,kind:'human' as const,scopeIds:row.spec.scopeIds},resource=await resources.getResourceInTransaction(db,actor,id)
  if(resource.status==='active')return resource
  if((await db.query("select to_regclass('teloa_knowledge_resource_revisions') as present")).rows[0]?.present==null)throw unavailable()
  const next=(await db.query(`select revision.resource_id from teloa_knowledge_resource_revisions revision
   join teloa_resources prior on prior.owner_id=revision.owner_id and prior.id=revision.prior_resource_id
   join teloa_resources latest on latest.owner_id=revision.owner_id and latest.id=revision.resource_id
   join teloa_knowledge_versions version on version.owner_id=revision.owner_id and version.knowledge_id=revision.knowledge_id and version.number=revision.knowledge_version
   where revision.owner_id=$1 and revision.prior_resource_id=$2
    and prior.spec->>'sourceId'='knowledge_'||revision.knowledge_id::text
    and latest.spec->>'sourceId'='knowledge_'||revision.knowledge_id::text
    and latest.spec->>'sourceVersion'=version.content_hash`,[owner,id])).rows
  if(next.length!==1)throw unavailable();id=next[0].resource_id
 }
 throw unavailable()
}
async function pins(db:PoolClient,owner:string,context:Context):Promise<Pin[]>{
 const rows=(await db.query('select project_resource_id,resource from teloa_project_knowledge_reads where owner_id=$1 and session_id=$2 and generation=$3 and project_id=$4 order by project_resource_id',[owner,context.sessionId,context.generation,context.projectId])).rows as Pin[]
 for(const row of rows)if(!resourceId(row.project_resource_id)||!row.resource||!resourceId(row.resource.id)||!resourceVersion(row.resource.version)||!isResourceSpec({title:row.resource.title,sourceId:row.resource.sourceId,sourceVersion:row.resource.sourceVersion,scopeIds:row.resource.scopeIds}))throw corrupt()
 return rows
}
/** 每次再次消费旧上下文时检查来源，普通内容升级保持固定文本；撤回或解绑要求新上下文世代。 */
export async function projectKnowledgeCurrent(db:PoolClient,owner:string,context:Context,resources:Resources,pool:Pool):Promise<boolean>{
 const used=await pins(db,owner,context)
 const artifacts=await projectArtifactPins(db,owner,context)
 const required=(await db.query('select resources from teloa_project_runtime_settings where project_id=$1',[context.projectId])).rows[0]?.resources?.filter((ref:{required:boolean})=>ref.required) as {resourceId:string}[]|undefined
 if(!used.length&&!required?.length&&!artifacts.size)return true
 const project=await projectDefinition(db,owner,context.projectId)
 if(artifacts.size&&!await projectArtifactPinsCurrent(db,pool,owner,context,project,artifacts))return false
 const allowed=new Map((await links(db,owner,context.projectId,project)).map(link=>[link.id,link]))
 for(const ref of required??[]){const link=allowed.get(ref.resourceId);if(!link)throw unavailable();const resource=await current(db,owner,link,resources);await resources.assertReadableSourceInTransaction(db,{ownerId:owner,kind:'human',scopeIds:resource.scopeIds},resource.id)}
 return projectKnowledgePinsCurrent(db,owner,context.projectId,used,resources,allowed)
}
/** 派生成果只校验保存时已使用的资料；原会话后来读取的资料不得追溯加入旧成果。 */
export async function projectKnowledgePinsCurrent(db:PoolClient,owner:string,projectId:string,used:readonly ProjectKnowledgePin[],resources:Resources,allowed?:Map<string,Link>):Promise<boolean>{
 if(!used.length)return true
 allowed??=new Map((await links(db,owner,projectId)).map(link=>[link.id,link]))
 for(const pin of used){
  const link=allowed.get(pin.project_resource_id);if(!link)return false
  try{
   const resource=await current(db,owner,link,resources)
   if(resource.sourceId!==pin.resource.sourceId||JSON.stringify([...resource.scopeIds].sort())!==JSON.stringify([...pin.resource.scopeIds].sort()))return false
   await resources.assertReadableSourceInTransaction(db,{ownerId:owner,kind:'human',scopeIds:resource.scopeIds},resource.id)
  }catch(error){if(projectMaterialUnavailable(error))return false;throw error}
 }
 return true
}

type DocumentCandidate={kind:'document';link:Link;title:string;cursor:string;entry:ProjectKnowledgeEntry}
type ArtifactCandidate={kind:'artifact';artifactId:string;title:string;cursor:string}
type LoadedDocument={resource:Omit<RunKnowledge,'text'>;text:string;content_hash:string;alreadyPinned:boolean}
type CheckText=(text:string)=>void
const cursorKey=(cursor:string)=>cursor.startsWith('artifact:')?'1'+cursor.slice(9):'0'+cursor
const contains=(text:string,query:string)=>text.toLocaleLowerCase().includes(query.toLocaleLowerCase())

/** 只登记实际返回的正文、摘录或字节，来源供续问、派生工作及成果保存复用。 */
async function recordUse(db:PoolClient,owner:string,context:Context,manifestId:string,source:ProjectContextUseSource){
 if(source.kind==='artifact'&&!source.usedAt)source={...source,usedAt:new Date().toISOString()}
 const updated=await db.query(`update teloa_project_context_uses set sources=case when sources @> $3::jsonb then sources else sources||$3::jsonb end
  where owner_id=$1 and id=$2 and session_id=$4 and generation=$5 and project_id=$6 and stage='dispatched'
   and (sources @> $3::jsonb or jsonb_array_length(sources)<500)`,
 [owner,manifestId,JSON.stringify([source]),context.sessionId,context.generation,context.projectId])
 if(!updated.rowCount)throw new WorkError('teloa/conflict','当前项目上下文无法再登记资料，请在新一轮工作中继续。')
}

function searchExcerpt(text:string,matcher:RegExp){
 const normalized=normalizeRetrievalText(text),match=matcher.exec(normalized)
 if(!match)return undefined
 const start=Math.max(0,match.index-80),segment=readKnowledgeTextSegment(normalized,start,match.index-start+match[0].length+80)
 return {offset:segment.chars[0],excerpt:segment.excerpt}
}

/** 入口只接宿主签发的当前项目上下文；模型参数中没有项目、成员或业务范围选择器。 */
export class ProjectKnowledgeService{
 readonly runtime:ProjectRuntimeService;readonly resources:Resources
 constructor(runtime:ProjectRuntimeService,resources:Resources){this.runtime=runtime;this.resources=resources}
 private async documentCandidates(db:PoolClient,owner:string,allowed:Link[],prior:Pin[],signal?:AbortSignal):Promise<DocumentCandidate[]>{
  const fixed=new Map(prior.map(pin=>[pin.project_resource_id,pin.resource])),scopes=new Map<string,boolean>()
  const metadata=new Map((await db.query('select id,revision,spec,status from teloa_resources where owner_id=$1 and id=any($2::uuid[])',
   [owner,allowed.map(link=>link.id)])).rows.map(row=>[row.id,row]))
  const resolved=new Map<string,Omit<RunKnowledge,'text'>>()
  for(const link of allowed){
   signal?.throwIfAborted()
   const row=metadata.get(link.id)
   if(!row)continue
   if(!isResourceSpec(row.spec)||!resourceVersion(row.revision))throw corrupt()
   try{
    if(row.status==='active'){
     if(!row.spec.scopeIds.includes(link.scope))continue
     for(const scope of row.spec.scopeIds)if(!scopes.has(scope))scopes.set(scope,await BusinessScopeService.registered(db,owner,scope))
     if(row.spec.scopeIds.some((scope:string)=>!scopes.get(scope)))continue
     resolved.set(link.id,{...row.spec,id:row.id,version:row.revision})
    }else resolved.set(link.id,snapshot(await current(db,owner,link,this.resources)))
   }catch(error){if(!projectMaterialUnavailable(error))throw error}
  }
  const sharedPins=new Map<string,Omit<RunKnowledge,'text'>>()
  for(const [id,pin] of fixed){const resource=resolved.get(id);if(resource)sharedPins.set(resource.id,pin)}
  const seen=new Set<string>(),rows:DocumentCandidate[]=[]
  for(const link of allowed){
   const resource=resolved.get(link.id)
   if(!resource||seen.has(resource.id))continue
   seen.add(resource.id)
   const pin=fixed.get(link.id)??sharedPins.get(resource.id),selected=pin??resource
   rows.push({kind:'document',link,cursor:link.id,title:selected.title,entry:entry(link.id,selected,!!pin)})
  }
  return rows
 }
 private async catalogue(db:PoolClient,owner:string,context:Context,cursor:string|null,signal?:AbortSignal){
  const project=await projectDefinition(db,owner,context.projectId),allowed=await links(db,owner,context.projectId,project)
  const prior=await pins(db,owner,context),artifacts=await projectArtifactPins(db,owner,context)
  const items:Array<DocumentCandidate|ArtifactCandidate>=await this.documentCandidates(db,owner,allowed,prior,signal)
  for(const item of await projectArtifactCandidates(db,owner,context.projectId,project)){
   items.push({kind:'artifact',artifactId:item.artifactId,cursor:'artifact:'+item.artifactId,title:artifacts.get(item.artifactId)?.title??item.title})
  }
  const after=cursor===null?'':cursorKey(cursor)
  return {project,allowed,prior,artifacts,items:items.filter(item=>cursorKey(item.cursor)>after).sort((a,b)=>cursorKey(a.cursor).localeCompare(cursorKey(b.cursor)))}
 }
 private async loadDocument(db:PoolClient,owner:string,context:Context,link:Link,allowed:Link[],prior:Pin[],expected:ProjectKnowledgeReference):Promise<LoadedDocument>{
  const resource=await current(db,owner,link,this.resources),actor={ownerId:owner,kind:'human' as const,scopeIds:resource.scopeIds}
  let fixedLink=prior.find(pin=>pin.project_resource_id===link.id)?.project_resource_id
  if(!fixedLink)for(const pin of prior){
   if(pin.resource.sourceId!==resource.sourceId)continue
   const alias=allowed.find(item=>item.id===pin.project_resource_id)
   if(alias&&(await current(db,owner,alias,this.resources)).id===resource.id){fixedLink=alias.id;break}
  }
  const pin=fixedLink?(await db.query(`select resource,text,content_hash from teloa_project_knowledge_reads
   where owner_id=$1 and session_id=$2 and generation=$3 and project_id=$4 and project_resource_id=$5`,
   [owner,context.sessionId,context.generation,context.projectId,fixedLink])).rows[0] as Omit<LoadedDocument,'alreadyPinned'>|undefined:undefined
  if(fixedLink&&!pin)throw corrupt()
  const fixed=pin?.resource??snapshot(resource)
  if(fixed.id!==expected.resourceId||fixed.version!==expected.resourceVersion||fixed.sourceVersion!==expected.sourceVersion)throw stale()
  if(pin){
   if(fixed.sourceId!==resource.sourceId||JSON.stringify([...fixed.scopeIds].sort())!==JSON.stringify([...resource.scopeIds].sort()))throw unavailable()
   await this.resources.assertReadableSourceInTransaction(db,actor,resource.id)
   if(sha(pin.text)!==pin.content_hash||pin.content_hash!==fixed.sourceVersion)throw corrupt()
   return {...pin,alreadyPinned:true}
  }
  const loaded=await this.resources.readForIndexInTransaction(db,actor,resource.id)
  if(loaded.resource.version!==fixed.version||loaded.resource.sourceVersion!==fixed.sourceVersion)throw stale()
  const content_hash=sha(loaded.text)
  if(content_hash!==fixed.sourceVersion)throw corrupt()
  return {resource:fixed,text:loaded.text,content_hash,alreadyPinned:false}
 }
 private async recordDocument(db:PoolClient,owner:string,context:Context,manifestId:string,link:Link,pin:LoadedDocument){
  const fixed=pin.resource
  if(!pin.alreadyPinned)await db.query(`insert into teloa_project_knowledge_reads(owner_id,session_id,generation,project_id,project_resource_id,resource,text,content_hash,created_at)
   values($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp())`,
  [owner,context.sessionId,context.generation,context.projectId,link.id,JSON.stringify(fixed),pin.text,pin.content_hash])
  await recordUse(db,owner,context,manifestId,{kind:'resource',id:fixed.id,version:fixed.version,title:fixed.title,hash:pin.content_hash})
 }
 async list(owner:string,prepared:ProjectRuntimePrepared,input:unknown,signal?:AbortSignal):Promise<ProjectKnowledgePage>{
  const value=projectKnowledgeListInput(input)
  return this.runtime.withProjectContext(owner,prepared,async(db,context)=>{
   const catalogue=await this.catalogue(db,owner,context,value.cursor,signal),rows:ProjectKnowledgeEntry[]=[],artifacts:ProjectKnowledgePage['artifacts']=[]
   const items=catalogue.items.filter(item=>contains(item.title,value.query))
   let index=0
   for(;index<Math.min(items.length,100)&&rows.length+artifacts.length<value.limit;index++){
    signal?.throwIfAborted()
    const item=items[index]!
    if(item.kind==='document'){rows.push(item.entry);continue}
    try{
     const pin=catalogue.artifacts.get(item.artifactId)
     const source=await authorizeProjectArtifact(db,this.runtime.pool,owner,context,catalogue.project,item.artifactId,pin)
     if(contains(source.title,value.query))artifacts.push(await projectArtifactEntry(db,owner,source,!!pin))
    }catch(error){if(!projectMaterialUnavailable(error))throw error}
   }
   return {rows,artifacts,nextCursor:index<items.length?items[index-1]!.cursor:null,notice:projectKnowledgeNotice}
  },signal)
 }
 async read(owner:string,prepared:ProjectRuntimePrepared,input:unknown,signal?:AbortSignal,checkText?:CheckText){
  const value=projectKnowledgeReadInput(input)
  return this.runtime.withProjectContext(owner,prepared,async(db,context)=>{
   const allowed=await links(db,owner,context.projectId),link=allowed.find(item=>item.id===value.projectResourceId)
   if(!link)throw unavailable()
   const pin=await this.loadDocument(db,owner,context,link,allowed,await pins(db,owner,context),value)
   const {projectResourceId:_,...selection}=value
   const result=readRunKnowledgeSegment([{...pin.resource,text:pin.text}],selection)
   if(result.excerpt){checkText?.(result.excerpt);await this.recordDocument(db,owner,context,prepared.manifestId,link,pin)}
   return {...result,projectResourceId:link.id,notice:result.notice+' '+projectKnowledgeNotice}
  },signal)
 }
 async readArtifact(owner:string,prepared:ProjectRuntimePrepared,input:unknown,signal?:AbortSignal,checkText?:CheckText):Promise<ProjectArtifactSegment>{
  const value=projectArtifactReadInput(input)
  return this.runtime.withProjectContext(owner,prepared,async(db,context)=>{
   const project=await projectDefinition(db,owner,context.projectId),pin=(await projectArtifactPins(db,owner,context)).get(value.artifactId)
   const source=await authorizeProjectArtifact(db,this.runtime.pool,owner,context,project,value.artifactId,pin,value.version)
   const content=await projectArtifactContent(db,owner,source),reference={artifactId:source.id,version:source.version,title:source.title}
   const file=value.snapshotId?await projectArtifactFile(db,owner,source,content,value.snapshotId):undefined
   if(file?.text===null){
    if(value.offset>file.bytes.length)throw new WorkError('teloa/invalid-input','附件读取位置超过文件字节数。')
    const part=file.bytes.subarray(value.offset,value.offset+value.length),end=value.offset+part.length
    if(part.length){checkText?.(part.toString('utf8'));await recordUse(db,owner,context,prepared.manifestId,source)}
    return {...reference,attachment:file.attachment,encoding:'base64',offset:value.offset,totalLength:file.bytes.length,
     nextOffset:end<file.bytes.length?end:null,contentBase64:part.toString('base64')}
   }
   const text=file?.text??await projectArtifactText(db,owner,source,content),segment=readKnowledgeTextSegment(text,value.offset,value.length)
   if(segment.excerpt){checkText?.(segment.excerpt);await recordUse(db,owner,context,prepared.manifestId,source)}
   return {...reference,...file?{attachment:file.attachment}:{},encoding:'text',offset:segment.chars[0],totalLength:segment.totalChars,
    nextOffset:segment.nextOffset,excerpt:segment.excerpt}
  },signal)
 }
 async search(owner:string,prepared:ProjectRuntimePrepared,input:unknown,signal?:AbortSignal,checkText?:CheckText):Promise<ProjectKnowledgeSearchPage>{
  const value=projectKnowledgeSearchInput(input)
  // 用原文位置匹配大小写，保留准确的 UTF-16 偏移。
  const matcher=new RegExp(Array.from(value.query,character=>'\\u{'+character.codePointAt(0)!.toString(16)+'}').join(''),'iu')
  return this.runtime.withProjectContext(owner,prepared,async(db,context)=>{
   const catalogue=await this.catalogue(db,owner,context,value.cursor,signal),matches:ProjectKnowledgeSearchPage['matches']=[]
   let index=0,attachmentBytes=0
   for(;index<Math.min(catalogue.items.length,12)&&matches.length<value.limit;index++){
    signal?.throwIfAborted()
    const item=catalogue.items[index]!
    try{
     if(item.kind==='document'){
      const pin=await this.loadDocument(db,owner,context,item.link,catalogue.allowed,catalogue.prior,item.entry)
      const excerpt=searchExcerpt(pin.text,matcher)
      if(excerpt){checkText?.(excerpt.excerpt);await this.recordDocument(db,owner,context,prepared.manifestId,item.link,pin)}
      const {projectResourceId,resourceId,resourceVersion,sourceVersion}=item.entry
      if(excerpt||matcher.test(item.title))matches.push({kind:'document',title:item.title,reference:{projectResourceId,resourceId,resourceVersion,sourceVersion},...(excerpt??{offset:0,excerpt:''})})
      continue
     }
     const pin=catalogue.artifacts.get(item.artifactId),source=await authorizeProjectArtifact(db,this.runtime.pool,owner,context,catalogue.project,item.artifactId,pin)
     const metadata=await projectArtifactEntry(db,owner,source,!!pin),bytes=metadata.attachments.reduce((sum,file)=>sum+file.bytes,0)
     // 大成果允许单独扫描一次。剩余内容从游标继续，不跳过任何附件。
     if(index>0&&attachmentBytes+bytes>32*1024*1024)break
     attachmentBytes+=bytes
     const match=await this.searchArtifact(db,owner,source,metadata,matcher,signal)
     if(match?.excerpt){checkText?.(match.excerpt);await recordUse(db,owner,context,prepared.manifestId,source)}
     if(match)matches.push(match)
    }catch(error){if(!projectMaterialUnavailable(error))throw error}
   }
   return {matches,nextCursor:index<catalogue.items.length?catalogue.items[index-1]!.cursor:null,notice:projectKnowledgeNotice}
  },signal)
 }
 private async searchArtifact(db:PoolClient,owner:string,source:ProjectArtifactSource,metadata:ProjectKnowledgePage['artifacts'][number],matcher:RegExp,signal?:AbortSignal){
  const content=await projectArtifactContent(db,owner,source),reference={artifactId:source.id,version:source.version},kind='artifact' as const
  const body=searchExcerpt(await projectArtifactText(db,owner,source,content),matcher)
  if(body)return {kind,title:source.title,reference,...body}
  const named=metadata.attachments.find(file=>matcher.test(file.path))
  if(named)return {kind,title:named.path,reference:{...reference,snapshotId:named.snapshotId},offset:0,excerpt:''}
  for(const attachment of metadata.attachments){
   signal?.throwIfAborted()
   const selected={...reference,snapshotId:attachment.snapshotId}
   const file=await projectArtifactFile(db,owner,source,content,attachment.snapshotId),match=file.text===null?undefined:searchExcerpt(file.text,matcher)
   if(match)return {kind,title:attachment.path,reference:selected,...match}
  }
  if(matcher.test(source.title))return {kind,title:source.title,reference,offset:0,excerpt:''}
 }
}
