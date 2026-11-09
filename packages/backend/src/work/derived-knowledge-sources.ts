import type {PoolClient} from 'pg'
import {WorkError,isResourceSpec} from '@teloa/contract'
import {assertFixedRunKnowledgeReadInTransaction,fixedRunKnowledgeReferences,fixedKnowledgeReadIncludes,isEmployeeKnowledgeSelectionRead} from '../capabilities/fixed-run-knowledge-read.ts'
import type {DerivedResourceSource,DerivedResourceTarget} from './derived-resource-sources.ts'

type Db=Pick<PoolClient,'query'>
const unavailable=()=>new WorkError('teloa/source-unavailable','派生内容引用的固定知识已不可用。')
const denied=()=>new WorkError('teloa/forbidden','当前工作未获准使用派生内容引用的知识版本。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','派生内容引用的知识记录不完整。')
export type DerivedKnowledgeState={
 items:ReadonlyMap<string,{status:string;current_version:number;scope_ids:unknown}>;
 versions:ReadonlyMap<string,string>;resources:readonly {id:string;status:string;spec:unknown}[];
 archives:ReadonlySet<string>;retirements:ReadonlySet<string>
}
/** 显式知识依据保留知识自身的身份；不能任意挑一个同名或同正文的工作资料作为授权。 */
export async function assertDerivedKnowledgeSources(db:Db,owner:string,refs:readonly DerivedResourceSource[],state:DerivedKnowledgeState,target?:DerivedResourceTarget){
 if(!refs.length)return
 const {items,versions,resources,archives,retirements}=state
 const scopes=target?.scopes??(target?[target.scope]:[])
 const run=fixedRunKnowledgeReferences(target?.fixedKnowledgeRead,owner)
 if(target?.fixedKnowledgeRead&&run===undefined&&!isEmployeeKnowledgeSelectionRead(target.fixedKnowledgeRead,owner))throw denied()
 for(const ref of refs){
  const item=items.get(ref.id)
  if(!item||item.status!=='active'||versions.get(ref.id+':'+ref.version)!==ref.sourceVersion)throw unavailable()
  if(!Array.isArray(item.scope_ids)||item.scope_ids.some((scope:unknown)=>typeof scope!=='string'))throw corrupt()
  const itemScopes=item.scope_ids
  if(ref.scopeIds.some(scope=>!itemScopes.includes(scope)))throw unavailable()
  if(!target)continue
  if([...ref.scopeIds,...itemScopes].some(scope=>!scopes.includes(scope)))throw denied()
  const retired=archives.has(ref.id)||retirements.has(ref.sourceId+':'+ref.sourceVersion)
  if(target.ids===undefined){if(item.current_version!==ref.version||retired)throw unavailable();continue}
  let allowed=false
  for(const resource of resources){
   if(!target.ids.includes(resource.id))continue
   if(resource.status!=='active')continue
   if(!isResourceSpec(resource.spec))throw corrupt()
   if(resource.spec.scopeIds.some((scope:string)=>!scopes.includes(scope)))continue
   const current=resource.spec.sourceId.toLowerCase()===ref.sourceId&&resource.spec.sourceVersion===ref.sourceVersion
   const fixed=run?.some(value=>value.id===resource.id&&value.sourceId.toLowerCase()===ref.sourceId&&value.sourceVersion===ref.sourceVersion)
   if(run!==undefined?!fixed:!current)continue
   if(run!==undefined||retired||target.fixedKnowledgeRead&&fixedKnowledgeReadIncludes(target.fixedKnowledgeRead,owner,resource.id)){
    try{await assertFixedRunKnowledgeReadInTransaction(db,target.fixedKnowledgeRead,owner,resource.id,ref.sourceId,ref.sourceVersion)}catch(error){if(error instanceof WorkError&&error.code==='teloa/not-found')continue;throw error}
   }
   allowed=true;break
  }
  if(!allowed)throw denied()
 }
}
