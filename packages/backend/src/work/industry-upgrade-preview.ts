import type {PoolClient} from 'pg'
import {WorkError,marketResourceIdentityKey,type IndustryUpgradeResourceComparison,type TeamConfigurationComposition} from '@teloa/contract'
import {marketResourceSourceKey,readMarketResourceReleases,type MarketResourceRelease,type MarketResourceSource} from '../market/resource-releases.ts'
import {readStoredSkillInstallation} from '../market/skill-installations.ts'
import {readPackageKnowledgeSources} from './knowledge-adoption-state.ts'
import {teamConfigurationHash} from './team-configuration-composition.ts'
import type {IndustryLoadContent} from './industry-load-source.ts'
import type {IndustryLoadRecord} from './industry-loads.ts'

const corrupt=()=>new WorkError('teloa/storage-corrupt','团队实际采用与固定发行不一致，无法比较升级。')
const fixed=({contentId,contentHash}:{contentId:string;contentHash:string},resourceId:string):MarketResourceSource=>({contentId,contentHash,resourceId})

export function industryUpgradePreviewDigest(load:IndustryLoadRecord,candidate:{id:string;hash:string},configuration:TeamConfigurationComposition,revisionHash:string|null){
 return teamConfigurationHash({owner:load.ownerId,loadId:load.id,contentHash:load.contentHash,mappingHash:load.mappingHash,candidate,configuration,revisionHash})
}

async function currentSources(db:PoolClient,load:IndustryLoadRecord,configuration:TeamConfigurationComposition){
 const pins=new Map<string,MarketResourceSource>()
 const pkg=configuration.packages.find(pkg=>pkg.loadId===load.id)
 if(!pkg||pkg.mappingHash!==load.mappingHash)throw corrupt()
 for(const item of pkg.items){
  if(item.definitionSource)pins.set(item.instanceId,fixed(item.definitionSource,item.definitionSource.resourceId??item.localId))
 }
 if(pkg.configurationAdoption?.source){
  const item=pkg.items.find(item=>item.localId===pkg.configurationAdoption!.resourceId)
  if(!item)throw corrupt()
  pins.set(item.instanceId,pkg.configurationAdoption.source)
 }
 if('applicationAdoptions'in configuration)for(const adoption of configuration.applicationAdoptions){
  if(adoption.loadId===load.id)pins.set(adoption.itemInstanceId,fixed(adoption.target,adoption.target.resourceId))
 }
 const skills=configuration.skills.filter(skill=>skill.loadId===load.id)
 const knowledge='knowledge'in configuration?configuration.knowledge.packages.filter(item=>item.loadId===load.id):[]
 const installations=skills.length?(await db.query('select * from teloa_skill_installations where owner_id=$1 and id=any($2::uuid[])',
  [load.ownerId,[...new Set(skills.map(skill=>skill.installationId))]])).rows:[]
 const byInstallation=new Map(installations.map(row=>[row.id,readStoredSkillInstallation(row,load.ownerId)]))
 for(const skill of skills){
  const installation=byInstallation.get(skill.installationId)
  if(!installation||installation.bundleHash!==skill.bundleHash)throw corrupt()
  const source=installation.source
  const pin=source.kind==='industry-public'
   ?{contentId:source.sourceContentId,contentHash:source.sourceContentHash,resourceId:source.sourceResourceId}
   :fixed(source,source.resourceId)
  pins.set(skill.itemInstanceId,pin)
 }
 const knowledgeSources=await readPackageKnowledgeSources(db,load.ownerId,[...new Set(knowledge.map(item=>item.resourceId))])
 const byResource=new Map(knowledgeSources.map(source=>[source.resource_id,source]))
 for(const item of knowledge){
  const source=byResource.get(item.resourceId)
  if(!source||source.scope!==load.scope)throw corrupt()
  pins.set(item.itemInstanceId,{contentId:source.content_id,contentHash:source.content_hash,resourceId:source.item_local_id})
 }
 return pins
}

function sameRelease(a:MarketResourceRelease|null,b:MarketResourceRelease|null):boolean{
 if(!a||!b)return a===b
 return a.kind===b.kind&&marketResourceIdentityKey(a.identity)===marketResourceIdentityKey(b.identity)&&a.version===b.version&&a.artifactHash===b.artifactHash
}

export async function compareIndustryUpgradeResources(db:PoolClient,load:IndustryLoadRecord,baseline:IndustryLoadContent,
 candidate:IndustryLoadContent,candidateContentId:string,configuration:TeamConfigurationComposition):Promise<IndustryUpgradeResourceComparison[]>{
 const pins=await currentSources(db,load,configuration)
 const originals=new Map(baseline.manifest.resources.map(item=>[item.id,item]))
 const targets=new Map(candidate.manifest.resources.map(item=>[item.id,item]))
 const adopted=new Map(load.items.map(item=>[item.localId,item]))
 const ids=new Set([...originals.keys(),...adopted.keys(),...targets.keys()])
 const baselineSource=(id:string)=>fixed(load,id)
 const targetSource=(id:string)=>({contentId:candidateContentId,contentHash:candidate.hash,resourceId:id})
 const releases=await readMarketResourceReleases(db,load.ownerId,[
  ...[...originals.keys()].map(baselineSource),...[...targets.keys()].map(targetSource),...pins.values(),
 ])
 const release=(source:MarketResourceSource)=>releases.get(marketResourceSourceKey(source))??null
 return [...ids].map(id=>{
  const before=originals.get(id),item=adopted.get(id),after=targets.get(id)
  const base=before?release(baselineSource(id)):null
  const next=after?release(targetSource(id)):null
  const pin=item&&pins.get(item.instanceId)
  const current=item&&item.status!=='skipped'?(pin?release(pin):base):null
  if((before?.required&&!base)||(after?.required&&!next)||(item&&item.status!=='skipped'&&!current)||
   (current&&current.kind!==item?.kind))throw corrupt()
  const localChanged=!sameRelease(current,base),packageChanged=!sameRelease(base,next)
  let change:IndustryUpgradeResourceComparison['change']
  if(!localChanged)change=packageChanged?'package-only':'unchanged'
  else if(!packageChanged)change='local-only'
  else change=sameRelease(current,next)?'converged':'conflict'
  return {id,title:(after??item??before)!.title,baseline:base?.version??null,current:current?.version??null,candidate:next?.version??null,change}
 })
}
