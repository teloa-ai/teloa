import type {Pool,PoolClient} from 'pg'
import {
 WorkError,businessConfigurationFormatV2,isBusinessScopeKey,isMarketTeamResourceKind,isRecord,readBusinessConfigurationCandidateV2,
 readBusinessConfigurationPatchV2,readSkillAdoptionSource,readApplicationAdoptionSource,readKnowledgeAdoptionSource,taskInput,
 readMarketEmployeeTemplateChoices,readMarketTeamResourceSelection,type MarketEmployeeTemplateChoice,type MarketTeamAdoptionReceipt,
 readIndustryConnectorPreviewRequest,type IndustryConnectorPreviewRequest,
 type BusinessConfigurationCandidateV2,type SkillAdoptionReceipt,
 type ApplicationAdoptionSource,type ApplicationAdoptionReceipt,type ApplicationAdoptionResource,
 type KnowledgeAdoptionSource,type KnowledgeAdoptionReceipt,
} from '@teloa/contract'
import {readBusinessSkillEditInput,type BusinessSkillEditInput,type BusinessSkillEditService} from '../market/business-skill-edits.ts'
import {lockSkillAdoptionRequest,type SkillAdoptionService} from '../market/skill-adoptions.ts'
import type {MarketLibraryService} from '../market/library.ts'
import {lockBusinessConfigurationRequests,mergeBusinessConfigurationPatch} from './business-configuration-drafts.ts'
import {lockBusinessConfiguration} from './business-configuration-lock.ts'
import {inspectBusinessConfigurationCandidate} from './business-configuration-preview.ts'
import {businessConfigurationHash as digest,type BusinessConfigurationStore} from './business-configuration-store.ts'
import type {BusinessConfigurationResult,BusinessConfigurationService} from './business-configuration.ts'
import {beginTeamConfigurationChange,finishTeamConfigurationChange} from './team-configuration-revisions.ts'
import {lockApplicationAdoptionRequest,type ApplicationAdoptionService} from './application-adoptions.ts'
import {lockKnowledgeAdoptionRequest,type KnowledgeAdoptionService} from './knowledge-adoptions.ts'
import {lockIndustryLoadUpgradeRequest,lockMarketTeamAdoptionRequest,type IndustryLoadService} from './industry-loads.ts'
import {assertTeamLoadChange} from './team-work-lifecycle.ts'

export type BusinessResourceDraftProject={projectId:string|null;projectVersion:number|null;bindingVersion:number}
export type BusinessResourceDraftAuthority={
 ownerId:string;scope:string;sessionId:string;fingerprint:string;project:BusinessResourceDraftProject
 instruction?:{messageId:string;seq:number}
 signal:AbortSignal
 assertCurrent:(db?:PoolClient)=>Promise<void>
}
type Requirement={kind:'object-type'|'view';id:string;fields?:string[]}
type SkillEdit={input:BusinessSkillEditInput;requires:Requirement[]}
type Origin=Pick<BusinessResourceDraftAuthority,'sessionId'|'fingerprint'|'project'>
type Draft={
 title:string;scope:string;baseVersion:number;baseTeam:string;baseHead:string|null;origin:Origin
 instruction:NonNullable<BusinessResourceDraftAuthority['instruction']>
 author:Origin;candidate:BusinessConfigurationCandidateV2|null;skills:SkillEdit[]
 applicationAdoption?:ApplicationAdoptionSource|null;knowledgeAdoption?:KnowledgeAdoptionSource|null;teamResources?:string[]|null
 connectorAdoption?:IndustryConnectorPreviewRequest
 employeeChoices?:MarketEmployeeTemplateChoice[]
}
type Receipt={
 draftId:string;revision:number;scope:string;previewDigest:string;teamVersion:number
 configuration:BusinessConfigurationResult|null;skills:SkillAdoptionReceipt|null
 applicationAdoption:ApplicationAdoptionReceipt|null;knowledgeAdoption:KnowledgeAdoptionReceipt|null;teamResources:MarketTeamAdoptionReceipt|null
 connectorAdoption?:{requestId:string;loadId:string;successorLoadId:string}
 appliedBy:{ownerId:string;sessionId:string;instructionId:string;instructionSeq:number}
}
type Saved={id:string;revision:number;hash:string;draft:Draft;receipt:Receipt|null}
type Ports={
 store:Pick<BusinessConfigurationStore,'currentInTransaction'>
 definitions:Parameters<typeof inspectBusinessConfigurationCandidate>[2]
 configuration:Pick<BusinessConfigurationService,'applyCandidateInTransaction'>
 edits:Pick<BusinessSkillEditService,'save'|'basisInTransaction'>
 adoptions:Pick<SkillAdoptionService,'previewInTransaction'|'changeInTransaction'>
 applications:Pick<ApplicationAdoptionService,'directory'|'candidates'|'history'|'prepareInTransaction'|'commitInTransaction'>
 knowledge:Pick<KnowledgeAdoptionService,'directory'|'history'|'prepareInTransaction'|'commitInTransaction'>
 library:Pick<MarketLibraryService,'list'>
 loads:Pick<IndustryLoadService,'prepareMarketTeamResourcesInTransaction'|'connectorCandidates'|'previewConnectorAdoptionInTransaction'|'adoptConnectorsInTransaction'>
 syncSkillAvailability?:<T>(operation:()=>Promise<T>)=>Promise<T>
}

const invalid=()=>new WorkError('teloa/invalid-input','关联草稿需要有效的身份、修订及资源修改内容。')
const forbidden=()=>new WorkError('teloa/forbidden','当前业务或项目无权访问此关联草稿。')
const stale=()=>new WorkError('teloa/version-conflict','业务基线、项目或预览已变化，请重新读取并核对关联草稿。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','关联草稿或采用回执的记录不一致。')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const localId=(v:unknown):v is string=>typeof v==='string'&&/^[A-Za-z0-9][A-Za-z0-9-]{0,119}$/.test(v)
const fieldName=(v:unknown):v is string=>typeof v==='string'&&/^[a-z0-9][a-z0-9_-]{0,62}$/.test(v)
const revision=(v:unknown):v is number=>typeof v==='number'&&Number.isSafeInteger(v)&&v>=0&&v<2147483647
const title=(v:unknown):v is string=>typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=160&&!/[\x00-\x1f\x7f]/.test(v)

function childId(id:string,revision:number,phase:string){
 const key=digest(['teloa.business-resource-draft/v1',id,revision,phase])
 return `${key.slice(0,8)}-${key.slice(8,12)}-5${key.slice(13,16)}-a${key.slice(17,20)}-${key.slice(20,32)}`
}
function skillEdits(value:unknown,id:string,version:number):SkillEdit[]{
 if(!Array.isArray(value)||value.length>10||Buffer.byteLength(JSON.stringify(value))>4*1024*1024)throw invalid()
 const skills=value.map(item=>{
  const row=taskInput(item,['installationId','expectedBundleHash','expectedAdoptionDigest','title','description','body','requires'])
  const {requires,...edit}=row
  if(!Array.isArray(requires)||requires.length>50)throw invalid()
  const refs=requires.map(value=>{
   const ref=taskInput(value,['kind','id','fields'])
   if((ref.kind!=='object-type'&&ref.kind!=='view')||!localId(ref.id))throw invalid()
   if(ref.fields!==undefined&&(ref.kind!=='object-type'||!Array.isArray(ref.fields)||ref.fields.length>100||!ref.fields.every(fieldName)||new Set(ref.fields).size!==ref.fields.length))throw invalid()
   return {kind:ref.kind,id:ref.id,...ref.fields===undefined?{}:{fields:ref.fields as string[]}} as Requirement
  })
  if(new Set(refs.map(ref=>ref.kind+':'+ref.id)).size!==refs.length)throw invalid()
  return {input:readBusinessSkillEditInput({...edit,requestId:childId(id,version,'skill:'+row.installationId),apply:false}),requires:refs}
 })
 if(new Set(skills.map(skill=>skill.input.installationId)).size!==skills.length)throw invalid()
 return skills
}
function fromRow(row:Record<string,unknown>):Saved{
 const {draft,receipt}=row
 if(!uuid(row.draft_id)||!revision(row.revision)||!row.revision||!hash(row.draft_hash)||!isRecord(draft)||draft.scope!==row.scope||!title(draft.title)||digest(draft)!==row.draft_hash)throw corrupt()
 if(receipt!==null&&(!isRecord(receipt)||!hash(row.receipt_hash)||digest(receipt)!==row.receipt_hash||receipt.draftId!==row.draft_id||receipt.revision!==row.revision||receipt.scope!==row.scope))throw corrupt()
 return {id:row.draft_id,revision:row.revision,hash:row.draft_hash,draft:draft as Draft,receipt:receipt as Receipt|null}
}
function summary(saved:Saved){
 const {id,revision,draft,receipt}=saved
 return {draftId:id,revision,title:draft.title,scope:draft.scope,baseVersion:draft.baseVersion,baseTeamRevision:draft.baseHead,
  status:receipt?'applied' as const:'draft' as const,skills:draft.skills.map(({input,requires})=>({installationId:input.installationId,title:input.title,requires})),
  applicationAdoption:draft.applicationAdoption??null,knowledgeAdoption:draft.knowledgeAdoption??null,teamResources:draft.teamResources??null,
  ...(draft.connectorAdoption?{connectorAdoption:draft.connectorAdoption}:{}),
  ...(draft.employeeChoices?{employeeChoices:draft.employeeChoices}:{}),receipt}
}
function applicationVersion(resource:ApplicationAdoptionResource){
 const {title,identity,version}=resource.definition
 return {libraryEntryId:resource.libraryEntryId,title,identity,version}
}

export async function initializeBusinessResourceDrafts(pool:Pool):Promise<void>{
 await pool.query(`create table if not exists teloa_business_resource_drafts(
  owner_id text not null,scope text not null,draft_id uuid not null,revision integer not null check(revision>0),
  request_id uuid not null,request_hash text not null,draft jsonb not null,draft_hash text not null,
  receipt jsonb,receipt_hash text,updated_at timestamptz not null,
  primary key(owner_id,scope,draft_id,revision),unique(owner_id,request_id),
  check((receipt is null)=(receipt_hash is null))
 )`)
}

/** 保存可继续编辑的声明，采用与团队修订在全部修改通过校验后一起提交。 */
export class BusinessResourceDraftService{
 private readonly pool:Pool
 private readonly identity:{now:()=>string}
 private readonly ports:Ports
 constructor(pool:Pool,identity:{now:()=>string},ports:Ports){
  this.pool=pool
  this.identity=identity
  this.ports=ports
 }

 private async tx<T>(authority:BusinessResourceDraftAuthority,write:boolean,operation:(db:PoolClient)=>Promise<T>,lock?:{skill?:string;application?:string;knowledge?:string;market?:string;connector?:string}):Promise<T>{
  if(!authority.ownerId||!isBusinessScopeKey(authority.scope)||authority.scope==='general'||write&&!authority.instruction)throw forbidden()
  authority.signal.throwIfAborted()
  const db=await this.pool.connect()
  try{
   await db.query('begin')
   if(lock){
    if(lock.connector)await lockIndustryLoadUpgradeRequest(db,authority.ownerId,lock.connector)
    await lockBusinessConfigurationRequests(db,authority.ownerId)
    if(lock.skill)await lockSkillAdoptionRequest(db,authority.ownerId,lock.skill)
    if(lock.application)await lockApplicationAdoptionRequest(db,authority.ownerId,lock.application)
    if(lock.knowledge)await lockKnowledgeAdoptionRequest(db,authority.ownerId,lock.knowledge)
    if(lock.market){
     await lockMarketTeamAdoptionRequest(db,authority.ownerId,lock.market)
     await assertTeamLoadChange(db,authority.ownerId,authority.scope)
    }
    await lockBusinessConfiguration(db,authority.ownerId,authority.scope)
   }
   await authority.assertCurrent(db)
   const result=await operation(db)
   await authority.assertCurrent(db)
   authority.signal.throwIfAborted()
   await db.query('commit')
   return result
  }catch(error){await db.query('rollback').catch(()=>{});throw error}
  finally{db.release()}
 }
 private assertOrigin(saved:Saved,authority:BusinessResourceDraftAuthority){
  const {origin}=saved.draft
  if(origin.project.projectId!==authority.project.projectId)throw forbidden()
  if(origin.project.projectVersion!==authority.project.projectVersion||origin.sessionId===authority.sessionId&&
    (origin.fingerprint!==authority.fingerprint||origin.project.bindingVersion!==authority.project.bindingVersion))throw stale()
 }
 private async latest(db:PoolClient,authority:BusinessResourceDraftAuthority,id:string){
  const row=(await db.query(`select * from teloa_business_resource_drafts where owner_id=$1 and scope=$2 and draft_id=$3
    order by revision desc limit 1`,[authority.ownerId,authority.scope,id])).rows[0]
  if(!row)throw forbidden()
  const saved=fromRow(row)
  this.assertOrigin(saved,authority)
  return saved
 }
 private async baseline(db:PoolClient,authority:BusinessResourceDraftAuthority,saved?:Saved){
  const {ownerId,scope}=authority,outer=await beginTeamConfigurationChange(db,ownerId,[scope]),team=outer[0]
  if(!team)throw new WorkError('teloa/dependency-unavailable','团队配置版本尚不可用。')
  const current=await this.ports.store.currentInTransaction(db,ownerId,scope)
  const baseVersion=current?.version??0,baseTeam=digest(team.snapshot),baseHead=team.head?.hash??null
  if(saved&&(saved.draft.baseVersion!==baseVersion||saved.draft.baseTeam!==baseTeam||saved.draft.baseHead!==baseHead))throw stale()
  return {outer,current,baseVersion,baseTeam,baseHead}
 }

 async save(authority:BusinessResourceDraftAuthority,value:unknown){
  const row=taskInput(value,['requestId','draftId','expectedRevision','title','patch','skills','applicationAdoption','knowledgeAdoption','teamResources','employeeChoices','connectorAdoption'])
  if(!uuid(row.requestId)||!revision(row.expectedRevision)||row.draftId!==undefined&&!uuid(row.draftId)||
    (row.draftId===undefined)!==(row.expectedRevision===0)||row.title!==undefined&&!title(row.title)||
    row.draftId===undefined&&!title(row.title)||
    row.patch===undefined&&row.skills===undefined&&row.applicationAdoption===undefined&&row.knowledgeAdoption===undefined&&
    row.teamResources===undefined&&row.employeeChoices===undefined&&row.connectorAdoption===undefined)throw invalid()
  const requestId=row.requestId,id=(row.draftId??requestId) as string,expectedRevision=row.expectedRevision,version=expectedRevision+1
  const patch=row.patch===undefined?undefined:readBusinessConfigurationPatchV2(row.patch)
  const skills=row.skills===undefined?undefined:skillEdits(row.skills,id,version)
  const applicationAdoption=row.applicationAdoption==null?row.applicationAdoption:readApplicationAdoptionSource(row.applicationAdoption)
  const knowledgeAdoption=row.knowledgeAdoption==null?row.knowledgeAdoption:readKnowledgeAdoptionSource(row.knowledgeAdoption)
  const teamResources=row.teamResources==null?row.teamResources:readMarketTeamResourceSelection({scope:authority.scope,entryIds:row.teamResources}).entryIds
  const connectorAdoption=row.connectorAdoption==null?row.connectorAdoption:readIndustryConnectorPreviewRequest(row.connectorAdoption)
  const requestHash=digest(row)
  return this.tx(authority,true,async db=>{
   const replay=(await db.query('select * from teloa_business_resource_drafts where owner_id=$1 and request_id=$2',[authority.ownerId,requestId])).rows[0]
   if(replay){
    if(replay.scope!==authority.scope||replay.request_hash!==requestHash)throw stale()
    const saved=fromRow(replay)
    this.assertOrigin(saved,authority)
    return summary(saved)
   }
   const prior=row.draftId===undefined?undefined:await this.latest(db,authority,id)
   if(prior&&(prior.receipt||prior.revision!==expectedRevision))throw stale()
   const {current,baseVersion,baseTeam,baseHead}=await this.baseline(db,authority,prior)
   let candidate=prior?.draft.candidate??null
   if(patch||skills?.length){
    if(!current||current.manifest.format!==businessConfigurationFormatV2)throw new WorkError('teloa/conflict','当前业务还没有可编辑的版本化业务配置。')
    candidate??=readBusinessConfigurationCandidateV2({...current.manifest,
     definitions:current.leaves.map(leaf=>({kind:leaf.kind,definition:JSON.parse(leaf.body)}))})
    if(patch)candidate=readBusinessConfigurationCandidateV2(mergeBusinessConfigurationPatch(candidate,patch),{deferReferences:true})
   }
   const author={sessionId:authority.sessionId,fingerprint:authority.fingerprint,project:authority.project}
   const selected=teamResources===undefined?prior?.draft.teamResources??null:teamResources
   const employeeChoices=row.employeeChoices===undefined?(teamResources===undefined?prior?.draft.employeeChoices:undefined):
    row.employeeChoices===null?undefined:readMarketEmployeeTemplateChoices(row.employeeChoices,selected??[])
   const connectors=connectorAdoption===undefined?prior?.draft.connectorAdoption:connectorAdoption
   const draft:Draft={
    title:(row.title??prior?.draft.title) as string,scope:authority.scope,baseVersion,baseTeam,baseHead,
    origin:prior?.draft.origin??author,author,instruction:authority.instruction!,
    candidate,skills:skills??prior?.draft.skills??[],
    applicationAdoption:applicationAdoption===undefined?prior?.draft.applicationAdoption??null:applicationAdoption,
    knowledgeAdoption:knowledgeAdoption===undefined?prior?.draft.knowledgeAdoption??null:knowledgeAdoption,
    teamResources:selected,...(employeeChoices?{employeeChoices}:{}),
    ...(connectors?{connectorAdoption:connectors}:{}),
   }
   const hash=digest(draft)
   await db.query(`insert into teloa_business_resource_drafts(owner_id,scope,draft_id,revision,request_id,request_hash,draft,draft_hash,updated_at)
    values($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[authority.ownerId,authority.scope,id,version,requestId,requestHash,JSON.stringify(draft),hash,this.identity.now()])
   return summary({id,revision:version,hash,draft,receipt:null})
  },{})
 }

 async read(authority:BusinessResourceDraftAuthority,value:unknown){
  const row=taskInput(value,['draftId','title','definitionId','installationId'])
  if(row.draftId!==undefined&&!uuid(row.draftId)||row.title!==undefined&&!title(row.title)||
    row.definitionId!==undefined&&!localId(row.definitionId)||row.installationId!==undefined&&!uuid(row.installationId)||
    row.draftId===undefined&&(row.definitionId!==undefined||row.installationId!==undefined)||
    row.draftId!==undefined&&row.title!==undefined)throw invalid()
  return this.tx(authority,false,async db=>{
   if(typeof row.draftId==='string'){
    const saved=await this.latest(db,authority,row.draftId)
    const definitions=saved.draft.candidate?.definitions??[]
    return {...summary(saved),
     definitions:row.definitionId===undefined?definitions.map(item=>({kind:item.kind,id:item.definition.id})):
      definitions.filter(item=>item.definition.id===row.definitionId),
     ...row.installationId===undefined?{}:{skill:saved.draft.skills.find(item=>item.input.installationId===row.installationId)??null},
    }
   }
   const result=await db.query(`select draft_id as "draftId",revision,draft->>'title' as title,updated_at as "updatedAt",receipt is not null as applied
    from (select distinct on (draft_id) * from teloa_business_resource_drafts where owner_id=$1 and scope=$2 order by draft_id,revision desc) latest
    where draft->'origin'->'project'->>'projectId' is not distinct from $3::text and ($4::text is null or draft->>'title'=$4)
    order by updated_at desc,draft_id limit 31`,[authority.ownerId,authority.scope,authority.project.projectId,row.title??null])
   return {scope:authority.scope,items:result.rows.slice(0,30),hasMore:result.rows.length>30}
  })
 }

 async versions(authority:BusinessResourceDraftAuthority,value:unknown){
  const {mode,loadId,itemInstanceId,cursor,query,kind}=taskInput(value,['mode','loadId','itemInstanceId','cursor','query','kind'])
  const teamCandidates=mode==='team-resource-candidates',applicationCandidates=mode==='application-candidates'
  if(typeof mode!=='string'||!['packages','applications','application-candidates','application-history','knowledge','knowledge-history','team-resource-candidates','connector-candidates'].includes(mode)||
   (mode==='packages'||teamCandidates?loadId!==undefined:!uuid(loadId))||
   (applicationCandidates?!uuid(itemInstanceId):itemInstanceId!==undefined)||
   (teamCandidates?kind!=='role'&&!isMarketTeamResourceKind(kind):kind!==undefined)||
   cursor!==undefined&&(!uuid(cursor)||!['packages','application-candidates','application-history','team-resource-candidates'].includes(mode))||
   query!==undefined&&!teamCandidates&&!applicationCandidates||
   query!==undefined&&(typeof query!=='string'||query.length>200))throw invalid()
  const {ownerId,scope}=authority
  if(!ownerId||!isBusinessScopeKey(scope)||scope==='general')throw forbidden()
  const actor={ownerId,scopeIds:[scope]}
  await authority.assertCurrent()
  let result:object
  switch(mode){
   case 'packages':{
    const {rows}=await this.pool.query(`select l.id as "loadId",l.template_title title,l.template_version version
     from teloa_industry_loads l
     join teloa_market_contents c on c.owner_id=l.owner_id and c.id=l.content_id and c.content_hash=l.content_hash
     where l.owner_id=$1 and l.scope=$2 and l.status='active' and c.metadata->>'format'='teloa.business-package/v5'
      and ($3::uuid is null or l.id>$3::uuid) order by l.id limit 21`,[ownerId,scope,cursor??null])
    result={items:rows.slice(0,20),nextCursor:rows.length>20?rows[19]!.loadId:null}
    break
   }
   case 'applications':{
    const {items}=await this.ports.applications.directory(actor,{loadId})
    result={items:items.map(({original,current,...item})=>({...item,original:applicationVersion(original),current:applicationVersion(current)}))}
    break
   }
   case 'application-candidates':{
    const {items,nextCursor}=await this.ports.applications.candidates(actor,{loadId,itemInstanceId,cursor,query})
    result={items:items.map(applicationVersion),nextCursor}
    break
   }
   case 'application-history':{
    const {items,nextBefore}=await this.ports.applications.history(actor,{loadId,before:cursor})
    result={items:items.map(({requestId,createdAt,preview})=>({requestId,createdAt,changes:preview.changes.map(change=>({
     loadId:change.loadId,itemInstanceId:change.itemInstanceId,title:change.title,
     from:change.current.definition.version,to:change.target.definition.version,
    }))})),nextCursor:nextBefore}
    break
   }
   case 'knowledge':{
    const {items,candidates,versions,targets}=await this.ports.knowledge.directory(actor,{loadId})
    const releases=new Map(versions.map(row=>[row.resourceId,row.version]))
    result={items:items.map(({original,current,...item})=>({...item,originalResourceId:original.id,currentResourceId:current.id})),
     candidates:candidates.map(row=>({resourceId:row.id,title:row.title,version:releases.get(row.id),state:row.status})),targets}
    break
   }
   case 'knowledge-history':{
    const {items}=await this.ports.knowledge.history(actor,{loadId})
    result={items:items.map(({requestId,createdAt,preview})=>({requestId,createdAt,changes:preview.changes.map(change=>({
     loadId:change.loadId,itemInstanceId:change.itemInstanceId,title:change.title,
     from:change.currentPublishedVersion,to:change.targetPublishedVersion,
    }))}))}
    break
   }
   case 'team-resource-candidates':{
    const {items,nextCursor}=await this.ports.library.list(ownerId,{kind,cursor,query,limit:20})
    result={items:items.filter(item=>item.identity).map(({id,title,kind,identity,version})=>({entryId:id,title,kind,identity,version})),nextCursor}
    break
   }
   case 'connector-candidates':{
    result=await this.ports.loads.connectorCandidates(ownerId,{loadId},scope)
    break
   }
   default:throw invalid()
  }
  await authority.assertCurrent()
  return {scope,...result}
 }

 private async inspect(db:PoolClient,authority:BusinessResourceDraftAuthority,saved:Saved,lock=false){
  const {draft,id,revision,hash}=saved,{current,outer}=await this.baseline(db,authority,saved)
  const {candidate}=draft
  const configuration=candidate?await inspectBusinessConfigurationCandidate(db,authority.ownerId,this.ports.definitions,candidate,current):null
  if(configuration?.impact.blocked)throw new WorkError('teloa/conflict','本次关联编辑与已有记录不兼容。',{impact:configuration.impact})
  const management={scope:authority.scope,assertCurrent:()=>authority.assertCurrent(db)}
  const teamResources=draft.teamResources?await this.ports.loads.prepareMarketTeamResourcesInTransaction(db,authority.ownerId,
   {scope:authority.scope,entryIds:draft.teamResources},management.assertCurrent,{mode:'all',...(lock?{outer}:{}),...(candidate?{candidate}:{})}):null
  const definitions=new Map(candidate?.definitions.map(item=>[item.kind+':'+item.definition.id,item]))
  const skills=[]
  for(const {input,requires} of draft.skills){
   for(const required of requires){
    const found=definitions.get(required.kind+':'+required.id)
    if(!found)throw new WorkError('teloa/conflict','技能“'+input.title+'”需要候选配置中的 '+required.kind+' '+required.id+'。')
    if(found.kind==='object-type')for(const field of required.fields??[]){
     if(!found.definition.fields.some(item=>item.name===field))throw new WorkError('teloa/conflict','技能“'+input.title+'”需要对象 '+required.id+' 的字段 '+field+'。')
    }
   }
   const states=await this.ports.edits.basisInTransaction(db,authority.ownerId,input,management)
   skills.push({input,requires,states})
  }
  if(skills.reduce((count,skill)=>count+skill.states.length,0)>100)throw new WorkError('teloa/invalid-input','单次关联变更最多采用 100 项 Skill。')
  const actor={ownerId:authority.ownerId,scopeIds:[authority.scope]},options={lock,outer}
  const applications=draft.applicationAdoption?await this.ports.applications.prepareInTransaction(db,actor,draft.applicationAdoption,options):null
  const knowledge=draft.knowledgeAdoption?await this.ports.knowledge.prepareInTransaction(db,actor,draft.knowledgeAdoption,options):null
  const connectors=draft.connectorAdoption?await this.ports.loads.previewConnectorAdoptionInTransaction(db,authority.ownerId,authority.scope,draft.connectorAdoption,outer):null
  const replacedLoads=new Set(teamResources?.replacedLoadIds)
  if(connectors){
   if(replacedLoads.has(connectors.loadId))throw new WorkError('teloa/conflict','同一草稿中两项变更会替换同一个业务包，请先核对采用范围。')
   replacedLoads.add(connectors.loadId)
  }
  if(replacedLoads.size){
   const affected=[...skills.flatMap(skill=>skill.states),...(applications?.preview?.changes??[]),...(knowledge?.preview.changes??[])]
   if(affected.some(item=>replacedLoads.has(item.loadId)))throw new WorkError('teloa/conflict','当前草稿会替换另一项修改引用的资源实例，请先核对依赖版本。')
  }
  if(!configuration?.changes.rows.length&&!skills.length&&!applications&&!knowledge&&!teamResources&&!connectors)throw new WorkError('teloa/conflict','此草稿还没有可采用的资源修改。')
  const previewDigest=digest([id,revision,hash,configuration?.dependencyHash??null,applications?.preview?.impactDigest??null,
   knowledge?.preview.impactDigest??null,teamResources?.preview.previewHash??null,authority.fingerprint,authority.project,authority.instruction,
   ...(connectors?[connectors.previewHash]:[])])
  return {configuration,skills,applications,knowledge,teamResources,connectors,outer,management,previewDigest}
 }
 async preview(authority:BusinessResourceDraftAuthority,value:unknown){
  const row=taskInput(value,['draftId','expectedRevision'])
  if(!uuid(row.draftId)||!revision(row.expectedRevision)||!row.expectedRevision)throw invalid()
  return this.tx(authority,true,async db=>{
   const saved=await this.latest(db,authority,row.draftId as string)
   if(saved.revision!==row.expectedRevision||saved.receipt)throw stale()
   const {configuration,skills,applications,knowledge,teamResources,connectors,previewDigest}=await this.inspect(db,authority,saved)
   return {...summary(saved),configuration,previewDigest,teamResourceChanges:teamResources?.preview.items??[],
    ...(connectors?{connectorChanges:connectors}:{}),
    applicationChanges:applications?.preview?.changes.map(({current,target,...change})=>({
     loadId:change.loadId,itemInstanceId:change.itemInstanceId,title:change.title,
     current:applicationVersion(current),target:applicationVersion(target),employees:change.employees,
    }))??[],
    knowledgeChanges:knowledge?.preview.changes.map(change=>({
     loadId:change.loadId,itemInstanceId:change.itemInstanceId,title:change.title,
     from:change.currentPublishedVersion,to:change.targetPublishedVersion,available:change.available,employees:change.employees,
    }))??[],
    skillChanges:skills.map(({input,requires,states})=>({
    installationId:input.installationId,originalBundleHash:input.expectedBundleHash,title:input.title,description:input.description,
    bodyHash:digest(input.body),bodyExcerpt:input.body.slice(0,800),requires,usages:states,
   }))}
  },{})
 }

 async apply(authority:BusinessResourceDraftAuthority,value:unknown):Promise<Receipt>{
  const row=taskInput(value,['draftId','expectedRevision','previewDigest'])
  if(!uuid(row.draftId)||!revision(row.expectedRevision)||!row.expectedRevision||!hash(row.previewDigest))throw invalid()
  const id=row.draftId,version=row.expectedRevision,previewDigest=row.previewDigest
  const load=async(db:PoolClient)=>{
   const saved=await this.latest(db,authority,id)
   if(saved.revision!==version||saved.receipt&&saved.receipt.previewDigest!==previewDigest)throw stale()
   return saved
  }
  const check=async(db:PoolClient,saved:Saved,lock=false)=>{
   const checked=await this.inspect(db,authority,saved,lock)
   if(checked.previewDigest!==previewDigest)throw stale()
   return checked
  }
  const fixed=await this.tx(authority,true,async db=>{
   const saved=await load(db)
   if(!saved.receipt&&saved.draft.skills.length)await check(db,saved)
   return saved
  },{})
  if(fixed.receipt)return fixed.receipt
  const submit=async()=>{
   // 先准备固定的 Skill 工件，采用仍在最终事务中提交。
   const targets=new Map<string,string>(),management={scope:authority.scope,assertCurrent:()=>authority.assertCurrent()}
   for(const {input} of fixed.draft.skills){
    const prepared=await this.ports.edits.save(authority.ownerId,input,management)
    targets.set(input.installationId,prepared.installation.id)
   }
   const adoptionId=childId(id,version,'adoption')
   const applicationId=childId(id,version,'application-adoption')
   const knowledgeId=childId(id,version,'knowledge-adoption')
   const marketId=childId(id,version,'team-resources')
   const connectorId=childId(id,version,'connector-adoption')
   return this.tx(authority,true,async db=>{
    const {ownerId,scope}=authority,actor={ownerId,scopeIds:[scope]}
    const saved=await load(db)
    if(saved.receipt)return saved.receipt
    const checked=await check(db,saved,true),{configuration,outer}=checked
    let skills:SkillAdoptionReceipt|null=null
    if(checked.skills.length){
     const states=checked.skills.flatMap(skill=>skill.states).sort((a,b)=>(a.loadId+':'+a.itemInstanceId).localeCompare(b.loadId+':'+b.itemInstanceId))
     const source=readSkillAdoptionSource({kind:'select',changes:states.map(state=>({
      loadId:state.loadId,itemInstanceId:state.itemInstanceId,targetInstallationId:targets.get(state.current.installationId),
     }))})
     const preview=await this.ports.adoptions.previewInTransaction(db,ownerId,source,checked.management)
     if(digest(preview.changes.map(({target:_target,...state})=>state))!==digest(states))throw stale()
     skills=await this.ports.adoptions.changeInTransaction(db,ownerId,{requestId:adoptionId,source,expectedImpactDigest:preview.impactDigest},checked.management,outer)
    }
    const adopted=configuration?.changes.rows.length&&saved.draft.candidate?await this.ports.configuration.applyCandidateInTransaction(db,actor,{
     requestId:childId(id,version,'configuration'),draftId:childId(id,version,'candidate'),baseVersion:saved.draft.baseVersion,
     candidate:saved.draft.candidate,dependencyHash:configuration.dependencyHash,
    },outer,authority.signal):null
    const applicationAdoption=checked.applications?await this.ports.applications.commitInTransaction(db,ownerId,checked.applications,applicationId):null
    const knowledgeAdoption=checked.knowledge?await this.ports.knowledge.commitInTransaction(db,ownerId,checked.knowledge,knowledgeId):null
    const connectorAdoption=checked.connectors&&saved.draft.connectorAdoption?await this.ports.loads.adoptConnectorsInTransaction(
     db,ownerId,scope,connectorId,saved.draft.connectorAdoption,checked.connectors.previewHash,outer):null
    const teamResources=checked.teamResources?await checked.teamResources.commit(marketId,checked.teamResources.preview.previewHash,saved.draft.employeeChoices):null
    const instruction=authority.instruction!
    const conversation={sessionId:authority.sessionId,instructionId:instruction.messageId,instructionSeq:instruction.seq}
    const [team]=await finishTeamConfigurationChange(db,outer,{kind:'business-configuration',requestId:childId(id,version,'apply'),conversation},this.identity.now())
    if(!team)throw corrupt()
    const result:Receipt={draftId:id,revision:version,scope,previewDigest,teamVersion:team.version,configuration:adopted,skills,
     applicationAdoption,knowledgeAdoption,teamResources,
     ...(connectorAdoption?{connectorAdoption:{requestId:connectorId,loadId:connectorAdoption.superseded.id,successorLoadId:connectorAdoption.successor.id}}:{}),
     appliedBy:{ownerId,...conversation}}
    const updated=await db.query(`update teloa_business_resource_drafts set receipt=$5,receipt_hash=$6,updated_at=$7
     where owner_id=$1 and scope=$2 and draft_id=$3 and revision=$4 and receipt is null`,[ownerId,scope,id,version,JSON.stringify(result),digest(result),this.identity.now()])
    if(updated.rowCount!==1)throw stale()
    return result
   },{...(targets.size?{skill:adoptionId}:{}),...(fixed.draft.applicationAdoption?{application:applicationId}:{}),
    ...(fixed.draft.knowledgeAdoption?{knowledge:knowledgeId}:{}),...(fixed.draft.teamResources?{market:marketId}:{}),
    ...(fixed.draft.connectorAdoption?{connector:connectorId}:{})})
  }
  return fixed.draft.skills.length&&this.ports.syncSkillAvailability?this.ports.syncSkillAvailability(submit):submit()
 }
}
