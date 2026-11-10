import type {Context} from '@deepseek-ai/cordis'
import type {Agent} from '@deepseek-ai/dsh-agent'
import type {ToolSchema} from '@deepseek-ai/dsh-llm'
import type {PromptAssembly} from '@deepseek-ai/dsh-system-prompt'
import {defineTool} from '@deepseek-ai/dsh-tools'
import {WorkError} from '@teloa/contract'
import {getToolResourceProvenance} from './tool-resource-provenance.ts'
import {refineWorkBehavior} from './work-behavior.ts'
import {readSessionEvents} from './session-events.ts'
import {hasTaskModelRouting} from './task-model-routing.ts'
import {knowledgeSearchToolName} from './local-retrieval.ts'
import {skillHttpToolName} from './skill-http-authorization.ts'
import {skillProgramToolName} from '@teloa/contract'
import {selfAuthorizedToolNames} from './self-authorized-tools.ts'
import {projectKnowledgeToolNames} from '@teloa/contract'

/** 统一的工具加载器：普通会话与语音轮次共用同一个名字、目录与守卫。 */
export const toolLoaderName='teloa_tools_load'
const legacyLoaderNames=new Set(['teloa_voice_tools'])
const sessionContextName='teloa:session-tool-directory'
const voiceContextName='teloa:voice-tool-directory'
const voiceImmediate=new Set(['teloa_work_stop'])
// 已关联原稿状态上下文（saved-draft-context.ts）以本工具可见为前提；加载新建类工具时一并展开，保持原稿状态连续。
const savedDraftAnchor='teloa_create_drafts'
const deliveryReviewTool='teloa_submit_review_plan'

/** label/hint 用于英文模型目录；searchTerms 仅作内部中文检索别名，不序列化或决定授权。 */
const categories:readonly Readonly<{label:string;hint:string;searchTerms:string;pattern:RegExp}>[]=[
 {label:'Files and commands',hint:'read, write, edit, find and run commands',searchTerms:'文件与命令 读写编辑文件、查找内容、运行命令',pattern:/^(?:bash|pwsh|write|edit|read_image|glob|grep|working_directory)$/},
 {label:'Web search',hint:'search and fetch web pages',searchTerms:'网页检索 搜索网页、读取网页',pattern:/^web_(?:search|fetch)$/},
 {label:'Collaboration',hint:'subagents, team tasks, workflows, messages and waiting',searchTerms:'并行协作 子助手、团队任务、工作流、沟通与等待',pattern:/^(?:subagent(?:_|$)|workflow$|ralph$|spawn_teammate$|send_message$|list_agents$|wait_agent$|interrupt_agent$|team_task_)/},
 {label:'Jobs and goals',hint:'background jobs, goal progress and todos',searchTerms:'后台工作与目标 后台任务、目标进度、待办',pattern:/^(?:job_|(?:get|create|update)_goal$|todo_write$)/},
 {label:'Browser',hint:'browser pages, navigation, tabs and snapshots',searchTerms:'浏览器 内置浏览器 自带浏览器 打开网页 导航 标签页',pattern:/^mcp__playwright-mcp__/},
 {label:'Computer',hint:'host desktop apps, windows and existing browser processes',searchTerms:'电脑 桌面 应用 窗口 已有浏览器 进程 PID 接管',pattern:/^cua_driver_native__/},
 {label:'Connected resources',hint:'connected apps, MCP and shared resources',searchTerms:'连接与资源 应用目录 操作参数 调用已连接应用、MCP和共享资源',pattern:/^(?:teloa_application_|mcp__|mcp_|(?:list|read)_mcp_)/},
 {label:'Work queries and reports',hint:'work statistics, business data and employee reports',searchTerms:'工作查询与汇报 查询真实工作统计、业务资料、安排员工汇报',pattern:/^teloa_(?:work_(?:facts|collect_reports)|business_data_query)$/},
 {label:'Creation and drafts',hint:'employee, skill and method drafts; revise, preview and apply',searchTerms:'新建与草案 新建员工、技能、方法等草案，修订、预览与应用',pattern:/^teloa_(?:create|method)_/},
 {label:'Market and industry',hint:'market search, installation, reviews, solutions and model readiness',searchTerms:'市场与行业 市场搜索、安装、评价发布，行业方案与模型准备',pattern:/^teloa_(?:market|industry)_|^teloa_(?:mcp_connect|model_prepare)$/},
 {label:'Employees and teams',hint:'directory, creation, editing, lifecycle and tool grants',searchTerms:'员工与团队 员工目录、创建编辑、在岗状态、工具授权',pattern:/^teloa_(?:employees|role_tools)_/},
 {label:'Capabilities and connections',hint:'skill installation, editing and availability; extensions and MCP instances',searchTerms:'能力与连接管理 技能安装编辑启停、扩展、自定义MCP、连接实例',pattern:/^teloa_(?:skills?|extensions|mcp|connector)_/},
 {label:'Groups',hint:'directory, creation, editing, materials, employee grants and work links',searchTerms:'群管理 群目录、建群改群、群资料、群员工授权、群工作关联',pattern:/^teloa_groups?_/},
 {label:'Projects',hint:'list, create and change projects',searchTerms:'项目 项目列表、创建与变更',pattern:/^teloa_projects_/},
 {label:'Plans',hint:'read, create and change scheduled plans',searchTerms:'计划 定时计划查看、创建与修改',pattern:/^teloa_plans_/},
 {label:'Task configuration and materials',hint:'task setup and materials',searchTerms:'任务配置与资料 任务配置、任务资料',pattern:/^teloa_task_/},
 {label:'Library',hint:'folders, versions, saving and work materials',searchTerms:'资料库 资料库文件夹、版本、保存与工作资料',pattern:/^teloa_(?:library|resources)_|^teloa_knowledge_(?!search$)/},
 {label:'Business setup',hint:'definitions, building and upgrades',searchTerms:'业务搭建 业务定义、搭建与升级',pattern:/^teloa_business_(?:definitions|builder)_/},
 {label:'Business records and results',hint:'read, write, register results, change, import and assign responsibilities',searchTerms:'业务记录与成果 业务记录读写、成果登记、变更、导入、职责',pattern:/^teloa_business_|^teloa_work_supersede$/},
]
const otherCategory={label:'Other platform tools',hint:'other platform management operations',searchTerms:'其他平台工具 其余平台管理操作'}
const categoryOf=(name:string)=>categories.find(row=>row.pattern.test(name))??otherCategory

const coreNames:ReadonlySet<string>=new Set([
 'read','skill','ask_user_question','exit_plan_mode',
 'teloa_work_directory','teloa_work_dispatch','teloa_work_status','teloa_work_stop','teloa_work_resume',
 'teloa_capabilities',knowledgeSearchToolName,skillHttpToolName,deliveryReviewTool,toolLoaderName,...projectKnowledgeToolNames,
])
/** 常驻只保留问答与交办所需入口；原生大工具、MCP与平台管理工具均按需展开，权限仍由原工具核对。 */
export function isCoreTool(name:string):boolean{
 return coreNames.has(name)
}
/** 只在受管任务运行中可用的自授权工具：其闸要求本会话有已受理的固定运行，加载器可见即说明不是运行会话（运行会话由 restrictRunTools 收窄，不含加载器）。 */
const runOnlyToolNames=():ReadonlySet<string>=>new Set<string>([skillProgramToolName,...selfAuthorizedToolNames.filter(name=>!(projectKnowledgeToolNames as readonly string[]).includes(name))])

const terms=(text:string)=>{
 const words=text.toLowerCase().match(/[a-z0-9]+|[\p{Script=Han}]+/gu)??[]
 return [...new Set(words.flatMap(word=>/^[a-z0-9]+$/.test(word)?[word]:Array.from({length:Math.max(1,word.length-1)},(_,at)=>word.slice(at,at+2))))]
}
const browserPrefix='mcp__playwright-mcp__',computerPrefix='cua_driver_native__'
const browserEntries=['browser_navigate','browser_tabs','browser_snapshot'].map(name=>browserPrefix+name)
function search(available:ReadonlyMap<string,ToolSchema>,query:string):{names:string[];hasMore:boolean}{
 const words=terms(query),rows=[...available.values()].map(tool=>{const category=categoryOf(tool.name);return {tool,name:tool.name.toLowerCase(),text:(tool.name+' '+tool.description+' '+category.label+' '+category.hint+' '+category.searchTerms).toLowerCase()}})
 const frequencies=new Map(words.map(word=>[word,rows.filter(row=>row.text.includes(word)).length]))
 const computer=/\b(?:pid|desktop|computer|cua|attach)\b|\bexisting (?:browser )?(?:process|profile|window)\b|桌面|电脑|进程|接管|(?:已有|现有)(?:浏览器)?(?:配置文件|窗口)/i.test(query)
 const browser=/\b(?:browser|playwright)\b|浏览器|打开网页/i.test(query)
 const opening=browser&&!computer&&(/\b(?:open|builtin|built-in|launch|start)\b|打开|开启|启动|自带|内置/i.test(query)||/^(?:browser|浏览器)$/i.test(query.trim()))
 // 相同 browser 词可指独立页面或已有桌面进程；先匹配用户指定的表面，再排动作。只排序当前许可目录，不补造工具。
 const priority=(name:string)=>{
  if(computer)return Number(name.startsWith(computerPrefix))
  if(!browser||!name.startsWith(browserPrefix))return 0
  const entry=opening?browserEntries.indexOf(name):-1
  return entry<0?1:browserEntries.length+1-entry
 }
 // 每个词只计一次；详细字段与安全示例使说明变长，不应把真正的动作工具排在只读辅助工具之后。
 const matches=rows.map(row=>({name:row.tool.name,score:(query.toLowerCase().includes(row.name)?100:0)+words.reduce((sum,word)=>sum+(row.text.includes(word)?(row.name.includes(word)?4:1)*Math.log(1+rows.length/(frequencies.get(word)!+1)):0),0)})).filter(row=>row.score>0).sort((a,b)=>priority(b.name)-priority(a.name)||b.score-a.score||a.name.localeCompare(b.name))
 return {names:matches.slice(0,6).map(row=>row.name),hasMore:matches.length>6}
}
const sectionTool=(name:string)=>name.match(/^tool:([^:]+)(?::.*)?$/)?.[1]

type Sections=PromptAssembly['sections']
type Contexts=PromptAssembly['contexts']
type Pass={available:ReadonlyMap<string,ToolSchema>;sections:Sections;contexts:Contexts}
type State={
 /** 普通会话已加载名单：同一会话只增不减，冷恢复从会话历史重建。 */
 session?:Set<string>
 voice?:{turn:number;loaded:Set<string>;persist:boolean}|undefined
 mode?:'session'|'voice'|undefined
 available:ReadonlyMap<string,ToolSchema>
 hidden:ReadonlySet<string>
 exposed:ReadonlySet<string>
}
const loadInto=(target:Set<string>,name:string)=>{
 target.add(name)
 if(name.startsWith('teloa_create_'))target.add(savedDraftAnchor)
 // 保存知识依赖真实目录的 parentId/revision；仅展开已许可参数，不执行前置读取。
 if(name==='teloa_library_save')target.add('teloa_library_directory')
}

/** 从本会话历史恢复已加载名单：历史中实际调用过的平台工具与加载器回执里的工具。只影响可见性，曝光时仍取本轮许可目录交集。 */
function restoreLoaded(agent:Agent):Set<string>{
 const loaded=new Set<string>(),loaderCalls=new Set<string>()
 for(const event of readSessionEvents(agent.session)){
  if(event.type==='tool/call'){
   const {name,callId,arguments:args}=event.data as {name:string;callId:string;arguments:string}
   if(name===toolLoaderName||legacyLoaderNames.has(name)){
    loaderCalls.add(callId)
    try{const value=JSON.parse(args) as {names?:unknown};if(Array.isArray(value?.names))for(const row of value.names)if(typeof row==='string')loadInto(loaded,row)}catch{}
   }else loadInto(loaded,name)
  }else if(event.type==='tool/result'){
   const message=event.data.message as {toolCallId:string;isError?:boolean;content:readonly {type:string;text?:string}[]}
   if(message.isError||!loaderCalls.has(message.toolCallId))continue
   for(const block of message.content)if(block.type==='text'&&typeof block.text==='string'){
    try{const value=JSON.parse(block.text) as {loaded?:unknown};if(Array.isArray(value?.loaded))for(const row of value.loaded)if(row&&typeof row==='object'&&typeof Reflect.get(row,'name')==='string')loadInto(loaded,Reflect.get(row,'name') as string)}catch{}
   }
  }
 }
 return loaded
}

function directoryText(available:ReadonlyMap<string,ToolSchema>):string{
 const labels=new Map<string,string>()
 for(const name of available.keys())if(!isCoreTool(name)){const category=categoryOf(name);labels.set(category.label,category.hint)}
 if(!labels.size)return ''
 const ordered=[...categories,otherCategory].filter(row=>labels.has(row.label))
 return '\nAvailable categories: '+ordered.map(row=>row.label+' ('+row.hint+')').join('; ')+'.'
}

type SessionOptions=Readonly<{isRoutingSession?:(sessionId:string)=>boolean}>

function createEngine(ctx:Context){
 const states=new WeakMap<Agent,State>()
 const passes=new WeakMap<ToolSchema,Pass>()
 let closed=false,sessionHooks=0
 const stateOf=(agent:Agent)=>{let state=states.get(agent);if(!state){state={available:new Map(),hidden:new Set(),exposed:new Set()};states.set(agent,state)}return state}
 const idle=(state:State|undefined)=>{if(state){state.mode=undefined;state.exposed=new Set()}}
 // 普通会话：本会话许可目录内、仅未展开参数的工具，按名称直接调用时补加载并照常执行（参数仍由工具自身校验）；
 // 语音轮次仍先加载后调用。守卫只能拒绝，不能放行其他闸已拒绝的调用，许可目录外的工具一律不执行。
 const offGuard=ctx.tools.guard(exec=>{
  const state=exec.agent&&states.get(exec.agent)
  if(!state?.mode||exec.parent||state.exposed.has(exec.name))return
  if(state.mode==='voice'){
   if(state.available.has(exec.name)){
    loadInto(state.voice!.loaded,exec.name);if(state.voice!.persist&&state.session)loadInto(state.session,exec.name)
    return 'Tool not loaded; nothing executed. Its permitted schema is located. Read the full schema and work rules next, then call it; no further discovery is needed.'
   }
   return 'Load the tool first, then read its full schema and work rules before calling it.'
  }
  if(state.available.has(exec.name)){loadInto(state.session!,exec.name);return}
  if(state.hidden.has(exec.name))return exec.name+' is for managed task runs only, unavailable in this conversation; nothing executed.'
 })
 const registration=getToolResourceProvenance(ctx).wrapContext(ctx,{kind:'plugin',providerId:'@teloa/harness-dsh',name:'Teloa'})
 const off=registration.tools.register(defineTool({
  name:toolLoaderName,
  description:'Discover permitted tools by action and load their full schemas for the next step. Use short English or Chinese action terms in query (web search, shell command, create employee). Use names only for verified exact tool names, at most 8. Loading performs no action and grants no permission. Ordinary chat and already visible tools need no discovery.',
  parameters:{query:{type:'string',description:'Short action terms in English or Chinese. Use only query when the exact tool name is unknown.'},names:{type:'array',items:{type:'string'},description:'Verified exact tool names only. Skill names are not tool names; do not guess.'}},
  output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
  execute:async({names,query},exec)=>{
   const state=exec.agent&&states.get(exec.agent)
   if(closed||!state?.mode)throw new WorkError('teloa/forbidden','The original conversation is not in a tool-loading phase.')
   exec.signal.throwIfAborted()
   if(names!==undefined&&(names.length<1||names.length>8)||query!==undefined&&(!query.trim()||query.length>256)||names===undefined&&query===undefined)throw new WorkError('teloa/invalid-input','Provide a short action query or 1 to 8 exact tool names.')
   const catalog=state.available
   const matches=names?undefined:search(new Map([...catalog].filter(([name])=>!state.exposed.has(name))),query!)
   const selected=names?[...new Set(names)]:matches!.names
   if(selected.some(name=>!catalog.has(name)||name===toolLoaderName)){
    const matches=search(new Map([...catalog].filter(([name])=>!state.exposed.has(name))),query??names!.join(' ')).names
    throw new WorkError('teloa/forbidden','Names are outside this conversation\'s permitted catalog; nothing loaded or executed. Skill names are not tool names; check skills with skill. Remove names and use only query to search by action next. '+(matches.length?'Matching permitted tools: '+matches.join(', ')+'.':'No permitted tool matches; do not guess names or claim saving succeeded.'))
   }
   for(const name of selected){
    if(state.mode==='voice'){loadInto(state.voice!.loaded,name);if(state.voice!.persist&&state.session)loadInto(state.session,name)}
    else loadInto(state.session!,name)
   }
   // 下一步正式工具声明已含完整说明；回执只保留可冷恢复的名称，避免把长说明重复写进历史。
   const nativeBrowser=selected.some(name=>name.startsWith(browserPrefix)||name.startsWith(computerPrefix+'browser_')||name===computerPrefix+'get_browser_state')
   const providers=nativeBrowser&&[...catalog.keys()].some(name=>name.startsWith(browserPrefix))&&[...catalog.keys()].some(name=>name.startsWith(computerPrefix))?['playwright-mcp','cua-driver-native']:undefined
   const next=selected.length?'Read these tools\' full schemas next; original permissions, approval and execution rules still apply.':'No match. Try a more direct action or English/Chinese synonym; do not guess parameters or claim execution.'
   return JSON.stringify({loaded:selected.map(name=>({name})),...(matches?.hasMore?{hasMore:true}:{}),...(providers?{providers}:{}),next:next+(matches?.hasMore?' Partial matches, not the full catalog; refine the query for others.':'')+(nativeBrowser?' Browser and computer targets differ. Correct parameter errors from the schema; they do not prove browsing is unavailable.':'')})
  },
 }))

 /** 普通会话：首步只广告常驻核心与加载器，已加载工具在同一会话内持续可见。 */
 function refineSession(agent:Agent,assembly:PromptAssembly,options:SessionOptions):PromptAssembly{
  const discovery=assembly.tools.find(tool=>tool.name===toolLoaderName)
  // 加载器不可见说明已被任务运行等收窄（restrict），不叠加；同一次装配已处理过则原样返回。
  if(!discovery){idle(states.get(agent));return assembly}
  if(passes.has(discovery))return assembly
  // 本轮已由语音收窄（宿主钩子晚于按 Agent 的语音钩子登记、成为外层时）：语音已按原许可目录处理，不能把收窄结果当作目录覆盖。
  if(assembly.contexts.some(context=>context.name===voiceContextName))return assembly
  const eligible=!closed&&agent.session.header.origin!=='subagent'&&!options.isRoutingSession?.(agent.id)&&!hasTaskModelRouting(agent)&&!assembly.tools.some(tool=>tool.name==='run_code')
  if(!eligible){idle(states.get(agent));return {...assembly,tools:assembly.tools.filter(tool=>tool!==discovery)}}
  const state=stateOf(agent),hidden=runOnlyToolNames()
  const available=new Map(assembly.tools.filter(tool=>tool!==discovery&&!hidden.has(tool.name)).map(tool=>[tool.name,tool]))
  const loaded=state.session??=restoreLoaded(agent)
  const loader={...discovery,description:discovery.description+directoryText(available)}
  const tools=assembly.tools.flatMap(tool=>tool===discovery?[loader]:!hidden.has(tool.name)&&(isCoreTool(tool.name)||loaded.has(tool.name))?[tool]:[])
  const exposed=new Set(tools.map(tool=>tool.name))
  // 官方 tool:<name> 说明随参数一起延后；其余身份、权限与上下文保持原样。
  const deferred=(name:string)=>{const tool=sectionTool(name);return !!tool&&(available.has(tool)||hidden.has(tool))&&!exposed.has(tool)}
  passes.set(loader,{available,sections:assembly.sections.filter(row=>deferred(row.name)),contexts:assembly.contexts.filter(row=>deferred(row.name))})
  state.mode='session';state.available=available;state.hidden=hidden;state.exposed=exposed
  const contexts=assembly.contexts.filter(row=>!deferred(row.name)&&row.name!==sessionContextName)
  contexts.push({name:sessionContextName,interpolate:false,text:'# Tool discovery for this conversation\nThe visible list contains common entry points, not all capabilities. For an action without a visible tool, search '+toolLoaderName+' by query (save knowledge Markdown, create employee draft), then read the loaded schema before acting. Do not infer lack of support or saving capability from an unloaded tool, or send the user to do it manually. Retry a more direct synonym if needed; report a complete-catalog miss or denial honestly, without guessing names or bypassing it. Loading performs no action and grants no permission; chat needs no discovery.'})
  return refineWorkBehavior({...assembly,tools,sections:assembly.sections.filter(row=>!deferred(row.name)),contexts})
 }

 /** 语音轮次：首步只暴露加载器与停止，加载按轮次重置；普通会话已处理时以其许可目录为底。 */
 function refineVoice(agent:Agent,assembly:PromptAssembly,input:Readonly<{voice:boolean;turn?:number}>):PromptAssembly{
  const discovery=assembly.tools.find(tool=>tool.name===toolLoaderName)
  const pass=discovery&&passes.get(discovery)
  const contexts=assembly.contexts.filter(context=>context.name!==voiceContextName)
  // 没有加载端口（例如角色显式限制工具名）时完整保留原工具，不能把员工能力切掉。
  if(closed||!input.voice||input.turn===undefined||!discovery){
   const state=states.get(agent)
   if(state)state.voice=undefined
   if(pass)return {...assembly,contexts}
   idle(state)
   // 普通会话加载已安装、但宿主钩子在外层尚未处理时保留加载器，交由其收窄。
   if(sessionHooks)return {...assembly,contexts}
   return {...assembly,contexts,tools:assembly.tools.filter(tool=>tool.name!==toolLoaderName)}
  }
  const state=stateOf(agent)
  if(!state.voice||state.voice.turn!==input.turn)state.voice={turn:input.turn,loaded:new Set(),persist:false}
  const voice=state.voice
  voice.persist=!!pass
  const available=pass?pass.available:new Map(assembly.tools.filter(tool=>tool.name!==toolLoaderName).map(tool=>[tool.name,tool]))
  for(const name of voice.loaded)if(!available.has(name))voice.loaded.delete(name)
  const keep=(name:string)=>voiceImmediate.has(name)||voice.loaded.has(name)
  const tools=pass?[discovery,...[...available.values()].filter(tool=>keep(tool.name))]:assembly.tools.filter(tool=>tool.name===toolLoaderName||keep(tool.name))
  const exposed=new Set(tools.map(tool=>tool.name))
  contexts.push({name:voiceContextName,interpolate:false,text:[
   '# Tool loading for this voice turn',
   'Answer ordinary chat naturally, without discovery. For an action, search '+toolLoaderName+' by English or Chinese action terms (web search, read file, employee permissions), then use the loaded tool next. Try synonyms if needed; never guess unloaded parameters or call loading work completion. Search only this conversation\'s existing permissions; approval and execution rules are unchanged.',
  ].join('\n')})
  const deferred=(name:string)=>{const tool=sectionTool(name);return !!tool&&available.has(tool)&&!exposed.has(tool)}
  // 普通会话装配已延后的说明，在语音加载对应工具后补回。
  const restored=<T extends {name:string}>(rows:readonly T[])=>rows.filter(row=>{const tool=sectionTool(row.name);return !!tool&&exposed.has(tool)})
  const sections=[...assembly.sections.filter(section=>!deferred(section.name)),...pass?restored(pass.sections):[]]
  const activeContexts=[...contexts.filter(context=>context.name!==sessionContextName&&!deferred(context.name)),...pass?restored(pass.contexts):[]]
  state.mode='voice';state.available=available;state.hidden=new Set();state.exposed=exposed
  // 首步只能聊天、查参数或停止原工作；开始实际操作前恢复完整的适用工作规则。
  return refineWorkBehavior({...assembly,sections,contexts:activeContexts,tools},!voice.loaded.size)
 }
 return {refineSession,refineVoice,attachSession(){sessionHooks++;let detached=false;return ()=>{if(!detached){detached=true;sessionHooks--}}},dispose(){if(closed)return;closed=true;offGuard();off()}}
}

type Engine=ReturnType<typeof createEngine>
const engines=new WeakMap<object,{engine:Engine;refs:number}>()
/** 同一宿主只登记一个加载器与守卫；语音与普通会话各持一份引用，最后一份释放时注销。 */
export function acquireToolLoading(ctx:Context):Readonly<{engine:Engine;release:()=>void}>{
 const root=ctx.root
 let entry=engines.get(root)
 if(!entry){entry={engine:createEngine(ctx),refs:0};engines.set(root,entry)}
 const current=entry
 current.refs++
 let released=false
 return Object.freeze({engine:current.engine,release(){if(released)return;released=true;if(--current.refs===0){if(engines.get(root)===current)engines.delete(root);current.engine.dispose()}}})
}

/**
 * 宿主级普通会话按需加载：本人普通会话、业务会话、员工直接对话与项目会话首步只广告常驻核心工具。
 * 任务运行（restrict 后不含加载器）、交付复核（只留回执工具）、子 Agent 与 PTC 原样跳过；群路由会话按注入的判定排除，不建立加载状态，误调工具仍由路由守卫拒绝。
 * 与按 Agent 登记的语音钩子不依赖登记先后：语音已收窄的装配不再覆盖，语音外轮次保留加载器交由本钩子处理。
 * 必须先于项目运行上下文登记：其外层快照的系统提示须是收窄后的版本。
 */
export function installSessionToolLoading(ctx:Context,options:SessionOptions={}):()=>void{
 const {engine,release}=acquireToolLoading(ctx),detach=engine.attachSession()
 const off=ctx.on('system-prompt/assemble',async(_assembly,context,next)=>{
  const result=await next(),agent=context.agent
  return agent?engine.refineSession(agent,result,options):result
 },{prepend:true})
 let disposed=false
 return ()=>{if(disposed)return;disposed=true;off();detach();release()}
}
