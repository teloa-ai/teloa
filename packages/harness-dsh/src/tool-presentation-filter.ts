import type {Context} from '@deepseek-ai/cordis'
import type {Agent} from '@deepseek-ai/dsh-agent'
import type {AssembleContext,PromptAssembly,AssembledSection} from '@deepseek-ai/dsh-system-prompt'
import {renderToolsSdk,renderToolsSdkPy} from '@deepseek-ai/dsh-tools'
import {WorkError} from '@teloa/contract'

type SdkTool=Parameters<typeof renderToolsSdk>[0][number]
type Renderer=(schemas:SdkTool[])=>string
const renderers:readonly Renderer[]=[schemas=>renderToolsSdk(schemas),schemas=>renderToolsSdk(schemas,'repl'),renderToolsSdkPy]
// 多个范围投影只取交集；后执行的投影不能从全量 registry 恢复前面已经撤下的能力。
const sdkSnapshots=new WeakMap<AssembledSection,{schemas:SdkTool[];render:Renderer}>()
const toolName=(name:string)=>name.match(/^tool:([^:]+)(?::.*)?$/)?.[1]
const nativePresentation=new WeakMap<Context,{refs:number;release:()=>void}>()

export function acquireNativeToolPresentation(scope:Context):()=>void{
 let lease=nativePresentation.get(scope)
 if(!lease){lease={refs:0,release:scope.tools.presentAs('native')};nativePresentation.set(scope,lease)}
 const current=lease
 current.refs++
 let released=false
 return ()=>{
  if(released)return
  released=true
  if(--current.refs===0){nativePresentation.delete(scope);current.release()}
 }
}

/** 在原生 ToolRuntime 保持与本轮目录一致的调用方式，下一条本人指令重新判断身份。 */
export function createNativeToolPresentationScope(ctx:Context){
 const active=new Map<Agent,()=>void>(),tracked=new WeakSet<Agent>()
 const clear=(agent:Agent)=>{active.get(agent)?.();active.delete(agent)}
 const claim=ctx.on('agent/inbox/claimed',({agent,message})=>{if(message.source.kind==='user')clear(agent)})
 return {
  ensure(agent:Agent){
   if(active.has(agent))return
   active.set(agent,acquireNativeToolPresentation(agent.ctx))
   if(!tracked.has(agent)){tracked.add(agent);agent.ctx.effect(()=>()=>clear(agent))}
  },
  dispose(){claim();for(const agent of active.keys())clear(agent)},
 }
}

export function hasPresentedTools(ctx:Context,assembly:PromptAssembly,context:AssembleContext,names:ReadonlySet<string>):boolean{
 return assembly.tools.some(tool=>names.has(tool.name))||[...assembly.sections,...assembly.contexts].some(row=>names.has(toolName(row.name)??''))||assembly.sections.some(section=>section.name==='tools:sdk'&&section.text.trim()&&(sdkSnapshots.get(section)?.schemas??ctx.tools.schemas(context.scope??context.agent)).some(tool=>names.has(tool.name)))
}

function sdkSnapshot(ctx:Context,section:AssembledSection,context:AssembleContext){
 const saved=sdkSnapshots.get(section)
 if(saved)return saved
 const scope=context.scope??context.agent
 const schemas=ctx.tools.schemas(scope).filter(tool=>tool.name!=='run_code').map(tool=>{
  const definition=ctx.tools.get(tool.name,scope)
  if(!definition)throw new WorkError('teloa/conflict','当前会话的工具目录已变化。')
  return {...tool,output:structuredClone(definition.output.schema)}
 })
 const render=renderers.find(render=>render(schemas)===section.text)
 if(!render)throw new WorkError('teloa/conflict','当前会话的工具说明与目录不一致，请重新准备。')
 return {schemas,render}
}

/** 同步收窄原生 schema、具名说明和官方 PTC SDK；不改变实际执行授权。 */
export function filterToolPresentation(ctx:Context,assembly:PromptAssembly,context:AssembleContext,permitted:(name:string)=>boolean):PromptAssembly{
 const keepSection=(row:{name:string})=>{const name=toolName(row.name);return name===undefined||permitted(name)}
 const tools=assembly.tools.filter(tool=>permitted(tool.name)),transport=tools.some(tool=>tool.name==='run_code')
 const sections=assembly.sections.filter(keepSection).filter(section=>transport||!['tools:sdk','tools:ptc-only'].includes(section.name)).map(section=>{
  if(section.name!=='tools:sdk'||!section.text.trim())return section
  const snapshot=sdkSnapshot(ctx,section,context)
  const kept=snapshot.schemas.filter(tool=>permitted(tool.name)),projected={...section,text:snapshot.render(kept)}
  sdkSnapshots.set(projected,{schemas:kept,render:snapshot.render});return projected
 })
 return {...assembly,tools,sections,contexts:assembly.contexts.filter(keepSection)}
}

/** 预设已把工具折进 SDK 时，从已核实的同一目录呈现获准的原生工具。 */
export function filterNativeToolPresentation(ctx:Context,assembly:PromptAssembly,context:AssembleContext,permitted:(name:string)=>boolean):PromptAssembly{
 const allow=(name:string)=>name!=='run_code'&&permitted(name)
 const sdk=assembly.tools.some(tool=>tool.name==='run_code')?assembly.sections.find(section=>section.name==='tools:sdk'&&section.text.trim()):undefined
 if(!sdk)return filterToolPresentation(ctx,assembly,context,allow)
 const tools=new Map(assembly.tools.filter(tool=>allow(tool.name)).map(tool=>[tool.name,tool]))
 for(const {output:_output,...schema} of sdkSnapshot(ctx,sdk,context).schemas)if(allow(schema.name)&&!tools.has(schema.name))tools.set(schema.name,schema)
 return filterToolPresentation(ctx,{...assembly,tools:[...tools.values()]},context,allow)
}
