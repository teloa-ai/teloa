import test from 'node:test'
import assert from 'node:assert/strict'
import {readdir,readFile} from 'node:fs/promises'
import {createRecoveryGate} from '../src/client/recovery-error.ts'
import {createIndustryPluginApi} from '../src/client/industry-plugin-api.ts'
import {createMarketPluginInstallApi} from '../src/client/market-plugin-install-api.ts'
import {createBusinessTaskApi} from '../src/client/business-task-api.ts'
import {createSecurityActionApi,securityActionCommands} from '../src/client/security-action-api.ts'
import {createGithubSourceApi} from '../src/client/github-source-api.ts'
import {createGroupApi} from '../src/client/group-api.ts'
import {createIndustryDataSourceApi} from '../src/client/industry-data-source-api.ts'
import {createIndustryExecutionToolApi} from '../src/client/industry-execution-tool-api.ts'
import {createIndustryKnowledgeApi} from '../src/client/industry-knowledge-api.ts'
import {createIndustryLoadApi} from '../src/client/industry-load-api.ts'
import {createIndustryMcpConnectionApi} from '../src/client/industry-mcp-connection-api.ts'
import {createIndustryRoleApi} from '../src/client/industry-role-api.ts'
import {createIndustryTaskApi} from '../src/client/industry-task-api.ts'
import {createMarketContentApi} from '../src/client/market-content-api.ts'
import {createPlanApi} from '../src/client/plan-api.ts'
import {createSkillAvailabilityApi} from '../src/client/skill-availability-api.ts'
import {createSkillInstallApi} from '../src/client/skill-install-api.ts'
import {createTaskMaterialApi} from '../src/client/task-material-api.ts'
import {createIndustryPlanApi} from '../src/client/industry-plan-api.ts'
import {createObjectConversationApi} from '../src/client/object-conversation-api.ts'
import {createRoleMemoryApi} from '../src/client/role-memory-api.ts'
import {createRoleToolGrantApi} from '../src/client/role-tool-grant-api.ts'
import {createSkillUpgradeApi} from '../src/client/skill-upgrade-api.ts'
import {createRoleDelegationApi} from '../src/client/role-delegation-api.ts'
import {createConfirmedFlowApi} from '../src/client/flow-api.ts'
import {createWorkBudgetApi} from '../src/client/work-budget-api.ts'
import {createProjectContextApi} from '../src/client/project-context-api.ts'
import {projectContextCopy} from '../src/client/project-context-copy.ts'
import {mount,nodes,type MarketNode} from './market-component-harness.ts'

// M-3：这 22 个模块的恢复错误过去是纯字符串，喂给 localizeWorkError 的渲染处会回落成
// 通用文案或（直接渲染 recoveryMessage() 的两处）硬吐中文。统一收进 createRecoveryGate
// 背后的 recoveryStorageError()：读坏一律是 WorkError，code 固定为 teloa/storage-corrupt。
const M3_RECOVERY_API_FACTORIES:ReadonlyArray<(call:unknown,journal:unknown)=>{recoveryMessage:()=>{code?:unknown}|undefined;discard:()=>boolean}>=[
 createBusinessTaskApi,createGithubSourceApi,createGroupApi,createIndustryDataSourceApi,createIndustryExecutionToolApi,
 createIndustryKnowledgeApi,createIndustryLoadApi,createIndustryMcpConnectionApi,createIndustryPluginApi,createIndustryRoleApi,
 createIndustryTaskApi,createMarketContentApi,createMarketPluginInstallApi,createPlanApi,createSkillAvailabilityApi,
 createSkillInstallApi,createTaskMaterialApi,
] as never

const forbidden=async()=>{throw Error('丢弃恢复记录时不应调用服务端')}
const journalOf=(value:string|null)=>{let raw=value;return {read:()=>raw,write:(next:string)=>{raw=next},clear:()=>{raw=null},peek:()=>raw}}

test('读闸读坏时保留原记录并暴露稳定错误码',()=>{
 const journal=journalOf('{broken')
 const gate=createRecoveryGate(journal,raw=>JSON.parse(raw) as {a:number},1000)
 assert.equal(gate.recoveryMessage()?.code,'teloa/storage-corrupt')
 assert.equal(gate.pending(),undefined)
 assert.equal(journal.peek(),'{broken','读坏不静默清掉：用户还需要知道发生过什么')
})

test('超过字符上限同样按读坏处理',()=>{
 const gate=createRecoveryGate(journalOf('"'+'x'.repeat(50)+'"'),raw=>JSON.parse(raw) as string,10)
 assert.equal(gate.recoveryMessage()?.code,'teloa/storage-corrupt')
})

test('丢弃清掉本地记录与错误，并返回是否真的清掉了东西',()=>{
 const journal=journalOf('{broken')
 const gate=createRecoveryGate(journal,raw=>JSON.parse(raw) as {a:number},1000)
 assert.equal(gate.discard(),true)
 assert.equal(journal.peek(),null)
 assert.equal(gate.recoveryMessage(),undefined)
 assert.equal(gate.discard(),false,'已经没有记录时返回 false')
})

test('存储坏到清不掉时丢弃仍然成功，不把用户堵在同一处',()=>{
 const gate=createRecoveryGate({read:()=>'{broken',write:()=>{},clear:()=>{throw Error('storage full')}},raw=>JSON.parse(raw) as unknown,1000)
 assert.equal(gate.discard(),true)
 assert.equal(gate.recoveryMessage(),undefined)
})

test('行业插件安装的坏记录可丢弃，丢弃后不调用服务端且可重新发起',async()=>{
 const journal=journalOf('{broken')
 const api=createIndustryPluginApi(forbidden,journal)
 assert.equal(api.recoveryMessage()?.code,'teloa/storage-corrupt')
 assert.equal(api.discard(),true)
 assert.equal(api.recoveryMessage(),undefined)
 assert.equal(journal.peek(),null)
})

test('M-3：第一批 17 个恢复入口的坏记录一律是 WorkError，code 固定 teloa/storage-corrupt，且都能丢弃（不再是纯字符串）',()=>{
 for(const create of M3_RECOVERY_API_FACTORIES){
  const journal=journalOf('{broken')
  const api=create(forbidden,journal)
  const error=api.recoveryMessage()
  assert.equal(error?.code,'teloa/storage-corrupt',create.name+' 的恢复错误 code 不是 teloa/storage-corrupt')
  assert.equal(api.discard(),true,create.name+' 丢弃应返回 true')
  assert.equal(api.recoveryMessage(),undefined,create.name+' 丢弃后应清空恢复错误')
 }
})

test('M-3：剩余五个恢复入口同样用稳定 WorkError 表达损坏记录',()=>{
 const broken=()=>journalOf('{broken')
 const apis=[
  createIndustryPlanApi(forbidden,broken(),value=>value as never),
  createObjectConversationApi(forbidden,broken()),
  createRoleMemoryApi(forbidden,broken()),
  createRoleToolGrantApi(forbidden,broken()),
  createSkillUpgradeApi(forbidden,broken()),
 ]
 for(const api of apis){
  assert.equal(api.recoveryMessage()?.code,'teloa/storage-corrupt')
  assert.equal(api.discard(),true)
  assert.equal(api.recoveryMessage(),undefined)
 }
})

test('安全动作的丢弃按命令分本，丢一条不影响其他命令',()=>{
 const journals=Object.fromEntries(securityActionCommands.map(kind=>[kind,journalOf(kind==='decide'||kind==='execute'?'{broken':null)]))
 const api=createSecurityActionApi(forbidden,journals as never)
 assert.ok(api.recoveryError('decide'));assert.ok(api.recoveryError('execute'))
 assert.equal(api.discardRecovery('decide'),true)
 assert.equal(api.recoveryError('decide'),undefined)
 assert.ok(api.recoveryError('execute'),'另一条命令的坏记录不受影响')
 assert.equal(api.discardRecovery('propose'),false,'没有记录的命令返回 false')
})

test('全部暴露恢复错误的客户端接口都提供丢弃入口',async()=>{
 const dir=new URL('../src/client/',import.meta.url)
 const missing:string[]=[]

 for(const name of (await readdir(dir)).filter(file=>file.endsWith('.ts'))){
  const text=await readFile(new URL(name,dir),'utf8')
  if(!/recoveryMessage\s*:/.test(text))continue
  if(!/\bdiscard\w*\s*[:(]/.test(text))missing.push(name)
 }
 assert.deepEqual(missing,[],'这些模块暴露了恢复错误却没有出路')
})

test('恢复错误有协议对应的下一步：普通记录可丢弃，分身未知请求须核对原结果',async()=>{
 const dir=new URL('../src/client/',import.meta.url)
 // 丢弃按钮只能出现在真正持有 api 引用（能调用 .discard()）的组件自己身上；
 // 但错误文字与"下一步"提示、"已丢弃"确认可能被下放到它实际委托渲染错误的那个子组件里。
 // 这里按"父组件 -> 它委托的子组件"精确配对，不做全局池子——否则某个父组件的判据
 // 会被另一个父组件完全无关的子组件顺带满足，判据形同虚设。
 const delegates:Record<string,readonly string[]>={
  'SkillInstallControl.tsx':['SkillInstallationStatus.tsx'],
  'WorkbenchFrame.tsx':['ObjectConversations.tsx'],
  'MarketPage.tsx':['IndustryLoadForm.tsx'],
 }
 const delegateText=Object.fromEntries(await Promise.all(Object.entries(delegates).map(async([name,files])=>[name,(await Promise.all(files.map(file=>readFile(new URL(file,dir),'utf8')))).join('\n')])))
 const missing:string[]=[]
 // 这些原请求协议只允许核对真实回执；不能套用旧单稿的“丢弃再建”路径。
 // 逐容器核对归属、恢复入口、阻止新写与禁止丢弃，避免仅按文件名豁免。
 const originalRequestProtocols:Record<string,readonly RegExp[]>={
  'ProjectConversationContext.tsx':[/pending\?\.endpoint==='bind'&&pending\.input\.sessionId===sessionId/,/runtime\.recover\(value\.project\.id\)/,/copy\.recover/,/disabled=\{busy\|\|!!pending\|\|!!runtime\?\.recoveryError\(\)/],
  'SkillDerivation.tsx':[/pending\.derivation\.ownerId===binding\.ownerId/,/pending\.derivation\.sourceIdentity===binding\.sourceIdentity/,/contentApi\.recover\(\)/,/copy\.recover/,/if\(!value\|\|busy\|\|blocked\)return/],
  'TaskOwnerRework.tsx':[/pending\?\.action==='rework'&&pending\.taskId===task\.id&&pending\.expectedVersion===task\.version/,/await api\.recover\(\)/,/taskCompletion\.rework\.check/,/view\.kind!=='eligible'\|\|!!pending\|\|!!api\.recoveryMessage\(\)/],
  'TaskRunSourceFollowup.tsx':[/api\.sourceFollowup\.pending\(\)\?\.command\.runId===run\.id/,/await api\.sourceFollowup\.recover\(\)/,/text\.recover/,/!!api\.sourceFollowup\.pending\(\)\|\|!!api\.sourceFollowup\.recoveryError\(\)/],
  // 发布入口同样保留未知原请求；专用清理只针对损坏日志，不能按普通单稿的“丢弃再建”处理。
  'ArtifactPublicationPanel.tsx':[/pending=api\.pending\(sourceId\),recoveryError=api\.recoveryError\(\)/,/await api\.recover\(sourceId\)/,/artifact\.publication\.recover/,/if\(!reviewed\|\|cannotPublish\|\|pending\|\|recoveryError\)return/,/recoveryError&&<section/,/await api\.discardCorrupt\(\)/,/artifact\.publication\.clearCorruptHint/,/artifact\.publication\.confirmClear/],
  'ArtifactPublicationDirectory.tsx':[/artifactPublicationSourceKey\(row\.input\.source\)/,/port\.api\.recover\(key\)/,/port\.withdrawal\.recoverWithdrawal\(row\.artifactId\)/,/artifact\.directory\.pendingHint/,/port\.api\.recoveryError\(\)&&<details/,/port\.api\.discardCorrupt\(\)/,/artifact\.publication\.clearCorruptHint/,/artifact\.publication\.confirmClear/],
  'ArtifactPublicationRules.tsx':[/pending=recoveryError\?undefined:api\.pending\(\)/,/locked=busy\|\|!!pending\|\|!!recoveryError/,/api\.recover\(\)/,/artifact\.rules\.recover/,/recoveryError\?<div role="alert"/,/api\.clearCorrupt\(\)/,/artifact\.rules\.recoveryCorrupt/,/artifact\.publication\.confirmClear/],
 }
 for(const name of (await readdir(dir)).filter(file=>file.endsWith('.tsx'))){
  const text=await readFile(new URL(name,dir),'utf8')
  if(!/recoveryMessage\(\)|recoveryError\(/.test(text))continue
  if(originalRequestProtocols[name]){
   for(const required of originalRequestProtocols[name]!)assert.match(text,required,name)
   assert.doesNotMatch(text,/\.discard\(/,name+' 不得丢弃未知原请求')
   continue
  }
  // 多稿协议的未知请求不能被清除后重发；保留原请求核对，存储失败则明确保留本页输入。
  // 只为这两个真实多稿容器核对其专属路径，不放宽其他持有 discard 的组件。
  if(name==='GroupTwinDraftComposer.tsx'||name==='TwinDraftWorkspace.tsx'){
   for(const required of [/api\.recover/,/copy\('recover'\)/,/copy\('storageFailed'\)/,/api\.pending\(\)/,/unknown/])assert.match(text,required,name)
   assert.doesNotMatch(text,/api\.discard\(/,name+' 不得丢弃未知请求并允许重新发送')
   continue
  }
  const withDelegates=text+'\n'+(delegateText[name]??'')
  if(!text.includes("'recovery.discard'"))missing.push(name+' 缺 recovery.discard')
  if(!withDelegates.includes("'recovery.nextStep'"))missing.push(name+' 缺 recovery.nextStep')
  if(!withDelegates.includes("'recovery.discarded'"))missing.push(name+' 缺 recovery.discarded')
 }
 assert.deepEqual(missing,[])
})

const textOf=(node:MarketNode|null)=>nodes(node).flatMap(item=>item.children.filter(value=>typeof value==='string')).join(' ')
test('项目上下文损坏记录可明确丢弃，关闭抽屉不清理草稿或改动服务端',()=>{
 const journal=journalOf('{broken'),calls:string[]=[],projectId='11111111-1111-4111-8111-111111111111'
 const context=createProjectContextApi(async endpoint=>{calls.push(endpoint);throw Error('不应写入服务端')},journal)
 let closes=0
 const modules={'./project-context-copy.js':{projectContextCopy}},outer=mount('ProjectContextPanel.tsx',modules),view=mount('ProjectContextPanel.tsx',modules,['ProjectContextScope'])
 const props={project:{id:projectId,state:'running'},api:{context},open:true,close:()=>{closes++}}
 const forwarded=outer.render('ProjectContextPanel',props)!
 assert.equal(forwarded.type.name,'ProjectContextScope','执行身份容器实际委托的恢复内容，不能把未展开子组件当空界面')
 let tree=view.render('ProjectContextScope',forwarded.props)
 assert.match(textOf(tree),/recovery.nextStep/)
 tree!.props.close();assert.equal(closes,1);assert.equal(journal.peek(),'{broken')
 const discard=nodes(tree).find(node=>node.type==='button'&&textOf(node).includes('recovery.discard'))
 assert.ok(discard);discard.props.onClick()
 tree=view.render('ProjectContextScope',forwarded.props)
 assert.equal(journal.peek(),null);assert.equal(context.recoveryError(),undefined)
 assert.match(textOf(tree),/recovery.discarded/);assert.deepEqual(calls,[])
})
const recoveryComponents=[
 {file:'RoleDelegation.tsx',name:'RoleDelegation',create:createRoleDelegationApi,props:{role:{id:'11111111-1111-4111-8111-111111111111',name:'本人助手',kind:'employee',state:'active',version:1,scopes:['general'],duty:'核对资料',dataScope:'本人资料',executionScope:'分析',skills:[],knowledge:[],memories:[],history:[]},resources:{directory:async()=>({resources:[]})}}},
 {file:'TaskRunFlowSetup.tsx',name:'TaskRunFlowSetup',create:createConfirmedFlowApi,props:{runId:'22222222-2222-4222-8222-222222222222',changed:()=>{}}},
 {file:'WorkBudgetPanel.tsx',name:'WorkBudgetPanel',create:createWorkBudgetApi,props:{budgetAccountId:'33333333-3333-4333-8333-333333333333'}},
] as const
for(const item of recoveryComponents)test(`${item.name}：损坏记录没有待核对请求时仍可点击丢弃，确认独立显示且不写远端`,()=>{
 const journal=journalOf('{broken'),calls:string[]=[]
 const api=item.create(async(method:string)=>{calls.push(method);throw Error('本用例不应请求远端')},journal)
 const view=mount(item.file,{'./i18n/errors.js':{localizeWorkError:()=> '记录损坏'},'./business-scope-context.js':{useBusinessScopes:()=>({general:'通用'})}})
 const props={...item.props,api},render=()=>view.render(item.name,props)
 let tree=render()
 assert.equal(api.pending(),undefined)
 assert.match(textOf(tree),/记录损坏/)
 assert.match(textOf(tree),/recovery.nextStep/)
 const discard=nodes(tree).find(node=>node.type==='button'&&textOf(node).includes('recovery.discard'))
 assert.ok(discard,'恢复错误本身必须提供丢弃按钮')
 discard.props.onClick()
 tree=render()
 assert.equal(journal.peek(),null)
 assert.equal(api.recoveryMessage(),undefined)
 assert.ok(nodes(tree).some(node=>node.props.role==='status'&&textOf(node).includes('recovery.discarded')),'确认必须在恢复错误消失后仍可见')
 assert.ok(!nodes(tree).some(node=>node.props.role==='alert'))
 assert.deepEqual(calls,[],'丢弃仅清本地记录，不发送保存、撤销或执行请求')
})

test('流程的丢弃保留输入草稿；已有流程无等待步骤也能处理损坏恢复记录',()=>{
 const api=createConfirmedFlowApi(forbidden,journalOf('{broken'))
 const view=mount('TaskRunFlowSetup.tsx',{'./i18n/errors.js':{localizeWorkError:()=> '记录损坏'}})
 const props={runId:'22222222-2222-4222-8222-222222222222',api,changed:()=>{throw Error('丢弃不修改正式流程')}}
 let tree=view.render('TaskRunFlowSetup',props)
 const input=nodes(tree).find(node=>node.type==='textarea')!
 input.props.onChange({target:{value:'保留我的原工作内容'}})
 tree=view.render('TaskRunFlowSetup',props)
 nodes(tree).find(node=>node.type==='button'&&textOf(node).includes('recovery.discard'))!.props.onClick()
 tree=view.render('TaskRunFlowSetup',props)
 assert.ok(nodes(tree).some(node=>node.type==='textarea'&&node.props.value==='保留我的原工作内容'))
 const completed=mount('TaskRunFlowSetup.tsx',{'./i18n/errors.js':{localizeWorkError:()=> '记录损坏'}})
 const broken=createConfirmedFlowApi(forbidden,journalOf('{broken'))
 const stamp='2026-10-12T00:00:00.000Z'
 const flow={flowId:'44444444-4444-4444-8444-444444444444',runId:props.runId,definitionVersion:1,state:'completed',createdAt:stamp,updatedAt:stamp,steps:[{id:'work',title:'核对资料',kind:'work',dependsOn:[],inputSummary:'原工作',state:'succeeded',attempts:1,outputSummary:'完成核对',waitReason:null,startedAt:stamp,updatedAt:stamp,completedAt:stamp}]}
 const visible=completed.render('TaskRunFlowSetup',{...props,api:broken,flow})
 assert.match(textOf(visible),/recovery.discard/,'已有流程不得把损坏恢复记录藏起来')
})

for(const item of recoveryComponents)test(`${item.name}：本地清理失败保留错误，不能误报已丢弃`,()=>{
 const journal={read:()=>'{broken',write:()=>{},clear:()=>{throw Error('清理失败')}}
 const api=item.create(forbidden,journal),view=mount(item.file,{'./i18n/errors.js':{localizeWorkError:()=> '记录仍需处理'}})
 const props={...item.props,api}
 const tree=view.render(item.name,props)
 nodes(tree).find(node=>node.type==='button'&&textOf(node).includes('recovery.discard'))!.props.onClick()
 const after=view.render(item.name,props)
 assert.ok(api.recoveryMessage())
 assert.ok(nodes(after).some(node=>node.props.role==='alert'))
 assert.doesNotMatch(textOf(after),/recovery.discarded/)
})
