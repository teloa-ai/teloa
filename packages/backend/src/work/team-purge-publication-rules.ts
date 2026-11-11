import type {Pool,PoolClient} from 'pg'
import {WorkError,readArtifactPublicationRule,readArtifactPublicationRuleSave,readArtifactPublicationJob,readArtifactPublicationJobRetry,type ArtifactPublicationRule} from '@teloa/contract'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import {readTeamPurgePreparationContext,assertTeamPurgePreparationArchive} from './team-purge-preparation-context.ts'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeDatabaseRow,type TeamPurgeManifestBody} from './team-purge-manifests.ts'

export const teamPurgePublicationRuleAdapters=[
 ['teloa_artifact_publication_rule_commands',['owner_id','request_id']],
 ['teloa_artifact_publication_rules',['owner_id','rule_id']],
 ['teloa_artifact_publication_rule_versions',['owner_id','rule_id','version']],
] as const
type Fact=Omit<TeamPurgeDatabaseRow,'action'|'referenceHash'>&{ruleId:string}
export const publicationRulePurgeReferenceHash=(ownerId:string,scope:string,ruleId:string,action:'purge'|'retain',rows:readonly Omit<TeamPurgeDatabaseRow,'action'|'referenceHash'>[])=>hash({schema:'teloa.publication-rule-purge-references/v1',ownerId,scope,ruleId,action,rows})
export type TeamPurgePublicationRules=Readonly<{
 area:'publication-rules';evidenceHash:string;blockedBy:TeamPurgeManifestBody['database']['blockedBy'];rows:readonly TeamPurgeDatabaseRow[]
 /** 必须由成果步骤按同一原清单先删除；本步骤不能把外部成果的待办并入删除集合。 */
 dependencies:readonly Readonly<{table:'teloa_artifact_publication_jobs';key:TeamPurgeDatabaseRow['key'];rowHash:string;artifactId:string;ruleId:string}>[]
}>
const corrupt=()=>new WorkError('teloa/storage-corrupt','发布规则的身份、版本或命令历史不完整。')
function freeze<T>(value:T):T{if(value&&typeof value==='object'){for(const child of Object.values(value))freeze(child);Object.freeze(value)}return value}
export function assertPublicationRulePurgeLease(lease:WorkAccessLease){
 if(!lease||typeof lease.assertCurrent!=='function')throw new WorkError('teloa/forbidden','发布规则清除需要当前本人许可。')
 const value:unknown=lease.assertCurrent();if(value!==undefined){void Promise.resolve(value).catch(()=>{});throw new WorkError('teloa/forbidden','发布规则清除许可必须同步核验。')}
}
export async function publicationRulePurgeCandidates(db:PoolClient,owner:string,scope:string):Promise<string[]>{
 return (await db.query(`select distinct rule_id from teloa_artifact_publication_rule_versions
  where owner_id=$1 and (snapshot->'source'->>'scope'=$2 or snapshot->'target'->>'scope'=$2) order by rule_id limit 10001`,[owner,scope])).rows.map(r=>r.rule_id)
}

/** 读取整个规则历史，而非仅按当前来源判断归属；一次查询一张表，不逐规则发起查询。 */
export async function readPublicationRulePurgeRows(db:PoolClient,owner:string,scope:string,ids:readonly string[],check:()=>void,locking=false){
 const facts:Fact[]=[],heads=new Map<string,number>(),versions=new Map<string,ArtifactPublicationRule[]>(),saves=new Set<string>()
 for(const [table,keys]of [teamPurgePublicationRuleAdapters[1],teamPurgePublicationRuleAdapters[2],teamPurgePublicationRuleAdapters[0]]){
  const commands=table==='teloa_artifact_publication_rule_commands'
  const result=(await db.query(`select jsonb_build_object(${keys.map(key=>`'${key}',t.${key}`).join(',')}) key,
   encode(sha256(convert_to(to_jsonb(t)::text,'UTF8')),'hex') row_hash,
   ${commands?"t.input,t.result":table==='teloa_artifact_publication_rules'?'t.rule_id,t.version':'t.rule_id,t.version,t.snapshot'}
   from public.${table} t where t.owner_id=$1 and ${commands?"(t.input->>'ruleId'=any($2::text[]) or (t.input->>'kind'='save' and t.result->>'id'=any($2::text[])) or t.result->>'ruleId'=any($2::text[]))":'t.rule_id=any($2::uuid[])'}
   order by ${keys.map(key=>'t.'+key).join(',')} limit 10001 ${locking?'for update of t':''}`,[owner,ids])).rows
  check();if(facts.length+result.length>10000)return {rows:[],purgeIds:[],blockedBy:['limit'] as TeamPurgePublicationRules['blockedBy']}
  for(const row of result){
   let ruleId=row.rule_id as string
   try{
    if(table==='teloa_artifact_publication_rules')heads.set(ruleId,row.version)
    else if(table==='teloa_artifact_publication_rule_versions'){
     const rule=readArtifactPublicationRule(row.snapshot)
     if(rule.ownerId!==owner||rule.id!==ruleId||rule.version!==row.version)throw corrupt()
     const history=versions.get(ruleId)??[];history.push(rule);versions.set(ruleId,history)
    }else if(row.input?.kind==='save'){
     const {kind:_,...input}=row.input,request=readArtifactPublicationRuleSave(input),rule=readArtifactPublicationRule(row.result)
     ruleId=rule.id
     const version=versions.get(ruleId)?.find(v=>v.version===rule.version)
     if(request.requestId!==row.key.request_id||request.ruleId!==ruleId||request.expectedVersion+1!==rule.version||!version||hash(version)!==hash(rule)
      ||hash(request.definition)!==hash({name:rule.name,enabled:rule.enabled,source:rule.source,target:rule.target}))throw corrupt()
     const key=ruleId+':'+rule.version;if(saves.has(key))throw corrupt();saves.add(key)
    }else if(row.input?.kind==='retry'){
     const {kind:_,...input}=row.input,request=readArtifactPublicationJobRetry(input),job=readArtifactPublicationJob(row.result)
     ruleId=job.ruleId
     if(request.requestId!==row.key.request_id||request.jobId!==job.id||request.expectedAttempts!==job.attempts||job.state!=='pending'||!versions.get(ruleId)?.some(v=>v.version===job.ruleVersion))throw corrupt()
    }else throw corrupt()
   }catch{throw corrupt()}
   if(!ids.includes(ruleId))throw corrupt()
   facts.push({table,key:row.key,rowHash:row.row_hash,ruleId})
  }
 }
 const rows:TeamPurgeDatabaseRow[]=[],purgeIds:string[]=[],blockedBy=new Set<TeamPurgePublicationRules['blockedBy'][number]>()
 for(const id of ids){
  const history=versions.get(id)??[],head=heads.get(id)
  if(!head||history.length!==head||history.some((v,i)=>v.version!==i+1||!saves.has(id+':'+v.version)))throw corrupt()
  const exclusive=history.every(v=>v.source.scope===scope),current=history.at(-1)!,action=exclusive?'purge':'retain'
  if(exclusive)purgeIds.push(id)
  else if(current.enabled&&(current.source.scope===scope||current.target.scope===scope))blockedBy.add('active-writer')
  const group=facts.filter(row=>row.ruleId===id).map(({ruleId:_,...row})=>row)
  const referenceHash=publicationRulePurgeReferenceHash(owner,scope,id,action,group)
  for(const row of group)rows.push({...row,action,referenceHash})
 }
 return {rows,purgeIds,blockedBy:[...blockedBy]}
}

/** 只准备规则部分；归档、成果和全局引用清单仍由协调器合并和核验。 */
export async function prepareTeamPurgePublicationRules(pool:Pool,actor:TeamConfigurationActor,value:unknown,lease:WorkAccessLease,signal:AbortSignal):Promise<TeamPurgePublicationRules>{
 const context=readTeamPurgePreparationContext(actor,value),check=()=>{signal.throwIfAborted();assertPublicationRulePurgeLease(lease);signal.throwIfAborted()}
 check();const db=await pool.connect()
 try{
  await db.query('begin isolation level repeatable read read only');await assertTeamPurgePreparationArchive(db,context);check()
  const ids=await publicationRulePurgeCandidates(db,context.ownerId,context.scope);check()
  const result=ids.length>10000?{rows:[],purgeIds:[],blockedBy:['limit'] as TeamPurgePublicationRules['blockedBy']}:await readPublicationRulePurgeRows(db,context.ownerId,context.scope,ids,check)
  const jobs=(await db.query(`select jsonb_build_object('owner_id',j.owner_id,'id',j.id) key,j.rule_id,j.artifact_id,j.state,
   encode(sha256(convert_to(to_jsonb(j)::text,'UTF8')),'hex') row_hash,
   exists(select 1 from teloa_artifact_versions v where v.owner_id=j.owner_id and v.artifact_id=j.artifact_id and v.source->>'scope' is distinct from $3) external_source
   from teloa_artifact_publication_jobs j where j.owner_id=$1 and j.rule_id=any($2::uuid[]) order by j.id limit 10001`,[context.ownerId,result.purgeIds,context.scope])).rows
  check();const blockedBy=new Set(result.blockedBy)
  if(jobs.length+result.rows.length>10000)blockedBy.add('limit')
  if(jobs.some(j=>j.state==='pending'))blockedBy.add('active-writer')
  if(jobs.some(j=>j.external_source))blockedBy.add('unknown-reference')
  const dependencies=jobs.map(j=>({table:'teloa_artifact_publication_jobs' as const,key:j.key,rowHash:j.row_hash,artifactId:j.artifact_id,ruleId:j.rule_id}))
  const body={area:'publication-rules' as const,blockedBy:[...blockedBy],rows:result.rows,dependencies}
  const prepared=freeze({...body,evidenceHash:hash({context,...body})})
  check();await db.query('commit');check();return prepared
 }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
}
