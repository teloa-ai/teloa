import {isDeepStrictEqual} from 'node:util'
import type {Pool,PoolClient} from 'pg'
import {artifactInput,projectRuntimeUuid,projectRuntimeSession,readArtifactPublicationRule,readArtifactPublicationRuleSave,readArtifactPublicationJobRetry,readArtifactPublicationJobCursor,readArtifactPublicationJob,WorkError,type ArtifactPublicationRule,type ArtifactPublicationJob} from '@teloa/contract'
import {publicationRuleRow,publicationJobRow,publicationJobSelect} from './artifact-publication-rule-storage.ts'
import {ArtifactPublicationService,assertArtifactPublicationTarget} from './artifact-publications.ts'
import {ArtifactService} from './artifacts.ts'
import {artifactPublicationHash} from './artifact-publication-storage.ts'
import {assertArtifactAvailable} from './artifact-availability.ts'
import {authorizeArtifactProjectSources} from './artifact-provenance.ts'
import {prepareArtifactMessageImages,type ArtifactImageReader} from './artifact-message-images.ts'
import {assertTeamNewWork,assertTeamExistingWork,assertTeamHistoryChange} from './team-work-lifecycle.ts'

const ownerInput=(owner:string)=>{if(typeof owner!=='string'||!owner.trim()||owner!==owner.trim()||owner.length>128)throw new WorkError('teloa/forbidden','需要有效的本人身份。')}
const changed=()=>new WorkError('teloa/version-conflict','发布规则或执行记录已变化，请刷新后核对。')
const currentRuleSql='select v.snapshot from teloa_artifact_publication_rules h join teloa_artifact_publication_rule_versions v using(owner_id,rule_id,version)'

/** 规则由可信本人入口维护；执行仅消费保存时登记的固定版本，不从提示词推导授权。 */
export class ArtifactPublicationRuleService{
 readonly pool:Pool;readonly identity:{id:()=>string;now:()=>string};readonly readImage:ArtifactImageReader|undefined;readonly imageTimeoutMs:number
 constructor(pool:Pool,identity:{id:()=>string;now:()=>string},readImage?:ArtifactImageReader,imageTimeoutMs=30000){this.pool=pool;this.identity=identity;this.readImage=readImage;this.imageTimeoutMs=imageTimeoutMs}
 private async command(owner:string,requestId:string,input:unknown,write:(db:PoolClient)=>Promise<unknown>){
  ownerInput(owner);const db=await this.pool.connect()
  try{
   await db.query('begin');await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['publication-rules',owner])])
   const previous=(await db.query('select input,result from teloa_artifact_publication_rule_commands where owner_id=$1 and request_id=$2',[owner,requestId])).rows[0]
   if(previous){if(!isDeepStrictEqual(previous.input,input))throw new WorkError('teloa/conflict','原规则请求不能更换内容。');await db.query('commit');return previous.result}
   const result=await write(db)
   await db.query('insert into teloa_artifact_publication_rule_commands values($1,$2,$3,$4)',[owner,requestId,JSON.stringify(input),JSON.stringify(result)])
   await db.query('commit');return result
  }catch(error){await db.query('rollback');if(error&&typeof error==='object'&&'constraint'in error&&error.constraint==='teloa_artifact_publication_rule_purged')throw new WorkError('teloa/conflict','该发布规则已永久清除，请使用新的规则身份。',{reason:'publication-rule-purged'});throw error}finally{db.release()}
 }
 async list(owner:string,input:unknown):Promise<ArtifactPublicationRule[]>{
  ownerInput(owner);artifactInput(input,[])
  return (await this.pool.query(currentRuleSql+' where h.owner_id=$1 order by h.rule_id limit 101',[owner])).rows.map(publicationRuleRow)
 }
 async save(owner:string,input:unknown):Promise<ArtifactPublicationRule>{
  const request=readArtifactPublicationRuleSave(input)
  return readArtifactPublicationRule(await this.command(owner,request.requestId,{kind:'save',...request},async db=>{
   const prior=(await db.query(currentRuleSql+' where h.owner_id=$1 and h.rule_id=$2 for update of h',[owner,request.ruleId])).rows[0],previous=prior?publicationRuleRow(prior):undefined
   if((previous?.version??0)!==request.expectedVersion)throw changed()
   const scopes=[request.definition.source.scope,request.definition.target.scope,...(previous?[previous.source.scope,previous.target.scope]:[])]
   if(previous&&!request.definition.enabled&&isDeepStrictEqual(previous.source,request.definition.source)&&isDeepStrictEqual(previous.target,request.definition.target))await assertTeamHistoryChange(db,owner,scopes)
   else await assertTeamNewWork(db,owner,scopes)
   if(!previous&&(await db.query('select count(*)::int count from teloa_artifact_publication_rules where owner_id=$1',[owner])).rows[0].count>=100)throw new WorkError('teloa/conflict','最多保留 100 条发布规则，请修改已有规则。')
   if(!previous||request.definition.enabled){
    await assertArtifactPublicationTarget(db,owner,{kind:'project',...request.definition.source});await assertArtifactPublicationTarget(db,owner,request.definition.target)
   }else if(!isDeepStrictEqual(previous.source,request.definition.source)||!isDeepStrictEqual(previous.target,request.definition.target)){
    await assertArtifactPublicationTarget(db,owner,{kind:'project',...request.definition.source});await assertArtifactPublicationTarget(db,owner,request.definition.target)
   }
   if(request.definition.enabled){
    const duplicates=(await db.query(currentRuleSql+" where h.owner_id=$1 and h.rule_id<>$2 and v.snapshot->>'enabled'='true' and v.snapshot->'source'=$3::jsonb and v.snapshot->'target'=$4::jsonb",[owner,request.ruleId,JSON.stringify(request.definition.source),JSON.stringify(request.definition.target)])).rows
    if(duplicates.length)throw new WorkError('teloa/conflict','此来源项目和发布目标已有启用中的规则，请编辑原规则。')
   }
   const now=this.identity.now(),rule=readArtifactPublicationRule({...request.definition,id:request.ruleId,ownerId:owner,version:request.expectedVersion+1,createdAt:previous?.createdAt??now,updatedAt:now})
   await db.query('insert into teloa_artifact_publication_rule_versions values($1,$2,$3,$4)',[owner,rule.id,rule.version,JSON.stringify(rule)])
   await db.query('insert into teloa_artifact_publication_rules values($1,$2,$3) on conflict(owner_id,rule_id) do update set version=excluded.version',[owner,rule.id,rule.version])
   return rule
  }))
 }
 async jobs(owner:string,input:unknown):Promise<{items:ArtifactPublicationJob[];nextCursor:{id:string;createdAt:string}|null}>{
  ownerInput(owner);const r=artifactInput(input,['ruleId','artifactId','cursor','limit']),ruleId=r.ruleId===undefined?null:projectRuntimeUuid(r.ruleId),artifactId=r.artifactId===undefined?null:projectRuntimeUuid(r.artifactId),cursor=r.cursor===undefined?null:readArtifactPublicationJobCursor(r.cursor),limit=r.limit??20
  if(!Number.isSafeInteger(limit)||Number(limit)<1||Number(limit)>50)throw new WorkError('teloa/invalid-input','发布执行记录分页不正确。')
  const rows=(await this.pool.query(publicationJobSelect+' where j.owner_id=$1 and ($2::uuid is null or j.rule_id=$2) and ($3::uuid is null or j.artifact_id=$3) and ($4::timestamptz is null or (j.created_at,j.id)<($4,$5::uuid)) order by j.created_at desc,j.id desc limit $6',[owner,ruleId,artifactId,cursor?.createdAt??null,cursor?.id??null,Number(limit)+1])).rows
  const items=rows.slice(0,Number(limit)).map(publicationJobRow),last=items.at(-1)
  return {items,nextCursor:rows.length>Number(limit)&&last?{id:last.id,createdAt:last.createdAt}:null}
 }
 async retry(owner:string,input:unknown):Promise<ArtifactPublicationJob>{
  const request=readArtifactPublicationJobRetry(input)
  return readArtifactPublicationJob(await this.command(owner,request.requestId,{kind:'retry',...request},async db=>{
   const row=(await db.query(publicationJobSelect+' where j.owner_id=$1 and j.id=$2 for update of j',[owner,request.jobId])).rows[0]
   if(!row)throw new WorkError('teloa/forbidden','发布执行记录不存在或不属于本人。')
   const job=publicationJobRow(row),head=(await db.query(currentRuleSql+' where h.owner_id=$1 and h.rule_id=$2 for share of h',[owner,job.ruleId])).rows[0],rule=head&&publicationRuleRow(head)
   if(job.attempts!==request.expectedAttempts||job.state!=='failed'||!rule?.enabled||rule.version!==job.ruleVersion)throw changed()
   await assertTeamNewWork(db,owner,[rule.source.scope,rule.target.scope])
   const updated=(await db.query("update teloa_artifact_publication_jobs set state='pending',error=null,updated_at=$3 where owner_id=$1 and id=$2 returning *",[owner,job.id,this.identity.now()])).rows[0]
   return publicationJobRow({...updated,snapshot:row.snapshot})
  }))
 }
 async executeNext(owner:string,signal?:AbortSignal):Promise<boolean>{
  ownerInput(owner);signal?.throwIfAborted();const db=await this.pool.connect();let claimed:ArtifactPublicationJob|undefined,executing=false
  try{
   await db.query('begin')
   const row=(await db.query(publicationJobSelect+" where j.owner_id=$1 and j.state='pending' order by j.created_at,j.id limit 1 for update of j skip locked",[owner])).rows[0]
   if(!row){await db.query('commit');return false}
   const job=publicationJobRow(row);claimed=job
   const fixedRule=publicationRuleRow(row)
   await assertTeamExistingWork(db,owner,[fixedRule.source.scope,fixedRule.target.scope])
   const head=(await db.query(currentRuleSql+' where h.owner_id=$1 and h.rule_id=$2 for share of h',[owner,job.ruleId])).rows[0],rule=head&&publicationRuleRow(head)
   if(!rule?.enabled||rule.version!==job.ruleVersion){
    await db.query("update teloa_artifact_publication_jobs set state='cancelled',error=$3,updated_at=$4 where owner_id=$1 and id=$2",[owner,job.id,JSON.stringify({code:'teloa/version-conflict',message:'发布规则已停用或修改，本次待办不再自动发布。'}),this.identity.now()]);signal?.throwIfAborted();await db.query('commit');return true
   }
   // 失败回执仍持有原待办、规则和团队锁；不能 rollback 后在清除限制之外修改待办。
   await db.query('savepoint publication_execution');executing=true
   await assertArtifactPublicationTarget(db,owner,{kind:'project',...rule.source})
   const admitted=await assertArtifactAvailable(db,owner,job.source.artifactId,job.source.version)
   if(!admitted.projects.length||admitted.projects.some(project=>project.projectId!==rule.source.projectId)||(admitted.publications??[]).some(publication=>publication.target.scope!==rule.source.scope||publication.target.kind==='project'&&publication.target.projectId!==rule.source.projectId))throw new WorkError('teloa/forbidden','成果包含发布规则未允许的来源范围，请由本人核对后单独发布。')
   if(!Array.isArray(row.session_ids)||!row.session_ids.length||row.session_ids.length>1024)throw new WorkError('teloa/storage-corrupt','发布来源的工作身份不完整。')
   for(const sessionId of row.session_ids)await authorizeArtifactProjectSources(this.pool,db,owner,{...admitted,sessionId:projectRuntimeSession(sessionId)})
   const artifacts=new ArtifactService(this.pool,this.identity,async()=>{throw new WorkError('teloa/forbidden','规则执行不能修改原成果。')}),original=await artifacts.readVersion(db,owner,job.source.artifactId,job.source.version)
   if(original.source.kind==='publication'||original.source.scope!==rule.source.scope)throw new WorkError('teloa/forbidden','成果来源与发布规则不一致。')
   // 原附件可能来自离线原生会话；等待上限必须能释放事务锁，迟到字节不再进入数据库。
   const imageSignal=AbortSignal.any([AbortSignal.timeout(this.imageTimeoutMs),...(signal?[signal]:[])])
   const reader:ArtifactImageReader|undefined=this.readImage?image=>new Promise<Uint8Array>((resolve,reject)=>{
    const aborted=()=>{imageSignal.removeEventListener('abort',aborted);reject(imageSignal.reason)}
    if(imageSignal.aborted){aborted();return}imageSignal.addEventListener('abort',aborted,{once:true})
    Promise.resolve().then(()=>this.readImage!(image,imageSignal)).then(bytes=>{imageSignal.removeEventListener('abort',aborted);resolve(bytes)},error=>{imageSignal.removeEventListener('abort',aborted);reject(error)})
   }):undefined
   const images=await prepareArtifactMessageImages(db,owner,original.content,reader,imageSignal);imageSignal.throwIfAborted()
   const publication=await new ArtifactPublicationService(this.pool,this.identity,this.readImage).publishInTransaction(db,owner,{requestId:job.id,source:job.source,contentHash:artifactPublicationHash(original,images),target:rule.target,...(images.length?{messageImages:images}:{})})
   await db.query("update teloa_artifact_publication_jobs set state='completed',attempts=attempts+1,publication_id=$3,updated_at=$4 where owner_id=$1 and id=$2",[owner,job.id,publication.artifactId,this.identity.now()]);signal?.throwIfAborted();executing=false;await db.query('commit');return true
  }catch(error){
   if(executing&&claimed&&!signal?.aborted){
    try{
     await db.query('rollback to savepoint publication_execution')
     const failure=error instanceof WorkError?{code:error.code,message:error.message.slice(0,1000)}:{code:'teloa/host-unavailable',message:'自动发布暂未完成，请核对执行记录后重试。'}
     await db.query("update teloa_artifact_publication_jobs set state='failed',attempts=attempts+1,error=$4,updated_at=$5 where owner_id=$1 and id=$2 and state='pending' and attempts=$3",[owner,claimed.id,claimed.attempts,JSON.stringify(failure),this.identity.now()]);signal?.throwIfAborted();await db.query('commit');return true
    }catch(failure){await db.query('rollback');throw failure}
   }
   await db.query('rollback');if(signal?.aborted)throw error
   if(error instanceof WorkError&&['team-lifecycle-changing','team-archived','team-purge-reserved','team-purge-started'].includes(String(error.details?.reason)))return false
   throw error
  }finally{db.release()}
 }
 async pump(owner:string,signal?:AbortSignal){for(let count=0;count<20;count++){signal?.throwIfAborted();if(!await this.executeNext(owner,signal))break}}
}
