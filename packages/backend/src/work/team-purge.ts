import type {Pool,PoolClient} from 'pg'
import {WorkError,readTeamPurgeImpactRequest,readTeamPurgeRequest,type TeamPurgeRequest as Request,type TeamPurgeReceipt as Receipt,type TeamPurgeStatus} from '@teloa/contract'
import {TeamPurgeCommandService,type TeamPurgeCommandRequest} from './team-purge-commands.ts'
import {TeamPurgeImpactService,readTeamPurgeDatabaseImpact} from './team-purge-impact.ts'
import {TeamPurgeManifestStore,readTeamPurgeManifestBody,teamPurgeManifestCommand,teamPurgeManifestEvidenceHash as hash,type TeamPurgeManagedFile,type TeamPurgeManifest,type TeamPurgeNativeManifest} from './team-purge-manifests.ts'
import {prepareTeamPurgeTaskRecords} from './team-purge-task-preparation.ts'
import {prepareTeamPurgeArtifactRecords} from './team-purge-artifact-preparation.ts'
import {prepareTeamPurgeArtifactSnapshots} from './team-purge-artifact-snapshots.ts'
import {prepareTeamPurgeArtifactMessages} from './team-purge-artifact-messages.ts'
import {assertTeamPurgeBudgetLease,prepareTeamPurgeBudgetRecords} from './team-purge-budget-records.ts'
import {prepareTeamPurgeConfigurationHistory} from './team-purge-configuration-history.ts'
import {prepareTeamPurgePlanRecords} from './team-purge-plan-records.ts'
import {prepareTeamPurgePublicationRules} from './team-purge-publication-rules.ts'
import {prepareTeamPurgeRunRecords} from './team-purge-run-records.ts'
import {prepareTeamPurgeWorkRecords} from './team-purge-work-records.ts'
import {TeamPurgeTaskStepService} from './team-purge-task-step.ts'
import {TeamPurgeBudgetStepService} from './team-purge-budget-step.ts'
import {TeamPurgeArtifactSnapshotStepService} from './team-purge-artifact-snapshot-step.ts'
import {TeamPurgeArtifactMessageStepService} from './team-purge-artifact-message-step.ts'
import {TeamPurgePublicationRuleStepService} from './team-purge-publication-rule-step.ts'
import {checkTeamPurgeKnowledgeSessionReferences,checkTeamPurgePackageReferences,readTeamPurgeMarkdownFiles,readTeamPurgePackageRecords,verifyTeamPurgePackageRows} from './team-purge-package-records.ts'
import {checkTeamPurgeEmployeeReferences,readTeamPurgeEmployees,teamPurgeEmployeeRows} from './team-purge-employees.ts'
import {checkTeamPurgeProjectReferences,readTeamPurgeProjects,verifyTeamPurgeProjects} from './team-purge-projects.ts'
import {assertTeamPurgeBusinessReferences,assertTeamPurgeMethodReferences,readTeamPurgeBusinessRecords,verifyTeamPurgeBusinessRecords} from './team-purge-business-records.ts'
import {checkTeamPurgeGroupReferences,readTeamPurgeGroups,verifyTeamPurgeGroups} from './team-purge-groups.ts'
import {readTeamPurgeScopeRecords,removeTeamPurgeScopeRecords,teamPurgeScopeRows,verifyTeamPurgeScopeRecords} from './team-purge-scope-records.ts'
import {readTeamPurgeStepReceipt,writeTeamPurgeStepReceipt} from './team-purge-step-receipts.ts'
import {lockTeamWorkLifecycle} from './team-work-lifecycle.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {readTeamPurgePreparationContext} from './team-purge-preparation-context.ts'
import {readTeamPurgeNativeReferences} from './team-purge-native-source.ts'
import type {TeamPurgeSessionReference} from './team-purge-session-references.ts'
import type {TeamConfigurationActor} from './team-configuration-revisions.ts'
import type {WorkAccessLease} from './work-access.ts'
import type {MarkdownKnowledgeService} from '../capabilities/markdown-knowledge.ts'

type NativePorts={
 prepare:(actor:TeamConfigurationActor,input:Pick<Request,'scope'|'archiveRequestId'>,lease:WorkAccessLease,signal:AbortSignal,expectedEvidenceHash:string)=>Promise<TeamPurgeNativeManifest>
 purge:(manifest:TeamPurgeManifest,verify:()=>Promise<readonly TeamPurgeSessionReference[]>,lease:WorkAccessLease,signal:AbortSignal)=>Promise<void>
}
const changed=()=>new WorkError('teloa/version-conflict','团队的清除影响已变化，请重新核对。',{reason:'team-purge-impact-changed'})
const blocked=(areas:readonly string[])=>new WorkError('teloa/dependency-unavailable','这些记录还需要核对完整的清除范围。',{reason:'team-purge-unsupported-areas',areas:[...new Set(areas)].sort()})
function markdownIdentity(file:TeamPurgeManagedFile){
 const [workspaceId,knowledgeId]=file.id.split(':')
 return {workspaceId:workspaceId!,knowledgeId:knowledgeId!,bytes:file.bytes,sha256:file.sha256}
}
function checkImpact({body,hasUnhandledSessions}:Awaited<ReturnType<typeof readTeamPurgeDatabaseImpact>>){
 const uncovered:string[]=[]
 for(const row of body.retained)if(row.count&&['shared-employees','shared-knowledge','shared-knowledge-sources','shared-memories','shared-logs','method-references','security-references'].includes(row.kind))uncovered.push(row.kind)
 if(hasUnhandledSessions)uncovered.push('native-links')
 if(body.references.projectShares||body.references.otherTeamRecoveryPoints)uncovered.push('shared-references')
 if(uncovered.length)throw blocked(uncovered)
 if(Object.values(body.pending).some(count=>count>0))throw new WorkError('teloa/conflict','团队仍有准备中的资源或尚未结清的工作。',{reason:'team-purge-work-outstanding'})
}

/** Current browser confirmation binds the original archive and impact. No client supplies identities to delete. */
export class TeamPurgeService{
 readonly pool:Pool
 readonly identity:{now:()=>string}
 readonly impact:Pick<TeamPurgeImpactService,'inspect'>
 readonly native:NativePorts
 readonly markdown:Pick<MarkdownKnowledgeService,'purgeFile'>|undefined
 constructor(pool:Pool,identity:{now:()=>string},impact:Pick<TeamPurgeImpactService,'inspect'>,native:NativePorts,markdown?:Pick<MarkdownKnowledgeService,'purgeFile'>){
  this.pool=pool;this.identity=identity;this.impact=impact;this.native=native;this.markdown=markdown
 }

 async status(ownerId:string,value:unknown,lease:WorkAccessLease):Promise<TeamPurgeStatus>{
  const {scope}=readTeamPurgeImpactRequest(value)
  assertTeamPurgeBudgetLease(lease)
  const row=(await this.pool.query(`select c.request_id,c.archive_request_id,c.impact_hash,c.manifest_hash from teloa_team_purge_fences f
   join teloa_team_purge_commands c using(owner_id,scope,request_id) where f.owner_id=$1 and f.scope=$2`,[ownerId,scope])).rows[0]
  assertTeamPurgeBudgetLease(lease)
  if(!row)return null
  const input={scope,requestId:row.request_id,archiveRequestId:row.archive_request_id,impactHash:row.impact_hash},command={...input,manifestHash:row.manifest_hash}
  const access={ownerId,scopeIds:[scope]}
  const service=new TeamPurgeCommandService(this.pool,this.identity),current=await service.get(access,command)
  if(current?.state==='cancelled'){assertTeamPurgeBudgetLease(lease);return null}
  const manifest=await new TeamPurgeManifestStore(this.pool,this.identity).get(access,inputForManifest(input))
  if(!current||!manifest)throw new WorkError('teloa/storage-corrupt','原清除请求缺少固定状态。')
  const receipt=await this.finalReceipt(manifest)
  assertTeamPurgeBudgetLease(lease)
  return receipt??{...input,state:current.state}
 }

 async execute(actor:TeamConfigurationActor,value:unknown,lease:WorkAccessLease,signal:AbortSignal):Promise<Receipt>{
  const input=readTeamPurgeRequest(value),check=()=>{signal.throwIfAborted();assertTeamPurgeBudgetLease(lease);signal.throwIfAborted()}
  check()
  const store=new TeamPurgeManifestStore(this.pool,this.identity)
  if(!actor.scopeIds.includes(input.scope)){
   const saved=await store.get({ownerId:actor.ownerId,scopeIds:[input.scope]},inputForManifest(input))
   const receipt=saved?.body.archiveRequestId===input.archiveRequestId&&saved.body.impactHash===input.impactHash?await this.finalReceipt(saved):undefined
   check();if(receipt)return receipt
   throw new WorkError('teloa/forbidden','只能清除本人当前已归档的团队。')
  }
  let manifest=await store.get(actor,inputForManifest(input))
  if(manifest&&(manifest.body.archiveRequestId!==input.archiveRequestId||manifest.body.impactHash!==input.impactHash))throw changed()
  if(!manifest)manifest=await this.prepare(store,actor,input,lease,signal)
  const command=teamPurgeManifestCommand(manifest),prior=await this.finalReceipt(manifest)
  check();if(prior)return prior
  const sealed={assertCurrent:check}
  const commands=new TeamPurgeCommandService(this.pool,this.identity,{
   authorize:async()=>{check();return sealed},
   verifyManifest:async(db,_actor,_request,fixed)=>{
    const evidence=await readTeamPurgeDatabaseImpact(db,actor.ownerId,input.scope)
    checkImpact(evidence)
    const blockers=[...await checkTeamPurgePackageReferences(db,actor.ownerId,input.scope),...await checkTeamPurgeEmployeeReferences(db,actor.ownerId,input.scope),...await checkTeamPurgeProjectReferences(db,actor.ownerId,input.scope),...await checkTeamPurgeGroupReferences(db,actor.ownerId,input.scope)]
    if(blockers.length)throw blocked(blockers)
    if(await checkTeamPurgeKnowledgeSessionReferences(db,actor.ownerId,input.scope,fixed.body.native))throw blocked(['shared-knowledge'])
    if(hash(evidence.body)!==fixed.body.database.evidenceHash)throw changed()
    await verifyTeamPurgePackageRows(db,fixed)
    const files=fixed.body.files.items.filter(item=>item.store==='markdown-knowledge')
    if(files.length){
     if(!this.markdown)throw blocked(['knowledge-sources'])
     try{for(const file of files){check();await this.markdown.purgeFile(markdownIdentity(file))}}
     catch(error){if(error instanceof WorkError&&['teloa/storage-corrupt','teloa/storage-unavailable'].includes(error.code))throw blocked(['knowledge-sources']);throw error}
    }
    const employees=teamPurgeEmployeeRows(fixed),actual=await readTeamPurgeEmployees(db,actor.ownerId,input.scope),keys=new Set(employees.map(row=>hash(row)))
    if(actual.length!==keys.size||actual.some(row=>!keys.has(hash(row))))throw changed()
    await verifyTeamPurgeProjects(db,fixed)
    await verifyTeamPurgeBusinessRecords(db,fixed)
    await verifyTeamPurgeGroups(db,fixed)
    await verifyTeamPurgeScopeRecords(db,fixed)
    check();return sealed
   },
  })
  const reserved=await commands.reserve(actor,command)
  if(reserved.state==='reserved'){
   try{await commands.start(actor,command)}catch(error){
    if(error instanceof WorkError&&['teloa/version-conflict','teloa/dependency-unavailable'].includes(error.code))await commands.cancel(actor,command).catch(()=>{})
    throw error
   }
  }else if(reserved.state!=='started')throw changed()
  // Per-step receipts handle duplicate calls and a lost reply. Scope removal waits for every selected storage.
  const ports={authorize:async()=>{check();return sealed},verifyReferences:async(db:PoolClient,_actor:TeamConfigurationActor,fixed:TeamPurgeManifest)=>{
   checkImpact(await readTeamPurgeDatabaseImpact(db,actor.ownerId,input.scope))
   if(fixed.manifestHash!==command.manifestHash)throw changed()
   check();return sealed
  }}
  const sessions=manifest.body.native.sessions.filter(row=>row.action==='purge')
  if(sessions.length)await this.purgeNative(actor,command,manifest,sessions.length,sealed,signal,check)
  await this.purgeMarkdown(actor,command,manifest,check)
  await this.runSteps(actor,command,manifest,ports,signal,check)
  return this.finish(actor,command,manifest,check)
 }

 private async purgeNative(actor:TeamConfigurationActor,command:TeamPurgeCommandRequest,manifest:TeamPurgeManifest,count:number,lease:WorkAccessLease,signal:AbortSignal,check:()=>void){
  const {ownerId}=actor,{requestId,scope,manifestHash}=command,db=await this.pool.connect()
  const expected={ownerId,requestId,step:'native-sessions/v1' as const,manifestHash,selectionHash:hash(manifest.body.native.sessions),deletedCount:count}
  try{
   await db.query('begin')
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/team-purge-request',ownerId,requestId])])
   await lockTeamWorkLifecycle(db,ownerId,scope);await lockBusinessConfiguration(db,ownerId,scope);check()
   if(!await readTeamPurgeStepReceipt(db,expected)){
    // Hold the platform reference set steady until the native writer has accepted the exact logs.
    await db.query(`lock table teloa_business_configuration_drafts,teloa_business_conversation_bindings,teloa_conversation_work_contexts,
     teloa_conversation_work_requests,teloa_group_routing_outbox,teloa_groups,teloa_object_conversations,teloa_project_context_uses,teloa_project_conversation_memberships,
     teloa_project_knowledge_reads,teloa_projects,teloa_roles,teloa_task_run_runtime_links,teloa_task_run_subagents,teloa_task_runs,teloa_tasks,teloa_team_native_work in share row exclusive mode nowait`)
    await this.native.purge(manifest,async()=>{
     const references=await readTeamPurgeNativeReferences(db,ownerId,scope)
     if(!references)throw blocked(['native-store'])
     check();return references
    },lease,signal)
    check()
    const phase=(await db.query("select created_at from teloa_team_purge_command_phases where owner_id=$1 and request_id=$2 and kind='started'",[ownerId,requestId])).rows[0]
    await writeTeamPurgeStepReceipt(db,expected,this.identity.now(),phase.created_at.toISOString())
   }
   check();await db.query('commit')
  }catch(error){
   await db.query('rollback').catch(()=>{})
   if((error as {code?:string})?.code==='55P03')throw new WorkError('teloa/conflict','会话关联正在写入，请稍后继续原清除请求。')
   throw error
  }finally{db.release()}
 }

 private async purgeMarkdown(actor:TeamConfigurationActor,command:TeamPurgeCommandRequest,manifest:TeamPurgeManifest,check:()=>void){
  const files=manifest.body.files.items.filter(item=>item.store==='markdown-knowledge')
  if(!files.length)return
  if(!this.markdown)throw blocked(['knowledge-sources'])
  const {ownerId}=actor,{requestId,scope,manifestHash}=command,db=await this.pool.connect()
  const expected={ownerId,requestId,step:'markdown-files/v1' as const,manifestHash,selectionHash:hash(files),deletedCount:files.length}
  try{
   await db.query('begin')
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/team-purge-request',ownerId,requestId])])
   await lockTeamWorkLifecycle(db,ownerId,scope);await lockBusinessConfiguration(db,ownerId,scope);check()
   if(!await readTeamPurgeStepReceipt(db,expected)){
    const actual=await readTeamPurgeMarkdownFiles(db,ownerId,scope)
    const known=new Set(files.map(file=>hash(file)))
    if(actual.length!==known.size||actual.some(file=>!known.has(hash(file))))throw changed()
    for(const file of files){check();await this.markdown.purgeFile(markdownIdentity(file),check)}
    const phase=(await db.query("select created_at from teloa_team_purge_command_phases where owner_id=$1 and request_id=$2 and kind='started'",[ownerId,requestId])).rows[0]
    await writeTeamPurgeStepReceipt(db,expected,this.identity.now(),phase.created_at.toISOString())
   }
   check();await db.query('commit')
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }

 private async prepare(store:TeamPurgeManifestStore,actor:TeamConfigurationActor,input:Request,lease:WorkAccessLease,signal:AbortSignal){
  const {scope,archiveRequestId}=input,context={scope,archiveRequestId},db=await this.pool.connect()
  let database:Awaited<ReturnType<typeof readTeamPurgeDatabaseImpact>>,packages,employees,projects,business,markdownFiles,groups
  try{
   await db.query('begin isolation level repeatable read read only')
   readTeamPurgePreparationContext(actor,context)
   database=await readTeamPurgeDatabaseImpact(db,actor.ownerId,scope);checkImpact(database)
   const unsupported=[...await checkTeamPurgePackageReferences(db,actor.ownerId,scope),...await checkTeamPurgeEmployeeReferences(db,actor.ownerId,scope),...await checkTeamPurgeProjectReferences(db,actor.ownerId,scope),...await checkTeamPurgeGroupReferences(db,actor.ownerId,scope)]
   if(unsupported.length)throw blocked(unsupported)
   packages=await readTeamPurgePackageRecords(db,actor.ownerId,scope);employees=await readTeamPurgeEmployees(db,actor.ownerId,scope);projects=await readTeamPurgeProjects(db,actor.ownerId,scope)
   business=await readTeamPurgeBusinessRecords(db,actor.ownerId,scope)
   markdownFiles=await readTeamPurgeMarkdownFiles(db,actor.ownerId,scope)
   groups=await readTeamPurgeGroups(db,actor.ownerId,scope)
   await db.query('commit')
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
  const impact=await this.impact.inspect(actor,{scope}),{impactHash,native:observation,...body}=impact
  if(impactHash!==input.impactHash||impact.archiveRequestId!==archiveRequestId||hash(body)!==hash(database.body))throw changed()
  if(markdownFiles.length&&!this.markdown)throw blocked(['knowledge-sources'])
  if(observation.state!=='observed')throw blocked(['native-store'])
  const native=await this.native.prepare(actor,context,lease,signal,observation.evidenceHash)
  if(native.blockedBy.includes('source-changed'))throw changed()
  if(native.blockedBy.length)throw blocked(['native-store'])
  if(native.sessions.length!==observation.direct+observation.descendants||native.sessions.filter(row=>row.action==='retain').length!==observation.shared)throw changed()
  const scopeDb=await this.pool.connect()
  let scopeRows
  try{
   await scopeDb.query('begin isolation level repeatable read read only')
   if(await checkTeamPurgeKnowledgeSessionReferences(scopeDb,actor.ownerId,scope,native))throw blocked(['shared-knowledge'])
   scopeRows=await readTeamPurgeScopeRecords(scopeDb,actor.ownerId,scope,native)
   await scopeDb.query('commit')
  }catch(error){await scopeDb.query('rollback').catch(()=>{});throw error}finally{scopeDb.release()}
  if(business.length)await assertTeamPurgeBusinessReferences(this.pool,actor.ownerId,scope,native)
  await assertTeamPurgeMethodReferences(this.pool,actor.ownerId,scope,native)
  const args=[this.pool,actor,context,lease,signal] as const
  const [tasks,runs,plans,work,budget,history,rules,artifacts]=await Promise.all([
   prepareTeamPurgeTaskRecords(...args),prepareTeamPurgeRunRecords(...args),prepareTeamPurgePlanRecords(...args),prepareTeamPurgeWorkRecords(...args,true),
   prepareTeamPurgeBudgetRecords(...args),prepareTeamPurgeConfigurationHistory(...args),prepareTeamPurgePublicationRules(...args),
   prepareTeamPurgeArtifactRecords(this.pool,actor,{...context,native},lease,signal),
  ])
  const artifactScope={...context,native,artifactIds:artifacts.artifactIds}
  const [files,messages]=await Promise.all([prepareTeamPurgeArtifactSnapshots(this.pool,actor,artifactScope,lease,signal),prepareTeamPurgeArtifactMessages(this.pool,actor,artifactScope,lease,signal)])
  const sections=[tasks,runs,plans,work,budget,history,rules,artifacts,files,messages]
  const rejected:string[]=sections.filter(section=>section.blockedBy.length).map(section=>section.area)
  const rows=[...sections.flatMap(section=>section.rows),...packages,...scopeRows,...employees,...projects,...business,...groups],byKey=new Map(rows.filter(row=>row.action==='purge').map(row=>[row.table+':'+hash(row.key),row.rowHash]))
  for(const section of [tasks,runs,plans,history,rules,artifacts])for(const dep of section.dependencies)
   if(byKey.get(dep.table+':'+hash(dep.key))!==dep.rowHash)rejected.push(dep.table)
  if(rejected.length)throw blocked(rejected)
  const fixed=readTeamPurgeManifestBody({schema:'teloa.team-purge-manifest/v1',ownerId:actor.ownerId,...input,
   database:{evidenceHash:hash(body),blockedBy:[],rows},native,files:{evidenceHash:markdownFiles.length?hash([files.evidenceHash,markdownFiles]):files.evidenceHash,blockedBy:[],items:[...files.items,...markdownFiles]}})
  signal.throwIfAborted();assertTeamPurgeBudgetLease(lease)
  return store.save(actor,fixed)
 }

 private async runSteps(actor:TeamConfigurationActor,command:TeamPurgeCommandRequest,manifest:TeamPurgeManifest,ports:ConstructorParameters<typeof TeamPurgeTaskStepService>[2],signal:AbortSignal,check:()=>void){
  if(await this.finalReceipt(manifest))return
  const args=[this.pool,this.identity,ports] as const
  await new TeamPurgeBudgetStepService(...args).execute(actor,command,signal)
  await new TeamPurgeTaskStepService(...args).execute(actor,command,signal)
  await new TeamPurgePublicationRuleStepService(...args).execute(actor,command,signal)
  await new TeamPurgeArtifactSnapshotStepService(...args).execute(actor,command,signal)
  await new TeamPurgeArtifactMessageStepService(...args).execute(actor,command,signal)
  check()
 }

 private selection(manifest:TeamPurgeManifest){
  const rows=teamPurgeScopeRows(manifest),{ownerId,requestId}=manifest.body
  return {ownerId,requestId,step:'team-scope/v1' as const,manifestHash:manifest.manifestHash,selectionHash:hash(rows),deletedCount:rows.length}
 }
 private async finalReceipt(manifest:TeamPurgeManifest,db?:PoolClient):Promise<Receipt|undefined>{
  const selection=this.selection(manifest),client=db??await this.pool.connect()
  try{
   const saved=await readTeamPurgeStepReceipt(client,selection)
   if(saved)return {scope:manifest.body.scope,requestId:manifest.body.requestId,state:'completed',completedAt:saved.completedAt}
  }finally{if(!db)client.release()}
 }
 private async finish(actor:TeamConfigurationActor,command:TeamPurgeCommandRequest,manifest:TeamPurgeManifest,check:()=>void):Promise<Receipt>{
  const {ownerId}=actor,{scope,requestId,manifestHash}=command,db=await this.pool.connect()
  try{
   await db.query('begin')
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['teloa/team-purge-request',ownerId,requestId])])
   await lockTeamWorkLifecycle(db,ownerId,scope);await lockBusinessConfiguration(db,ownerId,scope);check()
   const prior=await this.finalReceipt(manifest,db)
   if(prior){await db.query('commit');return prior}
   const evidence=await readTeamPurgeDatabaseImpact(db,ownerId,scope)
   checkImpact(evidence)
   if(evidence.body.affected.some(row=>row.count&&row.kind!=='native-links')||evidence.body.recoveryPoints.total||(await readTeamPurgeBusinessRecords(db,ownerId,scope)).length)throw blocked(['remaining-records'])
   await db.query("select set_config('teloa.team_purge_owner',$1,true),set_config('teloa.team_purge_request',$2,true),set_config('teloa.team_purge_manifest',$3,true),set_config('teloa.team_purge_step','team-scope/v1',true)",[ownerId,requestId,manifestHash])
   await removeTeamPurgeScopeRecords(db,manifest,check)
   const references=await readTeamPurgeNativeReferences(db,ownerId,scope)
   if(!references||references.some(row=>row.scopes.includes(scope)))throw blocked(['native-links'])
   const phase=(await db.query("select created_at from teloa_team_purge_command_phases where owner_id=$1 and request_id=$2 and kind='started'",[ownerId,requestId])).rows[0]
   const saved=await writeTeamPurgeStepReceipt(db,this.selection(manifest),this.identity.now(),phase.created_at.toISOString())
   check();await db.query('commit');return {scope,requestId,state:'completed',completedAt:saved.completedAt}
  }catch(error){await db.query('rollback').catch(()=>{});throw error}finally{db.release()}
 }
}

function inputForManifest(input:Request){return {scope:input.scope,requestId:input.requestId}}
