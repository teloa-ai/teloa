import type {Context} from '@deepseek-ai/cordis'
import {defineTool,type ToolExecution,type PreToolDecision} from '@deepseek-ai/dsh-tools'
import {WorkError,projectKnowledgeToolNames,projectKnowledgeListInput,projectKnowledgeReadInput,projectKnowledgeNotice} from '@teloa/contract'
import type {ProjectKnowledgeService,ProjectRuntimePrepared} from '@teloa/backend'

type Binding={owner:string;service:ProjectKnowledgeService;prepared:ProjectRuntimePrepared}
export function registerProjectKnowledgeTools(ctx:Context,resolve:(sessionId:string)=>Promise<Binding|null>,checkText:(text:string)=>void){
 const binding=async(exec:Pick<ToolExecution,'agent'|'signal'>)=>{
  exec.signal.throwIfAborted();if(!exec.agent)throw new WorkError('teloa/forbidden','项目资料需要真实工作会话。')
  const value=await resolve(exec.agent.session.id)
  if(!value?.prepared.binding.projectId||value.prepared.binding.sessionId!==exec.agent.session.id)throw new WorkError('teloa/forbidden','当前工作没有已核实的项目资料范围。')
  exec.signal.throwIfAborted();return value
 }
 const output={schema:{type:'string'} as const,render:(_args:unknown,value:string)=>[{type:'text' as const,text:value}]}
 ctx.tools.register(defineTool({name:'teloa_project_knowledge_list',description:'按真实工作项目分页查看资料目录，可按标题 query 筛选。仅返回元数据，不加载正文，不接受自报项目 ID。'+projectKnowledgeNotice,parameters:{cursor:{type:'string'},limit:{type:'integer'},query:{type:'string'}},output,execute:async(args,exec)=>{
  const value=await binding(exec);return JSON.stringify(await value.service.list(value.owner,value.prepared,args,exec.signal))
 }}))
 ctx.tools.register(defineTool({name:'teloa_project_knowledge_read',description:'按项目目录给出的完整身份分段读取资料，offset 是规范化换行后的 UTF-16 位置，length 最大 4000。不会改用员工其他身份或扩大项目范围。'+projectKnowledgeNotice,parameters:{projectResourceId:{type:'string',required:true},resourceId:{type:'string',required:true},resourceVersion:{type:'integer',required:true},sourceVersion:{type:'string',required:true},offset:{type:'integer'},length:{type:'integer'}},output,execute:async(args,exec)=>{
  const value=await binding(exec),result=await value.service.read(value.owner,value.prepared,args,exec.signal);checkText(result.excerpt);return JSON.stringify(result)
 }}))
 const offPrompt=ctx.on('system-prompt/assemble',async(_assembly,context,next)=>{
  const assembly=await next(),value=context.agent?await resolve(context.agent.id):null
  if(value?.prepared.binding.projectId&&value.prepared.binding.sessionId===context.agent?.id)return assembly
  const keep=(name:string)=>!(projectKnowledgeToolNames as readonly string[]).includes(name.match(/^tool:([^:]+)/)?.[1]??name)
  return {...assembly,tools:assembly.tools.filter(tool=>keep(tool.name)),sections:assembly.sections.filter(section=>keep(section.name)),contexts:assembly.contexts.filter(item=>keep(item.name))}
 },{prepend:true})
 const offExecute=ctx.on('tools/pre-execute',async(exec,next):Promise<PreToolDecision>=>{
  if(!(projectKnowledgeToolNames as readonly string[]).includes(exec.name))return next()
  try{
   if(exec.name==='teloa_project_knowledge_list')projectKnowledgeListInput(exec.arguments);else projectKnowledgeReadInput(exec.arguments)
   const value=await binding(exec)
   value.service.runtime.assertPreparedCurrentSync(value.owner,value.prepared)
  }catch(error){return {kind:'deny',reason:error instanceof Error?error.message:'当前项目资料不可读取。'}}
  return next()
 })
 return ()=>{offPrompt();offExecute()}
}
