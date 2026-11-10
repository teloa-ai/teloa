import {isDeepStrictEqual} from 'node:util'
import type {Pool,PoolClient} from 'pg'
import {WorkError,applicationFields,applicationId,applicationText,readSkillProgramPermission,readSkillProgramPermissionRequest,readSkillProgramPermissionChange,readSkillProgramView,type SkillProgramView,type SkillProgramPermission,type SkillProgramPermissionRequest,type SkillProgramPermissionChange,type SkillProgramExecutionPermit} from '@teloa/contract'
import {readStoredSkillInstallation} from './skill-installations.ts'
import {readStoredSkillAvailability} from './skill-availability.ts'
import {readStoredSkillProgramDefinition,skillProgramRecordHash,corruptSkillProgram} from './skill-program-definitions.ts'

type Db=PoolClient
const unavailable=()=>new WorkError('teloa/dependency-unavailable','请先核对并允许此技能的固定程序运行。',{reason:'skill-program-permission-required'})
export function readStoredSkillProgramPermission(row:Record<string,unknown>,owner:string):SkillProgramPermission{
 try{const value=readSkillProgramPermission(row.value);if(row.owner_id!==owner||row.installation_id!==value.installationId||row.version!==value.version||row.record_hash!==skillProgramRecordHash([owner,value]))throw Error();return value}catch{throw corruptSkillProgram()}
}
/** 批量就绪读取与本人指令快照共用完整记录验证，不读取任何附件或密钥。 */
export function readJoinedSkillProgramView(row:Record<string,unknown>,owner:string){
 const installation=readStoredSkillInstallation(row,owner),definition=row.definition===null?null:readStoredSkillProgramDefinition({owner_id:owner,installation_id:installation.id,definition:row.definition,record_hash:row.definition_hash},installation)
 const permission=row.permission===null?null:readStoredSkillProgramPermission({owner_id:owner,installation_id:installation.id,version:row.permission_version,value:row.permission,record_hash:row.permission_hash},owner)
 try{return {installation,view:readSkillProgramView({installationId:installation.id,availability:row.availability,availabilityVersion:row.availability_version,definition,permission})}}catch{throw corruptSkillProgram()}
}
async function currentPermission(db:Db,owner:string,id:string,lock:boolean|'share'=false){const row=(await db.query('select * from teloa_skill_program_permissions where owner_id=$1 and installation_id=$2'+(lock?(lock==='share'?' for share':' for update'):''),[owner,id])).rows[0];return row?readStoredSkillProgramPermission(row,owner):null}
export async function readSkillProgramViewInTransaction(db:Db,owner:string,id:string,lock:boolean|'share'=false):Promise<SkillProgramView>{
 applicationText(owner,128);id=applicationId(id)
 const row=(await db.query('select * from teloa_skill_installations where id=$1 and owner_id=$2'+(lock?(lock==='share'?' for share':' for update'):''),[id,owner])).rows[0]
 if(!row)throw new WorkError('teloa/forbidden','技能安装不存在或不属于当前本人。')
 const installed=readStoredSkillInstallation(row,owner);if(installed.state!=='installed')throw new WorkError('teloa/dependency-unavailable','技能安装尚未完成。')
 const availabilityRow=(await db.query('select * from teloa_skill_install_availability where installation_id=$1 and owner_id=$2'+(lock?' for share':''),[id,owner])).rows[0]
 if(!availabilityRow)throw corruptSkillProgram();const availability=readStoredSkillAvailability(availabilityRow,owner)
 const definitionRow=(await db.query('select * from teloa_skill_program_definitions where owner_id=$1 and installation_id=$2',[owner,id])).rows[0]
 const definition=definitionRow?readStoredSkillProgramDefinition(definitionRow,installed):null,current=await currentPermission(db,owner,id,lock)
 try{return readSkillProgramView({installationId:id,availability:availability.availability,availabilityVersion:availability.version,definition,permission:current})}catch{throw corruptSkillProgram()}
}
export function skillProgramPermitFromView(view:SkillProgramView):SkillProgramExecutionPermit{
 if(view.availability!=='enabled'||!view.definition||view.permission?.state!=='granted')throw unavailable()
 return {source:view.definition.source,digest:view.definition.digest,permissionVersion:view.permission.version,availabilityVersion:view.availabilityVersion}
}
/** 此服务只授予安装级代码运行许可；不修改员工权限、应用身份、当前采用或团队历史。 */
export class SkillProgramPermissionService{
 readonly pool:Pool
 readonly now:()=>string
 constructor(pool:Pool,now:()=>string){this.pool=pool;this.now=now}
 private async tx<T>(owner:string,read:boolean,fn:(db:Db)=>Promise<T>,beforeCommit?:()=>Promise<void>):Promise<T>{
  applicationText(owner,128);const db=await this.pool.connect()
  try{await db.query(read?'begin isolation level repeatable read read only':'begin');const result=await fn(db);await beforeCommit?.();await db.query('commit');return result}
  catch(error){await db.query('rollback').catch(()=>{});if(error instanceof WorkError)throw error;throw new WorkError('teloa/storage-unavailable','技能程序许可存储操作未完成。')}
  finally{db.release()}
 }
 async readInTransaction(db:Db,owner:string,id:string,lock=false):Promise<SkillProgramView>{
  return readSkillProgramViewInTransaction(db,owner,id,lock)
 }
 async get(owner:string,input:unknown):Promise<SkillProgramView>{const row=applicationFields(input,['installationId']),id=applicationId(row.installationId);return this.tx(owner,true,db=>this.readInTransaction(db,owner,id))}
 /** 宿主准备清单使用一次元数据查询；不为每个团队资源另借连接或重读程序内容。 */
 async list(owner:string,installationIds:readonly string[]):Promise<SkillProgramView[]>{
  if(!Array.isArray(installationIds)||installationIds.length>1000)throw new WorkError('teloa/invalid-input','技能程序检查范围不正确。')
  const ids=[...new Set(installationIds.map(applicationId))].sort()
  return this.tx(owner,true,async db=>{
   if(!ids.length)return []
   const rows=(await db.query(`select i.*,d.definition,d.record_hash as definition_hash,
    a.availability,a.version as availability_version,p.value as permission,p.version as permission_version,p.record_hash as permission_hash
    from teloa_skill_installations i left join teloa_skill_program_definitions d on d.owner_id=i.owner_id and d.installation_id=i.id
    left join teloa_skill_install_availability a on a.owner_id=i.owner_id and a.installation_id=i.id
    left join teloa_skill_program_permissions p on p.owner_id=i.owner_id and p.installation_id=i.id
    where i.owner_id=$1 and i.id=any($2::uuid[]) order by i.id`,[owner,ids])).rows
   if(rows.length!==ids.length)throw new WorkError('teloa/forbidden','部分技能安装不存在或不属于当前本人。')
   return rows.map(row=>{const {installation,view}=readJoinedSkillProgramView(row,owner);if(installation.state!=='installed')throw new WorkError('teloa/dependency-unavailable','技能安装尚未完成。');return view})
  })
 }
 async current(owner:string,installationId:string):Promise<SkillProgramExecutionPermit>{
  return skillProgramPermitFromView(await this.get(owner,{installationId}))
 }
 async assertCurrent(owner:string,expected:SkillProgramExecutionPermit):Promise<void>{
  const current=await this.current(owner,expected.source.installationId)
  if(!isDeepStrictEqual(current,expected))throw new WorkError('teloa/forbidden','技能程序许可或启停状态已变化，需要重新准备执行。')
 }
 async change(owner:string,input:unknown,beforeCommit?:()=>Promise<void>):Promise<SkillProgramPermissionChange>{
  const spec=readSkillProgramPermissionRequest(input)
  return this.tx(owner,false,async db=>{
   await db.query('select pg_advisory_xact_lock(hashtextextended($1,0))',[JSON.stringify(['skill-program-request',owner,spec.requestId])])
   const previous=(await db.query('select * from teloa_skill_program_permission_requests where owner_id=$1 and request_id=$2',[owner,spec.requestId])).rows[0]
   if(previous){const receipt=this.receipt(previous,owner,spec),current=await currentPermission(db,owner,spec.installationId);try{return readSkillProgramPermissionChange({receipt,current})}catch{throw corruptSkillProgram()}}
   const view=await this.readInTransaction(db,owner,spec.installationId,true)
   if(!view.definition)throw unavailable()
   if(spec.digest!==view.definition.digest||(view.permission?.version??0)!==spec.expectedVersion||!view.permission&&spec.action==='revoke')throw new WorkError('teloa/version-conflict','技能程序或运行许可已变化，请重新读取。')
   if(spec.action==='grant'&&view.availability!=='enabled')throw new WorkError('teloa/conflict','技能已停用，请先完成启用核验。')
   const state=spec.action==='grant'?'granted':'revoked',value=view.permission?.state===state?view.permission:readSkillProgramPermission({installationId:spec.installationId,digest:spec.digest,version:spec.expectedVersion+1,state})
   if(value.version!==view.permission?.version)await db.query('insert into teloa_skill_program_permissions(owner_id,installation_id,version,value,record_hash) values($1,$2,$3,$4,$5) on conflict(owner_id,installation_id) do update set version=excluded.version,value=excluded.value,record_hash=excluded.record_hash',[owner,value.installationId,value.version,JSON.stringify(value),skillProgramRecordHash([owner,value])])
   const receipt={requestId:spec.requestId,permission:value,createdAt:this.now()},result=readSkillProgramPermissionChange({receipt,current:value})
   await db.query('insert into teloa_skill_program_permission_requests(owner_id,request_id,installation_id,request_spec,result,created_at,record_hash) values($1,$2,$3,$4,$5,$6,$7)',[owner,spec.requestId,spec.installationId,JSON.stringify(spec),JSON.stringify(value),receipt.createdAt,skillProgramRecordHash([owner,spec,receipt])])
   return result
  },beforeCommit)
 }
 private receipt(row:Record<string,unknown>,owner:string,spec:SkillProgramPermissionRequest):SkillProgramPermissionChange['receipt']{
  let stored:SkillProgramPermissionRequest
  try{stored=readSkillProgramPermissionRequest(row.request_spec)}catch{throw corruptSkillProgram()}
  if(!isDeepStrictEqual(stored,spec))throw new WorkError('teloa/conflict','同一程序许可请求不能更换安装、版本或动作。')
  try{
   if(!(row.created_at instanceof Date))throw Error();const value=readSkillProgramPermission(row.result),receipt={requestId:spec.requestId,permission:value,createdAt:row.created_at.toISOString()}
   if(row.owner_id!==owner||row.request_id!==spec.requestId||row.installation_id!==spec.installationId||value.installationId!==spec.installationId||value.digest!==spec.digest||value.state!==(spec.action==='grant'?'granted':'revoked')||![spec.expectedVersion,spec.expectedVersion+1].includes(value.version)||row.record_hash!==skillProgramRecordHash([owner,spec,receipt]))throw Error()
   return receipt
  }catch{throw corruptSkillProgram()}
 }
}
