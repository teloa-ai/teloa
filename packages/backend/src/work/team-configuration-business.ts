import type {PoolClient} from 'pg'
import {WorkError,businessConfigurationFormatV2,readBusinessConfigurationCandidateVersioned,type TeamConfigurationComparison,type TeamConfigurationRestoreBusiness,type TeamConfigurationRestoreBlocker} from '@teloa/contract'
import {BusinessConfigurationStore,type BusinessConfigurationCurrent} from './business-configuration-store.ts'
import type {BusinessDefinitionSourceReader} from './business-definition-source.ts'
import {inspectBusinessConfigurationRecordImpact} from './business-configuration.ts'
import {businessConfigurationChanges} from './business-configuration-preview.ts'
import {assertBusinessConfigurationUniqueRecords} from './business-record-constraints.ts'
import {businessDataRevision} from './business-data.ts'
import {lockBusinessRuntime} from './business-runtime.ts'
import {lockBusinessSnapshotWrites} from './business-warehouse.ts'
import {assertTeamConfigurationChangeScopes,type TeamConfigurationActor,type TeamConfigurationChangeSet} from './team-configuration-revisions.ts'
import {teamConfigurationHash} from './team-configuration-composition.ts'
import {businessSyncMappings,prepareBusinessSyncBaselines,applyBusinessSyncBaselines,type PreparedBusinessSyncBaselines} from './business-sync-baseline.ts'
import {assertStandaloneBusinessActionDependencies,readStandaloneBusinessActions} from './standalone-business-actions.ts'

type Prepared={preview?:TeamConfigurationRestoreBusiness;blockers:TeamConfigurationRestoreBlocker[]}
type Fixed={db:PoolClient;owner:string;current:BusinessConfigurationCurrent;target:BusinessConfigurationCurrent;synchronization:PreparedBusinessSyncBaselines}
type Definitions=Pick<BusinessDefinitionSourceReader,'forConfigurationCandidate'|'forConfigurationCandidateVersioned'|'forScope'|'forScopeVersioned'>
const corrupt=()=>new WorkError('teloa/storage-corrupt','团队历史引用的业务配置不完整。')
const candidate=(value:BusinessConfigurationCurrent)=>readBusinessConfigurationCandidateVersioned({...value.manifest,definitions:value.leaves.map(leaf=>({kind:leaf.kind,definition:JSON.parse(leaf.body)}))})
const same=(a:unknown,b:unknown)=>teamConfigurationHash(a)===teamConfigurationHash(b)

/** 只接受协调器在同一事务中准备的固定版本；复用旧叶子，追加配置修订，不回拨数据与运行状态。 */
export class TeamBusinessConfigurationRestore{
 private readonly prepared=new WeakMap<Prepared,Fixed>()
 readonly store:BusinessConfigurationStore;readonly definitions:Definitions;readonly identity:{now:()=>string}
 constructor(store:BusinessConfigurationStore,definitions:Definitions,identity:{now:()=>string}){this.store=store;this.definitions=definitions;this.identity=identity}
 async prepareInTransaction(db:PoolClient,actor:TeamConfigurationActor,comparison:TeamConfigurationComparison,lock:boolean,selected?:{source:typeof comparison.target.snapshot.businessConfiguration}):Promise<Prepared>{
  const difference=comparison.differences.find(d=>d.layer==='business-configuration'),blockers:TeamConfigurationRestoreBlocker[]=[]
  if(!difference)throw corrupt()
  const block=(code:TeamConfigurationRestoreBlocker['code'])=>{if(!blockers.some(b=>b.code===code))blockers.push({layer:'business-configuration',key:difference.key,code})}
  const currentRef=comparison.current.businessConfiguration,targetRef=selected?selected.source:comparison.target.snapshot.businessConfiguration
  // 未受管配置不能通过清掉 marker 回落到包定义，也不能把恢复暗中变成接管。
  if(!currentRef||!targetRef){block('business-unavailable');return {blockers}}
  if(lock){
   // 协调器已持有配置锁；运行和数据写锁必须先于员工行锁。
   await lockBusinessRuntime(db,actor.ownerId,comparison.scope,'exclusive')
   await lockBusinessSnapshotWrites(db,actor.ownerId,comparison.scope)
  }
  const current=await this.store.currentInTransaction(db,actor.ownerId,comparison.scope),target=await this.store.versionInTransaction(db,actor.ownerId,comparison.scope,targetRef.version)
  if(!current||!target){block('business-unavailable');return {blockers}}
  if(current.version!==currentRef.version||current.hash!==currentRef.hash||target.hash!==targetRef.hash)throw corrupt()
  const before=candidate(current),after=candidate(target)
  if(!same(current.manifest.sources,target.manifest.sources))block('business-source-change')
  const synchronization=await prepareBusinessSyncBaselines(db,actor.ownerId,comparison.scope,businessSyncMappings(before.definitions),businessSyncMappings(after.definitions),lock)
  try{
   const bundles=after.format===businessConfigurationFormatV2?await this.definitions.forConfigurationCandidateVersioned(db,actor.ownerId,after):await this.definitions.forConfigurationCandidate(db,actor.ownerId,after)
   if(selected){
    const actions=await readStandaloneBusinessActions(db,actor.ownerId,comparison.scope,undefined,comparison.target.snapshot.packages.map(pack=>pack.loadId))
    assertStandaloneBusinessActionDependencies(actions,bundles)
   }
  }catch(error){
   if(!(error instanceof WorkError)||!['teloa/invalid-input','teloa/source-unavailable','teloa/dependency-unavailable',...(selected?['teloa/conflict']:[])].includes(error.code))throw error
   block('business-dependency-unavailable')
  }
  let impact:TeamConfigurationRestoreBusiness['impact']
  try{impact=await inspectBusinessConfigurationRecordImpact(db,actor.ownerId,after,current)}
  catch(error){if(!(error instanceof WorkError)||error.code!=='teloa/conflict')throw error;block('business-data-incompatible');return {blockers}}
  if(impact.blocked)block('business-data-incompatible')
  if(impact.fields.some(field=>field.reason==='changed-source'))block('business-source-change')
  try{await assertBusinessConfigurationUniqueRecords(db,actor.ownerId,after)}
  catch(error){if(!(error instanceof WorkError)||error.code!=='teloa/conflict')throw error;block('business-data-incompatible')}
  const result:Prepared={preview:{currentVersion:current.version,targetVersion:target.version,dataRevision:await businessDataRevision(db,actor.ownerId,comparison.scope),changes:businessConfigurationChanges(before,after),impact,synchronization:synchronization.preview},blockers}
  if(lock&&!blockers.length)this.prepared.set(result,{db,owner:actor.ownerId,current,target,synchronization})
  return result
 }
 async applyInTransaction(db:PoolClient,actor:TeamConfigurationActor,prepared:Prepared,outer:TeamConfigurationChangeSet):Promise<void>{
  const fixed=this.prepared.get(prepared)
  if(!fixed||fixed.db!==db||fixed.owner!==actor.ownerId)throw new WorkError('teloa/forbidden','业务配置恢复需要同一事务中的完整核对。')
  this.prepared.delete(prepared)
  const {current,target}=fixed,scope=target.scope
  await assertTeamConfigurationChangeScopes(db,actor.ownerId,[scope],outer)
  const now=this.identity.now(),version=current.version+1
  if(version>2147483647)throw new WorkError('teloa/conflict','业务配置版本已达上限。')
  const prior=new Map(current.leaves.map(leaf=>[leaf.kind+'\0'+leaf.localId,leaf])),next=new Set(target.leaves.map(leaf=>leaf.kind+'\0'+leaf.localId))
  for(const leaf of target.leaves){
   if(prior.get(leaf.kind+'\0'+leaf.localId)?.version===leaf.version)continue
   await db.query('insert into teloa_business_local_definition_heads(owner_id,scope_id,kind,local_id,version,revision,updated_at) values($1,$2,$3,$4,$5,1,$6) on conflict(owner_id,scope_id,kind,local_id) do update set version=excluded.version,revision=teloa_business_local_definition_heads.revision+1,updated_at=excluded.updated_at',[actor.ownerId,scope,leaf.kind,leaf.localId,leaf.version,now])
  }
  for(const leaf of current.leaves)if(!next.has(leaf.kind+'\0'+leaf.localId))await db.query('update teloa_business_local_definition_heads set version=null,revision=revision+1,updated_at=$5 where owner_id=$1 and scope_id=$2 and kind=$3 and local_id=$4',[actor.ownerId,scope,leaf.kind,leaf.localId,now])
  await db.query('insert into teloa_business_configuration_versions(owner_id,scope_id,version,manifest,hash,created_at) values($1,$2,$3,$4,$5,$6)',[actor.ownerId,scope,version,JSON.stringify(target.manifest),target.hash,now])
  await db.query('update teloa_business_configuration_heads set version=$3,updated_at=$4 where owner_id=$1 and scope_id=$2',[actor.ownerId,scope,version,now])
  await applyBusinessSyncBaselines(db,actor.ownerId,scope,fixed.synchronization,now)
  await db.query('update teloa_business_scopes set title=$3 where owner_id=$1 and scope=$2',[actor.ownerId,scope,target.manifest.title])
  // 采用后的真实读取必须仍能解析全部对象、视图、组件和页面；不试运行来源或组件。
  if(target.manifest.format===businessConfigurationFormatV2)await this.definitions.forScopeVersioned(db,actor.ownerId,scope)
  else await this.definitions.forScope(db,actor.ownerId,scope)
 }
}
