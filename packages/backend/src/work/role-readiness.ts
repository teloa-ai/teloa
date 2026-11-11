import type {Pool,PoolClient} from 'pg'
import {WorkError,readApplicationExecutorStatus,type ApplicationExecutorStatus,type DigitalRole} from '@teloa/contract'
import {MarketContentStore} from '../market/content-store.ts'
import {readStoredRole} from './roles.ts'
import {assertRoleApplicationsReady} from './role-application-readiness.ts'
import {assertRoleSkillHttpReady,type RoleSkillHttpSource} from './role-skill-http-readiness.ts'
import {prepareRoleSkillPrograms,assertRoleSkillProgramsReady} from './role-skill-programs.ts'
import {prepareRoleIndustrySkills,assertRoleIndustrySkillsReady,type RoleIndustrySkillReadinessPorts} from './role-industry-skill-readiness.ts'
import {assertRoleKnowledgeReady,type RoleKnowledgeReadinessPorts} from './role-knowledge-readiness.ts'
import {assertRoleIndustryConnectionsReady,type RoleIndustryConnectionReadiness} from './role-industry-connection-readiness.ts'

export type RoleReadinessPorts={
 skillHttpSource?:RoleSkillHttpSource|undefined
 skills?:RoleIndustrySkillReadinessPorts|undefined
 knowledge?:RoleKnowledgeReadinessPorts|undefined
 connections?:RoleIndustryConnectionReadiness|undefined
 executor?:(()=>Promise<ApplicationExecutorStatus>)|undefined
}
type Prepared={programs:Awaited<ReturnType<typeof prepareRoleSkillPrograms>>;skills:Awaited<ReturnType<typeof prepareRoleIndustrySkills>>}

/** 启用员工与恢复团队共用当前依赖核验；核验本身不改启停、授权、计划或版本。 */
export class RoleReadinessService{
 readonly market:MarketContentStore
 readonly ports:RoleReadinessPorts
 constructor(pool:Pool,identity:{id:()=>string;now:()=>string},ports:RoleReadinessPorts={}){this.market=new MarketContentStore(pool,identity);this.ports=ports}

 /** 先固定加载和安装，再由调用方取得员工锁，保持原员工启用锁序。 */
 async prepareInTransaction(db:PoolClient,owner:string,roleId:string):Promise<Prepared>{
  const programs=await prepareRoleSkillPrograms(db,owner,roleId)
  return {programs,skills:await prepareRoleIndustrySkills(db,owner,roleId,programs.installationIds)}
 }

 async assertAccessInTransaction(db:PoolClient,owner:string,role:DigitalRole,prepared:Prepared):Promise<boolean>{
  const local=await assertRoleApplicationsReady(db,owner,role.id,this.market)
  await assertRoleSkillHttpReady(db,owner,role,this.ports.skillHttpSource)
  await assertRoleSkillProgramsReady(db,owner,role,prepared.programs,this.ports.skills?.models)
  return local||prepared.programs.uses.length>0
 }

 async assertResourcesInTransaction(db:PoolClient,owner:string,role:DigitalRole,prepared:Prepared,needsExecutor:boolean):Promise<void>{
  await assertRoleIndustrySkillsReady(db,owner,role,prepared.skills,this.ports.skills)
  await assertRoleKnowledgeReady(db,owner,role,this.ports.knowledge)
  await assertRoleIndustryConnectionsReady(db,owner,role,prepared.skills.loadIds,this.ports.connections)
  // 文件核验可能等待外部服务；节点检查置于最后，普通方法和远程应用无需节点。
  if(needsExecutor){
   const node=readApplicationExecutorStatus(await this.ports.executor?.()??{state:'unconfigured'})
   if(node.state!=='ready')throw new WorkError('teloa/dependency-unavailable',node.state==='unconfigured'?'员工所需运行节点尚未配置，请先完成隔离执行器准备。':'员工所需运行节点暂不可用，请恢复执行器后再启用。',{reason:'role-execution-node-'+node.state,roleId:role.id})
  }
 }

 /** 当前员工可在暂停时检查，但不会被恢复；退休身份不能通过此入口重建。调用方持有事务。
  * 返回值仅表示本次核对结果，不是后续运行许可；实际调用仍检查当前授权。
  */
 async checkInTransaction(db:PoolClient,owner:string,roleId:string,expectedVersion:number):Promise<DigitalRole>{
  if(typeof owner!=='string'||!owner.trim()||owner.length>128)throw new WorkError('teloa/forbidden','需要有效的本人身份。')
  if(!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(roleId)||!Number.isSafeInteger(expectedVersion)||expectedVersion<1)throw new WorkError('teloa/invalid-input','员工身份或版本不正确。')
  const prepared=await this.prepareInTransaction(db,owner,roleId)
  const row=(await db.query('select * from teloa_roles where owner_id=$1 and id=$2 for share',[owner,roleId])).rows[0]
  if(!row)throw new WorkError('teloa/forbidden','员工不存在或不属于当前本人。')
  const role=readStoredRole(row)
  if(role.version!==expectedVersion)throw new WorkError('teloa/version-conflict','员工已变化，请重新核对就绪状态。')
  if(role.kind!=='employee'||role.state==='retired')throw new WorkError('teloa/conflict','当前身份不能作为可恢复的团队员工。')
  const needsExecutor=await this.assertAccessInTransaction(db,owner,role,prepared)
  await this.assertResourcesInTransaction(db,owner,role,prepared,needsExecutor)
  return role
 }
}
