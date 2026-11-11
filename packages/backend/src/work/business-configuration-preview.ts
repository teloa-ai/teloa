import type {Pool,PoolClient} from 'pg'
import {WorkError,taskInput,businessDefinitionPaths,businessConfigurationFormatV2,type BusinessDefinitionDiffRow,type BusinessConfigurationCandidate,type BusinessConfigurationCandidateV2} from '@teloa/contract'
import {BusinessConfigurationStore,type BusinessConfigurationCurrent} from './business-configuration-store.ts'
import type {BusinessConfigurationActor,BusinessConfigurationDraftService} from './business-configuration-drafts.ts'
import type {BusinessDefinitionSourceReader} from './business-definition-source.ts'
import {businessConfigurationDependencyHash,issueBusinessConfigurationPreviewReceipt} from './business-configuration-preview-receipt.ts'
import {inspectBusinessConfigurationRecordImpact} from './business-configuration.ts'
import {businessDataRevision} from './business-data.ts'
import type {BusinessTemplateUpgradeImpact} from '@teloa/contract'
import {assertBusinessConfigurationUniqueRecords} from './business-record-constraints.ts'
import {businessSyncMappings,prepareBusinessSyncBaselines} from './business-sync-baseline.ts'
import type {BusinessSyncBaselinePlan} from '@teloa/contract'

export type BusinessConfigurationPreview={draftId:string;revision:number;candidateHash:string;baseVersion:number;dependencyHash:string;receipt:string;changes:{rows:BusinessDefinitionDiffRow[];truncated:boolean};issues:[];impact:BusinessTemplateUpgradeImpact;synchronization?:BusinessSyncBaselinePlan}
type Definitions=Pick<BusinessDefinitionSourceReader,'forConfigurationCandidate'>&Partial<Pick<BusinessDefinitionSourceReader,'forConfigurationCandidateVersioned'>>
export function businessConfigurationChanges(before:unknown,after:unknown):BusinessConfigurationPreview['changes']{
 const left=businessDefinitionPaths(before),right=businessDefinitionPaths(after),rows:BusinessDefinitionDiffRow[]=[]
 let truncated=false
 for(const path of [...new Set([...left.keys(),...right.keys()])].sort()){
  if(left.get(path)===right.get(path))continue
  if(rows.length===200){truncated=true;continue}
  rows.push({path,before:left.get(path)??null,after:right.get(path)??null})
 }
 return {rows,truncated}
}
export async function inspectBusinessConfigurationCandidate(db:PoolClient,ownerId:string,definitions:Definitions,candidate:BusinessConfigurationCandidate|BusinessConfigurationCandidateV2,current:BusinessConfigurationCurrent|undefined){
 if(candidate.format===businessConfigurationFormatV2){
  if(!definitions.forConfigurationCandidateVersioned)throw new WorkError('teloa/dependency-unavailable','富字段配置读取尚未接入，草案已保留。')
  await definitions.forConfigurationCandidateVersioned(db,ownerId,candidate)
 }else await definitions.forConfigurationCandidate(db,ownerId,candidate)
 await assertBusinessConfigurationUniqueRecords(db,ownerId,candidate)
 const before=current?{...current.manifest,definitions:current.leaves.map(leaf=>({kind:leaf.kind,definition:JSON.parse(leaf.body)}))}:undefined
 const impact=await inspectBusinessConfigurationRecordImpact(db,ownerId,candidate,current)
 const sync=await prepareBusinessSyncBaselines(db,ownerId,candidate.scope,businessSyncMappings(before?.definitions??[]),businessSyncMappings(candidate.definitions))
 const synchronization=sync.preview.changes.length?sync.preview:undefined
 const dependencyHash=businessConfigurationDependencyHash(current,await businessDataRevision(db,ownerId,candidate.scope),synchronization?.hash)
 return {dependencyHash,changes:businessConfigurationChanges(before,candidate),impact,...synchronization?{synchronization}:{}}
}
/** 同一只读快照读取草案、固定基线和差异；不执行组件、来源或任务。 */
export class BusinessConfigurationPreviewService{
 private readonly pool:Pool
 private readonly drafts:Pick<BusinessConfigurationDraftService,'draftInTransaction'>
 private readonly definitions:Definitions
 constructor(pool:Pool,drafts:Pick<BusinessConfigurationDraftService,'draftInTransaction'>,definitions:Definitions,_identity:{now:()=>string}){
  this.pool=pool;this.drafts=drafts;this.definitions=definitions
 }
 async preview(actor:BusinessConfigurationActor,input:unknown):Promise<BusinessConfigurationPreview>{
  const db=await this.pool.connect()
  try{await db.query('begin isolation level repeatable read read only');const result=await this.previewInTransaction(db,actor,input);await db.query('commit');return result}catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }
 /** 同一方案事务内检查完整候选和现存记录，签名仍绑定真实草案。 */
 async previewInTransaction(db:PoolClient,actor:BusinessConfigurationActor,input:unknown):Promise<BusinessConfigurationPreview>{
  const row=taskInput(input,['draftId','expectedRevision'])
  if(typeof row.draftId!=='string'||!Number.isSafeInteger(row.expectedRevision)||Number(row.expectedRevision)<1)throw new WorkError('teloa/invalid-input','业务配置预览请求格式不正确。')
   const draft=await this.drafts.draftInTransaction(db,actor,row.draftId)
   if(draft.status!=='draft'||draft.revision!==row.expectedRevision)throw new WorkError('teloa/version-conflict','业务配置草案已变化，请重新读取。')
   const current=await new BusinessConfigurationStore(this.pool).currentInTransaction(db,actor.ownerId,draft.scope)
   if(draft.baseVersion!==(current?.version??0))throw new WorkError('teloa/version-conflict','业务配置基线已变化，请重新生成草案。')
   const checked=await inspectBusinessConfigurationCandidate(db,actor.ownerId,this.definitions,draft.candidate,current)
   const result:BusinessConfigurationPreview={draftId:draft.id,revision:draft.revision,candidateHash:draft.hash,baseVersion:draft.baseVersion,...checked,
    receipt:issueBusinessConfigurationPreviewReceipt({ownerId:actor.ownerId,scope:draft.scope,draftId:draft.id,revision:draft.revision,candidateHash:draft.hash,baseVersion:draft.baseVersion,dependencyHash:checked.dependencyHash}),issues:[]}
   return result
 }
}
