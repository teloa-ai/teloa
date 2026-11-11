import type {PoolClient} from 'pg'
import {WorkError,applicationSkillName,readApplicationSkillHttpSource,type ApplicationSkillHttpSource,type DigitalRole,type IndustryModelProbe} from '@teloa/contract'
import {readRoleToolGrant} from './role-tool-grants.ts'
import {applicationSkillHttpReady} from './application-access.ts'
import {readRoleManagedSkillInstallations} from './industry-skill-bindings.ts'

export type RoleSkillHttpSource=(db:PoolClient,owner:string,role:DigitalRole,skills:readonly string[])=>Promise<readonly ApplicationSkillHttpSource[]>
export async function readRoleSkillHttpSources(db:PoolClient,owner:string,role:DigitalRole,skills:readonly string[],models?:IndustryModelProbe):Promise<ApplicationSkillHttpSource[]>{
 return (await readRoleManagedSkillInstallations(db,owner,role,skills,models)).map(installation=>readApplicationSkillHttpSource({skill:installation.native.name,installationId:installation.id,bundleHash:installation.bundleHash}))
}
/** 已明确选用的 Skill HTTP 入口需要独立的应用操作权限及身份。 */
export async function assertRoleSkillHttpReady(db:PoolClient,owner:string,role:DigitalRole,source?:RoleSkillHttpSource):Promise<void>{
 const roleId=role.id
 if(!(await db.query("select to_regclass('teloa_role_tool_grants') is not null present")).rows[0]?.present)return
 const row=(await db.query('select * from teloa_role_tool_grants where role_id=$1 order by role_version desc limit 1',[roleId])).rows[0],grant=row?readRoleToolGrant(row):undefined
 if(grant?.state!=='active')return
 const rule=grant.rules.find(rule=>rule.name==='teloa_skill_http');if(!rule)return
 const pending=(skill?:string)=>new WorkError('teloa/dependency-unavailable','请先启用技能，并在应用详情为员工配置账号绑定与 HTTP 操作权限'+(skill?'：'+skill:'。'),{reason:'skill-http-application-unconfigured',roleId,...(skill?{skill}:{})})
 if(rule.anyArguments||!rule.allowed.length)throw pending()
 const requested=rule.allowed.map(value=>applicationSkillName(value.skill))
 const available=new Set((await source?.(db,owner,role,requested)??[]).map(value=>readApplicationSkillHttpSource(value).skill))
 for(const skill of requested)if(!available.has(skill))throw pending(skill)
 if(!await applicationSkillHttpReady(db,owner,{kind:'employee',id:roleId},grant.rules))throw pending()
}
