import {WorkError} from './work-error.ts'
import {applicationFields,applicationId,readApplicationCall} from './application-access.ts'

export const skillApplicationHttpToolName='teloa_skill_http'
/** 来源只标识实际安装；凭据、连接和操作许可属于应用，不属于 Skill。 */
export type ApplicationSkillHttpSource={skill:string;installationId:string;bundleHash:string}
export const applicationSkillName=(value:unknown):string=>{
 if(typeof value!=='string'||!/^[a-z][a-z0-9-]{0,63}$/.test(value))throw new WorkError('teloa/invalid-input','技能名称不正确。')
 return value
}
export function readApplicationSkillHttpSource(value:unknown):ApplicationSkillHttpSource{
 const row=applicationFields(value,['skill','installationId','bundleHash'])
 if(typeof row.bundleHash!=='string'||!/^[a-f0-9]{64}$/.test(row.bundleHash))throw new WorkError('teloa/invalid-input','技能安装来源不完整。')
 return {skill:applicationSkillName(row.skill),installationId:applicationId(row.installationId),bundleHash:row.bundleHash}
}
/** 与应用调用完全相同的业务参数，额外记录已授权的技能来源。禁止由参数指定实际身份或连接。 */
export function readApplicationSkillHttpCall(value:unknown){
 const row=applicationFields(value,['skill','application','operation','parameters'])
 return {skill:applicationSkillName(row.skill),call:readApplicationCall({application:row.application,operation:row.operation,parameters:row.parameters})}
}
