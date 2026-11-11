import {createHash} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,isRecord,isResourceSpec,resourceId,roleDefinition,industryUpdateCanonical,readKnowledgeAdoptionSource,readKnowledgeAdoptionCommand,readKnowledgeAdoptionPreview,readKnowledgeAdoptionReceipt,knowledgeAdoptionKey,type KnowledgeAdoptionChoice,type KnowledgeAdoptionSource,type KnowledgeAdoptionState,type KnowledgeAdoptionPreview,type KnowledgeAdoptionReceipt,type KnowledgeAdoptionEmployee,type WorkResource} from '@teloa/contract'
import type {ResourceService} from '../capabilities/resources.ts'
import {employeeKnowledgeSelectionsForRoles,setEmployeeKnowledgeSelection,type EmployeeKnowledgeSelection} from '../capabilities/employee-knowledge-selection.ts'
import {beginTeamConfigurationChange,finishTeamConfigurationChange,assertTeamConfigurationChangeScopes,type TeamConfigurationActor,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'
import {readTeamConfigurationCompositionInTransaction} from './team-configuration-composition.ts'
import {knowledgeResourceRow,packageKnowledgeStates,readPackageKnowledgeSources,writePackageKnowledgeAdoptions} from './knowledge-adoption-state.ts'
import type {WorkAccessLease} from './work-access.ts'

const hash=(v:unknown)=>createHash('sha256').update(industryUpdateCanonical(v)).digest('hex')
const same=(a:unknown,b:unknown)=>industryUpdateCanonical(a)===industryUpdateCanonical(b)
const corrupt=()=>new WorkError('teloa/storage-corrupt','知识采用历史与实际资源不一致。')
const stale=()=>new WorkError('teloa/version-conflict','知识采用或影响范围已变化，请重新核对。')
type EmployeeChange={selection:EmployeeKnowledgeSelection;revision:number;follow:boolean}
export type PreparedKnowledgeAdoption={preview:KnowledgeAdoptionPreview}
export async function lockKnowledgeAdoptionRequest(db:PoolClient,owner:string,requestId:string){
 await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['knowledge-adoption',owner,requestId])])
}
export class KnowledgeAdoptionService{
 readonly pool:Pool;readonly resources:ResourceService;readonly identity:{now:()=>string};readonly authorize:((actor:TeamConfigurationActor)=>Promise<WorkAccessLease>)|undefined
 private readonly prepared=new WeakMap<object,{db:PoolClient;owner:string;tx:string;hash:string;employees:EmployeeChange[];writable:boolean}>()
 constructor(pool:Pool,resources:ResourceService,identity:{now:()=>string},authorize?:(actor:TeamConfigurationActor)=>Promise<WorkAccessLease>){this.pool=pool;this.resources=resources;this.identity=identity;this.authorize=authorize}
 private scopes(actor:TeamConfigurationActor,states:readonly KnowledgeAdoptionState[]){if(!actor.ownerId||states.some(s=>!actor.scopeIds.includes(s.scope)))throw new WorkError('teloa/forbidden','只能调整当前本人已有业务的知识采用。')}
 private async compatible(db:PoolClient,owner:string,originals:readonly string[],targets:readonly string[]):Promise<Map<string,Set<string>>>{
  const rows=await readPackageKnowledgeSources(db,owner,[...new Set([...originals,...targets])]),byId=new Map(rows.map(r=>[r.resource_id,r]))
  const bases=originals.map(id=>{const base=byId.get(id);if(!base)throw new WorkError('teloa/conflict','原知识的固定发布来源尚未接入独立采用。');return base})
  const lineage=(await db.query(`with recursive chain as(select id root,id,supersedes,reloads from teloa_industry_loads where owner_id=$1 and id=any($2::uuid[])
   union select c.root,l.id,l.supersedes,l.reloads from teloa_industry_loads l join chain c on l.id=coalesce(c.supersedes,c.reloads) where l.owner_id=$1)
   select root,id from chain`,[owner,bases.filter(b=>!b.namespace).map(b=>b.load_id)])).rows
  return new Map(bases.map(base=>[base.resource_id,new Set(rows.filter(r=>r.resource_id===base.resource_id||base.namespace&&r.namespace===base.namespace&&r.name===base.name||!base.namespace&&!r.namespace&&r.item_local_id===base.item_local_id&&lineage.some(l=>l.root===base.load_id&&l.id===r.load_id)).map(r=>String(r.resource_id)))]))
 }
 /** 历史采用核验固定发布来源；撤回只影响可用性，不能由配置恢复撤销。 */
 async inspectRestorationVersionsInTransaction(db:PoolClient,actor:TeamConfigurationActor,versions:WorkResource[],choices:{original:WorkResource;target:WorkResource}[]){
  if(versions.some(r=>r.ownerId!==actor.ownerId||r.scopeIds.length!==1||!actor.scopeIds.includes(r.scopeIds[0]!)))throw new WorkError('teloa/forbidden','只能恢复当前业务的知识版本。')
  const targets=new Set(choices.map(c=>c.target.id)),allowed=await this.compatible(db,actor.ownerId,[...new Set(choices.map(c=>c.original.id))],[...targets])
  if(choices.some(c=>!allowed.get(c.original.id)?.has(c.target.id)))throw new WorkError('teloa/conflict','历史采用必须是同一知识的固定发布版本。')
  const releases=new Map((await readPackageKnowledgeSources(db,actor.ownerId,versions.map(r=>r.id))).map(r=>[r.resource_id,r.release_version])),facts=new Map((await db.query(`select r.id,exists(select 1 from teloa_employee_knowledge_source_retirements s where s.owner_id=r.owner_id and s.source_id=r.spec->>'sourceId' and s.source_version=r.spec->>'sourceVersion') retired,
   b.content_hash,b.markdown,b.bytes from teloa_resources r left join teloa_employee_knowledge_baseline_contents b on b.owner_id=r.owner_id and b.resource_id=r.id where r.owner_id=$1 and r.id=any($2::uuid[])`,[actor.ownerId,versions.map(r=>r.id)])).rows.map(r=>[r.id,r])),result=new Map<string,{resource:WorkResource;publishedVersion:string;available:boolean}>()
  for(const resource of versions){
   const fact=facts.get(resource.id),publishedVersion=releases.get(resource.id);if(!fact||typeof publishedVersion!=='string')throw corrupt()
   const available=resource.status==='active'&&!fact.retired
   if(available&&targets.has(resource.id)){
    if(fact.content_hash!==null){if(fact.content_hash!==resource.sourceVersion||typeof fact.markdown!=='string'||Buffer.byteLength(fact.markdown)!==fact.bytes||createHash('sha256').update(fact.markdown).digest('hex')!==fact.content_hash)throw corrupt()}
    else await this.resources.readFixedInTransaction(db,{...actor,kind:'human',scopeIds:[...actor.scopeIds]},resource.id)
   }
   result.set(resource.id,{resource,publishedVersion,available})
  }
  return result
 }
 async directory(actor:TeamConfigurationActor,input:unknown):Promise<import('@teloa/contract').KnowledgeAdoptionDirectory>{
  if(!isRecord(input)||Object.keys(input).length!==1||!resourceId(input.loadId))throw new WorkError('teloa/invalid-input','请选择知识所属的业务包。')
  const db=await this.pool.connect();try{await db.query('begin isolation level repeatable read');const items=await packageKnowledgeStates(db,actor.ownerId,[input.loadId]);this.scopes(actor,items)
   const owner=(await db.query('select scope from teloa_industry_loads where owner_id=$1 and id=$2 and status=\'active\'',[actor.ownerId,input.loadId])).rows[0];if(!owner||!actor.scopeIds.includes(owner.scope))throw new WorkError('teloa/forbidden','业务包不存在或不属于当前业务。')
   const originalIds=[...new Set(items.map(item=>item.original.id))]
   if(items.length>100)throw new WorkError('teloa/conflict','知识采用项较多，请先缩小业务包的资源范围。')
   const originals=await readPackageKnowledgeSources(db,actor.ownerId,originalIds)
   const wanted=originals.map(({namespace,name,item_local_id})=>({namespace,name,item_local_id}))
   const {rows:candidates}=await db.query(`
    with wanted as(select * from jsonb_to_recordset($3::jsonb) s(namespace text,name text,item_local_id text)),
    candidates as(
     select coalesce(k.resource_id,d.resource_id) resource_id,i.version
     from teloa_industry_knowledge_instances k join teloa_industry_load_items i on i.instance_id=k.item_instance_id
     join teloa_industry_loads l on l.id=k.load_id and l.owner_id=k.owner_id
     left join teloa_resource_drafts d on d.owner_id=k.owner_id and d.request_id=k.downstream_request_id and d.status='applied'
     left join teloa_market_resource_sources s on s.owner_id=k.owner_id and s.content_id=l.content_id and s.local_id=k.item_local_id
     where k.owner_id=$1 and k.scope=$2 and exists(select 1 from wanted w
      where w.namespace=s.namespace and w.name=s.name or w.namespace is null and s.namespace is null and w.item_local_id=k.item_local_id)
     union
     select k.resource_id,e.entry->>'version' from teloa_market_knowledge_versions k
     join teloa_market_library_entries e on e.owner_id=k.owner_id and e.id=k.library_entry_id
     where k.owner_id=$1 and k.scope=$2 and exists(select 1 from wanted w
      where e.entry->'identity'=jsonb_build_object('namespace',w.namespace,'name',w.name))
    )
    select r.*,c.version resource_version from candidates c
    join teloa_resources r on r.owner_id=$1 and r.id=c.resource_id order by r.id limit 1001`,
    [actor.ownerId,owner.scope,JSON.stringify(wanted)])
   if(candidates.length>1000)throw new WorkError('teloa/conflict','知识候选较多，请先缩小业务包的资源范围。')
   const all=candidates.map(knowledgeResourceRow)
   const matches=await this.compatible(db,actor.ownerId,originalIds,all.map(r=>r.id)),allowed=new Set([...matches.values()].flatMap(ids=>[...ids]))
   await db.query('commit');return {items,candidates:all.filter(r=>allowed.has(r.id)),versions:candidates.filter(r=>allowed.has(r.id)).map(r=>({resourceId:r.id,version:r.resource_version})),targets:items.map(s=>({loadId:s.loadId,itemInstanceId:s.itemInstanceId,resourceIds:[...(matches.get(s.original.id)??[])].sort()}))}
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 private receiptRow(actor:TeamConfigurationActor,row:Record<string,any>,requestId:string):KnowledgeAdoptionReceipt{
  try{const result=readKnowledgeAdoptionReceipt(row.receipt),{impactDigest,...body}=result.preview,command=readKnowledgeAdoptionCommand(row.request_spec)
   if(result.ownerId!==actor.ownerId||result.requestId!==requestId||command.requestId!==requestId||command.expectedImpactDigest!==impactDigest||!same(command.source,result.preview.source)||hash(body)!==impactDigest)throw corrupt();this.scopes(actor,result.preview.changes);return result
  }catch(error){if(error instanceof WorkError&&error.code==='teloa/forbidden')throw error;throw corrupt()}
 }
 private async receipt(db:PoolClient,actor:TeamConfigurationActor,requestId:string):Promise<KnowledgeAdoptionReceipt|undefined>{
  const row=(await db.query('select * from teloa_knowledge_adoption_requests where owner_id=$1 and request_id=$2',[actor.ownerId,requestId])).rows[0]
  return row?this.receiptRow(actor,row,requestId):undefined
 }
 private async choices(db:PoolClient,actor:TeamConfigurationActor,source:KnowledgeAdoptionSource):Promise<KnowledgeAdoptionChoice[]>{
  if(source.kind==='select')return source.changes
  const prior=await this.receipt(db,actor,source.requestId);if(!prior)throw new WorkError('teloa/not-found','原知识采用批次不存在。')
  const paths=(await db.query(`with recursive chain as(
   select l.id::text||':'||i.instance_id::text root,l.id load_id,i.instance_id,coalesce(i.carried_from,i.instance_id) holder,l.status,
    array[l.id::text||':'||i.instance_id::text] path from jsonb_to_recordset($2::jsonb) seed("loadId" uuid,"itemInstanceId" uuid)
    join teloa_industry_loads l on l.owner_id=$1 and l.id=seed."loadId" join teloa_industry_load_items i on i.load_id=l.id and i.instance_id=seed."itemInstanceId" and i.kind='knowledge'
   union all select c.root,l.id,i.instance_id,c.holder,l.status,c.path||(l.id::text||':'||i.instance_id::text)
    from chain c join teloa_industry_loads l on l.owner_id=$1 and coalesce(l.supersedes,l.reloads)=c.load_id
    join teloa_industry_load_items i on i.load_id=l.id and i.kind='knowledge' and i.status<>'skipped' and i.carried_from=c.holder
    where not (l.id::text||':'||i.instance_id::text)=any(c.path)
   ) select * from chain limit 10001`,[actor.ownerId,JSON.stringify(prior.results)])).rows
  if(paths.length>10000)throw new WorkError('teloa/conflict','知识采用历史过长，请逐项选择目标版本。')
  const states=await packageKnowledgeStates(db,actor.ownerId,[...new Set(paths.map(p=>p.load_id))],{includeInactive:true}),byKey=new Map(states.map(s=>[knowledgeAdoptionKey(s),s]))
  return prior.preview.changes.map((change,i)=>{
   const key=knowledgeAdoptionKey(change),active=paths.filter(p=>p.root===key&&p.status==='active');if(active.length!==1)throw stale()
   const current=byKey.get(active[0].path.at(-1));if(!current)throw stale()
   for(const [index,step] of (active[0].path as string[]).entries()){const state=byKey.get(step);if(!state||state.revision!==(index===0?prior.results[i]!.revision:1)||state.current.id!==change.target.id||state.original.id!==change.original.id)throw stale()}
   this.scopes(actor,[current]);return {loadId:current.loadId,itemInstanceId:current.itemInstanceId,targetResourceId:change.current.id}
  })
 }
 async prepareInTransaction(db:PoolClient,actor:TeamConfigurationActor,input:KnowledgeAdoptionSource,options:{lock?:boolean;outer?:TeamConfigurationChangeSet;team?:boolean}={}):Promise<PreparedKnowledgeAdoption>{
  const source=readKnowledgeAdoptionSource(input),choices=(await this.choices(db,actor,source)).sort((a,b)=>knowledgeAdoptionKey(a).localeCompare(knowledgeAdoptionKey(b))),loadIds=[...new Set(choices.map(c=>c.loadId))].sort()
  if(options.lock)await db.query('select id from teloa_industry_loads where owner_id=$1 and id=any($2::uuid[]) order by id for update',[actor.ownerId,loadIds])
  const states=await packageKnowledgeStates(db,actor.ownerId,loadIds),byKey=new Map(states.map(s=>[knowledgeAdoptionKey(s),s]))
  this.scopes(actor,states)
  if(options.lock){if(!options.outer)throw new WorkError('teloa/forbidden','知识采用必须属于配置事务。');await assertTeamConfigurationChangeScopes(db,actor.ownerId,states.map(s=>s.scope),options.outer)}
  if((await db.query(`select 1 from teloa_industry_role_instances ri join teloa_industry_load_items i on coalesce(i.carried_from,i.instance_id)=ri.item_instance_id
   join teloa_industry_loads l on l.id=i.load_id and l.owner_id=ri.owner_id
   where ri.owner_id=$1 and ri.role_id is null and l.id=any($2::uuid[]) and exists(select 1 from jsonb_array_elements(l.relations) r where r->>'kind'='role-knowledge' and r->>'from'=i.instance_id::text and r->>'to'=any($3::text[])) limit 1`,[actor.ownerId,loadIds,choices.map(c=>c.itemInstanceId)])).rowCount)throw new WorkError('teloa/conflict','关联员工仍在创建，请先完成原请求。')
  // 与员工编辑保持同一锁序：团队、加载、全部员工，再读取固定资源。
  const roles=options.team?[]:(await db.query(`select role.id,role.definition,role.version,role.state from teloa_roles role
   where role.owner_id=$1 and exists(select 1 from teloa_industry_loads l
    join teloa_industry_load_items item on item.load_id=l.id and item.kind='role'
    join teloa_industry_role_instances ri on ri.owner_id=l.owner_id and ri.item_instance_id=coalesce(item.carried_from,item.instance_id)
    where l.owner_id=role.owner_id and ri.role_id=role.id and l.id=any($2::uuid[]) and l.status='active'
     and exists(select 1 from jsonb_array_elements(l.relations) r where r->>'kind'='role-knowledge' and r->>'from'=item.instance_id::text and r->>'to'=any($3::text[])))
   order by role.id`+(options.lock?' for update':''),[actor.ownerId,loadIds,choices.map(c=>c.itemInstanceId)])).rows
  const targets=new Map((await db.query('select * from teloa_resources where owner_id=$1 and id=any($2::uuid[]) order by id'+(options.lock?' for share':''),[actor.ownerId,[...new Set(choices.map(c=>c.targetResourceId))].sort()])).rows.map(r=>[r.id,knowledgeResourceRow(r)]))
  const selected=choices.map(c=>{const state=byKey.get(knowledgeAdoptionKey(c)),target=targets.get(c.targetResourceId);if(!state||!target)throw new WorkError('teloa/conflict','知识采用项或目标资料尚未准备。');if(state.current.id===target.id)throw new WorkError('teloa/conflict','该知识已采用所选版本。');if(state.revision===2147483647)throw new WorkError('teloa/conflict','知识采用修订已达上限。');return {...state,target}})
  const allowed=await this.compatible(db,actor.ownerId,[...new Set(selected.map(s=>s.original.id))],[...targets.keys()])
  const releases=new Map((await readPackageKnowledgeSources(db,actor.ownerId,[...new Set(selected.flatMap(c=>[c.current.id,c.target.id]))])).map(r=>[r.resource_id,r.release_version]))
  const roleIds=roles.map(r=>r.id),compositions=new Map<string,Awaited<ReturnType<typeof readTeamConfigurationCompositionInTransaction>>>()
  if(!options.team)for(const scope of [...new Set(selected.map(s=>s.scope))].sort())compositions.set(scope,await readTeamConfigurationCompositionInTransaction(db,actor.ownerId,scope))
  const stored=await employeeKnowledgeSelectionsForRoles(db,actor.ownerId,roleIds)
  const aliases=roleIds.length?(await db.query(`select role_id,origin_resource_id,resource_id from teloa_employee_knowledge_baseline_refs where owner_id=$1 and role_id=any($2::uuid[])
   union select role_id,origin_resource_id,current_resource_id from teloa_employee_knowledge_baselines where owner_id=$1 and role_id=any($2::uuid[])`,[actor.ownerId,roleIds])).rows:[]
  const pending=roleIds.length?(await db.query("select role_id,origin_resource_id from teloa_employee_knowledge_import_transitions where owner_id=$1 and role_id=any($2::uuid[]) and state='pending'",[actor.ownerId,roleIds])).rows:[]
  const targetFacts=new Map((await db.query(`select r.id,exists(select 1 from teloa_employee_knowledge_source_retirements s where s.owner_id=r.owner_id and s.source_id=r.spec->>'sourceId' and s.source_version=r.spec->>'sourceVersion') retired,
   b.content_hash,b.markdown,b.bytes from teloa_resources r left join teloa_employee_knowledge_baseline_contents b on b.owner_id=r.owner_id and b.resource_id=r.id where r.owner_id=$1 and r.id=any($2::uuid[])`,[actor.ownerId,[...targets.keys()]])).rows.map(r=>[r.id,r]))
  const employees:EmployeeChange[]=[],changes:KnowledgeAdoptionPreview['changes']=[],checked=new Set<string>()
  for(const change of selected){
   if(change.target.scopeIds.length!==1||change.target.scopeIds[0]!==change.scope||!allowed.get(change.original.id)?.has(change.target.id))throw new WorkError('teloa/conflict','目标必须是同一知识的固定版本，并属于当前业务。')
   const targetFact=targetFacts.get(change.target.id);if(!targetFact)throw corrupt()
   const available=change.target.status==='active'&&!targetFact.retired
   if(available&&!checked.has(change.target.id)){
    if(targetFact.content_hash!==null){if(targetFact.content_hash!==change.target.sourceVersion||typeof targetFact.markdown!=='string'||Buffer.byteLength(targetFact.markdown)!==targetFact.bytes||createHash('sha256').update(targetFact.markdown).digest('hex')!==targetFact.content_hash)throw corrupt()}
    else await this.resources.readFixedInTransaction(db,{...actor,kind:'human',scopeIds:[...actor.scopeIds]},change.target.id)
    checked.add(change.target.id)
   }
   const affected:KnowledgeAdoptionEmployee[]=[],facts:unknown[]=[]
   if(!options.team){const composition=compositions.get(change.scope)!;if(!('knowledge'in composition))throw corrupt()
    for(const role of roles){
     const fields=roleDefinition(role.definition),references=new Set([change.original.id,change.current.id])
     const origins=new Set(aliases.filter(a=>a.role_id===role.id&&(references.has(a.origin_resource_id)||references.has(a.resource_id))).map(a=>a.origin_resource_id))
     const matches=composition.knowledge.employees.filter(e=>e.roleId===role.id&&(references.has(e.originResourceId)||origins.has(e.originResourceId)))
     for(const selection of matches){
      if(fields.scopes.length!==1||fields.scopes[0]!==change.scope||role.state==='retired')throw new WorkError('teloa/conflict','关联员工不可用或跨业务共享，请先明确调整范围。')
      const revision=stored.get(role.id)?.get(selection.originResourceId)?.revision??0,follow=!selection.removed&&selection.copy===null&&selection.resourceId===change.current.id,next=follow?{...selection,baselineResourceId:change.target.id,resourceId:change.target.id}:selection
      if(pending.some(p=>p.role_id===role.id&&p.origin_resource_id===selection.originResourceId))throw new WorkError('teloa/conflict','员工资料正在接入，请先完成原请求。')
      const key=role.id+':'+selection.originResourceId,previous=employees.find(e=>e.selection.roleId+':'+e.selection.originResourceId===key)
      if(previous&&!same(previous.selection,next))throw new WorkError('teloa/conflict','同一员工的知识被多个采用项指向不同版本，请调整选择。')
      if(!previous)employees.push({selection:next,revision,follow})
      affected.push({roleId:role.id,name:fields.name,originResourceId:selection.originResourceId,currentResourceId:selection.resourceId,targetResourceId:next.resourceId,action:follow?'follow':'preserve',selectionRevision:revision});facts.push({role,selection,revision})
     }
    }
   }
   changes.push({...change,currentPublishedVersion:releases.get(change.current.id),targetPublishedVersion:releases.get(change.target.id),available,employees:affected,stateHash:hash({change,retired:targetFact.retired,facts})})
  }
  const body={ownerId:actor.ownerId,source,changes},preview=readKnowledgeAdoptionPreview({...body,impactDigest:hash(body)}),result={preview},tx=String((await db.query('select txid_current()::text id')).rows[0].id)
  this.prepared.set(result,{db,owner:actor.ownerId,tx,hash:hash(result),employees:structuredClone(employees),writable:!!options.lock&&!!options.outer});return result
 }
 async applyInTransaction(db:PoolClient,owner:string,prepared:PreparedKnowledgeAdoption):Promise<void>{
  const saved=this.prepared.get(prepared),tx=String((await db.query('select txid_current()::text id')).rows[0].id)
  if(!saved||!saved.writable||saved.owner!==owner||saved.db!==db||saved.tx!==tx||saved.hash!==hash(prepared))throw new WorkError('teloa/forbidden','知识采用准备结果失效。');this.prepared.delete(prepared)
  const now=this.identity.now();await writePackageKnowledgeAdoptions(db,owner,prepared.preview.changes,now)
  for(const change of saved.employees){
   const selection=change.selection,targets=prepared.preview.changes.filter(c=>c.employees.some(e=>e.roleId===selection.roleId&&e.originResourceId===selection.originResourceId)).map(c=>c.target.id)
   await db.query(`insert into teloa_employee_knowledge_baselines(owner_id,role_id,origin_resource_id,current_resource_id,origin_document_id,updated_at)
    select $1,$2,$3,$3,spec->>'sourceId',$4 from teloa_resources where owner_id=$1 and id=$3 on conflict do nothing`,[owner,selection.roleId,selection.originResourceId,now])
   await db.query('insert into teloa_employee_knowledge_baseline_refs(owner_id,role_id,origin_resource_id,resource_id) select $1,$2,$3,unnest($4::uuid[]) on conflict do nothing',[owner,selection.roleId,selection.originResourceId,targets])
   if(change.follow){
    await setEmployeeKnowledgeSelection(db,owner,selection,change.revision,now)
    await db.query(`insert into teloa_retrieval_enrollments(owner_id,source_id,created_at)
     select $1,r.spec->>'sourceId',$4 from teloa_resources r where r.owner_id=$1 and r.id=$2 and exists(
      select 1 from teloa_retrieval_enrollments e join teloa_resources original on original.owner_id=e.owner_id and original.spec->>'sourceId'=e.source_id where e.owner_id=$1 and original.id=any($3::uuid[])) on conflict do nothing`,[owner,selection.resourceId,[selection.originResourceId,...prepared.preview.changes.filter(c=>c.employees.some(e=>e.roleId===selection.roleId&&e.originResourceId===selection.originResourceId)).map(c=>c.current.id)],now])
   }
  }
 }
 /** 页面与关联草稿使用同一个采用回执，调用方持有请求和团队配置锁。 */
 async commitInTransaction(db:PoolClient,owner:string,prepared:PreparedKnowledgeAdoption,requestId:string):Promise<KnowledgeAdoptionReceipt>{
  const {preview}=prepared
  const command=readKnowledgeAdoptionCommand({requestId,source:preview.source,expectedImpactDigest:preview.impactDigest})
  const receipt=readKnowledgeAdoptionReceipt({ownerId:owner,requestId,preview,
   results:preview.changes.map(change=>({loadId:change.loadId,itemInstanceId:change.itemInstanceId,revision:change.revision+1})),
   createdAt:this.identity.now(),
  })
  await this.applyInTransaction(db,owner,prepared)
  await db.query('insert into teloa_knowledge_adoption_requests values($1,$2,$3,$4,$5)',
   [owner,requestId,JSON.stringify(command),JSON.stringify(receipt),receipt.createdAt])
  return receipt
 }
 async preview(actor:TeamConfigurationActor,input:unknown):Promise<KnowledgeAdoptionPreview>{
  if(!isRecord(input)||Object.keys(input).length!==1)throw new WorkError('teloa/invalid-input','请明确知识采用范围。');const source=readKnowledgeAdoptionSource(input.source),db=await this.pool.connect()
  try{await db.query('begin isolation level repeatable read');const value=await this.prepareInTransaction(db,actor,source);await db.query('commit');return value.preview}catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async change(actor:TeamConfigurationActor,input:unknown):Promise<KnowledgeAdoptionReceipt>{
  const command=readKnowledgeAdoptionCommand(input);if(!this.authorize)throw new WorkError('teloa/forbidden','知识采用需要本人明确确认。');const seal=await this.authorize(actor);seal.assertCurrent();const db=await this.pool.connect()
  try{await db.query('begin');await lockKnowledgeAdoptionRequest(db,actor.ownerId,command.requestId)
   const previous=await this.receipt(db,actor,command.requestId);if(previous){if(!same(previous.preview.source,command.source)||previous.preview.impactDigest!==command.expectedImpactDigest)throw new WorkError('teloa/conflict','同一请求不能更换采用目标。');seal.assertCurrent();await db.query('commit');return previous}
   const choices=await this.choices(db,actor,command.source),states=await packageKnowledgeStates(db,actor.ownerId,[...new Set(choices.map(c=>c.loadId))]);this.scopes(actor,states)
   const outer=await beginTeamConfigurationChange(db,actor.ownerId,[...new Set(states.map(s=>s.scope))]),prepared=await this.prepareInTransaction(db,actor,command.source,{lock:true,outer})
   if(prepared.preview.impactDigest!==command.expectedImpactDigest)throw stale();seal.assertCurrent()
   const receipt=await this.commitInTransaction(db,actor.ownerId,prepared,command.requestId)
   await finishTeamConfigurationChange(db,outer,{kind:'knowledge-adoption',requestId:command.requestId},this.identity.now())
   seal.assertCurrent();await db.query('commit');return receipt
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async history(actor:TeamConfigurationActor,input:unknown):Promise<{items:KnowledgeAdoptionReceipt[]}>{
  if(!isRecord(input)||Object.keys(input).length!==1||!resourceId(input.loadId))throw new WorkError('teloa/invalid-input','请选择知识所属的业务包。')
  const db=await this.pool.connect()
  try{
   await db.query('begin isolation level repeatable read')
   const load=(await db.query('select scope from teloa_industry_loads where owner_id=$1 and id=$2',[actor.ownerId,input.loadId])).rows[0]
   if(!load||!actor.scopeIds.includes(load.scope))throw new WorkError('teloa/forbidden','业务包不存在或不属于当前业务。')
   const rows=(await db.query(`with recursive ancestors as(select id,supersedes,reloads,restores from teloa_industry_loads where owner_id=$1 and id=$2
    union select l.id,l.supersedes,l.reloads,l.restores from teloa_industry_loads l join ancestors a on l.id=coalesce(a.supersedes,a.reloads,a.restores) where l.owner_id=$1)
    select * from teloa_knowledge_adoption_requests where owner_id=$1
     and exists(select 1 from jsonb_array_elements(receipt->'preview'->'changes') c join ancestors a on a.id::text=c->>'loadId')
     and not exists(select 1 from jsonb_array_elements(receipt->'preview'->'changes') c where not(c->>'scope'=any($3::text[])))
    order by created_at desc,request_id desc limit 20`,[actor.ownerId,input.loadId,actor.scopeIds])).rows
   const items=rows.map(row=>this.receiptRow(actor,row,row.request_id));await db.query('commit');return {items}
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
}
