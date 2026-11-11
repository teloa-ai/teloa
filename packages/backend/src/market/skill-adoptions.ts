import {createHash,randomUUID} from 'node:crypto'
import type {Pool,PoolClient} from 'pg'
import {WorkError,isRecord,isBusinessScopeKey,readSkillAdoptionSource,readSkillAdoptionCommand,readSkillAdoptionState,readSkillAdoptionPreview,readSkillAdoptionReceipt,skillAdoptionCanonical as stable,skillAdoptionKey as key,assertIndustryModelsReady,industryResourceModelDependencies,type IndustryModelProbe,type SkillAdoptionChoice,type SkillAdoptionItem,type SkillAdoptionSource,type SkillAdoptionState,type SkillAdoptionVersion,type SkillAdoptionEffect,type SkillAdoptionPreview,type SkillAdoptionCommand,type SkillAdoptionReceipt} from '@teloa/contract'
import {readStoredSkillInstallation,type SkillInstallation} from './skill-installations.ts'
import {readStoredSkillAvailability} from './skill-availability.ts'
import {readStoredRole} from '../work/roles.ts'
import {lockActiveSkillUsageLoads} from './skill-usage-load-lock.ts'
import {resolveSkillAdoptionRestoration} from './skill-adoption-lineage.ts'
import {beginTeamConfigurationChangeForLoads,finishTeamConfigurationChange,type TeamConfigurationChangeSet} from '../work/team-configuration-revisions.ts'

const sha=(value:unknown)=>createHash('sha256').update(stable(value)).digest('hex')
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const corrupt=()=>new WorkError('teloa/storage-corrupt','团队技能采用记录不一致，已停止操作。')
const conflict=()=>new WorkError('teloa/version-conflict','团队技能采用或依赖状态已变化，请重新预览。')
const owner=(v:string)=>{if(typeof v!=='string'||!v.trim()||v.length>128)throw new WorkError('teloa/forbidden','需要有效的本人身份。')}
const exact=(v:unknown,keys:string[])=>{if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw new WorkError('teloa/invalid-input','团队技能采用请求格式不正确。');return v}
const impact=(preview:Omit<SkillAdoptionPreview,'impactDigest'>)=>sha(preview)
export async function lockSkillAdoptionRequest(db:PoolClient,ownerId:string,requestId:string):Promise<void>{
 await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[stable(['skill-adoption-request',ownerId,requestId])])
}
export type SkillRestorationVerification={allowUnavailableModels?:boolean}
type VerifyTarget=(db:PoolClient,ownerId:string,installation:SkillInstallation,options?:SkillRestorationVerification)=>Promise<void|{modelsReady:boolean}>
export type PreparedTeamSkillRestoration={previews:SkillAdoptionPreview[]}
const restorations=new WeakMap<PreparedTeamSkillRestoration,{service:SkillAdoptionService;db:PoolClient;owner:string;transaction:string;previews:SkillAdoptionPreview[];digest:string}>()
type PlanOptions={outer?:TeamConfigurationChangeSet;preserveAvailability?:boolean;deferCompatible?:boolean}
type UsageRecord={state:SkillAdoptionState;source:Record<string,unknown>}
/** 宿主固定的管理范围；页面或模型请求不能提交回调。 */
export type SkillAdoptionManagement={scope:string;assertCurrent:()=>Promise<void>}
const assertScope=(management:SkillAdoptionManagement|undefined,changes:readonly {scope:string}[])=>{
 if(management&&(!isBusinessScopeKey(management.scope)||management.scope==='general'||typeof management.assertCurrent!=='function'||changes.some(row=>row.scope!==management.scope)))throw new WorkError('teloa/forbidden','只能维护当前业务的技能采用。')
}

/** 每次采用追加一个可恢复批次；全局默认选择、员工技能声明和授权均不在这个事务中修改。 */
export class SkillAdoptionService{
 readonly pool:Pool;readonly identity:{now:()=>string};readonly verifyTarget:VerifyTarget|undefined;readonly models:IndustryModelProbe|undefined
 constructor(pool:Pool,identity:{now:()=>string},verifyTarget?:VerifyTarget,models?:IndustryModelProbe){this.pool=pool;this.identity=identity;this.verifyTarget=verifyTarget;this.models=models}
 private async tx<T>(readOnly:boolean,fn:(db:PoolClient)=>Promise<T>,management?:SkillAdoptionManagement):Promise<T>{assertScope(management,[]);await management?.assertCurrent();const db=await this.pool.connect();try{await db.query(readOnly?'begin isolation level repeatable read read only':'begin');const result=await fn(db);await management?.assertCurrent();await db.query('commit');return result}catch(error){await db.query('rollback').catch(()=>{});if(error instanceof WorkError)throw error;throw new WorkError('teloa/storage-unavailable','团队技能采用操作未完成。')}finally{db.release()}}
 private async installations(db:PoolClient,ownerId:string,ids:string[],lock=false){
  const rows=(await db.query(`select * from teloa_skill_installations where owner_id=$1 and id=any($2::uuid[]) order by id ${lock?'for share':''}`,[ownerId,ids])).rows,result=new Map<string,SkillInstallation>()
  for(const row of rows){const saved=readStoredSkillInstallation(row,ownerId);if(saved.state!=='installed')throw new WorkError('teloa/conflict','技能尚未安装完成。');result.set(saved.id,saved)}
  if(result.size!==new Set(ids).size)throw new WorkError('teloa/forbidden','技能安装不存在或不属于当前本人。')
  return result
 }
 private async versions(db:PoolClient,ownerId:string,installed:Map<string,SkillInstallation>,lock=false){
  const rows=(await db.query(`select * from teloa_skill_install_availability where owner_id=$1 and installation_id=any($2::uuid[]) order by installation_id ${lock?'for share':''}`,[ownerId,[...installed.keys()]])).rows,result=new Map<string,SkillAdoptionVersion>()
  for(const row of rows){const availability=readStoredSkillAvailability(row,ownerId),saved=installed.get(availability.installationId);if(!saved)throw corrupt();result.set(saved.id,{installationId:saved.id,nativeName:saved.native.name,resourceId:saved.source.resourceId,resourceVersion:saved.source.resourceVersion,installationVersion:saved.version,bundleHash:saved.bundleHash,trustHash:saved.trustHash??null,publisher:saved.trust?.publisher??null,availability:availability.availability,availabilityVersion:availability.version})}
  if(result.size!==installed.size)throw corrupt();return result
 }
 /** 团队布局恢复核验固定工件；运行条件缺失只影响就绪状态，不能掩盖文件或来源损坏。 */
 async inspectRestorationVersionsInTransaction(db:PoolClient,ownerId:string,ids:string[],targets:ReadonlySet<string>,lock=false){
  owner(ownerId)
  let installed=await this.installations(db,ownerId,[...new Set(ids)])
  if(lock){for(const name of [...new Set([...installed.values()].map(i=>i.native.name))].sort())await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[stable(['skill-install-name',ownerId,name])]);installed=await this.installations(db,ownerId,[...installed.keys()],true)}
  if([...targets].some(id=>!installed.has(id)))throw new WorkError('teloa/forbidden','目标技能不属于本次恢复范围。')
  const versions=await this.versions(db,ownerId,installed,lock),result=new Map<string,{installation:SkillInstallation;version:SkillAdoptionVersion;modelsReady:boolean}>()
  if(targets.size&&!this.verifyTarget)throw new WorkError('teloa/source-unavailable','目标技能的固定来源核验尚未接入。')
  for(const installation of installed.values()){
   const verified=targets.has(installation.id)?await this.verifyTarget!(db,ownerId,installation,{allowUnavailableModels:true}):undefined
   result.set(installation.id,{installation,version:versions.get(installation.id)!,modelsReady:verified?.modelsReady??true})
  }
  return result
 }
 private async usages(db:PoolClient,ownerId:string,items:SkillAdoptionItem[],lock=false):Promise<UsageRecord[]>{
  const rows=(await db.query(`select u.*,l.scope,l.template_title,l.relations,l.source_snapshot,i.local_id,i.title,i.version,coalesce(b.title,l.template_title) as team_title
   from teloa_skill_install_usages u join teloa_industry_loads l on l.owner_id=u.owner_id and l.id=u.load_id
   join teloa_industry_load_items i on i.load_id=l.id and i.instance_id=u.item_instance_id and i.kind='skill'
   left join teloa_business_scopes b on b.owner_id=l.owner_id and b.scope=l.scope
   where u.owner_id=$1 and l.status='active' and i.status='pending-adapter' and (u.load_id,u.item_instance_id) in (select * from unnest($2::uuid[],$3::uuid[]))
   order by u.load_id,u.item_instance_id ${lock?'for update of u for share of l,i':''}`,[ownerId,items.map(i=>i.loadId),items.map(i=>i.itemInstanceId)])).rows
  if(rows.length!==items.length)throw new WorkError('teloa/conflict','所选团队技能已卸载、未准备或不属于当前本人。')
  const installed=await this.installations(db,ownerId,rows.map(r=>r.installation_id),lock),versions=await this.versions(db,ownerId,installed,lock)
  const entries=rows.map(row=>{
   if(row.usage_hash!==sha([ownerId,row.load_id,row.item_instance_id,row.installation_id])||!uuid(row.adoption_revision)||!Array.isArray(row.relations)||!isRecord(row.source_snapshot)||!Array.isArray(row.source_snapshot.resources))throw corrupt()
   const source=row.source_snapshot.resources.find((r:unknown)=>isRecord(r)&&r.localId===row.local_id)
   if(!isRecord(source)||source.kind!=='skill'||source.title!==row.title||source.version!==row.version)throw corrupt()
   const roleItems:string[]=row.relations.flatMap((r:unknown)=>{if(!isRecord(r)||r.kind!=='role-skill'||r.to!==row.item_instance_id)return [];if(!uuid(r.from))throw corrupt();return [r.from]})
   return {row,source,roleItems}
  })
  const pairs=[...new Map(entries.flatMap(({row,roleItems})=>roleItems.map(item=>[key({loadId:row.load_id,itemInstanceId:item}),{loadId:row.load_id,itemInstanceId:item}] as const))).values()]
  if(pairs.length>1000)throw new WorkError('teloa/conflict','团队技能影响员工超过单次核对上限。')
  const roleRows=pairs.length?(await db.query(`select r.*,ri.load_id,ri.instance_id as item_instance_id from teloa_industry_load_items ri join teloa_industry_role_instances x on x.item_instance_id=coalesce(ri.carried_from,ri.instance_id) join teloa_roles r on r.owner_id=x.owner_id and r.id=x.role_id
   where x.owner_id=$1 and ri.kind='role' and x.phase in ('prepared','needs-recovery') and (ri.load_id,ri.instance_id) in (select * from unnest($2::uuid[],$3::uuid[]))
   order by ri.load_id,ri.instance_id,r.id limit 1001 ${lock?'for share of ri,x,r':''}`,[ownerId,pairs.map(pair=>pair.loadId),pairs.map(pair=>pair.itemInstanceId)])).rows:[]
  if(roleRows.length>1000)throw new WorkError('teloa/conflict','团队技能影响员工超过单次核对上限。')
  const employees=new Map(roleRows.map(row=>[key({loadId:row.load_id,itemInstanceId:row.item_instance_id}),readStoredRole(row)]))
  return entries.map(({row,source,roleItems})=>{
   const roles=[...new Map(roleItems.flatMap(item=>{const role=employees.get(key({loadId:row.load_id,itemInstanceId:item}));return role?[[role.id,role] as const]:[]})).values()].sort((a,b)=>a.id.localeCompare(b.id))
   // 包内工作同样沿 role-skill 调用；员工未声明普通对话技能也属于实际影响方。
   return {state:readSkillAdoptionState({loadId:row.load_id,itemInstanceId:row.item_instance_id,scope:row.scope,teamTitle:row.team_title,title:row.title,revision:row.adoption_revision,current:versions.get(row.installation_id),employees:roles.map(role=>({id:role.id,name:role.name,version:role.version}))}),source}
  })
 }
 private async assertCompatible(db:PoolClient,ownerId:string,changes:SkillAdoptionEffect[],lock:boolean){
  const replacements=new Map(changes.map(change=>[key(change),change.target.installationId]))
  const contexts=[...new Map(changes.flatMap(change=>change.employees.map(employee=>[stable([change.scope,employee.id,change.current.nativeName]),{scope:change.scope,roleId:employee.id,nativeName:change.current.nativeName}] as const))).values()]
  if(!contexts.length)return
  if(contexts.length>100000)throw new WorkError('teloa/conflict','团队技能影响关系超过单次核对上限。')
  for(let offset=0;offset<contexts.length;offset+=1000){
  const batch=contexts.slice(offset,offset+1000)
  const rows=(await db.query(`select l.id as load_id,l.scope,l.relations,r.role_id,ri.instance_id as role_item,s.native_name,i.instance_id,i.status,u.installation_id,u.usage_hash,u.adoption_revision
    from teloa_industry_loads l join teloa_industry_load_items ri on ri.load_id=l.id and ri.kind='role'
    join teloa_industry_role_instances r on r.owner_id=l.owner_id and r.item_instance_id=coalesce(ri.carried_from,ri.instance_id)
    join teloa_industry_load_items i on i.load_id=l.id and i.kind='skill'
    join teloa_skill_install_usages u on u.owner_id=l.owner_id and u.load_id=l.id and u.item_instance_id=i.instance_id
    join teloa_skill_installations s on s.owner_id=u.owner_id and s.id=u.installation_id
    where r.owner_id=$1 and l.status='active' and r.phase in ('prepared','needs-recovery') and (r.role_id,l.scope,s.native_name) in (select * from unnest($2::uuid[],$3::text[],$4::text[]))
    order by l.id,i.instance_id,r.role_id limit 10001 ${lock?'for share of l,ri,r,i,u':''}`,[ownerId,batch.map(context=>context.roleId),batch.map(context=>context.scope),batch.map(context=>context.nativeName)])).rows
  if(rows.length>10000)throw new WorkError('teloa/conflict','员工技能采用关系超过本次核对上限。')
  const projected=new Map<string,Set<string>>()
  for(const row of rows){
    if(!uuid(row.load_id)||!uuid(row.role_item)||!uuid(row.instance_id)||!Array.isArray(row.relations))throw corrupt()
    if(!row.relations.some((link:unknown)=>isRecord(link)&&link.kind==='role-skill'&&link.from===row.role_item&&link.to===row.instance_id))continue
    if(row.status!=='pending-adapter'||!uuid(row.installation_id)||!uuid(row.adoption_revision)||row.usage_hash!==sha([ownerId,row.load_id,row.instance_id,row.installation_id]))throw corrupt()
    const context=stable([row.scope,row.role_id,row.native_name]),installations=projected.get(context)??new Set<string>()
    installations.add(replacements.get(key({loadId:row.load_id,itemInstanceId:row.instance_id}))??row.installation_id);projected.set(context,installations)
    if(installations.size>1)throw new WorkError('teloa/conflict','本次采用会让同一员工在此团队使用同名技能的不同安装，请将相关采用项一起切换到同一安装。')
  }
  }
 }
 private async receipt(db:PoolClient,ownerId:string,requestId:string):Promise<{receipt:SkillAdoptionReceipt;command:SkillAdoptionCommand}|undefined>{
  const row=(await db.query('select * from teloa_skill_adoption_requests where owner_id=$1 and request_id=$2',[ownerId,requestId])).rows[0];if(!row)return undefined
  try{
   const command=readSkillAdoptionCommand(row.request_spec),receipt=readSkillAdoptionReceipt(row.receipt),{impactDigest,...body}=receipt.preview
   if(command.requestId!==requestId||receipt.requestId!==requestId||receipt.ownerId!==ownerId||stable(command.source)!==stable(receipt.preview.source)||command.expectedImpactDigest!==impactDigest||impact(body)!==impactDigest||row.receipt_digest!==sha(receipt)||!(row.created_at instanceof Date)||row.created_at.toISOString()!==receipt.createdAt)throw corrupt()
   const refs=(await db.query('select installation_id from teloa_skill_adoption_history_refs where owner_id=$1 and request_id=$2 order by installation_id',[ownerId,requestId])).rows.map(r=>r.installation_id)
   if(stable(refs)!==stable([...new Set(receipt.preview.changes.flatMap(c=>[c.current.installationId,c.target.installationId]))].sort()))throw corrupt()
   return {receipt,command}
  }catch{throw corrupt()}
 }
 private async plan(db:PoolClient,ownerId:string,source:SkillAdoptionSource,lock=false,management?:SkillAdoptionManagement,options:PlanOptions={}):Promise<{preview:SkillAdoptionPreview;targets:SkillInstallation[];configurationChanges:Awaited<ReturnType<typeof beginTeamConfigurationChangeForLoads>>}>{
  const restore=source.kind==='restore'?await this.receipt(db,ownerId,source.requestId):undefined
  if(source.kind==='restore'&&!restore)throw new WorkError('teloa/not-found','原团队技能采用批次不存在。')
  const restored=restore?await resolveSkillAdoptionRestoration(db,ownerId,restore.receipt):undefined
  const changes=source.kind==='select'?source.changes:restored!
  const configurationChanges=lock?await beginTeamConfigurationChangeForLoads(db,ownerId,changes.map(change=>change.loadId),options.outer):[]
  if(lock)await lockActiveSkillUsageLoads(db,ownerId,changes.map(change=>change.loadId))
  let targetInstallations=await this.installations(db,ownerId,changes.map(c=>c.targetInstallationId))
  if(lock){for(const name of [...new Set([...targetInstallations.values()].map(i=>i.native.name))].sort())await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[stable(['skill-install-name',ownerId,name])]);targetInstallations=await this.installations(db,ownerId,changes.map(c=>c.targetInstallationId),true)}
  const states=await this.usages(db,ownerId,changes,lock),targets=await this.versions(db,ownerId,targetInstallations,lock),effects=[]
  assertScope(management,states.map(row=>row.state))
  for(const change of changes){
   const found=states.find(s=>key(s.state)===key(change));if(!found)throw corrupt()
   const {state}=found,target=targets.get(change.targetInstallationId)!;if(state.current.nativeName!==target.nativeName)throw new WorkError('teloa/conflict','目标安装不是同名技能，请重新选择。')
   if(state.current.installationId===target.installationId)throw new WorkError('teloa/conflict','所选团队已经采用此技能版本。')
   if(!options.preserveAvailability&&target.availability!=='enabled')throw new WorkError('teloa/conflict','目标技能已停用，请先恢复后再采用。')
   if(restored){const original=restored.find(row=>key(row)===key(state));if(!original||original.revision!==state.revision||original.installationId!==state.current.installationId)throw new WorkError('teloa/version-conflict','原批次之后的团队采用已被修改，不能覆盖后续修改。')}
   await assertIndustryModelsReady(industryResourceModelDependencies('skill',found.source.modelDependencies).modelDependencies,this.models)
   effects.push({...state,target})
  }
  if(!options.deferCompatible)await this.assertCompatible(db,ownerId,effects,lock)
  // 恢复跨越整包升级后，当前加载／实例编号的顺序可能与原批次不同。
  // 摘要必须按契约返回的规范顺序计算，才能核验历史与重放同一请求。
  effects.sort((a,b)=>key(a).localeCompare(key(b)))
  const body={ownerId,source,changes:effects},preview=readSkillAdoptionPreview({...body,impactDigest:impact(body)})
  return {preview,targets:[...targetInstallations.values()],configurationChanges}
 }
 private async persist(db:PoolClient,ownerId:string,command:SkillAdoptionCommand,preview:SkillAdoptionPreview,createdAt:string):Promise<SkillAdoptionReceipt>{
   const changes=preview.changes,results=changes.map(change=>({loadId:change.loadId,itemInstanceId:change.itemInstanceId,revision:randomUUID()}))
   const changed=await db.query(`update teloa_skill_install_usages u set installation_id=v.installation,usage_hash=v.hash,adoption_revision=v.revision
    from unnest($2::uuid[],$3::uuid[],$4::uuid[],$5::text[],$6::uuid[],$7::uuid[]) v(load,item,installation,hash,revision,expected)
    where u.owner_id=$1 and u.load_id=v.load and u.item_instance_id=v.item and u.adoption_revision=v.expected`,
    [ownerId,changes.map(c=>c.loadId),changes.map(c=>c.itemInstanceId),changes.map(c=>c.target.installationId),changes.map(c=>sha([ownerId,c.loadId,c.itemInstanceId,c.target.installationId])),results.map(r=>r.revision),changes.map(c=>c.revision)])
   if(changed.rowCount!==changes.length)throw conflict()
   const receipt=readSkillAdoptionReceipt({ownerId,requestId:command.requestId,preview,results,createdAt})
   await db.query('insert into teloa_skill_adoption_requests(owner_id,request_id,request_spec,receipt,receipt_digest,created_at) values($1,$2,$3,$4,$5,$6)',[ownerId,command.requestId,JSON.stringify(command),JSON.stringify(receipt),sha(receipt),createdAt])
   await db.query('insert into teloa_skill_adoption_history_refs(owner_id,request_id,installation_id) select $1,$2,unnest($3::uuid[])',[ownerId,command.requestId,[...new Set(changes.flatMap(c=>[c.current.installationId,c.target.installationId]))].sort()])
  return receipt
 }
 /** 团队恢复按有界批次准备，跨批先验证全部最终采用，不提交中间团队修订。 */
 async prepareTeamRestorationInTransaction(db:PoolClient,ownerId:string,scope:string,choices:SkillAdoptionChoice[],lock=false,outer?:TeamConfigurationChangeSet):Promise<PreparedTeamSkillRestoration>{
  owner(ownerId)
  if(!isBusinessScopeKey(scope)||!choices.length||choices.length>10000||new Set(choices.map(key)).size!==choices.length)throw new WorkError('teloa/invalid-input','团队技能恢复范围不正确。')
  const management=scope==='general'?undefined:{scope,assertCurrent:async()=>{}},ordered=[...choices].sort((a,b)=>key(a).localeCompare(key(b))),previews:SkillAdoptionPreview[]=[],targets=new Map<string,SkillInstallation>()
  // 全部目标名称锁先排序获取，防止不同批次交叉取同名安装锁。
  if(lock){
   if(!outer)throw new WorkError('teloa/forbidden','团队技能恢复需要外层团队事务。')
   await beginTeamConfigurationChangeForLoads(db,ownerId,ordered.map(row=>row.loadId),outer)
   await lockActiveSkillUsageLoads(db,ownerId,ordered.map(row=>row.loadId))
   const installed=await this.installations(db,ownerId,ordered.map(row=>row.targetInstallationId))
   for(const name of [...new Set([...installed.values()].map(i=>i.native.name))].sort())await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[stable(['skill-install-name',ownerId,name])])
  }
  for(let offset=0;offset<ordered.length;offset+=100){
   const source=readSkillAdoptionSource({kind:'select',changes:ordered.slice(offset,offset+100)})
   const prepared=await this.plan(db,ownerId,source,lock,management,{...outer?{outer}:{},preserveAvailability:true,deferCompatible:true})
   if(prepared.preview.changes.some(change=>change.scope!==scope))throw new WorkError('teloa/forbidden','只能恢复所选团队的技能采用。')
   previews.push(prepared.preview);for(const target of prepared.targets)targets.set(target.id,target)
  }
  await this.assertCompatible(db,ownerId,previews.flatMap(p=>p.changes),lock)
  if(!this.verifyTarget)throw new WorkError('teloa/source-unavailable','目标技能的固定来源核验尚未接入。')
  for(const target of targets.values())await this.verifyTarget(db,ownerId,target)
  const result={previews};if(lock){const transaction=(await db.query('select pg_current_xact_id()::text id')).rows[0].id as string;restorations.set(result,{service:this,db,owner:ownerId,transaction,previews:structuredClone(previews),digest:sha(previews)})}return result
 }
 async applyTeamRestorationInTransaction(db:PoolClient,ownerId:string,requestId:string,prepared:PreparedTeamSkillRestoration):Promise<void>{
  const fixed=restorations.get(prepared)
  if(!fixed||fixed.service!==this||fixed.db!==db||fixed.owner!==ownerId||fixed.digest!==sha(prepared.previews)||!uuid(requestId))throw new WorkError('teloa/forbidden','团队技能恢复需要同一事务中的完整准备结果。')
  restorations.delete(prepared)
  if((await db.query('select pg_current_xact_id()::text id')).rows[0].id!==fixed.transaction)throw new WorkError('teloa/forbidden','团队技能准备已离开原事务，请重新准备。')
  for(let index=0;index<fixed.previews.length;index++){
   const preview=fixed.previews[index]!,digest=sha(['teloa.team-skill-restore/v1',requestId,index]),child=`${digest.slice(0,8)}-${digest.slice(8,12)}-5${digest.slice(13,16)}-a${digest.slice(17,20)}-${digest.slice(20,32)}`
   await this.persist(db,ownerId,{requestId:child,source:preview.source,expectedImpactDigest:preview.impactDigest},preview,this.identity.now())
  }
 }
 async directory(ownerId:string,value:unknown,management?:SkillAdoptionManagement):Promise<{items:SkillAdoptionState[]}>{
  owner(ownerId);const row=exact(value,['targetInstallationId']);if(!uuid(row.targetInstallationId))throw new WorkError('teloa/invalid-input','需要有效的技能安装身份。')
  return this.tx(true,db=>this.directoryInTransaction(db,ownerId,row.targetInstallationId as string,management),management)
 }
 async directoryInTransaction(db:PoolClient,ownerId:string,targetInstallationId:string,management?:SkillAdoptionManagement):Promise<{items:SkillAdoptionState[]}>{
   owner(ownerId);assertScope(management,[])
   const target=(await this.installations(db,ownerId,[targetInstallationId])).get(targetInstallationId)!
   const rows=(await db.query(`select u.load_id,u.item_instance_id from teloa_skill_install_usages u join teloa_skill_installations s on s.owner_id=u.owner_id and s.id=u.installation_id join teloa_industry_loads l on l.owner_id=u.owner_id and l.id=u.load_id
    where u.owner_id=$1 and s.native_name=$2 and l.status='active' and ($3::text is null or l.scope=$3) order by u.load_id,u.item_instance_id limit 101`,[ownerId,target.native.name,management?.scope??null])).rows
   if(rows.length>100)throw new WorkError('teloa/conflict','同名技能采用超过单次展示上限。')
   return {items:rows.length?(await this.usages(db,ownerId,rows.map(r=>({loadId:r.load_id,itemInstanceId:r.item_instance_id})))).map(r=>r.state):[]}
 }
 async preview(ownerId:string,value:unknown,management?:SkillAdoptionManagement):Promise<SkillAdoptionPreview>{const row=exact(value,['source']);return this.tx(true,db=>this.previewInTransaction(db,ownerId,readSkillAdoptionSource(row.source),management),management)}
 async previewInTransaction(db:PoolClient,ownerId:string,source:SkillAdoptionSource,management?:SkillAdoptionManagement):Promise<SkillAdoptionPreview>{
  owner(ownerId);assertScope(management,[])
  return (await this.plan(db,ownerId,source,false,management)).preview
 }
 async history(ownerId:string,value:unknown):Promise<{items:SkillAdoptionReceipt[]}>{
  owner(ownerId);const row=exact(value,['targetInstallationId']);if(!uuid(row.targetInstallationId))throw new WorkError('teloa/invalid-input','需要有效的技能安装身份。')
  return this.tx(true,async db=>{await this.installations(db,ownerId,[row.targetInstallationId as string]);const rows=(await db.query(`select r.request_id from teloa_skill_adoption_requests r join teloa_skill_adoption_history_refs x on x.owner_id=r.owner_id and x.request_id=r.request_id where x.owner_id=$1 and x.installation_id=$2 order by r.created_at desc,r.request_id desc limit 20`,[ownerId,row.targetInstallationId])).rows,items=[];for(const r of rows){const saved=await this.receipt(db,ownerId,r.request_id);if(!saved)throw corrupt();items.push(saved.receipt)}return {items}})
 }
 async change(ownerId:string,value:unknown,management?:SkillAdoptionManagement):Promise<SkillAdoptionReceipt>{
  owner(ownerId);const command=readSkillAdoptionCommand(value)
  return this.tx(false,db=>this.changeInTransaction(db,ownerId,command,management),management)
 }
 async changeInTransaction(db:PoolClient,ownerId:string,command:SkillAdoptionCommand,management?:SkillAdoptionManagement,outer?:TeamConfigurationChangeSet):Promise<SkillAdoptionReceipt>{
   owner(ownerId);assertScope(management,[])
   const createdAt=this.identity.now()
   if(!Number.isFinite(Date.parse(createdAt))||new Date(createdAt).toISOString()!==createdAt)throw new WorkError('teloa/invalid-input','操作时间无效。')
   await lockSkillAdoptionRequest(db,ownerId,command.requestId)
   const prior=await this.receipt(db,ownerId,command.requestId);if(prior){if(stable(prior.command)!==stable(command))throw new WorkError('teloa/conflict','同一采用请求不能更换团队、版本或影响范围。');assertScope(management,prior.receipt.preview.changes);return prior.receipt}
   const {preview,targets,configurationChanges}=await this.plan(db,ownerId,command.source,true,management,outer?{outer}:{});if(preview.impactDigest!==command.expectedImpactDigest)throw conflict()
   if(!this.verifyTarget)throw new WorkError('teloa/source-unavailable','目标技能的固定来源核验尚未接入。')
   for(const target of targets)await this.verifyTarget(db,ownerId,target)
   const receipt=await this.persist(db,ownerId,command,preview,createdAt)
   await finishTeamConfigurationChange(db,configurationChanges,{kind:'skill-adoption',requestId:command.requestId},createdAt)
   return receipt
 }
}
