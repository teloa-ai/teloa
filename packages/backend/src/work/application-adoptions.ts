import type {Pool,PoolClient} from 'pg'
import {WorkError,isRecord,resourceId,roleDefinition,applicationKey,applicationAdoptionKey,readApplicationAdoptionSource,readApplicationAdoptionCommand,readApplicationAdoptionPreview,readApplicationAdoptionReceipt,readApplicationAdoptionDirectory,readApplicationAdoptionCandidates,readApplicationAdoptionHistory,type ApplicationAdoptionItem,type ApplicationAdoptionSource,type ApplicationAdoptionState,type ApplicationAdoptionResource,type ApplicationAdoptionEffect,type ApplicationAdoptionPreview,type ApplicationAdoptionReceipt,type TeamConfigurationComparison} from '@teloa/contract'
import {ApplicationAdoptionSources,applicationAdoptionHash as hash,packageApplicationStates,writeApplicationAdoptions,roleApplicationDependencies,type ApplicationAdoptionMarket} from './application-adoption-state.ts'
import {applicationReadinessFacts} from './application-readiness-facts.ts'
import {beginTeamConfigurationChange,finishTeamConfigurationChange,assertTeamConfigurationChangeScopes,type TeamConfigurationActor,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
const same=(a:unknown,b:unknown)=>hash(a)===hash(b)
const stale=()=>new WorkError('teloa/version-conflict','应用版本或影响范围已变化，请重新预览。')
const denied=()=>new WorkError('teloa/forbidden','只能调整当前本人已有业务的应用采用。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','应用采用历史与固定来源不一致。')
type Target=ApplicationAdoptionItem&{target:ApplicationAdoptionResource}
export type PreparedApplicationAdoption={effects:ApplicationAdoptionEffect[];preview?:ApplicationAdoptionPreview}
export async function lockApplicationAdoptionRequest(db:PoolClient,owner:string,requestId:string){
 await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['application-adoption',owner,requestId])])
}
export class ApplicationAdoptionService{
 private readonly prepared=new WeakMap<object,{db:PoolClient;owner:string;tx:string;hash:string;writable:boolean}>()
 readonly pool:Pool;readonly market:ApplicationAdoptionMarket;readonly identity:{now:()=>string};readonly authorize:((actor:TeamConfigurationActor)=>Promise<WorkAccessLease>)|undefined
 constructor(pool:Pool,market:ApplicationAdoptionMarket,identity:{now:()=>string},authorize?:(actor:TeamConfigurationActor)=>Promise<WorkAccessLease>){this.pool=pool;this.market=market;this.identity=identity;this.authorize=authorize}
 private scopes(actor:TeamConfigurationActor,states:readonly ApplicationAdoptionState[]){if(!actor.ownerId||states.some(s=>!actor.scopeIds.includes(s.scope)))throw denied()}
 private async load(db:PoolClient,actor:TeamConfigurationActor,loadId:string,active=true){const row=(await db.query('select scope,status from teloa_industry_loads where owner_id=$1 and id=$2',[actor.ownerId,loadId])).rows[0];if(!row||!actor.scopeIds.includes(row.scope)||active&&row.status!=='active')throw denied();return row}
 private async read<T>(action:(db:PoolClient)=>Promise<T>):Promise<T>{const db=await this.pool.connect();try{await db.query('begin isolation level repeatable read');const result=await action(db);await db.query('commit');return result}catch(error){await db.query('rollback');throw error}finally{db.release()}}
 async directory(actor:TeamConfigurationActor,input:unknown){if(!isRecord(input)||Object.keys(input).length!==1||!resourceId(input.loadId))throw denied();return this.read(async db=>{await this.load(db,actor,input.loadId as string);return readApplicationAdoptionDirectory({items:await packageApplicationStates(db,actor.ownerId,[input.loadId as string],this.market)})})}
 async candidates(actor:TeamConfigurationActor,input:unknown){
  if(!isRecord(input)||Object.keys(input).some(k=>!['loadId','itemInstanceId','cursor','query'].includes(k))||!resourceId(input.loadId)||!resourceId(input.itemInstanceId)||input.cursor!==undefined&&!resourceId(input.cursor)||input.query!==undefined&&(typeof input.query!=='string'||input.query.length>200))throw denied()
  return this.read(async db=>{
   await this.load(db,actor,input.loadId as string);const sources=new ApplicationAdoptionSources(db,actor.ownerId,this.market),state=(await packageApplicationStates(db,actor.ownerId,[input.loadId as string],this.market,{itemInstanceIds:[input.itemInstanceId as string],sources}))[0];if(!state)throw denied()
   const query=String(input.query??'').trim(),filter="owner_id=$1 and kind='application' and (entry->'identity'=$4::jsonb or entry->'identity' is null) and ($2='' or position(lower($2) in lower(title||' '||coalesce(entry->'identity'->>'namespace','')||' '||coalesce(entry->'identity'->>'name',''))) > 0)",parameters=[actor.ownerId,query,input.cursor??null,JSON.stringify(state.original.definition.identity)]
   if(input.cursor&&!(await db.query('select id from teloa_market_library_entries where '+filter+' and id=$3',parameters)).rowCount)throw new WorkError('teloa/version-conflict','应用版本分页条件已变化，请重新读取。')
   const rows=(await db.query('select * from teloa_market_library_entries where '+filter+' and ($3::uuid is null or id>$3::uuid) order by id limit 21',parameters)).rows,items:ApplicationAdoptionResource[]=[]
   for(const row of rows.slice(0,20)){const target=await sources.entry(row);if(applicationKey(target.definition)===applicationKey(state.original.definition))items.push(target)}
   return readApplicationAdoptionCandidates({items,nextCursor:rows.length>20?rows[19]!.id:null})
  })
 }
 private receiptRow(actor:TeamConfigurationActor,row:Record<string,any>):ApplicationAdoptionReceipt{
  try{const receipt=readApplicationAdoptionReceipt(row.receipt),command=readApplicationAdoptionCommand(row.request_spec),{impactDigest,...body}=receipt.preview
   if(row.owner_id!==actor.ownerId||receipt.ownerId!==actor.ownerId||row.request_id!==receipt.requestId||command.requestId!==receipt.requestId||command.expectedImpactDigest!==impactDigest||!same(command.source,receipt.preview.source)||hash(body)!==impactDigest||new Date(row.created_at).toISOString()!==receipt.createdAt)throw corrupt();this.scopes(actor,receipt.preview.changes);return receipt
  }catch(error){if(error instanceof WorkError&&error.code==='teloa/forbidden')throw error;throw corrupt()}
 }
 private async prior(db:PoolClient,actor:TeamConfigurationActor,requestId:string){const row=(await db.query('select * from teloa_application_adoption_requests where owner_id=$1 and request_id=$2',[actor.ownerId,requestId])).rows[0];return row?this.receiptRow(actor,row):undefined}
 async receipt(actor:TeamConfigurationActor,input:unknown){if(!isRecord(input)||Object.keys(input).length!==1||!resourceId(input.requestId))throw denied();return this.read(async db=>{const receipt=await this.prior(db,actor,input.requestId as string);if(!receipt)throw new WorkError('teloa/not-found','应用采用请求尚未完成。');return receipt})}
 private async targets(db:PoolClient,actor:TeamConfigurationActor,source:ApplicationAdoptionSource,sources:ApplicationAdoptionSources):Promise<Target[]>{
  if(source.kind==='select'){
   const states=await packageApplicationStates(db,actor.ownerId,[...new Set(source.changes.map(c=>c.loadId))],this.market,{itemInstanceIds:source.changes.map(c=>c.itemInstanceId),sources});this.scopes(actor,states);const byKey=new Map(states.map(s=>[applicationAdoptionKey(s),s]))
   const rows=(await db.query('select * from teloa_market_library_entries where owner_id=$1 and id=any($2::uuid[]) order by id',[actor.ownerId,[...new Set(source.changes.flatMap(c=>c.libraryEntryId?[c.libraryEntryId]:[]))]])).rows,entries=new Map<string,ApplicationAdoptionResource>()
   for(const row of rows)entries.set(row.id,await sources.entry(row))
   return source.changes.map(c=>{const s=byKey.get(applicationAdoptionKey(c)),target=c.libraryEntryId?entries.get(c.libraryEntryId):s?.original;if(!s||!target)throw denied();return {loadId:c.loadId,itemInstanceId:c.itemInstanceId,target}})
  }
  const prior=await this.prior(db,actor,source.requestId);if(!prior)throw new WorkError('teloa/not-found','原应用采用批次不存在。')
  const paths=(await db.query(`with recursive chain as(
   select i.load_id::text||':'||i.item_id::text root,i.load_id,i.item_id,i.revision,array[i.load_id::text||':'||i.item_id::text] path from jsonb_to_recordset($2::jsonb) i(load_id uuid,item_id uuid,revision integer)
   union all select c.root,n.load_id,n.item_instance_id,1,c.path||(n.load_id::text||':'||n.item_instance_id::text) from chain c join teloa_application_adoption_lineage n on n.owner_id=$1 and n.from_load_id=c.load_id and n.from_item_id=c.item_id and n.from_revision=c.revision where not (n.load_id::text||':'||n.item_instance_id::text)=any(c.path)
  ) select c.*,l.status,l.content_id,l.content_hash,i.local_id,a.revision actual_revision,a.target,a.digest,a.owner_id,a.item_instance_id from chain c join teloa_industry_loads l on l.owner_id=$1 and l.id=c.load_id join teloa_industry_load_items i on i.load_id=l.id and i.instance_id=c.item_id left join teloa_application_adoptions a on a.owner_id=$1 and a.load_id=c.load_id and a.item_instance_id=c.item_id limit 10001`,[actor.ownerId,JSON.stringify(prior.results.map(r=>({load_id:r.loadId,item_id:r.itemInstanceId,revision:r.revision})))])).rows
  if(paths.length>10000)throw new WorkError('teloa/conflict','应用采用历史过长，请逐项选择版本。')
  const byRoot=new Map<string,Map<string,(typeof paths)[number]>>(),result:Target[]=[]
  for(const p of paths){const nodes=byRoot.get(p.root)??new Map();nodes.set(p.load_id+':'+p.item_id,p);byRoot.set(p.root,nodes)}
  for(const c of prior.preview.changes){
   const nodes=byRoot.get(applicationAdoptionKey(c)),active=[...(nodes?.values()??[])].filter(p=>p.status==='active');if(active.length!==1)throw stale();const chosen=active[0]
   for(const key of chosen.path as string[]){const p=nodes!.get(key);if(!p||p.actual_revision!==p.revision||p.digest!==hash(p.target))throw stale();const effective=p.target??await sources.original(p);if(!same(effective,c.target))throw stale()}
   result.push({loadId:chosen.load_id,itemInstanceId:chosen.item_id,target:c.current})
  }
  return result.sort((a,b)=>applicationAdoptionKey(a).localeCompare(applicationAdoptionKey(b)))
 }
 private async effects(db:PoolClient,actor:TeamConfigurationActor,targets:Target[],options:{lock?:boolean;outer?:TeamConfigurationChangeSet;sources:ApplicationAdoptionSources;selections?:ReadonlyMap<string,{connections:string[];defaults:{application:string;connectionId:string}[]}>}):Promise<ApplicationAdoptionEffect[]>{
  const loadIds=[...new Set(targets.map(c=>c.loadId))].sort(),ids=targets.map(c=>c.itemInstanceId)
  if(options.lock){if(!options.outer)throw denied();await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['applications:'+actor.ownerId]);await db.query('select id from teloa_industry_loads where owner_id=$1 and id=any($2::uuid[]) order by id for update',[actor.ownerId,loadIds])}
  const states=await packageApplicationStates(db,actor.ownerId,loadIds,this.market,{itemInstanceIds:ids,sources:options.sources}),byKey=new Map(states.map(s=>[applicationAdoptionKey(s),s]));this.scopes(actor,states)
  if(options.lock)await assertTeamConfigurationChangeScopes(db,actor.ownerId,states.map(s=>s.scope),options.outer!)
  const roles=(await db.query(`select r.* from teloa_roles r where r.owner_id=$1 and exists(select 1 from teloa_industry_loads l
   join teloa_industry_load_items ri on ri.load_id=l.id and ri.kind='role' join teloa_industry_role_instances link on link.owner_id=l.owner_id and link.item_instance_id=coalesce(ri.carried_from,ri.instance_id) and link.role_id=r.id
   where l.owner_id=r.owner_id and l.id=any($2::uuid[]) and l.status='active' and exists(select 1 from jsonb_array_elements(l.relations) edge where edge->>'kind'='role-connection' and edge->>'from'=ri.instance_id::text and edge->>'to'=any($3::text[]))) order by r.id`+(options.lock?' for update':''),[actor.ownerId,loadIds,ids])).rows
  const roleIds=roles.map(r=>String(r.id)),dependencies=await roleApplicationDependencies(db,actor.ownerId,roleIds,this.market,options.sources),targetByKey=new Map(targets.map(t=>[applicationAdoptionKey(t),t.target])),facts=await applicationReadinessFacts(db,actor.ownerId,roleIds)
  const dependenciesByRole=new Map<string,typeof dependencies>(),rolesById=new Map(roles.map(r=>[String(r.id),r])),rolesByItem=new Map<string,Set<string>>(),definitions=new Map(roles.map(r=>[String(r.id),roleDefinition(r.definition)]))
  for(const d of dependencies){const related=dependenciesByRole.get(d.roleId)??[];related.push(d);dependenciesByRole.set(d.roleId,related);const key=applicationAdoptionKey(d.state),affected=rolesByItem.get(key)??new Set<string>();affected.add(d.roleId);rolesByItem.set(key,affected)}
  const contextHash=hash({dependencies,facts:facts.digest});await options.sources.entriesFor(targets.map(t=>t.target))
  for(const role of roles){const fields=definitions.get(String(role.id))!,related=dependenciesByRole.get(String(role.id))??[];if(role.state==='retired'||fields.kind!=='employee'||fields.scopes.length!==1||related.some(d=>d.state.scope!==fields.scopes[0]))throw new WorkError('teloa/conflict','关联员工不可用或跨业务共享，请先明确采用范围。')
   const versions=new Map<string,string>();for(const d of related){const app=(targetByKey.get(applicationAdoptionKey(d.state))??d.state.current).definition,key=applicationKey(app),version=hash(app);if(versions.has(key)&&versions.get(key)!==version)throw new WorkError('teloa/conflict','同一员工的应用依赖指向不同版本，请一起调整关联采用。');versions.set(key,version)}
  }
  const result:ApplicationAdoptionEffect[]=[]
  for(const choice of targets){const state=byKey.get(applicationAdoptionKey(choice));if(!state)throw denied();const target=await options.sources.verify(choice.target)
   if(applicationKey(state.original.definition)!==applicationKey(target.definition))throw new WorkError('teloa/conflict','只能采用同一应用身份的固定版本。')
   if(state.revision>=2147483647)throw new WorkError('teloa/conflict','应用采用修订已达上限。');if(same(state.current,target))throw new WorkError('teloa/conflict','该应用已采用所选版本。')
   const affected=[...(rolesByItem.get(applicationAdoptionKey(state))??[])].sort().map(id=>rolesById.get(id)!)
   const employees=affected.map(r=>{const selection=options.selections?.get(String(r.id));return {roleId:r.id,name:definitions.get(String(r.id))!.name,version:r.version,ready:facts.ready(r.id,target.definition,options.selections?{connectionIds:selection?.connections??[],defaultConnectionId:selection?.defaults.find(d=>d.application===applicationKey(target.definition))?.connectionId??null}:undefined)}})
   result.push({...state,target,employees,stateHash:hash({state,target,roles:affected,employees,contextHash})})
  }
  return result.sort((a,b)=>applicationAdoptionKey(a).localeCompare(applicationAdoptionKey(b)))
 }
 async prepareInTransaction(db:PoolClient,actor:TeamConfigurationActor,input:ApplicationAdoptionSource,options:{lock?:boolean;outer?:TeamConfigurationChangeSet}={}):Promise<PreparedApplicationAdoption>{
  const source=readApplicationAdoptionSource(input),sources=new ApplicationAdoptionSources(db,actor.ownerId,this.market),targets=await this.targets(db,actor,source,sources),effects=await this.effects(db,actor,targets,{...options,sources}),body={ownerId:actor.ownerId,source,changes:effects},preview=readApplicationAdoptionPreview({...body,impactDigest:hash(body)}),result={effects,preview}
  this.prepared.set(result,{db,owner:actor.ownerId,tx:String((await db.query('select txid_current()::text id')).rows[0].id),hash:hash(result),writable:!!options.lock&&!!options.outer});return result
 }
 async prepareTeamInTransaction(db:PoolClient,actor:TeamConfigurationActor,comparison:TeamConfigurationComparison,options:{lock?:boolean;outer?:TeamConfigurationChangeSet}={}):Promise<PreparedApplicationAdoption|undefined>{
  if(comparison.ownerId!==actor.ownerId||!actor.scopeIds.includes(comparison.scope))throw denied()
  const changes=comparison.differences.filter(d=>d.layer==='application-adoptions');if(!changes.length)return
  if(!('applicationAdoptions'in comparison.current)||!('applicationAdoptions'in comparison.target.snapshot))throw corrupt()
  const sources=new ApplicationAdoptionSources(db,actor.ownerId,this.market),keys=changes.map(d=>({loadId:d.key.split(':')[1]!,itemInstanceId:d.key.split(':')[2]!})),states=await packageApplicationStates(db,actor.ownerId,[...new Set(keys.map(k=>k.loadId))],this.market,{itemInstanceIds:keys.map(k=>k.itemInstanceId),sources}),byKey=new Map(states.map(s=>[applicationAdoptionKey(s),s])),target=new Map(comparison.target.snapshot.applicationAdoptions.map(a=>[applicationAdoptionKey(a),a.target]))
  if(keys.some(k=>!byKey.has(applicationAdoptionKey(k))))throw new WorkError('teloa/conflict','应用所在包布局已变化，需要一起恢复包布局。')
  if(states.some(s=>s.scope!==comparison.scope))throw denied()
  const selections=new Map(comparison.target.snapshot.applications.employees.map(e=>[e.roleId,e]))
  const effects=await this.effects(db,actor,keys.map(k=>({...k,target:target.get(applicationAdoptionKey(k))??byKey.get(applicationAdoptionKey(k))!.original})),{...options,sources,selections}),result={effects}
  this.prepared.set(result,{db,owner:actor.ownerId,tx:String((await db.query('select txid_current()::text id')).rows[0].id),hash:hash(result),writable:!!options.lock&&!!options.outer});return result
 }
 async applyInTransaction(db:PoolClient,owner:string,value:PreparedApplicationAdoption){
  const saved=this.prepared.get(value),tx=String((await db.query('select txid_current()::text id')).rows[0].id);if(!saved||!saved.writable||saved.owner!==owner||saved.db!==db||saved.tx!==tx||saved.hash!==hash(value))throw denied();this.prepared.delete(value)
  const changes=value.effects.map(e=>({loadId:e.loadId,itemInstanceId:e.itemInstanceId,revision:e.revision,target:same(e.target,e.original)?null:e.target})),now=this.identity.now()
  for(let i=0;i<changes.length;i+=100)await writeApplicationAdoptions(db,owner,changes.slice(i,i+100),now)
 }
 /** 页面与关联草稿使用同一个采用回执，调用方持有请求和团队配置锁。 */
 async commitInTransaction(db:PoolClient,owner:string,prepared:PreparedApplicationAdoption,requestId:string):Promise<ApplicationAdoptionReceipt>{
  const {preview}=prepared
  if(!preview||preview.ownerId!==owner)throw denied()
  const command=readApplicationAdoptionCommand({requestId,source:preview.source,expectedImpactDigest:preview.impactDigest})
  const receipt=readApplicationAdoptionReceipt({ownerId:owner,requestId,preview,
   results:prepared.effects.map(effect=>({loadId:effect.loadId,itemInstanceId:effect.itemInstanceId,revision:effect.revision+1})),
   createdAt:this.identity.now(),
  })
  await this.applyInTransaction(db,owner,prepared)
  await db.query('insert into teloa_application_adoption_requests values($1,$2,$3,$4,$5)',
   [owner,requestId,JSON.stringify(command),JSON.stringify(receipt),receipt.createdAt])
  return receipt
 }
 async preview(actor:TeamConfigurationActor,input:unknown){if(!isRecord(input)||Object.keys(input).length!==1)throw denied();const source=readApplicationAdoptionSource(input.source);return this.read(async db=>(await this.prepareInTransaction(db,actor,source)).preview!)}
 async change(actor:TeamConfigurationActor,input:unknown):Promise<ApplicationAdoptionReceipt>{
  const command=readApplicationAdoptionCommand(input);if(!this.authorize)throw denied();const seal=await this.authorize(actor);seal.assertCurrent();const db=await this.pool.connect()
  try{await db.query('begin');await lockApplicationAdoptionRequest(db,actor.ownerId,command.requestId)
   const previous=await this.prior(db,actor,command.requestId);if(previous){if(!same(previous.preview.source,command.source)||previous.preview.impactDigest!==command.expectedImpactDigest)throw new WorkError('teloa/conflict','同一应用采用请求不能更换目标。');seal.assertCurrent();await db.query('commit');return previous}
   const sources=new ApplicationAdoptionSources(db,actor.ownerId,this.market),targets=await this.targets(db,actor,command.source,sources),states=await packageApplicationStates(db,actor.ownerId,[...new Set(targets.map(t=>t.loadId))],this.market,{itemInstanceIds:targets.map(t=>t.itemInstanceId),sources});this.scopes(actor,states)
   const outer=await beginTeamConfigurationChange(db,actor.ownerId,[...new Set(states.map(s=>s.scope))]),prepared=await this.prepareInTransaction(db,actor,command.source,{lock:true,outer});if(prepared.preview!.impactDigest!==command.expectedImpactDigest)throw stale();seal.assertCurrent()
   const receipt=await this.commitInTransaction(db,actor.ownerId,prepared,command.requestId)
   await finishTeamConfigurationChange(db,outer,{kind:'application-adoption',requestId:command.requestId},this.identity.now())
   seal.assertCurrent();await db.query('commit');return receipt
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
 async history(actor:TeamConfigurationActor,input:unknown){
  if(!isRecord(input)||Object.keys(input).some(k=>!['loadId','before'].includes(k))||!resourceId(input.loadId)||input.before!==undefined&&!resourceId(input.before))throw denied()
  return this.read(async db=>{await this.load(db,actor,input.loadId as string,false)
   const matching=`with recursive ancestors as(select id,supersedes,reloads,restores from teloa_industry_loads where owner_id=$1 and id=$2
    union select l.id,l.supersedes,l.reloads,l.restores from teloa_industry_loads l join ancestors a on l.id=coalesce(a.supersedes,a.reloads,a.restores) where l.owner_id=$1)
    select * from teloa_application_adoption_requests where owner_id=$1
     and exists(select 1 from jsonb_array_elements(receipt->'preview'->'changes') c join ancestors a on a.id::text=c->>'loadId')
     and not exists(select 1 from jsonb_array_elements(receipt->'preview'->'changes') c where not(c->>'scope'=any($3::text[])))`
   const params=[actor.ownerId,input.loadId,actor.scopeIds]
   const before=input.before?(await db.query(matching+' and request_id=$4',[...params,input.before])).rows[0]:undefined;if(input.before&&!before)throw stale();if(before)this.receiptRow(actor,before)
   const rows=(await db.query(matching+`
    and ($4::timestamptz is null or (created_at,request_id)<($4::timestamptz,$5::uuid)) order by created_at desc,request_id desc limit 21`,[...params,before?.created_at??null,before?.request_id??null])).rows
   return readApplicationAdoptionHistory({items:rows.slice(0,20).map(r=>this.receiptRow(actor,r)),nextBefore:rows.length>20?rows[19]!.request_id:null})
  })
 }
}
