import type {Context} from '@deepseek-ai/cordis'
import type {ToolExecution} from '@deepseek-ai/dsh-tools'
import {isRecord} from '@teloa/contract'

export function skillApplicationHint(skill:string):string{
 return `【Teloa】技能 ${skill} 需要访问应用时，请用 teloa_skill_http，参数为 skill（${skill}）、application、operation 和 JSON 字符串 parameters。优先使用应用的命名操作；@http 需要单独授予受限 HTTP 范围。连接和调用账号由平台按实际主体解析，加载技能不产生应用权限。不要提供完整 URL、员工或连接 ID，不要在正文、脚本或会话中读取、索取或设置密钥。缺少权限或身份时说明待配置，由本人到 市场 > 应用 > 对应应用 > 连接与调用身份 处理。脚本仅能通过已授权的受管执行器运行。`
}
/** 在原生加载结果与去重策略完成后追加宿主提示；不读取 Skill 密钥声明。 */
export function registerSkillApplicationHint(ctx:Context,ports:{visible:(exec:ToolExecution,skill:string)=>Promise<boolean>;warn:(skill:string,error:unknown)=>void}){
 return ctx.on('tools/post-execute',async(exec,result,next)=>{
  const decision=await next()
  if(exec.name!=='skill'||result.isError||decision.kind!=='accept'||decision.value!==undefined||!isRecord(exec.arguments)||typeof exec.arguments.name!=='string')return decision
  const skill=exec.arguments.name
  try{if(!await ports.visible(exec,skill))return decision}catch(error){ports.warn(skill,error);return decision}
  return {...decision,content:[...(decision.content??result.content),{type:'text' as const,text:skillApplicationHint(skill)}]}
 },{prepend:true})
}
