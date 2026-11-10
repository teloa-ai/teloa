import {WorkError} from './work-error.ts'
import {applicationFields} from './application-access.ts'
import {applicationSkillName,readApplicationSkillHttpSource,type ApplicationSkillHttpSource} from './application-skill-http.ts'
import {readSkillProgramCall,skillProgramToolName} from './skill-program.ts'
import type {TaskToolArgumentRule} from './task-tool-arguments.ts'

/** 员工使用许可固定安装和脚本；不携带代码运行许可版本，也不授予需求应用的操作权限。 */
export type SkillProgramUseGrant=ApplicationSkillHttpSource&{script:string}
const invalid=()=>new WorkError('teloa/invalid-input','技能脚本只能按固定安装和入口逐项授权。')
export function readSkillProgramUseGrant(input:unknown):SkillProgramUseGrant{
 const row=applicationFields(input,['skill','script','installationId','bundleHash'])
 return {...readApplicationSkillHttpSource({skill:row.skill,installationId:row.installationId,bundleHash:row.bundleHash}),script:applicationSkillName(row.script)}
}
export function skillProgramUseGrants(rules:readonly TaskToolArgumentRule[]|undefined):SkillProgramUseGrant[]{
 const matches=(rules??[]).filter(rule=>rule.name===skillProgramToolName)
 if(!matches.length)return []
 if(matches.length!==1)throw invalid()
 const rule=matches[0]!
 if(Object.keys(rule).some(key=>!['name','allowed'].includes(key))||!Array.isArray(rule.allowed)||!rule.allowed.length||rule.allowed.length>4096)throw invalid()
 const seen=new Set<string>()
 return rule.allowed.map(input=>{const value=readSkillProgramUseGrant(input),key=value.skill+'\0'+value.script;if(seen.has(key))throw invalid();seen.add(key);return value})
}
export function skillProgramGrantRule(grants:readonly SkillProgramUseGrant[]):TaskToolArgumentRule{
 const rule={name:skillProgramToolName,allowed:grants.map(value=>({...readSkillProgramUseGrant(value)}))}
 skillProgramUseGrants([rule]);return rule
}
/** 参数闸只核对入口与业务输入；宿主还必须核对固定安装、实际员工、Run 许可及实时撤权。 */
export function skillProgramCallAllowed(rules:readonly TaskToolArgumentRule[]|undefined,input:unknown):boolean{
 try{const call=readSkillProgramCall(input);return skillProgramUseGrants(rules).some(grant=>grant.skill===call.skill&&grant.script===call.script)}catch{return false}
}
