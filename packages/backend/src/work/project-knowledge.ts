import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,isResourceSpec,resourceId,resourceVersion,projectKnowledgeListInput,projectKnowledgeReadInput,projectKnowledgeNotice,type ProjectKnowledgeEntry,type ProjectKnowledgePage,type WorkResource,type ProjectDefinition} from '@teloa/contract'
import type {ResourceService} from '../capabilities/resources.ts'
import type {ProjectRuntimeService,ProjectRuntimePrepared} from './project-runtime.ts'
import {readRunKnowledgeSegment} from './task-run-context.ts'
import type {RunKnowledge} from './task-run-knowledge.ts'
import {BusinessScopeService} from './business-scopes.ts'

type Resources=Pick<ResourceService,'getResourceInTransaction'|'readForIndexInTransaction'|'assertReadableSourceInTransaction'>
type Context={projectId:string;sessionId:string;generation:number}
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

async function links(db:PoolClient,owner:string,projectId:string):Promise<Link[]>{
 const row=(await db.query('select definition from teloa_projects where owner_id=$1 and id=$2',[owner,projectId])).rows[0]
 if(!row)throw unavailable()
 const project=row.definition as ProjectDefinition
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
const invalidSource=(error:unknown)=>error instanceof WorkError&&['teloa/resource-withdrawn','teloa/source-unavailable','teloa/not-found','teloa/forbidden'].includes(error.code)
async function pins(db:PoolClient,owner:string,context:Context):Promise<Pin[]>{
 const rows=(await db.query('select project_resource_id,resource from teloa_project_knowledge_reads where owner_id=$1 and session_id=$2 and generation=$3 and project_id=$4 order by project_resource_id',[owner,context.sessionId,context.generation,context.projectId])).rows as Pin[]
 for(const row of rows)if(!resourceId(row.project_resource_id)||!row.resource||!resourceId(row.resource.id)||!resourceVersion(row.resource.version)||!isResourceSpec({title:row.resource.title,sourceId:row.resource.sourceId,sourceVersion:row.resource.sourceVersion,scopeIds:row.resource.scopeIds}))throw corrupt()
 return rows
}
/** 每次再次消费旧上下文时检查来源，普通内容升级保持固定文本；撤回或解绑要求新上下文世代。 */
export async function projectKnowledgeCurrent(db:PoolClient,owner:string,context:Context,resources:Resources):Promise<boolean>{
 const used=await pins(db,owner,context)
 const required=(await db.query('select resources from teloa_project_runtime_settings where project_id=$1',[context.projectId])).rows[0]?.resources?.filter((ref:{required:boolean})=>ref.required) as {resourceId:string}[]|undefined
 if(!used.length&&!required?.length)return true
 const allowed=new Map((await links(db,owner,context.projectId)).map(link=>[link.id,link]))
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
  }catch(error){if(invalidSource(error))return false;throw error}
 }
 return true
}

/** 入口只接宿主签发的当前项目上下文；模型参数中没有项目、成员或业务范围选择器。 */
export class ProjectKnowledgeService{
 readonly runtime:ProjectRuntimeService;readonly resources:Resources
 constructor(runtime:ProjectRuntimeService,resources:Resources){this.runtime=runtime;this.resources=resources}
 async list(owner:string,prepared:ProjectRuntimePrepared,input:unknown,signal?:AbortSignal):Promise<ProjectKnowledgePage>{
  const value=projectKnowledgeListInput(input)
  return this.runtime.withProjectContext(owner,prepared,async(db,context)=>{
   const fixed=new Map((await pins(db,owner,context)).map(pin=>[pin.project_resource_id,pin.resource])),found:ProjectKnowledgeEntry[]=[],seen=new Set<string>()
   const allowed=await links(db,owner,context.projectId),scopes=new Map<string,boolean>(),resolved=new Map<string,Omit<RunKnowledge,'text'>>()
   const metadata=new Map((await db.query('select id,revision,spec,status from teloa_resources where owner_id=$1 and id=any($2::uuid[])',[owner,allowed.map(link=>link.id)])).rows.map(row=>[row.id,row]))
   for(const link of allowed){
    signal?.throwIfAborted()
    try{
     const row=metadata.get(link.id)
     if(!row)continue
     if(!isResourceSpec(row.spec)||!resourceVersion(row.revision))throw corrupt()
     let resource:Omit<RunKnowledge,'text'>
     if(row.status==='active'){
      if(!row.spec.scopeIds.includes(link.scope))continue
      for(const scope of row.spec.scopeIds)if(!scopes.has(scope))scopes.set(scope,await BusinessScopeService.registered(db,owner,scope))
      if(row.spec.scopeIds.some((scope:string)=>!scopes.get(scope)))continue
      resource={...row.spec,id:row.id,version:row.revision}
     }else resource=snapshot(await current(db,owner,link,this.resources))
     resolved.set(link.id,resource)
    }catch(error){if(invalidSource(error))continue;throw error}
   }
   const sharedPins=new Map<string,Omit<RunKnowledge,'text'>>()
   for(const [id,pin] of fixed){const resource=resolved.get(id);if(resource)sharedPins.set(resource.id,pin)}
   for(const link of allowed){
    const resource=resolved.get(link.id);if(!resource||seen.has(resource.id))continue;seen.add(resource.id)
    const pinned=fixed.get(link.id)??sharedPins.get(resource.id),selected=pinned??resource
    if(value.cursor!==null&&link.id<=value.cursor||!selected.title.toLocaleLowerCase().includes(value.query.toLocaleLowerCase()))continue
    found.push(entry(link.id,selected,pinned!==undefined))
   }
   const rows=found.slice(0,value.limit)
   return {rows,nextCursor:found.length>value.limit?rows.at(-1)!.projectResourceId:null,notice:projectKnowledgeNotice}
  },signal)
 }
 async read(owner:string,prepared:ProjectRuntimePrepared,input:unknown,signal?:AbortSignal){
  const value=projectKnowledgeReadInput(input)
  return this.runtime.withProjectContext(owner,prepared,async(db,context)=>{
   const allowed=await links(db,owner,context.projectId),link=allowed.find(link=>link.id===value.projectResourceId);if(!link)throw unavailable()
   const resource=await current(db,owner,link,this.resources),actor={ownerId:owner,kind:'human' as const,scopeIds:resource.scopeIds}
   let fixedLink=link.id
   for(const prior of await pins(db,owner,context)){
    if(prior.project_resource_id===link.id){fixedLink=link.id;break}
    if(prior.resource.sourceId!==resource.sourceId)continue
    const alias=allowed.find(item=>item.id===prior.project_resource_id)
    if(alias&&(await current(db,owner,alias,this.resources)).id===resource.id)fixedLink=alias.id
   }
   let pin=(await db.query('select resource,text,content_hash from teloa_project_knowledge_reads where owner_id=$1 and session_id=$2 and generation=$3 and project_resource_id=$4',[owner,context.sessionId,context.generation,fixedLink])).rows[0] as {resource:Omit<RunKnowledge,'text'>;text:string;content_hash:string}|undefined
   const fixed=pin?.resource??snapshot(resource)
   if(fixed.id!==value.resourceId||fixed.version!==value.resourceVersion||fixed.sourceVersion!==value.sourceVersion)throw stale()
   if(pin){
    if(pin.resource.sourceId!==resource.sourceId||JSON.stringify([...pin.resource.scopeIds].sort())!==JSON.stringify([...resource.scopeIds].sort()))throw unavailable()
    await this.resources.assertReadableSourceInTransaction(db,actor,resource.id)
    if(sha(pin.text)!==pin.content_hash||pin.content_hash!==pin.resource.sourceVersion)throw corrupt()
   }else{
    const loaded=await this.resources.readForIndexInTransaction(db,actor,resource.id)
    if(loaded.resource.version!==fixed.version||loaded.resource.sourceVersion!==fixed.sourceVersion)throw stale()
    pin={resource:fixed,text:loaded.text,content_hash:sha(loaded.text)}
    if(pin.content_hash!==fixed.sourceVersion)throw corrupt()
    await db.query('insert into teloa_project_knowledge_reads(owner_id,session_id,generation,project_id,project_resource_id,resource,text,content_hash,created_at) values($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp())',[owner,context.sessionId,context.generation,context.projectId,link.id,JSON.stringify(fixed),pin.text,pin.content_hash])
   }
   const result=readRunKnowledgeSegment([{...pin.resource,text:pin.text}],{resourceId:fixed.id,resourceVersion:fixed.version,sourceVersion:fixed.sourceVersion,offset:value.offset,length:value.length})
   // 工具读到的正文与启动背景共用实际来源清单，供后续派生记忆与上下文复核使用。
   const source={kind:'resource',id:fixed.id,version:fixed.version,title:fixed.title,hash:pin.content_hash}
   await db.query(`update teloa_project_context_uses set sources=case when sources @> $3::jsonb then sources else sources||$3::jsonb end
    where owner_id=$1 and id=$2 and session_id=$4 and generation=$5`,[owner,prepared.manifestId,JSON.stringify([source]),context.sessionId,context.generation])
   return {...result,projectResourceId:link.id,notice:result.notice+' '+projectKnowledgeNotice}
  },signal)
 }
}
