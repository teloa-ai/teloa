import type {PoolClient} from 'pg'
import {
 WorkError,industryConfigurationUpgradeCanApply,industryUpdateCanonical,marketResourceIdentityKey,
 readBusinessConfigurationCandidateV2,readIndustryConfigurationUpgradePreview,readTeamPackageConfigurationAdoption,
 type BusinessConfigurationCandidateV2,type IndustryConfigurationReviewRequest,type IndustryConfigurationUpgradePreview,
 type IndustryUpdateChoices,type TeamPackageConfigurationSource,type IndustryAutomaticUpdateKind,
} from '@teloa/contract'
import {readMarketBusinessConfigurationResource,validateManifest,type MarketContent,type MarketContentStore} from '../market/content-store.ts'
import type {BusinessConfigurationService} from './business-configuration.ts'
import type {BusinessDefinitionSourceReader} from './business-definition-source.ts'
import {inspectBusinessConfigurationCandidate} from './business-configuration-preview.ts'
import {businessConfigurationHash, type BusinessConfigurationStore} from './business-configuration-store.ts'
import {mergeBusinessDashboardResourceUpgrade,type BusinessDashboardUpgradeConflict} from './business-dashboard-resource-upgrade.ts'
import {businessSetupRequestId} from './business-setup-plans.ts'
import {lockBusinessRuntime} from './business-runtime.ts'
import {lockBusinessSnapshotWrites} from './business-warehouse.ts'
import {businessDataRevision} from './business-data.ts'
import {assertAutomaticBusinessConfigurationChange,automaticUpgradeReview} from './industry-automatic-update-checks.ts'
import type {IndustryLoadRecord,IndustryLoadSourceSnapshot} from './industry-loads.ts'
import type {TeamConfigurationChangeSet} from './team-configuration-revisions.ts'

type Candidate=BusinessConfigurationCandidateV2
type Ports={
 market:Pick<MarketContentStore,'getInTransaction'>
 store:Pick<BusinessConfigurationStore,'currentInTransaction'|'versionInTransaction'>
 definitions:Pick<BusinessDefinitionSourceReader,'forConfigurationCandidate'|'forConfigurationCandidateVersioned'>
 configuration:Pick<BusinessConfigurationService,'applyCandidateInTransaction'>
}
type UpgradeInput={
 load:IndustryLoadRecord;candidate:{id:string;hash:string};items:IndustryLoadSourceSnapshot['resources']
 choices:IndustryUpdateChoices;review?:IndustryConfigurationReviewRequest;automatic?:readonly IndustryAutomaticUpdateKind[]
}
export type PreparedIndustryConfigurationUpgrade={
 scope:string;version:number;hash:string;recordAdoption:boolean;source?:TeamPackageConfigurationSource
 change?:{candidate:Candidate;dependencyHash:string}
}
const unavailable=()=>new WorkError('teloa/source-unavailable','已采用的业务配置与固定发布来源不一致。')
const unsupported=()=>new WorkError('teloa/conflict','请先在当前业务采用可核对的 v5 团队配置，再执行整包升级。')
const same=(left:unknown,right:unknown)=>industryUpdateCanonical(left)===industryUpdateCanonical(right)
const definitionKey=(row:Candidate['definitions'][number])=>'definition:'+row.kind+':'+row.definition.id
const previewText=(value:unknown)=>value===null?null:JSON.stringify(value).slice(0,2000)
const emptyBoard=(current:Candidate):Candidate=>{const {homePageId:_,...base}=current;return {...base,definitions:[],pages:[]}}

function boardForScope(board:Candidate,current:Candidate):Candidate{
 if(board.scope!==current.scope&&board.scope!=='template')throw unavailable()
 const definitions=board.definitions.map(row=>({...row,definition:{...row.definition,domain:current.scope,
  ...(row.kind==='object-type'?{sourceId:current.sources[0]!.sourceId}:{}),
 }}))
 return readBusinessConfigurationCandidateV2({...board,scope:current.scope,sources:current.sources,definitions})
}

/** 包布局、配置采用及升级回执共用调用方的写事务。预览阶段只读取固定工件、配置和记录。 */
export class IndustryConfigurationUpgradeService{
 readonly ports:Ports
 constructor(ports:Ports){this.ports=ports}
 async prepareInTransaction(db:PoolClient,owner:string,input:UpgradeInput):Promise<PreparedIndustryConfigurationUpgrade>{
  const {load,review}=input,scope=load.scope
  await lockBusinessRuntime(db,owner,scope,'exclusive')
  await lockBusinessSnapshotWrites(db,owner,scope)
  const current=await this.ports.store.currentInTransaction(db,owner,scope)
  if(!current||current.manifest.format!=='teloa.business-configuration/v2')throw unsupported()
  const local=readBusinessConfigurationCandidateV2({...current.manifest,definitions:current.leaves.map(leaf=>({kind:leaf.kind,definition:JSON.parse(leaf.body)}))})
  const pinned=(await db.query("select configuration_adoption from teloa_industry_loads where owner_id=$1 and id=$2 and scope=$3 and status='active'",[owner,load.id,scope])).rows[0]
  if(!pinned)throw new WorkError('teloa/version-conflict','当前业务包已变化，请重新核对升级。')
  const adoption=pinned.configuration_adoption==null?undefined:readTeamPackageConfigurationAdoption(pinned.configuration_adoption)
  const adoptedItem=adoption?load.items.find(item=>item.localId===adoption.resourceId&&item.kind==='business-configuration'&&item.status==='active'):undefined
  if(adoption&&!adoptedItem||!adoption&&load.items.some(item=>item.kind==='business-configuration'&&item.status!=='skipped'))throw unsupported()
  if(adoption){
   const fixed=adoption.version===current.version?current:await this.ports.store.versionInTransaction(db,owner,scope,adoption.version)
   if(!fixed||fixed.hash!==adoption.hash||adoption.version>current.version)throw unavailable()
  }

  const cache=new Map<string,MarketContent>()
  const content=async(id:string,hash:string)=>{
   let fixed=cache.get(id)
   if(!fixed){fixed=await this.ports.market.getInTransaction(db,{ownerId:owner,kind:'human'},{contentId:id});cache.set(id,fixed)}
   if(fixed.kind!=='industry-template'||fixed.ownerId!==owner||fixed.id!==id||fixed.hash!==hash)throw unavailable()
   return fixed
  }
  const original=await content(load.contentId,load.contentHash),candidate=await content(input.candidate.id,input.candidate.hash)
  for(const fixed of [original,candidate]){
   const manifest=validateManifest(fixed.metadata)
   if(manifest.format!=='teloa.business-package/v5'||manifest.purpose!=='team'||manifest.scope!==scope)throw unsupported()
  }
  const board=async(source:TeamPackageConfigurationSource)=>{
   const fixed=await content(source.contentId,source.contentHash),declaration=validateManifest(fixed.metadata).resources.find(item=>item.id===source.resourceId)
   if(declaration?.kind!=='business-configuration'||!declaration.identity)throw unavailable()
   const reference=fixed.references.find(row=>row.resourceId===source.resourceId),resolved=reference?await content(reference.sourceContentId,reference.sourceHash):fixed
   const value=readMarketBusinessConfigurationResource(resolved,reference?.sourceResourceId??source.resourceId)
   return {identity:marketResourceIdentityKey(declaration.identity),configuration:boardForScope(value.configuration,local)}
  }
  const selected=input.items.filter(item=>item.kind==='business-configuration'&&item.available)
  if(selected.length>1)throw new WorkError('teloa/conflict','一个团队配置只能采用一份完整的包内页面配置。请先核对候选资源。')
  const next=selected[0],oldSource=adoption?adoption.source??{contentId:load.contentId,contentHash:load.contentHash,resourceId:adoption.resourceId}:undefined
  const nextSource=next?{contentId:candidate.id,contentHash:candidate.hash,resourceId:next.localId}:undefined
  const baseline=oldSource?await board(oldSource):undefined,incoming=nextSource?await board(nextSource):undefined
  const adoptNext=next&&Object.hasOwn(input.choices.resources,next.localId)&&input.choices.resources[next.localId]!=='keep'
  const mode=adoptNext||!next&&baseline?'merge':'keep'
  if(mode==='keep'&&next&&(!baseline||baseline.identity!==incoming?.identity))throw unsupported()

  const basis=businessConfigurationHash({loadId:load.id,mappingHash:load.mappingHash,candidate:input.candidate,oldSource,adoption,nextSource,mode,
   currentVersion:current.version,currentHash:current.hash,choices:input.choices})
  const selectedChoices=review?.basis===basis?review.choices:{}
  let conflicts:BusinessDashboardUpgradeConflict[]=[],merged:Candidate|null=local,changed:string[]=[]
  const blockers:IndustryConfigurationUpgradePreview['blockers']=[]
  if(mode==='merge'){
   const options={baseline:baseline?.configuration??emptyBoard(local),current:local,candidate:incoming?.configuration??emptyBoard(local)}
   try{
    const initial=mergeBusinessDashboardResourceUpgrade(options)
    conflicts=initial.conflicts
    if(Object.keys(selectedChoices).some(key=>!conflicts.some(item=>item.key===key)))throw new WorkError('teloa/invalid-input','业务配置冲突选择已变化，请重新核对。',{reason:'configuration-upgrade-choice'})
    const result=Object.keys(selectedChoices).length?mergeBusinessDashboardResourceUpgrade({...options,choices:selectedChoices}):initial
    merged=result.configuration;changed=result.changed
   }catch(error){
    if(!(error instanceof WorkError)||error.code!=='teloa/invalid-input'||error.details?.reason==='configuration-upgrade-choice')throw error
    blockers.push('dependency');merged=null
   }
  }else if(Object.keys(selectedChoices).length)throw new WorkError('teloa/invalid-input','保留当前配置时无需选择合并冲突。')

  if(merged&&changed.length){
   const affected=new Set(changed),others=(await db.query(`select l.id,l.content_id,l.content_hash,l.configuration_adoption
    from teloa_industry_loads l where l.owner_id=$1 and l.scope=$2 and l.status='active' and l.id<>$3
    and exists(select 1 from teloa_industry_load_items i where i.load_id=l.id and i.kind='business-configuration' and i.status<>'skipped') order by l.id`,[owner,scope,load.id])).rows
   for(const other of others){
    if(other.configuration_adoption==null){blockers.push('shared-configuration');break}
    const reference=readTeamPackageConfigurationAdoption(other.configuration_adoption)
    const shared=(await board(reference.source??{contentId:other.content_id,contentHash:other.content_hash,resourceId:reference.resourceId})).configuration
    if(shared.definitions.some(row=>affected.has(definitionKey(row)))||shared.pages.some(page=>affected.has('page:'+page.id))||
      shared.homePageId===local.homePageId&&affected.has('metadata:homePageId')){blockers.push('shared-configuration');break}
   }
   if(!blockers.includes('shared-configuration')&&changed.some(key=>key.startsWith('definition:'))){
    const definitions=JSON.stringify(current.manifest.definitions)
    const independentlyAdopted=await db.query(`select 1 from teloa_business_dashboard_preparations p
     join teloa_business_configuration_drafts d on d.owner_id=p.owner_id and d.id=p.draft_id and d.status='applied'
     join teloa_business_configuration_versions v on v.owner_id=d.owner_id and v.scope_id=d.scope_id and v.version=d.base_version+1
     cross join lateral jsonb_array_elements(p.source->'definitions') selected(pin)
     where p.owner_id=$1 and d.scope_id=$2 and v.version<=$3 and p.source->>'kind'='market-definitions'
      and ('definition:'||(pin->>'kind')||':'||(pin->>'localId'))=any($4::text[])
      and v.manifest->'definitions' @> jsonb_build_array(jsonb_build_object('kind',pin->>'kind','localId',pin->>'localId','definitionHash',pin->>'definitionHash'))
      and $5::jsonb @> jsonb_build_array(jsonb_build_object('kind',pin->>'kind','localId',pin->>'localId','definitionHash',pin->>'definitionHash')) limit 1`,[owner,scope,current.version,changed,definitions])
    if(independentlyAdopted.rowCount)blockers.push('shared-configuration')
   }
  }
  let checked:Awaited<ReturnType<typeof inspectBusinessConfigurationCandidate>>|undefined
  if(merged){
   try{
    checked=same(local,merged)?{
     dependencyHash:current.hash,changes:{rows:[],truncated:false},impact:{blocked:false,affectedRecords:0,fields:[],newSourceRequirements:[]},
    }:await inspectBusinessConfigurationCandidate(db,owner,this.ports.definitions,merged,current)
   }catch(error){
    if(!(error instanceof WorkError)||!['teloa/invalid-input','teloa/conflict','teloa/source-unavailable','teloa/dependency-unavailable'].includes(error.code))throw error
    blockers.push(error.code==='teloa/conflict'?'record-constraints':'dependency')
   }
  }
  const summary={loadId:load.id,candidateContentId:candidate.id,basis,currentVersion:current.version,mode,
   conflicts:conflicts.map(item=>({key:item.key,before:previewText(item.baseline),local:previewText(item.current),incoming:previewText(item.incoming)})),
   choices:selectedChoices,blockers,changes:checked?.changes??null,impact:checked?.impact??null,...checked?.synchronization?{synchronization:checked.synchronization}:{}}
  const digest=businessConfigurationHash({summary,configuration:merged,dependencyHash:checked?.dependencyHash,dataRevision:await businessDataRevision(db,owner,scope)})
  const preview=readIndustryConfigurationUpgradePreview({...summary,digest})
  if(input.automatic){
   if(conflicts.length||blockers.includes('shared-configuration'))throw automaticUpgradeReview('conflict','包内配置与当前本地配置存在冲突。')
   if(!merged||!industryConfigurationUpgradeCanApply(preview))throw automaticUpgradeReview('structure','业务数据或定义依赖不允许自动采用此配置。')
   if(mode==='merge'){
    if(!baseline||!incoming)throw automaticUpgradeReview('structure','自动采用需要已采用的固定配置和同一候选资源。')
    assertAutomaticBusinessConfigurationChange(baseline.configuration,incoming.configuration,input.automatic)
    assertAutomaticBusinessConfigurationChange(local,merged,input.automatic)
   }
  }else if(review?.basis!==basis||review.digest!==digest||!industryConfigurationUpgradeCanApply(preview)){
   throw new WorkError(review?.digest||review&&review.basis!==basis?'teloa/version-conflict':'teloa/conflict','请核对整包升级对当前业务配置的影响。',{reason:'industry-configuration-review',configuration:preview})
  }
  return {scope,version:current.version,hash:current.hash,recordAdoption:!!next,
   ...mode==='keep'&&oldSource&&!same(oldSource,nextSource)?{source:oldSource}:{},
   ...merged&&checked&&!same(local,merged)?{change:{candidate:merged,dependencyHash:checked.dependencyHash}}:{},
  }
 }
 async applyInTransaction(db:PoolClient,owner:string,requestId:string,prepared:PreparedIndustryConfigurationUpgrade,outer:TeamConfigurationChangeSet){
  const {change,...fixed}=prepared
  if(!change)return fixed
  const applied=await this.ports.configuration.applyCandidateInTransaction(db,{ownerId:owner,scopeIds:[fixed.scope]},{
   requestId:businessSetupRequestId(requestId,'package-configuration-apply'),draftId:businessSetupRequestId(requestId,'package-configuration-draft'),
   baseVersion:fixed.version,...change,
  },outer)
  return {...fixed,version:applied.version,hash:applied.configurationHash}
 }
}
