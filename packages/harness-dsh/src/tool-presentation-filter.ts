import type {Context} from '@deepseek-ai/cordis'
import type {AssembleContext,PromptAssembly,AssembledSection} from '@deepseek-ai/dsh-system-prompt'
import {renderToolsSdk,renderToolsSdkPy} from '@deepseek-ai/dsh-tools'
import {WorkError} from '@teloa/contract'

type SdkTool=Parameters<typeof renderToolsSdk>[0][number]
type Renderer=(schemas:SdkTool[])=>string
const renderers:readonly Renderer[]=[schemas=>renderToolsSdk(schemas),schemas=>renderToolsSdk(schemas,'repl'),renderToolsSdkPy]
// 多个范围投影只取交集；后执行的投影不能从全量 registry 恢复前面已经撤下的能力。
const sdkSnapshots=new WeakMap<AssembledSection,{schemas:SdkTool[];render:Renderer}>()
const toolName=(name:string)=>name.match(/^tool:([^:]+)(?::.*)?$/)?.[1]

export function hasPresentedTools(ctx:Context,assembly:PromptAssembly,context:AssembleContext,names:ReadonlySet<string>):boolean{
 return assembly.tools.some(tool=>names.has(tool.name))||[...assembly.sections,...assembly.contexts].some(row=>names.has(toolName(row.name)??''))||assembly.sections.some(section=>section.name==='tools:sdk'&&section.text.trim()&&(sdkSnapshots.get(section)?.schemas??ctx.tools.schemas(context.scope??context.agent)).some(tool=>names.has(tool.name)))
}

/** 同步收窄原生 schema、具名说明和官方 PTC SDK；不改变实际执行授权。 */
export function filterToolPresentation(ctx:Context,assembly:PromptAssembly,context:AssembleContext,permitted:(name:string)=>boolean):PromptAssembly{
 const keepSection=(row:{name:string})=>{const name=toolName(row.name);return name===undefined||permitted(name)}
 const tools=assembly.tools.filter(tool=>permitted(tool.name)),transport=tools.some(tool=>tool.name==='run_code')
 const sections=assembly.sections.filter(keepSection).filter(section=>transport||!['tools:sdk','tools:ptc-only'].includes(section.name)).map(section=>{
  if(section.name!=='tools:sdk'||!section.text.trim())return section
  const scope=context.scope??context.agent
  let snapshot=sdkSnapshots.get(section)
  if(!snapshot){
   const schemas=ctx.tools.schemas(scope).filter(tool=>tool.name!=='run_code').map(tool=>{
    const definition=ctx.tools.get(tool.name,scope)
    if(!definition)throw new WorkError('teloa/conflict','当前会话的工具目录已变化。')
    return {...tool,output:structuredClone(definition.output.schema)}
   })
   // 不猜测第三方改写后的 SDK；只能从已核验的官方目录或本模块的上一次收窄继续投影。
   // 字节一致的官方 SDK 决定呈现方式，不借用宿主默认 provider 覆盖当前 Agent 的隔离运行时。
   const render=renderers.find(render=>render(schemas)===section.text)
   if(!render)throw new WorkError('teloa/conflict','当前会话的工具说明与目录不一致，请重新准备。')
   snapshot={schemas,render}
  }
  const kept=snapshot.schemas.filter(tool=>permitted(tool.name)),projected={...section,text:snapshot.render(kept)}
  sdkSnapshots.set(projected,{schemas:kept,render:snapshot.render});return projected
 })
 return {...assembly,tools,sections,contexts:assembly.contexts.filter(keepSection)}
}
