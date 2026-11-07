import type {PoolClient} from 'pg'
import {WorkError,applicationSkillName,type ApplicationSkillHttpSource} from '@teloa/contract'
import {readRoleToolGrant} from './role-tool-grants.ts'
import {applicationSkillHttpReady} from './application-access.ts'

export type RoleSkillHttpSource=(db:PoolClient,owner:string,skill:string)=>Promise<ApplicationSkillHttpSource|undefined>
/** 已明确选用的兼容能力必须配置可用应用范围；没有选用的可选技能不因缺少 Key 阻止员工恢复。 */
export async function assertRoleSkillHttpReady(db:PoolClient,owner:string,roleId:string,source?:RoleSkillHttpSource):Promise<void>{
 if(!(await db.query("select to_regclass('teloa_role_tool_grants') is not null present")).rows[0]?.present)return
 const row=(await db.query('select * from teloa_role_tool_grants where role_id=$1 order by role_version desc limit 1',[roleId])).rows[0],grant=row?readRoleToolGrant(row):undefined
 if(grant?.state!=='active')return
 const rule=grant.rules.find(rule=>rule.name==='teloa_skill_http');if(!rule)return
 const pending=(skill?:string)=>new WorkError('teloa/dependency-unavailable','请先在应用详情配置员工旧技能的关联、账号绑定与受限 HTTP 范围'+(skill?'：'+skill:'。'),{reason:'skill-http-application-unconfigured',roleId,...(skill?{skill}:{})})
 if(rule.anyArguments||!rule.allowed.length)throw pending()
 for(const value of rule.allowed){
  const skill=applicationSkillName(value.skill)
  const current=await source?.(db,owner,skill)
  if(current?.skill!==skill||!await applicationSkillHttpReady(db,owner,{kind:'employee',id:roleId},current,grant.rules))throw pending(skill)
 }
}
