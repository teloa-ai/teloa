import {createHash} from 'node:crypto'
import type {PoolClient} from 'pg'
import {WorkError,readTeamConfigurationComparison,readTeamConfigurationComposition,readTeamPackageRestoration,materializeTeamPackageRestoration,restorableInstanceKinds,type TeamConfigurationComparison,type TeamConfigurationPackage,type TeamPackageRestoration} from '@teloa/contract'
import type {MarketContentStore} from '../market/content-store.ts'
import type {IndustryLoadService,IndustryLoadRecord} from './industry-loads.ts'
import {readTeamConfigurationCompositionInTransaction,teamConfigurationHash} from './team-configuration-composition.ts'
import {assertTeamConfigurationChangeScopes,type TeamConfigurationActor,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'
import {presentTables} from './industry-load-retire.ts'
import {teamConfigurationInstanceTables} from './team-configuration-package-instances.ts'

const stale=()=>new WorkError('teloa/version-conflict','包布局或历史来源已变化，请重新核对恢复计划。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','历史包布局与固定加载记录不一致。')
const same=(a:unknown,b:unknown)=>teamConfigurationHash(a)===teamConfigurationHash(b)
const holders=[{kind:'role',table:'teloa_industry_role_instances'},{kind:'knowledge',table:'teloa_industry_knowledge_instances'},...teamConfigurationInstanceTables] as const
const derivedId=(seed:unknown)=>{const bytes=createHash('sha256').update(JSON.stringify(seed)).digest();bytes[6]=(bytes[6]!&15)|128;bytes[8]=(bytes[8]!&63)|128;const h=bytes.subarray(0,16).toString('hex');return h.slice(0,8)+'-'+h.slice(8,12)+'-'+h.slice(12,16)+'-'+h.slice(16,20)+'-'+h.slice(20)}
const mappingHash=(items:readonly {localId:string;instanceId:string}[])=>createHash('sha256').update(JSON.stringify(items.map(i=>[i.localId,i.instanceId]).sort(([a],[b])=>a!<b!?-1:a!>b!?1:0))).digest('hex')
export type PreparedTeamPackageRestoration={plan:TeamPackageRestoration;target:ReturnType<typeof materializeTeamPackageRestoration>;sources:IndustryLoadRecord[]}

/** 历史布局准备：新采用身份与原运行实例分离。资源写口接入前不单独提交布局。 */
export class TeamPackageRestorationPlanner{
 readonly loads:Pick<IndustryLoadService,'getInTransaction'>;readonly market:Pick<MarketContentStore,'getInTransaction'>
 constructor(loads:Pick<IndustryLoadService,'getInTransaction'>,market:Pick<MarketContentStore,'getInTransaction'>){this.loads=loads;this.market=market}
 async prepareInTransaction(db:PoolClient,actor:TeamConfigurationActor,input:TeamConfigurationComparison,options:{lock?:boolean;outer?:TeamConfigurationChangeSet}={}):Promise<PreparedTeamPackageRestoration|undefined>{
  const comparison=readTeamConfigurationComparison(input),{current,target}=comparison
  if(comparison.ownerId!==actor.ownerId||!actor.scopeIds.includes(comparison.scope))throw new WorkError('teloa/forbidden','只能恢复当前本人的业务包布局。')
  if(!comparison.differences.some(d=>d.layer==='package-layout'))return
  if(!comparison.matchesCurrentRevision)throw stale()
  if(options.lock){if(!options.outer)throw new WorkError('teloa/forbidden','包布局恢复必须加入团队配置事务。');await assertTeamConfigurationChangeScopes(db,actor.ownerId,[comparison.scope],options.outer);await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',['applications:'+actor.ownerId])}
  const ids=[...new Set([...current.packages,...target.snapshot.packages].map(p=>p.loadId))].sort()
  if(options.lock)await db.query('select id from teloa_industry_loads where owner_id=$1 and id=any($2::uuid[]) order by id for update',[actor.ownerId,ids])
  if(!same(await readTeamConfigurationCompositionInTransaction(db,actor.ownerId,comparison.scope),current))throw stale()
  const storedTarget=(await db.query('select record_hash as hash,snapshot from teloa_team_configuration_revisions where owner_id=$1 and scope=$2 and version=$3',[actor.ownerId,comparison.scope,target.version])).rows[0]
  if(!storedTarget||storedTarget.hash!==target.hash||!same(storedTarget.snapshot,target.snapshot))throw corrupt()
  const raw=(await db.query('select load_id,instance_id,status from teloa_industry_load_items where load_id=any($1::uuid[]) order by load_id,instance_id',[ids])).rows,skipped=new Map(raw.map(i=>[i.instance_id,i.status==='skipped'])),records=new Map<string,IndustryLoadRecord>(),contents=new Map<string,string>()
  for(const id of ids){
   const load=await this.loads.getInTransaction(db,actor.ownerId,{loadId:id});if(load.scope!==comparison.scope)throw new WorkError('teloa/forbidden','历史加载不属于当前业务。');records.set(id,load)
   if(contents.has(load.contentId)){if(contents.get(load.contentId)!==load.contentHash)throw corrupt()}
   else{const content=await this.market.getInTransaction(db,{ownerId:actor.ownerId,kind:'human'},{contentId:load.contentId},true);if(content.hash!==load.contentHash)throw corrupt();contents.set(content.id,content.hash)}
  }
  const layout=(load:IndustryLoadRecord):TeamConfigurationPackage=>readTeamConfigurationComposition({format:'teloa.team-configuration/v1',packages:[{loadId:load.id,contentId:load.contentId,contentHash:load.contentHash,templateId:load.templateId,templateVersion:load.templateVersion,mappingHash:load.mappingHash,items:load.items.map(i=>({localId:i.localId,instanceId:i.instanceId,kind:i.kind,version:i.version,required:i.required,skipped:skipped.get(i.instanceId),carriedFrom:i.carriedFrom??null})),relations:load.relations,entrypoints:load.entrypoints}],skills:[],businessConfiguration:null}).packages[0]!
  for(const p of [...current.packages,...target.snapshot.packages])if(!same(layout(records.get(p.loadId)!),p))throw corrupt()
  if(current.packages.some(p=>records.get(p.loadId)!.status!=='active'))throw stale()
  const currentIds=new Set(current.packages.map(p=>p.loadId)),targetIds=new Set(target.snapshot.packages.map(p=>p.loadId)),sources=target.snapshot.packages.filter(p=>!currentIds.has(p.loadId))
  const sourceItems=sources.flatMap(p=>p.items.map(i=>i.carriedFrom??i.instanceId)),present=await presentTables(db,holders.map(h=>h.table)),parts=holders.filter(h=>present.has(h.table)).map(h=>`select '${h.kind}' kind,x.id,x.item_instance_id,coalesce(to_jsonb(x)->>'phase',to_jsonb(x)->>'state') phase,to_jsonb(x)->>'revision' revision,to_jsonb(x)->>'role_id' role_id,to_jsonb(x)->>'resource_id' resource_id from ${h.table} x where x.owner_id=$1 and x.item_instance_id=any($2::uuid[])`)
  const facts=parts.length?(await db.query(parts.join(' union all ')+' order by kind,item_instance_id',[actor.ownerId,sourceItems])).rows:[],instances=new Map(facts.map(f=>[f.kind+':'+f.item_instance_id,f]))
  if(facts.some(f=>f.kind==='role'&&(!f.role_id||f.phase!=='prepared')||f.kind==='knowledge'&&(!f.resource_id||f.phase!=='prepared')||['creating','applying','needs-recovery','installing'].includes(f.phase)))throw new WorkError('teloa/conflict','原资源仍在接入中，须先完成或明确处理原请求。',{reason:'package-restore-pending-instance'})
  const seed=['team-package-restore/v1',actor.ownerId,comparison.scope,comparison.currentRevisionHash,comparison.comparisonHash],restored=sources.map(p=>{
   const items=p.items.map(i=>{const original=i.carriedFrom??i.instanceId,exists=instances.has(i.kind+':'+original);if(i.carriedFrom&&!exists)throw corrupt();return {sourceItemId:i.instanceId,itemInstanceId:derivedId([...seed,'item',p.loadId,i.instanceId]),carriedFrom:!i.skipped&&(restorableInstanceKinds as readonly string[]).includes(i.kind)&&exists?original:null}})
   const bySource=new Map(items.map(i=>[i.sourceItemId,i.itemInstanceId]));return {sourceLoadId:p.loadId,loadId:derivedId([...seed,'load',p.loadId]),mappingHash:mappingHash(p.items.map(i=>({localId:i.localId,instanceId:bySource.get(i.instanceId)!}))),items}
  }),created=restored.flatMap(r=>[r.loadId,...r.items.map(i=>i.itemInstanceId)])
  if((await db.query('select id from teloa_industry_loads where id=any($1::uuid[]) union all select instance_id from teloa_industry_load_items where instance_id=any($1::uuid[]) limit 1',[created])).rowCount)throw stale()
  const body={removedLoadIds:current.packages.filter(p=>!targetIds.has(p.loadId)).map(p=>p.loadId).sort(),restored},plan=readTeamPackageRestoration({...body,stateHash:teamConfigurationHash({comparison:comparison.comparisonHash,records:[...records.values()],facts,body})},current,target.snapshot)
  return {plan,target:materializeTeamPackageRestoration(current,target.snapshot,plan),sources:sources.map(p=>records.get(p.loadId)!)}
 }
}
