import type { Pool,PoolClient } from 'pg'
import { ReferenceError,type ReferenceCatalog } from '@teloa/mcp-reference/catalog'
import { WorkError,isRecord,promptFullTextMaxBytes,isResourceSpec,isResourceDraft,isWorkResource,resourceId,resourceScopes,resourceVersion,retrievalLimits,type ResourceSpec,type ResourceDraft,type WorkResource,type ResourceReference,type ResourceDirectory,type MessageResourceSnapshot,type ResourceContext,type SourceReference } from '@teloa/contract'
import { normalizeRetrievalText } from './retrieval-chunker.ts'
import {isMarketKnowledgeSourceId,roleKnowledgeMaxReferences} from '@teloa/contract'
import {createHash} from 'node:crypto'
import {isResourceAdoptionInput,type ResourceAdoptionInput} from '@teloa/contract'
import {assertFixedRunKnowledgeReadInTransaction,currentEmployeeKnowledgeSelectionRead,isEmployeeKnowledgeSelectionRead,fixedKnowledgeReadIncludes,type FixedRunKnowledgeRead} from './fixed-run-knowledge-read.ts'
import {currentResourceManagement,verifyResourceManagement} from './resource-management.ts'
import {bindDerivedResourceInputs,assertDerivedResourceSources} from '../work/derived-resource-sources.ts'
import {readRunKnowledge} from '../work/task-run-knowledge.ts'
export type ResourceActor={ownerId:string;kind:'human'|'agent';scopeIds:string[]}
/** 来源适配器只接收服务端主体；事务内读取复用连接，避免嵌套借用耗尽连接池。 */
export type ResourceSourceContext={actor:ResourceActor;client?:PoolClient;scopeIds?:string[];fixedKnowledgeRead?:FixedRunKnowledgeRead;resourceId?:string}
export interface ResourceSourceCatalog {
  list(context?:ResourceSourceContext):Promise<{schema:'teloa.reference-list/v1';references:SourceReference[]}>
  read(id:string,version:string,context?:ResourceSourceContext):ReturnType<ReferenceCatalog['read']>
  /** 原件监听仅核对指定来源，不能用全目录读取代替单资料授权。 */
  current?(id:string,context:ResourceSourceContext):Promise<SourceReference>
  /** 可选：不读正文，按来源登记给出字节数，键为 `id@version`；主体无权或版本不符的不给。 */
  sizes?(refs:readonly {id:string;version:string}[],context:ResourceSourceContext):Promise<Map<string,number>>
}
const specKeys=['title','sourceId','sourceVersion','scopeIds']
const badInput=()=>new WorkError('teloa/invalid-input','资源请求格式不正确或包含未知字段。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','资源存储内容不符合合同，已停止读取。')
const same=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b)
const sameAdoption=(stored:unknown,command:ResourceAdoptionInput)=>isResourceAdoptionInput(stored)&&stored.requestId===command.requestId&&stored.targetScope===command.targetScope&&stored.resources.length===command.resources.length&&stored.resources.every((ref,index)=>ref.id===command.resources[index]?.id&&ref.version===command.resources[index]?.version&&ref.sourceVersion===command.resources[index]?.sourceVersion)
const stableId=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v)
/** Markdown 来源的合法大小写别名指向同一 UUID；其他来源标识仍逐字比较。 */
const knowledgeSourceId=(sourceId:string):string|undefined=>{
  const id=/^knowledge_/i.test(sourceId)?sourceId.slice('knowledge_'.length):undefined
  return resourceId(id)?id.toLowerCase():undefined
}
/** 整段进模型的资料正文：单份与岗位/任务合计 256 KiB；单条消息引用合计 1 MiB（原 8 份 × 128 KiB 的实际上界）。更大的资料只走本地检索摘录。 */
const fullTextMaxBytes=promptFullTextMaxBytes,messageReferenceMaxBytes=1024*1024
const fullTextTotal={role:'员工资料正文总量过大，请缩小本次资料范围。',task:'任务知识正文总量过大，请缩小本次资料范围。'} as const
const retrievalOnly=(resource:WorkResource,bytes:number,limit:string)=>new WorkError('teloa/invalid-input','资料「'+resource.title+'」有 '+Math.ceil(bytes/1024)+' KiB，超过'+limit+' 256 KiB，只能加入本地检索使用。')
function object(input:unknown,keys:string[]):Record<string,unknown>{if(!isRecord(input)||Object.keys(input).some(key=>!keys.includes(key)))throw badInput();return input}
function spec(input:Record<string,unknown>):ResourceSpec {
  if(!isResourceSpec(input))throw badInput()
  return {title:input.title.trim(),sourceId:input.sourceId,sourceVersion:input.sourceVersion,scopeIds:[...input.scopeIds].sort()}
}
export function authorizeResourceActor(actor:ResourceActor,ownerId=actor.ownerId,scopes:string[]=[],human=false):void {
  const management=currentResourceManagement()
  if(management&&(actor.ownerId!==management.ownerId||!Array.isArray(actor.scopeIds)||actor.scopeIds.length!==1||actor.scopeIds[0]!==management.scope))throw new WorkError('teloa/forbidden','只能维护当前业务的知识与资料。')
  // 本人管理主体携带服务端登记目录的完整集合；单份资源和模型授权仍沿用 16 范围合同。
  const validScopes=actor.kind==='human'
    ?Array.isArray(actor.scopeIds)&&actor.scopeIds.length>0&&new Set(actor.scopeIds).size===actor.scopeIds.length&&actor.scopeIds.every(scope=>resourceScopes([scope]))
    :resourceScopes(actor.scopeIds)
  if(typeof actor.ownerId!=='string'||!actor.ownerId.trim()||actor.ownerId!==ownerId||!['human','agent'].includes(actor.kind)||!validScopes||scopes.some(scope=>!actor.scopeIds.includes(scope))||(human&&actor.kind!=='human'))throw new WorkError('teloa/forbidden','当前主体或目标范围无权执行此资源操作。')
}
function validateRoleKnowledge(actor:ResourceActor,targetScopes:string[],ids:readonly string[]):void {
  authorizeResourceActor(actor)
  if(!resourceScopes(targetScopes)||!Array.isArray(ids)||ids.length>roleKnowledgeMaxReferences||ids.some(id=>!resourceId(id))||new Set(ids).size!==ids.length)throw badInput()
}
/**
 * 保存岗位资料范围前的存在性核对：UUID 形式的知识引用必须属于本人且仍存在。
 * 早期非 ID 文本（legacy）保持原行为；资源表尚未初始化的装配（旧测试/行业模板预检）不在此阻断，
 * 执行准备仍按原规则拒绝。缺失资料必须阻止保存，否则任务准备会在运行期固定失败。
 */
export async function assertRoleKnowledgeReferences(db:Pick<PoolClient,'query'>,ownerId:string,ids:readonly string[]):Promise<void>{
 if(!Array.isArray(ids)||!ids.length)return
 const references=[...new Set(ids.filter((id):id is string=>typeof id==='string'&&resourceId(id)).map(id=>id.toLowerCase()))]
 if(!references.length)return
 if((await db.query("select to_regclass('teloa_resources') as present")).rows[0]?.present==null)return
 const archives=(await db.query("select to_regclass('teloa_employee_knowledge_archives') as present")).rows[0]?.present!=null
 const rows=(await db.query(`select r.id from teloa_resources r where r.owner_id=$1 and r.id=any($2::uuid[])${archives?` and not exists(select 1 from teloa_employee_knowledge_archives a where a.owner_id=r.owner_id and r.spec->>'sourceId'='knowledge_'||a.knowledge_id::text)
  and not exists(select 1 from teloa_employee_knowledge_source_retirements d where d.owner_id=r.owner_id and d.source_id=r.spec->>'sourceId' and d.source_version=r.spec->>'sourceVersion')`:''}
  order by r.id for share of r`,[ownerId,references])).rows.map(row=>String(row.id).toLowerCase())
 const missing=references.filter(id=>!rows.includes(id))
 if(!missing.length)return
 const listed=missing.slice(0,5).join('、'),remainder=missing.length>5?' 等':''
 throw new WorkError('teloa/invalid-input',`员工资料范围包含 ${missing.length} 份不可用资料：${listed}${remainder}。请先在员工资料中移除或替换后再保存。`,{reason:'role-knowledge-unavailable',resourceIds:missing})
}
function expected(input:Record<string,unknown>,key:string):{id:string;version:number}{
  if(!resourceId(input[key])||!resourceVersion(input.expectedVersion))throw badInput()
  return {id:input[key],version:input.expectedVersion}
}
/** 检索命中回读的定位：资料身份、版本、正文版本与规范化正文中的半开字符区间。 */
export type RetrievalExcerptHit={resourceId:string;resourceVersion:number;sourceVersion:string;chars:[number,number]}
function excerptHit(input:unknown):RetrievalExcerptHit{
  const row=object(input,['resourceId','resourceVersion','sourceVersion','chars']),chars=row.chars
  if(!resourceId(row.resourceId)||!resourceVersion(row.resourceVersion)||typeof row.sourceVersion!=='string'||!/^[a-f0-9]{64}$/.test(row.sourceVersion)||!Array.isArray(chars)||chars.length!==2||!chars.every(value=>Number.isSafeInteger(value)&&value>=0)||chars[0]>=chars[1])throw badInput()
  return {resourceId:row.resourceId,resourceVersion:row.resourceVersion,sourceVersion:row.sourceVersion,chars:[chars[0],chars[1]]}
}
/** 按 UTF-8 字节截断，不切开码点。 */
function clipBytes(text:string,limit:number):string{
  if(Buffer.byteLength(text,'utf8')<=limit)return text
  let used=0,value=''
  for(const point of text){const size=Buffer.byteLength(point,'utf8');if(used+size>limit)break;used+=size;value+=point}
  return value
}
function stamp(value:unknown):string {if(!(value instanceof Date)||!Number.isFinite(value.getTime()))throw corrupt();return value.toISOString()}
function readSpec(row:Record<string,unknown>):ResourceSpec {if(!isResourceSpec(row.spec))throw corrupt();return spec(row.spec)}
function draftRow(row:Record<string,unknown>):ResourceDraft {
  const value={...readSpec(row),id:row.id,ownerId:row.owner_id,requestId:row.request_id,version:row.revision,status:row.status,createdAt:stamp(row.created_at),updatedAt:stamp(row.updated_at),...(row.resource_id===null?{}:{resourceId:row.resource_id})}
  if(!isResourceDraft(value))throw corrupt();return value
}
function resourceRow(row:Record<string,unknown>):WorkResource {
  const value={...readSpec(row),id:row.id,ownerId:row.owner_id,version:row.revision,status:row.status,createdAt:stamp(row.created_at),updatedAt:stamp(row.updated_at)}
  if(!isWorkResource(value))throw corrupt();return value
}
function snapshotRow(row:Record<string,unknown>):MessageResourceSnapshot {
  if(!resourceId(row.id)||typeof row.owner_id!=='string'||!stableId(row.session_id)||!stableId(row.message_id)||(row.request_id!==null&&!stableId(row.request_id))||!resourceScopes(row.scope_ids)||!Array.isArray(row.refs)||row.refs.length<1||row.refs.length>8||!row.refs.every(ref=>isRecord(ref)&&resourceId(ref.id)&&resourceVersion(ref.version)&&Object.keys(ref).every(k=>['id','version'].includes(k))))throw corrupt()
  return {id:row.id,ownerId:row.owner_id,sessionId:row.session_id,messageId:row.message_id,...(row.request_id===null?{}:{requestId:row.request_id as string}),scopeIds:row.scope_ids,references:row.refs as ResourceReference[],createdAt:stamp(row.created_at)}
}

export class ResourceService {
  private readonly pool:Pool
  private readonly sources:ResourceSourceCatalog
  private readonly identity:{id:()=>string;now:()=>string}
  constructor(pool:Pool,sources:ResourceSourceCatalog,identity:{id:()=>string;now:()=>string}){this.pool=pool;this.sources=sources;this.identity=identity}
  private async tx<T>(operation:(client:PoolClient)=>Promise<T>):Promise<T>{
    await verifyResourceManagement()
    const client=await this.pool.connect().catch(()=>{throw new WorkError('teloa/storage-unavailable','资源数据库暂不可用。')})
    try{await client.query('begin');const value=await operation(client);await verifyResourceManagement();await client.query('commit');return value}
    catch(error){await client.query('rollback').catch(()=>{});if(error instanceof WorkError)throw error;throw new WorkError('teloa/storage-unavailable','资源事务未完成，请检查数据库连接与结构。')}
    finally{client.release()}
  }
  private async source(value:ResourceSpec,actor:ResourceActor,client:PoolClient,fixedKnowledgeRead?:FixedRunKnowledgeRead,resourceId?:string):Promise<string>{
    if(resourceId&&fixedKnowledgeRead&&isEmployeeKnowledgeSelectionRead(fixedKnowledgeRead)&&fixedKnowledgeReadIncludes(fixedKnowledgeRead,actor.ownerId,resourceId))await assertFixedRunKnowledgeReadInTransaction(client,fixedKnowledgeRead,actor.ownerId,resourceId,value.sourceId,value.sourceVersion)
    if((await client.query("select to_regclass('teloa_employee_knowledge_source_retirements') as present")).rows[0]?.present!=null&&(await client.query('select 1 from teloa_employee_knowledge_source_retirements where owner_id=$1 and source_id=$2 and source_version=$3',[actor.ownerId,value.sourceId,value.sourceVersion])).rowCount)await assertFixedRunKnowledgeReadInTransaction(client,fixedKnowledgeRead,actor.ownerId,resourceId,value.sourceId,value.sourceVersion)
    if(fixedKnowledgeRead&&resourceId&&fixedKnowledgeReadIncludes(fixedKnowledgeRead,actor.ownerId,resourceId)){
      const saved=(await client.query('select content_hash,markdown,bytes from teloa_employee_knowledge_baseline_contents where owner_id=$1 and resource_id=$2',[actor.ownerId,resourceId])).rows[0]
      if(saved){await assertFixedRunKnowledgeReadInTransaction(client,fixedKnowledgeRead,actor.ownerId,resourceId,value.sourceId,value.sourceVersion);if(saved.content_hash!==value.sourceVersion||typeof saved.markdown!=='string'||Buffer.byteLength(saved.markdown)!==saved.bytes||createHash('sha256').update(saved.markdown).digest('hex')!==value.sourceVersion)throw corrupt();return saved.markdown}
    }
    try{return (await this.sources.read(value.sourceId,value.sourceVersion,{actor,client,scopeIds:value.scopeIds,...(fixedKnowledgeRead?{fixedKnowledgeRead}:{}),...(resourceId?{resourceId}:{})})).text}
    catch(error){if(error instanceof WorkError)throw error;if(error instanceof ReferenceError&&error.code==='reference/version-conflict')throw new WorkError('teloa/version-conflict','来源内容已变化，请核对新版本后重新提交资料。');throw new WorkError('teloa/source-unavailable','资料来源当前不可读取。')}
  }
  async sourceDirectory(actor:ResourceActor){authorizeResourceActor(actor);try{const references=(await this.sources.list({actor})).references;if((await this.pool.query("select to_regclass('teloa_employee_knowledge_source_retirements') as present")).rows[0]?.present==null)return references;const removed=(await this.pool.query('select source_id,source_version from teloa_employee_knowledge_source_retirements where owner_id=$1',[actor.ownerId])).rows;return references.filter(ref=>!removed.some(row=>row.source_id===ref.id&&row.source_version===ref.version))}catch(error){if(error instanceof WorkError)throw error;throw new WorkError('teloa/source-unavailable','受控资料来源当前不可读取。')}}
  /** 宿主已确认的长期资料监听专用；不接受浏览器给出的版本或正文，不扩大原授权范围。 */
  async refreshAuthorizedLocalVersionInTransaction(client:PoolClient,actor:ResourceActor,id:string):Promise<WorkResource>{
    authorizeResourceActor(actor)
    if(!resourceId(id))throw badInput()
    const current=await this.resource(client,actor,id,'update')
    if(current.status!=='active')throw new WorkError('teloa/forbidden','资料已撤回，不能继续监听。')
    const context={actor,client,scopeIds:current.scopeIds}
    if(current.sourceId.startsWith('local_material_')&&!this.sources.current)throw new WorkError('teloa/unavailable','本机原件的指定来源读取尚未就绪。')
    const source=this.sources.current?await this.sources.current(current.sourceId,context):(await this.sources.list(context)).references.find(row=>row.id===current.sourceId)
    // 知识投影沿原知识编辑事务改版；本机监听不能代替该保存/审批入口。
    if(!source||source.knowledge)throw new WorkError('teloa/forbidden','仅已授权本机原件可自动登记版本事件。')
    if(source.version===current.sourceVersion)return current
    const next=spec({title:current.title,sourceId:current.sourceId,sourceVersion:source.version,scopeIds:current.scopeIds})
    await this.source(next,actor,client)
    return resourceRow((await client.query('update teloa_resources set spec=$3,revision=revision+1,updated_at=$4 where owner_id=$1 and id=$2 returning *',[actor.ownerId,id,JSON.stringify(next),this.identity.now()])).rows[0])
  }
  async create(actor:ResourceActor,input:unknown,beforeCommit?:(db:PoolClient)=>Promise<void>):Promise<ResourceDraft>{
    const data=object(input,['requestId',...specKeys]),value=spec(data)
    if(!resourceId(data.requestId))throw badInput()
    authorizeResourceActor(actor,actor.ownerId,value.scopeIds)
    return this.tx(async client=>{
      await client.query(`insert into teloa_resource_drafts(id,owner_id,request_id,request_spec,spec,revision,status,created_at,updated_at) values($1,$2,$3,$4,$4,1,'draft',$5,$5) on conflict(owner_id,request_id) do nothing`,[this.identity.id(),actor.ownerId,data.requestId,JSON.stringify(value),this.identity.now()])
      const row=(await client.query('select * from teloa_resource_drafts where owner_id=$1 and request_id=$2 for update',[actor.ownerId,data.requestId])).rows[0] as Record<string,unknown>
      if(!isResourceSpec(row.request_spec))throw corrupt()
      if(!same(spec(row.request_spec),value))throw new WorkError('teloa/conflict','同一请求 ID 不能创建另一份资源草案。')
      const draft=draftRow(row)
      await beforeCommit?.(client)
      return draft
    })
  }
  /** 本人主动把可读原资料固定版本采用到另一已登记业务；原资料、来源及索引保持独立。 */
  async prepareAdoption(actor:ResourceActor,input:unknown):Promise<ResourceDraft[]>{
    if(!isResourceAdoptionInput(input))throw badInput()
    authorizeResourceActor(actor,actor.ownerId,[input.targetScope],true)
    const command:ResourceAdoptionInput={requestId:input.requestId.toLowerCase(),targetScope:input.targetScope,resources:input.resources.map(ref=>({...ref,id:ref.id.toLowerCase()})).sort((a,b)=>a.id.localeCompare(b.id))}
    return this.tx(async client=>{
      // 目标必须真实登记；不沿旧写口的缺表/内置范围兼容自动扩大来源授权。
      if(!(await client.query("select to_regclass('teloa_business_scopes') as present")).rows[0]?.present||!(await client.query('select 1 from teloa_business_scopes where owner_id=$1 and scope=$2',[actor.ownerId,command.targetScope])).rowCount)throw new WorkError('teloa/forbidden','请先选择本人已登记的正式业务。')
      await client.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['resource-adoption',actor.ownerId,command.requestId])])
      const prior=(await client.query('select * from teloa_resource_adoptions where owner_id=$1 and request_id=$2 order by position',[actor.ownerId,command.requestId])).rows
      if(prior.length){
        if(prior.length!==command.resources.length||prior.some(row=>!sameAdoption(row.request_spec,command)))throw new WorkError('teloa/conflict','同一请求 ID 不能采用另一组资料或目标业务。')
        const drafts:ResourceDraft[]=[]
        for(const row of prior){if(!isWorkResource(row.origin))throw corrupt();authorizeResourceActor(actor,row.origin.ownerId,row.origin.scopeIds,true);drafts.push((await this.draft(client,actor,row.draft_id)).draft)}
        return drafts
      }
      const drafts:ResourceDraft[]=[]
      for(const [position,ref] of command.resources.entries()){
        const origin=await this.resource(client,actor,ref.id)
        if(origin.version!==ref.version||origin.sourceVersion!==ref.sourceVersion||origin.status!=='active')throw new WorkError('teloa/version-conflict','原资料版本或状态已变化，请重新读取后采用。')
        let fixed:Awaited<ReturnType<ResourceSourceCatalog['read']>>
        try{fixed=await this.sources.read(origin.sourceId,origin.sourceVersion,{actor,client,scopeIds:origin.scopeIds})}catch(error){if(error instanceof WorkError)throw error;throw new WorkError('teloa/source-unavailable','原资料的固定来源当前不可读取。')}
        const bytes=Buffer.byteLength(fixed.text)
        if(!bytes||bytes>2*1024*1024||fixed.text.includes('\0')||fixed.id!==origin.sourceId||fixed.bytes!==bytes||fixed.version!==origin.sourceVersion||createHash('sha256').update(fixed.text).digest('hex')!==origin.sourceVersion)throw new WorkError('teloa/source-unavailable','原资料正文与固定来源版本不一致。')
        const sourceId='adopted_'+this.identity.id(),draftId=this.identity.id(),draftRequestId=this.identity.id(),now=this.identity.now(),value:ResourceSpec={title:origin.title,sourceId,sourceVersion:origin.sourceVersion,scopeIds:[command.targetScope]}
        const row=(await client.query("insert into teloa_resource_drafts(id,owner_id,request_id,request_spec,spec,revision,status,created_at,updated_at) values($1,$2,$3,$4,$4,1,'draft',$5,$5) returning *",[draftId,actor.ownerId,draftRequestId,JSON.stringify(value),now])).rows[0]
        await client.query('insert into teloa_resource_adoptions(owner_id,request_id,position,request_spec,source_id,draft_id,target_scope,origin,origin_source,source_version,content,bytes,created_at) values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)',[actor.ownerId,command.requestId,position,JSON.stringify(command),sourceId,draftId,command.targetScope,JSON.stringify(origin),fixed.source,origin.sourceVersion,fixed.text,bytes,now])
        drafts.push(draftRow(row))
      }
      return drafts
    })
  }
  private async draft(client:PoolClient,actor:ResourceActor,id:string):Promise<{draft:ResourceDraft;appliedVersion:unknown}>{
    const row=(await client.query('select * from teloa_resource_drafts where id=$1 for update',[id])).rows[0] as Record<string,unknown>|undefined
    if(!row)throw new WorkError('teloa/not-found','资源草案不存在。')
    const draft=draftRow(row);authorizeResourceActor(actor,draft.ownerId,draft.scopeIds)
    return {draft,appliedVersion:row.applied_version}
  }
  private async resource(client:PoolClient,actor:ResourceActor,id:string,lock:'share'|'update'='share'):Promise<WorkResource>{
    const row=(await client.query('select * from teloa_resources where id=$1 for '+lock,[id])).rows[0] as Record<string,unknown>|undefined
    if(!row)throw new WorkError('teloa/not-found','工作资料不存在。')
    const resource=resourceRow(row);authorizeResourceActor(actor,resource.ownerId,resource.scopeIds);return resource
  }
  /** 岗位资料读取：缺失的资料不能伪装成通用不存在，要明确指出员工资料范围需要修复。 */
  private async roleKnowledgeResource(client:PoolClient,actor:ResourceActor,id:string):Promise<WorkResource>{
    try{return await this.resource(client,actor,id)}
    catch(error){
      if(error instanceof WorkError&&error.code==='teloa/not-found')throw new WorkError('teloa/invalid-input','员工资料范围包含不可用资料：引用的资料不存在或已被移除，请在员工资料中移除或替换后重试。',{reason:'role-knowledge-unavailable',resourceIds:[id]})
      throw error
    }
  }
  async update(actor:ResourceActor,input:unknown):Promise<ResourceDraft>{
    const data=object(input,['draftId','expectedVersion',...specKeys]),{id,version}=expected(data,'draftId'),value=spec(data)
    authorizeResourceActor(actor,actor.ownerId,value.scopeIds)
    return this.tx(async client=>{
      const {draft}=await this.draft(client,actor,id)
      if(draft.version!==version||draft.status!=='draft')throw new WorkError('teloa/version-conflict','草案已变化或已提交，请重新读取。')
      const row=(await client.query('update teloa_resource_drafts set spec=$2,revision=revision+1,updated_at=$3 where id=$1 returning *',[id,JSON.stringify(value),this.identity.now()])).rows[0]
      return draftRow(row)
    })
  }
  async apply(actor:ResourceActor,input:unknown,within?:(client:PoolClient,resource:WorkResource)=>Promise<void>,before?:(client:PoolClient)=>Promise<void>):Promise<WorkResource>{
    const data=object(input,['draftId','expectedVersion']),{id,version}=expected(data,'draftId');authorizeResourceActor(actor,actor.ownerId,[],true)
    return this.tx(async client=>{
      await before?.(client)
      const {draft,appliedVersion}=await this.draft(client,actor,id)
      if(draft.status==='applied'){
        if(appliedVersion!==version)throw new WorkError('teloa/version-conflict','提交版本与已应用的草案不一致。')
        const resource=await this.resource(client,actor,draft.resourceId!);await within?.(client,resource);return resource
      }
      if(draft.version!==version)throw new WorkError('teloa/version-conflict','草案已变化，请核对后提交。')
      // 与未提交知识的本人修订共享原知识锁，避免未提交投影被并发编辑的检查漏过。
      const knowledgeId=knowledgeSourceId(draft.sourceId)
      if(knowledgeId)await client.query('select id from teloa_knowledge_items where owner_id=$1 and id=$2 for update',[actor.ownerId,knowledgeId])
      await this.source(draft,actor,client)
      const value=spec(draft),nextId=this.identity.id(),now=this.identity.now()
      const row=(await client.query(`insert into teloa_resources(id,owner_id,revision,status,spec,created_at,updated_at) values($1,$2,1,'active',$3,$4,$4) returning *`,[nextId,actor.ownerId,JSON.stringify(value),now])).rows[0]
      await client.query(`update teloa_resource_drafts set status='applied',resource_id=$2,applied_version=revision,revision=revision+1,updated_at=$3 where id=$1`,[id,nextId,now])
      const resource=resourceRow(row);await within?.(client,resource);return resource
    })
  }
  async withdraw(actor:ResourceActor,input:unknown):Promise<WorkResource>{
    const data=object(input,['resourceId','expectedVersion']),{id,version}=expected(data,'resourceId');authorizeResourceActor(actor,actor.ownerId,[],true)
    return this.tx(async client=>{
      const resource=await this.resource(client,actor,id,'update')
      if(resource.status==='withdrawn'&&resource.version===version+1)return resource
      if(resource.version!==version||resource.status!=='active')throw new WorkError('teloa/version-conflict','资料状态已变化，请重新读取。')
      return resourceRow((await client.query(`update teloa_resources set status='withdrawn',revision=revision+1,updated_at=$2 where id=$1 returning *`,[id,this.identity.now()])).rows[0])
    })
  }
  /** 副本服务沿原事务读取并锁定来源，不另开连接或跳过本人范围授权。 */
  async getResourceInTransaction(client:PoolClient,actor:ResourceActor,id:string):Promise<WorkResource>{authorizeResourceActor(actor);return this.resource(client,actor,id)}
  /** 当前资料及来源授权仍有效；用于已固定正文的后续消费，不把新来源正文替换进旧工作。 */
  async assertReadableSourceInTransaction(client:PoolClient,actor:ResourceActor,id:string):Promise<WorkResource>{
    const resource=await this.getResourceInTransaction(client,actor,id)
    if(resource.status!=='active')throw new WorkError('teloa/resource-withdrawn','资料已撤回，不能继续读取。')
    const context={actor,client,scopeIds:resource.scopeIds}
    if(this.sources.current){const current=await this.sources.current(resource.sourceId,context);if(current.id!==resource.sourceId&&(!knowledgeSourceId(current.id)||knowledgeSourceId(current.id)!==knowledgeSourceId(resource.sourceId)))throw corrupt()}
    else await this.source(resource,actor,client)
    return resource
  }
  /** 本人明确保存知识副本后生成独立可引用资料；不改任何员工引用。 */
  async createKnowledgeProjectionInTransaction(client:PoolClient,actor:ResourceActor,input:ResourceSpec):Promise<WorkResource>{
    authorizeResourceActor(actor,actor.ownerId,input.scopeIds,true)
    if(!isResourceSpec(input)||!knowledgeSourceId(input.sourceId))throw badInput()
    const value=spec(input),knowledgeId=knowledgeSourceId(value.sourceId)
    const saved=(await client.query('select i.title,i.scope_ids,i.workspace_id,i.status,v.content_hash from teloa_knowledge_items i join teloa_knowledge_versions v on v.owner_id=i.owner_id and v.knowledge_id=i.id and v.number=i.current_version where i.owner_id=$1 and i.id=$2 for share of i',[actor.ownerId,knowledgeId])).rows[0]
    if(!saved||saved.workspace_id!=='default'||saved.status!=='active'||saved.title!==value.title||saved.content_hash!==value.sourceVersion||!same(saved.scope_ids,value.scopeIds))throw new WorkError('teloa/version-conflict','新知识与可引用副本身份不一致。')
    const id=this.identity.id(),now=this.identity.now();if(!resourceId(id)||!Number.isFinite(Date.parse(now)))throw corrupt()
    return resourceRow((await client.query("insert into teloa_resources(id,owner_id,revision,status,spec,created_at,updated_at) values($1,$2,1,'active',$3,$4,$4) returning *",[id,actor.ownerId,JSON.stringify(value),now])).rows[0])
  }
  /** 知识版本与可引用投影共用外层事务；调用者必须先固定知识版本。 */
  async replaceKnowledgeProjectionInTransaction(client:PoolClient,actor:ResourceActor,input:{resourceId:string;expectedVersion:number;expectedSourceId:string;expectedSourceVersion:string;nextSourceVersion:string;title:string;scopeIds:string[]}):Promise<WorkResource>{
    authorizeResourceActor(actor,actor.ownerId,[],true)
    if(!resourceId(input.resourceId)||!resourceVersion(input.expectedVersion)||!stableId(input.expectedSourceId)||!isResourceSpec({title:input.title,sourceId:input.expectedSourceId,sourceVersion:input.nextSourceVersion,scopeIds:input.scopeIds})||!isResourceSpec({title:input.title,sourceId:input.expectedSourceId,sourceVersion:input.expectedSourceVersion,scopeIds:input.scopeIds}))throw badInput()
    const current=await this.resource(client,actor,input.resourceId,'update')
    if(current.status!=='active'||current.version!==input.expectedVersion)throw new WorkError('teloa/version-conflict','可引用知识版本已变化，请重新读取后编辑。')
    const knowledgeId=knowledgeSourceId(current.sourceId),sameSource=current.sourceId===input.expectedSourceId||knowledgeId!==undefined&&knowledgeId===knowledgeSourceId(input.expectedSourceId)
    if(!sameSource||current.sourceVersion!==input.expectedSourceVersion||current.title!==input.title||!same(current.scopeIds,[...input.scopeIds].sort()))throw new WorkError('teloa/version-conflict','可引用知识与当前正文版本不一致，请重新读取后编辑。')
    const nextSpec=spec({title:input.title,sourceId:input.expectedSourceId,sourceVersion:input.nextSourceVersion,scopeIds:input.scopeIds}),nextId=this.identity.id(),now=this.identity.now()
    if(!resourceId(nextId)||!Number.isFinite(Date.parse(now)))throw corrupt()
    const next=resourceRow((await client.query(`insert into teloa_resources(id,owner_id,revision,status,spec,created_at,updated_at) values($1,$2,1,'active',$3,$4,$4) returning *`,[nextId,actor.ownerId,JSON.stringify(nextSpec),now])).rows[0])
    await client.query(`update teloa_resources set status='withdrawn',revision=revision+1,updated_at=$2 where id=$1`,[current.id,now])
    return next
  }
  /** 幂等重试返回当时的 active 快照；后续修订可已将它撤回。 */
  async recoverKnowledgeProjectionInTransaction(client:PoolClient,actor:ResourceActor,snapshot:WorkResource):Promise<WorkResource>{
    if(!isWorkResource(snapshot)||snapshot.status!=='active')throw corrupt()
    const current=await this.resource(client,actor,snapshot.id)
    const sameIdentity=current.ownerId===snapshot.ownerId&&current.title===snapshot.title&&current.sourceId===snapshot.sourceId&&current.sourceVersion===snapshot.sourceVersion&&same(current.scopeIds,snapshot.scopeIds)&&current.createdAt===snapshot.createdAt
    const validState=(current.status==='active'&&current.version===snapshot.version)||(current.status==='withdrawn'&&current.version===snapshot.version+1)
    if(!sameIdentity||!validState)throw corrupt()
    return snapshot
  }
  /** 员工内容修订保留旧固定版本可读；权限撤回仍单独通过 withdraw 处理。 */
  async publishEmployeeKnowledgeInTransaction(client:PoolClient,actor:ResourceActor,value:ResourceSpec):Promise<WorkResource>{
    authorizeResourceActor(actor,actor.ownerId,value.scopeIds,true)
    const next=spec(value)
    if(!knowledgeSourceId(next.sourceId))throw badInput()
    return resourceRow((await client.query("insert into teloa_resources(id,owner_id,revision,status,spec,created_at,updated_at) values($1,$2,1,'active',$3,$4,$4) returning *",[this.identity.id(),actor.ownerId,JSON.stringify(next),this.identity.now()])).rows[0])
  }
  /** 服务端固定来源读取，供正式员工知识 COW 使用；不接受调用者路径。 */
  async readFixedInTransaction(client:PoolClient,actor:ResourceActor,id:string,fixedKnowledgeRead?:FixedRunKnowledgeRead):Promise<{resource:WorkResource;text:string}>{
    const resource=await this.readFixedMetadataInTransaction(client,actor,id)
    const text=await this.source(resource,actor,client,fixedKnowledgeRead,resource.id)
    if(createHash('sha256').update(text).digest('hex')!==resource.sourceVersion)throw corrupt()
    return {resource,text}
  }
  /** 固定版本摘要核验，不为历史目录打开正文文件。 */
  async readFixedMetadataInTransaction(client:PoolClient,actor:ResourceActor,id:string):Promise<WorkResource>{
    const resource=await this.resource(client,actor,id)
    if(resource.status!=='active')throw new WorkError('teloa/resource-withdrawn','资料已撤回。')
    return resource
  }
  /** 只读宿主已验证 Run 的固定正文；普通更新不替换原输入，仍核验固定文件和当前撤权。 */
  async readRunKnowledgeInTransaction(client:PoolClient,actor:ResourceActor,scope:string,contents:readonly ResourceContext['contents'][number][],capability:FixedRunKnowledgeRead|undefined):Promise<ResourceContext['contents']>{
    authorizeResourceActor(actor,actor.ownerId,[scope])
    if(!capability||!Array.isArray(contents)||contents.length>roleKnowledgeMaxReferences)throw badInput()
    let bytes=0
    const refs=contents.map(({text,...ref})=>{
      if(typeof text!=='string'||createHash('sha256').update(text).digest('hex')!==ref.sourceVersion)throw corrupt()
      bytes+=Buffer.byteLength(text);if(bytes>fullTextMaxBytes)throw badInput()
      return ref
    })
    for(const ref of refs)await assertFixedRunKnowledgeReadInTransaction(client,capability,actor.ownerId,ref.id,ref.sourceId,ref.sourceVersion)
    await assertDerivedResourceSources(client,actor.ownerId,refs,{scope,fixedKnowledgeRead:capability})
    const result:ResourceContext['contents']=[]
    for(const content of contents){const text=await this.source(content,actor,client,capability,content.id);if(text!==content.text)throw corrupt();result.push({...content,text,scopeIds:[...content.scopeIds]})}
    return result
  }
  /** 宿主实际交付的正文登记为会话输入；不暴露为模型可指定会话或资料的 RPC。 */
  async recordModelInputInTransaction(client:PoolClient,actor:ResourceActor,targetScopes:string[],sessionId:string,contents:readonly ResourceContext['contents'][number][],fixedKnowledgeRead?:FixedRunKnowledgeRead,signal?:AbortSignal):Promise<void>{
    authorizeResourceActor(actor,actor.ownerId,targetScopes)
    if(!resourceScopes(targetScopes))throw badInput()
    const refs=readRunKnowledge(contents).map(({text:_text,...ref})=>ref)
    signal?.throwIfAborted()
    await assertDerivedResourceSources(client,actor.ownerId,refs,{scope:targetScopes[0]!,scopes:targetScopes,...(fixedKnowledgeRead?{fixedKnowledgeRead}:{})})
    await bindDerivedResourceInputs(client,actor.ownerId,sessionId,refs,this.identity.now())
    signal?.throwIfAborted()
  }
  async recordModelInput(actor:ResourceActor,targetScopes:string[],sessionId:string,contents:readonly ResourceContext['contents'][number][],fixedKnowledgeRead?:FixedRunKnowledgeRead,signal?:AbortSignal):Promise<void>{
    await this.tx(client=>this.recordModelInputInTransaction(client,actor,targetScopes,sessionId,contents,fixedKnowledgeRead,signal))
  }
  async list(actor:ResourceActor):Promise<ResourceDirectory>{
    authorizeResourceActor(actor)
    return this.tx(async client=>{const rolesPresent=(await client.query("select to_regclass('teloa_roles') as present")).rows[0]?.present!=null;return {
      drafts:(await client.query('select * from teloa_resource_drafts where owner_id=$1 order by created_at desc,id',[actor.ownerId])).rows.map(draftRow).filter(row=>row.scopeIds.every(scope=>actor.scopeIds.includes(scope))),
      resources:(await client.query(`select r.* from teloa_resources r where r.owner_id=$1 and not exists(
        select 1 from teloa_employee_knowledge_versions v join teloa_employee_knowledge_bindings b
         on b.owner_id=v.owner_id and b.role_id=v.role_id and b.origin_document_id=v.origin_document_id
        where v.resource_id=r.id and v.resource_id<>b.origin_resource_id and v.resource_id<>b.head_resource_id
      ) and not exists(select 1 from teloa_employee_knowledge_archives a where a.owner_id=r.owner_id and r.spec->>'sourceId'='knowledge_'||a.knowledge_id::text)
      and not exists(select 1 from teloa_employee_knowledge_source_retirements d where d.owner_id=r.owner_id and d.source_id=r.spec->>'sourceId' and d.source_version=r.spec->>'sourceVersion')
      and not exists(select 1 from teloa_employee_knowledge_bindings b join teloa_employee_knowledge_retirements d on d.owner_id=b.owner_id and d.role_id=b.role_id and d.origin_resource_id=b.origin_resource_id
       where b.owner_id=r.owner_id and r.spec->>'sourceId'='knowledge_'||b.knowledge_id::text)
      and not exists(select 1 from teloa_employee_knowledge_baseline_refs ref where ref.owner_id=r.owner_id and ref.resource_id=r.id
       and not exists(select 1 from teloa_employee_knowledge_baselines b where b.owner_id=r.owner_id and b.current_resource_id=r.id)
       ${rolesPresent?`and not exists(select 1 from teloa_roles role where role.owner_id=r.owner_id and role.definition->'knowledge' ? r.id::text
        and not exists(select 1 from teloa_employee_knowledge_baselines b where b.owner_id=role.owner_id and b.role_id=role.id and b.origin_resource_id=r.id))`:''})
      order by r.created_at desc,r.id`,[actor.ownerId])).rows.map(resourceRow).filter(row=>row.scopeIds.every(scope=>actor.scopeIds.includes(scope))),
    }})
  }
  async findDraft(actor:ResourceActor,input:unknown):Promise<ResourceDraft|null>{
    authorizeResourceActor(actor);const data=object(input,['requestId']);if(!resourceId(data.requestId))throw badInput()
    const row=(await this.pool.query('select * from teloa_resource_drafts where owner_id=$1 and request_id=$2',[actor.ownerId,data.requestId])).rows[0] as Record<string,unknown>|undefined
    if(!row)return null
    const draft=draftRow(row);authorizeResourceActor(actor,draft.ownerId,draft.scopeIds);return draft
  }
  async getResource(actor:ResourceActor,input:unknown):Promise<WorkResource>{
    authorizeResourceActor(actor);const data=object(input,['resourceId']);if(!resourceId(data.resourceId))throw badInput()
    return this.tx(client=>this.resource(client,actor,data.resourceId as string))
  }
  /** 本人预览已确认加入的本机原件或员工包资料；固定版本读取，不更新正文或扩大资料范围。 */
  async readContent(actor:ResourceActor,input:unknown):Promise<{resource:WorkResource;text:string}>{
    authorizeResourceActor(actor,actor.ownerId,[],true)
    const data=object(input,['resourceId','expectedVersion','sourceVersion']),{id,version}=expected(data,'resourceId')
    if(typeof data.sourceVersion!=='string'||!/^[a-f0-9]{64}$/.test(data.sourceVersion))throw badInput()
    return this.tx(async client=>{
      const resource=await this.resource(client,actor,id)
      if(resource.status!=='active')throw new WorkError('teloa/resource-withdrawn','资料已撤回，请先核对资料状态。')
      if(resource.version!==version||resource.sourceVersion!==data.sourceVersion)throw new WorkError('teloa/version-conflict','资料已更新，请刷新后查看当前内容。')
      if(!resource.sourceId.startsWith('local_material_')&&!resource.sourceId.startsWith('industry_')&&!resource.sourceId.startsWith('adopted_')&&!isMarketKnowledgeSourceId(resource.sourceId))throw new WorkError('teloa/forbidden','此入口仅用于已加入的本机文件、员工包或业务采用资料。')
      return {resource,text:await this.source(resource,actor,client)}
    })
  }
  /** 按来源登记的字节数给出资料体积（资源 ID → 字节），不读正文；来源不登记字节数的资料不在结果里。 */
  async fullTextBytes(actor:ResourceActor,resources:readonly WorkResource[]):Promise<Map<string,number>>{
    authorizeResourceActor(actor)
    const result=new Map<string,number>()
    if(!this.sources.sizes||!resources.length)return result
    const sizes=await this.sources.sizes(resources.map(resource=>({id:resource.sourceId,version:resource.sourceVersion})),{actor,scopeIds:actor.scopeIds})
    for(const resource of resources){const size=sizes.get(resource.sourceId+'@'+resource.sourceVersion);if(size!==undefined)result.set(resource.id,size)}
    return result
  }
  /**
   * 保存岗位资料或任务知识前的体积预检：单份与合计都不能超过整段进提示词的上限，文案与执行准备一致。
   * 只看来源登记的字节数、不读正文；格式不对或非本人的资料不在这里判断（岗位保存口的资料存在性核对与执行准备分别拒绝）。
   */
  async checkFullTextBudget(actor:ResourceActor,ids:readonly string[],kind:'role'|'task'):Promise<void>{
    authorizeResourceActor(actor)
    if(!Array.isArray(ids)||ids.some(id=>typeof id!=='string'))throw badInput()
    const unique=[...new Set(ids.filter(id=>resourceId(id)).map(id=>id.toLowerCase()))]
    if(!unique.length||!this.sources.sizes)return
    const rows=await this.tx(async client=>(await client.query('select * from teloa_resources where owner_id=$1 and id=any($2::uuid[])',[actor.ownerId,unique])).rows.map(resourceRow))
    const resources=unique.flatMap(id=>rows.filter(row=>row.id===id)),sizes=await this.fullTextBytes(actor,resources)
    let bytes=0
    for(const resource of resources){
      const size=sizes.get(resource.id)
      if(size===undefined)continue
      if(size>fullTextMaxBytes)throw retrievalOnly(resource,size,'员工/任务全文上限')
      bytes+=size
    }
    if(bytes>fullTextMaxBytes)throw new WorkError('teloa/invalid-input',fullTextTotal[kind])
  }
  /** 工具授权只需岗位资料的来源与版本：与执行准备同样核对本人、范围与启用状态，但不读正文，超大资料不连累授权页。 */
  async executionKnowledgeReferences(actor:ResourceActor,targetScopes:string[],ids:readonly string[]):Promise<WorkResource[]>{
    validateRoleKnowledge(actor,targetScopes,ids)
    return this.tx(client=>this.executionKnowledgeRoleReferencesInTransaction(client,actor,targetScopes,ids))
  }
  async executionKnowledgeRoleReferencesInTransaction(client:PoolClient,actor:ResourceActor,targetScopes:string[],ids:readonly string[]):Promise<WorkResource[]>{
    validateRoleKnowledge(actor,targetScopes,ids)
      const resources=new Map<string,WorkResource>()
      for(const id of [...ids].sort()){
        const resource=await this.roleKnowledgeResource(client,actor,id)
        if(!resource.scopeIds.every(scope=>targetScopes.includes(scope)))throw new WorkError('teloa/forbidden','目标执行范围无权使用此员工资料。')
        if(resource.status!=='active')throw new WorkError('teloa/resource-withdrawn','员工资料已撤回，请重新选择。')
        resources.set(id,resource)
      }
      return ids.map(id=>resources.get(id)!)
  }
  /** 固定岗位已指定资料的元数据，只读取完整属于本次范围的正文；不扩大actor范围。 */
  async executionRoleKnowledgeForScopeInTransaction(client:PoolClient,actor:ResourceActor,targetScopes:string[],ids:readonly string[],signal?:AbortSignal,fixedKnowledgeRead?:FixedRunKnowledgeRead):Promise<{references:WorkResource[];contents:ResourceContext['contents']}>{
    validateRoleKnowledge(actor,targetScopes,ids)
    signal?.throwIfAborted()
    const eligible=new Map<string,WorkResource>()
    for(const id of [...ids].sort()){
      signal?.throwIfAborted()
      const row=(await client.query('select * from teloa_resources where id=$1 for share',[id])).rows[0] as Record<string,unknown>|undefined
      if(!row)throw new WorkError('teloa/invalid-input','员工资料范围包含不可用资料：引用的资料不存在或已被移除，请在员工资料中移除或替换后重试。',{reason:'role-knowledge-unavailable',resourceIds:[id]})
      const resource=resourceRow(row)
      authorizeResourceActor(actor,resource.ownerId)
      if(!resource.scopeIds.every(scope=>targetScopes.includes(scope)))continue
      authorizeResourceActor(actor,resource.ownerId,resource.scopeIds)
      if(resource.status!=='active')throw new WorkError('teloa/resource-withdrawn','员工资料已撤回，请重新选择。')
      eligible.set(id,resource)
    }
    const eligibleIds=ids.filter(id=>eligible.has(id)),references=eligibleIds.map(id=>eligible.get(id)!)
    const contents=await this.executionKnowledgeInTransaction(client,actor,targetScopes,eligibleIds,signal,fixedKnowledgeRead)
    if(contents.length!==references.length||references.some(reference=>!contents.some(content=>content.id===reference.id&&content.version===reference.version)))throw new WorkError('teloa/version-conflict','员工资料固定版本已变化，请重新准备。')
    signal?.throwIfAborted()
    return {references,contents}
  }
  /** 岗位执行准备读取：只接受资源身份，不创建虚构消息或复用消息审计快照。 */
  async executionKnowledge(actor:ResourceActor,targetScopes:string[],ids:readonly string[],signal?:AbortSignal,fixedKnowledgeRead?:FixedRunKnowledgeRead):Promise<ResourceContext['contents']>{
    validateRoleKnowledge(actor,targetScopes,ids)
    signal?.throwIfAborted()
    return this.tx(client=>this.executionKnowledgeInTransaction(client,actor,targetScopes,ids,signal,fixedKnowledgeRead))
  }
  /** Run 准备已持有事务连接时，岗位资料必须在同一连接内读取。 */
  async executionKnowledgeInTransaction(client:PoolClient,actor:ResourceActor,targetScopes:string[],ids:readonly string[],signal?:AbortSignal,fixedKnowledgeRead?:FixedRunKnowledgeRead):Promise<ResourceContext['contents']>{
    validateRoleKnowledge(actor,targetScopes,ids)
    signal?.throwIfAborted()
      const contents:ResourceContext['contents']=[]
      let bytes=0
      // 固定锁顺序，多个岗位以不同顺序引用相同资料时也不形成反向锁链。
      const resources=new Map<string,WorkResource>()
      for(const id of [...ids].sort()){
        signal?.throwIfAborted()
        const resource=await this.roleKnowledgeResource(client,actor,id)
        if(!resource.scopeIds.every(scope=>targetScopes.includes(scope)))throw new WorkError('teloa/forbidden','目标执行范围无权使用此员工资料。')
        if(resource.status!=='active')throw new WorkError('teloa/resource-withdrawn','员工资料已撤回，请重新选择。')
        resources.set(id,resource)
      }
      for(const id of ids){
        signal?.throwIfAborted()
        const resource=resources.get(id)!,text=await this.source(resource,actor,client,fixedKnowledgeRead,resource.id)
        const size=Buffer.byteLength(text,'utf8')
        if(size>fullTextMaxBytes)throw retrievalOnly(resource,size,'员工/任务全文上限')
        bytes+=size
        if(bytes>fullTextMaxBytes)throw new WorkError('teloa/invalid-input',fullTextTotal.role)
        contents.push({...spec(resource),id:resource.id,version:resource.version,text})
      }
      signal?.throwIfAborted()
      return contents
  }
  /** 任务执行准备复用外层事务，并在读取正文的同一事务中核对固定资源版本。 */
  async executionKnowledgeReferencesInTransaction(client:PoolClient,actor:ResourceActor,targetScopes:string[],references:readonly ResourceReference[],signal?:AbortSignal):Promise<ResourceContext['contents']>{
    authorizeResourceActor(actor)
    if(!resourceScopes(targetScopes)||!Array.isArray(references)||references.length>8||references.some(ref=>!isRecord(ref)||Object.keys(ref).some(key=>!['id','version'].includes(key))||Object.keys(ref).length!==2||!resourceId(ref.id)||!resourceVersion(ref.version))||new Set(references.map(ref=>ref.id)).size!==references.length)throw badInput()
    signal?.throwIfAborted()
    const resources=new Map<string,WorkResource>()
    for(const ref of [...references].sort((left,right)=>left.id.localeCompare(right.id))){
      signal?.throwIfAborted()
      const current=await this.resource(client,actor,ref.id)
      if(!current.scopeIds.every(scope=>targetScopes.includes(scope)))throw new WorkError('teloa/forbidden','目标执行范围无权使用此任务知识。')
      if(current.status!=='active')throw new WorkError('teloa/resource-withdrawn','任务知识已撤回，请重新选择。')
      if(current.version!==ref.version)throw new WorkError('teloa/version-conflict','任务知识固定版本已变化，请重新选择。')
      resources.set(ref.id,current)
    }
    const contents:ResourceContext['contents']=[]
    let bytes=0
    for(const ref of references){
      signal?.throwIfAborted()
      const current=resources.get(ref.id)!,text=await this.source(current,actor,client)
      const size=Buffer.byteLength(text,'utf8')
      if(size>fullTextMaxBytes)throw retrievalOnly(current,size,'员工/任务全文上限')
      bytes+=size
      if(bytes>fullTextMaxBytes)throw new WorkError('teloa/invalid-input',fullTextTotal.task)
      contents.push({...spec(current),id:current.id,version:current.version,text})
    }
    signal?.throwIfAborted()
    return contents
  }
  /** 本地检索建索引：只接受本人主体，读取当前启用版本的正文，单份不超过 2 MiB。 */
  async readForIndexInTransaction(client:PoolClient,actor:ResourceActor,id:string):Promise<{resource:WorkResource;text:string}>{
    authorizeResourceActor(actor,actor.ownerId,[],true)
    if(!resourceId(id))throw badInput()
    const resource=await this.resource(client,actor,id)
    if(resource.status!=='active')throw new WorkError('teloa/resource-withdrawn','资料已撤回，不能加入本地检索。')
    const text=await this.source(resource,actor,client,await currentEmployeeKnowledgeSelectionRead(client,actor.ownerId,id),resource.id)
    if(Buffer.byteLength(text,'utf8')>retrievalLimits.maxSourceBytes)throw new WorkError('teloa/invalid-input','单份资料正文超过 2 MiB，不能加入本地检索。')
    return {resource,text}
  }
  /**
   * 检索候选只读核验：重查资料归属和固定版本，正文仍经单来源授权读取，不自动认可原件的新版本。
   * 只有明确的版本失效返回 false；权限、存储与来源读取错误保持失败语义。
   */
  async isRetrievalSourceCurrentInTransaction(client:PoolClient,actor:ResourceActor,expected:Pick<RetrievalExcerptHit,'resourceId'|'resourceVersion'|'sourceVersion'>,fixedKnowledgeRead?:FixedRunKnowledgeRead):Promise<boolean>{
    authorizeResourceActor(actor)
    const input=excerptHit({...expected,chars:[0,1]})
    const resource=await this.resource(client,actor,input.resourceId)
    if(resource.status!=='active'||resource.version!==input.resourceVersion||resource.sourceVersion!==input.sourceVersion)return false
    try{await this.source(resource,actor,client,fixedKnowledgeRead??(actor.kind==='human'?await currentEmployeeKnowledgeSelectionRead(client,actor.ownerId,resource.id):undefined),resource.id);return true}
    catch(error){if(error instanceof WorkError&&error.code==='teloa/version-conflict')return false;throw error}
  }
  /**
   * 本地检索命中回读：逐条核对本人、目标范围、启用状态、资料版本与正文版本，按规范化正文区间切片。
   * 只返回有界摘录（单条 2 KiB、合计 16 KiB），不注入整篇资料。
   */
  async readExcerptsInTransaction(client:PoolClient,actor:ResourceActor,targetScopes:string[],hits:readonly unknown[],fixedKnowledgeRead?:FixedRunKnowledgeRead):Promise<{resource:WorkResource;excerpt:string}[]>{
    authorizeResourceActor(actor)
    if(!resourceScopes(targetScopes)||!Array.isArray(hits)||hits.length>retrievalLimits.maxResults)throw badInput()
    const rows=hits.map(excerptHit),resources=new Map<string,{resource:WorkResource;text:string|null}>()
    for(const id of [...new Set(rows.map(row=>row.resourceId))].sort()){
      const resource=await this.resource(client,actor,id)
      if(!resource.scopeIds.every(scope=>targetScopes.includes(scope)))throw new WorkError('teloa/forbidden','目标范围无权读取此资料。')
      if(resource.status!=='active')throw new WorkError('teloa/resource-withdrawn','资料已撤回，检索结果已失效。')
      resources.set(id,{resource,text:null})
    }
    for(const row of rows){
      const entry=resources.get(row.resourceId)!
      if(entry.resource.version!==row.resourceVersion||entry.resource.sourceVersion!==row.sourceVersion)throw new WorkError('teloa/version-conflict','资料版本已变化，检索结果已失效。')
    }
    const excerpts:{resource:WorkResource;excerpt:string}[]=[]
    let total=0
    for(const row of rows){
      const entry=resources.get(row.resourceId)!
      entry.text??=normalizeRetrievalText(await this.source(entry.resource,actor,client,fixedKnowledgeRead,entry.resource.id))
      if(row.chars[1]>entry.text.length)throw new WorkError('teloa/storage-corrupt','检索索引区间与资料正文不一致，已停止读取。')
      const excerpt=clipBytes(entry.text.slice(row.chars[0],row.chars[1]),Math.min(retrievalLimits.maxExcerptBytes,retrievalLimits.maxTotalExcerptBytes-total))
      if(!excerpt.trim())break
      total+=Buffer.byteLength(excerpt,'utf8')
      excerpts.push({resource:entry.resource,excerpt})
    }
    return excerpts
  }
  async resolve(actor:ResourceActor,target:{sessionId:string;scopeIds:string[]},input:{messageId:string;requestId?:string;references:ResourceReference[]},signal?:AbortSignal):Promise<ResourceContext>{
    authorizeResourceActor(actor)
    if(!stableId(target.sessionId)||!resourceScopes(target.scopeIds)||!stableId(input.messageId)||(input.requestId!==undefined&&!stableId(input.requestId))||!Array.isArray(input.references)||input.references.length<1||input.references.length>8||!input.references.every(ref=>isRecord(ref)&&resourceId(ref.id)&&resourceVersion(ref.version)&&Object.keys(ref).every(k=>['id','version'].includes(k))))throw badInput()
    const scopes=[...target.scopeIds].sort(),references=input.references.map(ref=>({...ref}))
    authorizeResourceActor(actor,actor.ownerId,scopes)
    const outcome=await this.tx(async client=>{
      await client.query(`insert into teloa_message_snapshots(id,owner_id,session_id,message_id,request_id,scope_ids,refs,created_at) values($1,$2,$3,$4,$5,$6,$7,$8) on conflict(session_id,message_id) do nothing`,[this.identity.id(),actor.ownerId,target.sessionId,input.messageId,input.requestId??null,JSON.stringify(scopes),JSON.stringify(references),this.identity.now()])
      const snapshot=snapshotRow((await client.query('select * from teloa_message_snapshots where session_id=$1 and message_id=$2 for update',[target.sessionId,input.messageId])).rows[0])
      authorizeResourceActor(actor,snapshot.ownerId)
      if(!same(snapshot.references,references)||snapshot.requestId!==input.requestId||!same(snapshot.scopeIds,scopes))throw new WorkError('teloa/snapshot-conflict','同一消息的资料引用身份已变化，不能覆盖历史快照。')
      const contents:ResourceContext['contents']=[]
      let error:WorkError|undefined,bytes=0
      try{
        for(const ref of references){
          signal?.throwIfAborted()
          const resource=await this.resource(client,actor,ref.id)
          if(!resource.scopeIds.every(scope=>scopes.includes(scope)))throw new WorkError('teloa/forbidden','目标会话无权引用此资料范围。')
          if(resource.status==='withdrawn')throw new WorkError('teloa/resource-withdrawn','资料已撤回，请移除该引用或选择其他资料。')
          if(resource.version!==ref.version)throw new WorkError('teloa/version-conflict','引用的资料版本已变化，请重新选择。')
          const text=await this.source(resource,actor,client),size=Buffer.byteLength(text,'utf8')
          if(size>fullTextMaxBytes)throw retrievalOnly(resource,size,'单条消息引用全文上限')
          bytes+=size
          if(bytes>messageReferenceMaxBytes)throw new WorkError('teloa/invalid-input','引用资料正文合计超过 1 MiB，请减少本条消息引用的资料。')
          contents.push({...spec(resource),id:resource.id,version:resource.version,text})
        }
        signal?.throwIfAborted()
      }catch(cause){error=cause instanceof WorkError?cause:new WorkError('teloa/cancelled','资料读取已中止。')}
      await client.query('insert into teloa_resource_reads(id,snapshot_id,outcome,result,created_at) values($1,$2,$3,$4,$5)',[this.identity.id(),snapshot.id,error?'failed':'provided',JSON.stringify(error?{code:error.code,message:error.message}:{contents}),this.identity.now()])
      if(!error)await bindDerivedResourceInputs(client,actor.ownerId,target.sessionId,contents.map(({text:_text,...ref})=>ref),this.identity.now())
      return error?{error}:{value:{snapshot,contents}}
    })
    if(outcome.error)throw outcome.error
    return outcome.value!
  }
}
