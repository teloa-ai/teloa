import {isDeepStrictEqual} from 'node:util'
import type {Pool,PoolClient} from 'pg'
import {WorkError,roleDefinition,type DigitalRole} from '@teloa/contract'
import {initializeTeamPurgeDatabaseAdmission,artifactPurgeDeleteAdmission} from './team-purge-database-admission.ts'

type Db=Pick<PoolClient,'query'>
type Definition=ReturnType<typeof roleDefinition>
const denied=()=>new WorkError('teloa/version-conflict','员工授权或执行范围已变化，请核对当前配置。')
const corrupt=()=>new WorkError('teloa/storage-corrupt','员工配置修订记录不完整，不能继续沿用旧版本。')
const definition=(role:DigitalRole):Definition=>{
 const {id:_id,ownerId:_owner,version:_version,state:_state,createdAt:_created,updatedAt:_updated,...fields}=role
 return roleDefinition(fields)
}
/** 方法说明、交付检查及下一次运行的模型设置可换版；其余边界不能靠名称相似推断兼容。 */
export function roleAuthorizationBoundary(value:Definition){
 const {name:_name,avatarKey:_avatar,duty:_duty,runtimeConfig:_runtime,responsibility,...boundary}=value
 return {...boundary,scopes:[...boundary.scopes].sort(),skills:[...boundary.skills].sort(),knowledge:[...boundary.knowledge].sort(),responsibility:responsibility?{
  triggers:responsibility.triggers,autonomousActions:responsibility.autonomousActions,confirmationPoints:responsibility.confirmationPoints,escalationRules:responsibility.escalationRules,
 }:null}
}
export function compatibleRoleConfiguration(before:DigitalRole,after:Definition):boolean{
 return before.kind==='employee'&&after.kind==='employee'&&isDeepStrictEqual(roleAuthorizationBoundary(definition(before)),roleAuthorizationBoundary(after))
}
/** 展示资料可由独立入口改变，不属于执行配置正文的连续性判据。 */
function executionDefinition(value:Definition){const {name:_name,avatarKey:_avatar,...fields}=value;return fields}
export async function initializeRoleConfigurationRevisions(pool:Pool){await initializeTeamPurgeDatabaseAdmission(pool);await pool.query(`
 create table if not exists teloa_role_configuration_revisions(
  owner_id text not null,role_id uuid not null references teloa_roles(id),base_version integer not null check(base_version>0),
  version integer not null check(version=base_version+1),before_definition jsonb not null,after_definition jsonb not null,
  compatible boolean not null,created_at timestamptz not null,primary key(owner_id,role_id,version)
 );
 create or replace function teloa_reject_role_configuration_revision_mutation() returns trigger language plpgsql as $$ begin
 ${artifactPurgeDeleteAdmission(['owner_id','role_id','version'])}
 raise exception 'role configuration revisions are immutable'; end $$;
 drop trigger if exists teloa_role_configuration_revisions_immutable on teloa_role_configuration_revisions;
 create trigger teloa_role_configuration_revisions_immutable before update or delete on teloa_role_configuration_revisions for each row execute function teloa_reject_role_configuration_revision_mutation();
`)}
export async function recordRoleConfigurationRevision(db:Db,before:DigitalRole,after:DigitalRole){
 if(after.id!==before.id||after.ownerId!==before.ownerId||after.version!==before.version+1||after.state!==before.state)throw corrupt()
 const previous=definition(before),next=definition(after)
 await db.query('insert into teloa_role_configuration_revisions values($1,$2,$3,$4,$5,$6,$7,$8)',[before.ownerId,before.id,before.version,after.version,JSON.stringify(previous),JSON.stringify(next),compatibleRoleConfiguration(before,next),after.updatedAt])
}
type Revision={base_version:number;version:number;before_definition:unknown;after_definition:unknown;compatible:boolean}
function read(row:Revision){
 try{
  if(!Number.isSafeInteger(row.base_version)||row.base_version<1||row.version!==row.base_version+1||typeof row.compatible!=='boolean')throw corrupt()
  const before=roleDefinition(row.before_definition),after=roleDefinition(row.after_definition)
  if(row.compatible!==(before.kind==='employee'&&after.kind==='employee'&&isDeepStrictEqual(roleAuthorizationBoundary(before),roleAuthorizationBoundary(after))))throw corrupt()
  return {...row,before,after}
 }catch{throw corrupt()}
}
/**
 * 只由真实持久运行的固定版本调用。所有中间版本必须有服务端记录且边界不变；
 * 暂停/恢复、工具授权变更及迁移前无记录的版本形成断点，绝不凭最新正文相等复活旧许可。
 * 返回的是原运行的执行配置投影，当前在岗状态和身份始终取实际岗位。
 */
export async function fixedRoleConfiguration(db:Db,current:DigitalRole,version:number):Promise<DigitalRole>{
 if(!Number.isSafeInteger(version)||version<1||version>current.version)throw denied()
 if(version===current.version)return current
 if(current.state!=='active'||current.version-version>4096)throw denied()
 const rows=(await db.query('select * from teloa_role_configuration_revisions where owner_id=$1 and role_id=$2 and version>$3 and version<=$4 order by version',[current.ownerId,current.id,version,current.version])).rows as Revision[]
 if(rows.length!==current.version-version)throw denied()
 const revisions=rows.map(read)
 for(let index=0;index<revisions.length;index++){
  const revision=revisions[index]!
  if(!revision.compatible||revision.base_version!==version+index)throw denied()
  if(index&&!isDeepStrictEqual(executionDefinition(revisions[index-1]!.after),executionDefinition(revision.before)))throw corrupt()
 }
 if(!isDeepStrictEqual(executionDefinition(revisions.at(-1)!.after),executionDefinition(definition(current))))throw corrupt()
 const {id,ownerId,state,createdAt,updatedAt}=current
 return {...revisions[0]!.before,id,ownerId,state,createdAt,updatedAt,version}
}
export async function compatibleRoleVersion(db:Db,current:DigitalRole,version:number):Promise<boolean>{
 try{await fixedRoleConfiguration(db,current,version);return true}catch(error){if(error instanceof WorkError&&error.code==='teloa/version-conflict')return false;throw error}
}
/** 供实际项目身份区分配置号与授权世代；不从模型传入版本或自行补历史。 */
export async function roleAuthorizationVersion(db:Db,current:DigitalRole):Promise<number>{
 if(current.kind!=='employee'||current.version===1)return current.version
 const rows=(await db.query('select * from teloa_role_configuration_revisions where owner_id=$1 and role_id=$2 and version<=$3 order by version desc limit 4096',[current.ownerId,current.id,current.version])).rows as Revision[]
 let version=current.version,next=definition(current)
 for(const raw of rows){
  const row=read(raw)
  if(row.version!==version||!row.compatible)break
  if(!isDeepStrictEqual(executionDefinition(row.after),executionDefinition(next)))throw corrupt()
  version=row.base_version;next=row.before
 }
 return version
}
