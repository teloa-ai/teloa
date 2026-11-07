import assert from 'node:assert/strict'
import test from 'node:test'
import {registerHooks} from 'node:module'
import {createElement} from 'react'
import {renderToStaticMarkup} from 'react-dom/server'

// .tsx 走 tsc 产物，CSS Modules 换成类名代理（同 attention-decision-card.test.ts）。
registerHooks({
 resolve:(specifier,context,next)=>specifier.endsWith('.module.css')?{url:new URL(specifier,context.parentURL).href,shortCircuit:true}:next(specifier,context),
 load:(url,context,next)=>url.endsWith('.module.css')?{format:'module',shortCircuit:true,source:'export default new Proxy({},{get:(_,key)=>String(key)})'}:next(url,context),
})
const {RoleToolGrantOptions}=await import('../lib/types/client/RoleToolGrants.js')
const {translateMessage}=await import('../lib/types/client/i18n/messages.js')

const skillHttp=[{skill:'x-search',origins:['https://api.x.ai'],configured:true,source:'role' as const},{skill:'mx-finance-search',origins:['https://api.example.com'],configured:false,source:'industry' as const}]
const webAndSkillHttp={roleVersion:3,rules:[{name:'web_search',allowed:[],anyArguments:true},{name:'teloa_skill_http',allowed:[{skill:'x-search'},{skill:'mx-finance-search'}]}],skillHttp}
const render=(candidates:unknown,locale='en')=>renderToStaticMarkup(createElement(RoleToolGrantOptions as never,{candidates,names:{},selected:[],toggle:()=>{},disabled:false,locale,t:(key:string,params?:Record<string,string|number>)=>translateMessage(locale as never,key as never,params)}))
const labels=(html:string)=>[...html.matchAll(/<label[^>]*>.*?<\/label>/g)].map(match=>match[0])

test('文件授权使用可理解的当前工作目录名称和真实勾选框，范围说明不隐去',()=>{
 const html=render({roleVersion:3,rules:['read','write','edit'].map(name=>({name,allowed:[],workspaceFiles:'default-workspace'}))},'zh-CN')
 for(const [name,label] of [['read','读取当前工作目录'],['write','写入当前工作目录'],['edit','编辑当前工作目录']])assert.match(html,new RegExp('data-teloa-file-grant="'+name+'"[^>]*>.*?type="checkbox".*?<span[^>]*>'+label+'</span>'))
 assert.match(html,/应用数据、Git 设置和账号密钥等敏感信息不包含在内/)
})
test('两个参考目录候选明确显示列举用途，不再把server参数伪装为undefined资料版本；未知参数不可选',()=>{
 const candidates={roleVersion:3,rules:[{name:'list_mcp_resources',allowed:[{server:'teloa_reference'}]},{name:'list_mcp_resource_templates',allowed:[{server:'teloa_reference'}]},{name:'mcp__future__query',allowed:[{query:'unknown'}]}]},html=render(candidates,'zh-CN'),rows=labels(html)
 assert.equal(rows.length,3);assert.match(rows[0]!,/列出公共参考资料目录/);assert.match(rows[1]!,/列出公共参考资料模板目录/);assert.doesNotMatch(html,/undefined|undefine/)
 assert.match(rows[0]!,/不授予其他 MCP 服务或资料正文读取/);assert.doesNotMatch(rows[0]!,/disabled/);assert.doesNotMatch(rows[1]!,/disabled/)
 assert.match(rows[2]!,/type="checkbox" disabled=""/);assert.match(rows[2]!,/无法核对的授权项：mcp__future__query/)
})

test('后台工作、协作与检索授权使用三种定稿语言的动作名称，原工具标识仍可查看',()=>{
 const names=['job_output','job_list','job_kill','spawn_teammate','send_message','list_agents','wait_agent','interrupt_agent','team_task_create','team_task_list','team_task_get','team_task_update','teloa_knowledge_search']
 const expected={
  'zh-CN':['查看后台工作输出','查看后台工作列表','停止后台工作','创建临时协作助手','向协作成员发消息','查看协作成员状态','等待协作进展','中断协作成员本轮工作','创建团队共享任务','查看团队共享任务列表','查看团队共享任务详情','更新团队共享任务','检索已授权资料'],
  'zh-Hant':['查看背景工作輸出','查看背景工作清單','停止背景工作','建立臨時協作助手','向協作成員傳送訊息','查看協作成員狀態','等待協作進度','中斷協作成員本輪工作','建立團隊共用任務','查看團隊共用任務清單','查看團隊共用任務詳情','更新團隊共用任務','搜尋已授權資料'],
  en:['View background work output','List background work','Stop background work','Create a temporary assistant','Message a collaborator','View collaborator status','Wait for collaboration updates','Interrupt a collaborator’s current turn','Create a shared team task','List shared team tasks','View a shared team task','Update a shared team task','Search authorized material'],
 }
 const rules=[...names.map(name=>({name,allowed:[],anyArguments:true})),{name:'mcp__custom__unknown',allowed:[],anyArguments:true},{name:'constructor',allowed:[],anyArguments:true}]
 for(const [locale,values] of Object.entries(expected)){
  const rows=labels(render({roleVersion:3,rules},locale))
  assert.equal(rows.length,rules.length)
  for(const [index,name] of names.entries()){
   assert.ok(rows[index]!.includes('<span title="'+name+'">'+values[index]+'</span>'),rows[index])
   assert.match(rows[index]!,/type="checkbox"/)
  }
  assert.ok(rows[names.length]!.includes('>mcp__custom__unknown</span>'),'未知插件不猜测用途')
  assert.ok(rows[names.length+1]!.includes('>constructor</span>'),'原型属性不当作内置工具')
 }
})

test('技能接口代发候选逐项成行：每项一个带分隔样式的 label，名称与来源、密钥状态分开，英文不连成一串',()=>{
 const html=render(webAndSkillHttp)
 const rows=labels(html)
 assert.ok(rows.length>=3,html)
 for(const row of rows)assert.match(row,/^<label class="grantOption">/,row)
 const skillRows=rows.filter(row=>row.includes('x-search')||row.includes('mx-finance-search'))
 assert.equal(skillRows.length,2)
 assert.match(skillRows[0]!,/<span>x-search \(calls https:\/\/api\.x\.ai\)<\/span><small>[^<]+<\/small><small>[^<]+<\/small><\/label>$/)
 assert.ok(!/<small> /.test(html),'small 不再靠前导空格与前文隔开')
})

test('只有上网与技能接口代发候选时，「可授予权限」栏写明候选在下方，不留空框',()=>{
 const en=render(webAndSkillHttp)
 const box=en.slice(0,en.indexOf('</fieldset>'))
 assert.ok(box.includes(translateMessage('en','subagent.grant.options')))
 assert.ok(box.includes(translateMessage('en','roleGrant.otherCandidates',{groups:translateMessage('en','roleGrant.web.title')+', '+translateMessage('en','roleGrant.skillHttp.title')})),box)
 assert.ok(!box.includes(translateMessage('en','roleGrant.noKnowledge')))
 const zh=render(webAndSkillHttp,'zh-CN')
 assert.ok(zh.includes('网页搜索与读取、技能接口代发'),zh)
 // 只剩代发时只列代发一栏
 const onlySkillHttp=render({roleVersion:3,rules:[webAndSkillHttp.rules[1]],skillHttp},'zh-CN')
 assert.ok(onlySkillHttp.includes(translateMessage('zh-CN','roleGrant.otherCandidates',{groups:'技能接口代发'})))
})

test('什么候选都没有时仍提示没有可授权的资料；本栏有自己的候选时不出提示',()=>{
 assert.ok(render({roleVersion:3,rules:[]}).includes(translateMessage('en','roleGrant.noKnowledge')))
 const own=render({roleVersion:3,rules:[{name:'mcp__docs__read',allowed:[{id:'r1',version:'abcdef0123456789'}]},...webAndSkillHttp.rules],skillHttp})
 const box=own.slice(0,own.indexOf('</fieldset>'))
 assert.ok(!box.includes(translateMessage('en','roleGrant.noKnowledge'))&&!box.includes('see the sections below'),box)
 assert.match(box,/<label class="grantOption">/)
})


test('原权限入口按需展开独立文件和目录范围，限制未填完时仍可编辑',()=>{
 const rule={name:'read',allowed:[],workspaceFiles:'default-workspace'},html=renderToStaticMarkup(createElement(RoleToolGrantOptions as never,{candidates:{roleVersion:3,rules:[rule]},names:{},selected:['read\u0000{}'],toggle:()=>{},disabled:false,locale:'zh-CN',filePaths:{read:{restricted:true,files:'',directories:''}},changePaths:()=>{},t:(key:string)=>translateMessage('zh-CN',key as never)}))
 assert.match(html,/<details>/);assert.equal((html.match(/<textarea/g)??[]).length,2);assert.doesNotMatch(html,/<textarea[^>]*disabled/);assert.match(html,/读取与写入/);assert.match(html,/符号链接/)
})

test('未配置范围的受限 HTTP 只能在应用详情配置，不能在通用授权页勾选成任意 HTTP',()=>{
 const args={application:'example.apps/logs',connectionId:'11111111-1111-4111-8111-111111111111',operation:'@http',parameterLimits:'{}',confirmation:'always',httpScope:'{"rules":[]}'},html=render({roleVersion:1,rules:[{name:'teloa_application_call',allowed:[args]}]},'zh-CN')
 assert.match(html,/受限 HTTP/);assert.match(html,/请先在应用详情配置请求范围/);assert.match(labels(html)[0]!,/disabled=""/)
})
