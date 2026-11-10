import test from 'node:test'
import assert from 'node:assert/strict'
import {Context} from '@deepseek-ai/cordis'
import {ToolRuntime,defineTool} from '@deepseek-ai/dsh-tools'
import {SystemPrompt} from '@deepseek-ai/dsh-system-prompt'
import {LlmRuntime,ToolCallId,createUserMessage} from '@deepseek-ai/dsh-llm'
import {SessionStore,SessionId} from '@deepseek-ai/dsh-session'
import {AgentRegistry} from '@deepseek-ai/dsh-agent'
import {AgentLoop} from '@deepseek-ai/dsh-agent-loop'
import {SessionProjectionRegistry} from '@deepseek-ai/dsh-session-projection'
import {skillApplicationHint,registerSkillApplicationHint} from '../src/skill-application-hint.ts'
import {registerSkillContextDedup} from '../src/skill-context.ts'
import {registerCredentialGuards} from '../src/credential-guards.ts'

test('技能提示只说明新应用契约、独立权限和受管脚本，不要求 Skill 密钥',()=>{
 const hint=skillApplicationHint('log-search')
 for(const text of ['teloa_skill_http','application','operation','parameters','命名操作','@http','加载技能不产生应用权限','受管执行器'])assert.ok(hint.includes(text),text)
 assert.doesNotMatch(hint,/旧|export|envVarName|httpGuide/)
})

async function setup(){
 const ctx=new Context();await ctx.plugin(LlmRuntime);await ctx.plugin(SystemPrompt);await ctx.plugin(ToolRuntime);await ctx.plugin(SessionStore);await ctx.plugin(SessionProjectionRegistry);await ctx.plugin(AgentRegistry);await ctx.plugin(AgentLoop,{agents:[]})
 const {agent}=await ctx.agents.create({sessionId:SessionId('hint-owner'),agentOptions:{provider:'test',model:'test'}})
 // 假 skill 工具：参数名与结构化回值形状照官方 skill 工具（dsh-tool-skill/lib/index.js:62-80：name 参数、{name,content} 值）；missing 技能按原生一样报错。
 const schema={type:'object',additionalProperties:false,properties:{name:{type:'string',required:true},content:{type:'string',required:true}}} as const
 const render=(_args:unknown,value:{content:string})=>[{type:'text' as const,text:value.content}]
 let leak=''
 ctx.tools.register(defineTool({name:'skill',description:'fake',parameters:{name:{type:'string',required:true}},output:{schema,render},execute:async(args:{name:string})=>{if(args.name==='missing')throw Error('未找到技能');return {name:args.name,content:'技能正文 '+args.name+(leak?' '+leak:'')}}}))
 ctx.tools.register(defineTool({name:'other',description:'fake',parameters:{name:{type:'string',required:true}},output:{schema,render},execute:async(args:{name:string})=>({name:args.name,content:'其他 '+args.name})}))
 const call=(name:string,args:Record<string,unknown>)=>ctx.tools.execute({agent,name,arguments:args,callId:ToolCallId('c-'+Math.random()),signal:AbortSignal.timeout(5000)})
 return {ctx,agent,call,setLeak:(value:string)=>{leak=value}}
}
const texts=(result:{content:{type:string}[]})=>result.content.filter(item=>item.type==='text').map(item=>(item as {type:string;text:string}).text)

test('只有当前可见且启用的受管技能加载成功后追加应用提示',async t=>{
 const e=await setup();t.after(()=>e.ctx.fiber.dispose())
 const asked:string[]=[],warned:string[]=[]
 registerSkillApplicationHint(e.ctx,{visible:async(_exec,name)=>{asked.push(name);return name==='x-search'},warn:skill=>warned.push(skill)})
 const hinted=await e.call('skill',{name:'x-search'})
 assert.equal(hinted.isError,false);assert.deepEqual(texts(hinted),['技能正文 x-search',skillApplicationHint('x-search')])
 for(const name of ['unmanaged','disabled'])assert.deepEqual(texts(await e.call('skill',{name})),['技能正文 '+name])
 const failed=await e.call('skill',{name:'missing'});assert.equal(failed.isError,true);assert.ok(!asked.includes('missing'))
 assert.deepEqual(texts(await e.call('other',{name:'x-search'})),['其他 x-search']);assert.deepEqual(warned,[])
})

test('可见性核对失败不破坏原生加载结果，也不添加未经核验的提示',async t=>{
 const e=await setup();t.after(()=>e.ctx.fiber.dispose());const warned:string[]=[]
 registerSkillApplicationHint(e.ctx,{visible:async()=>{throw Error('not ready')},warn:skill=>warned.push(skill)})
 assert.deepEqual(texts(await e.call('skill',{name:'x-search'})),['技能正文 x-search']);assert.deepEqual(warned,['x-search'])
})

test('与真实的去重策略、全局脱敏并存（同 index.ts 注册顺序）：去重替换正文后提示仍追加在其后，去重不被提示挡掉；脱敏仍作用于正文',async t=>{
 const e=await setup();t.after(()=>e.ctx.fiber.dispose())
 const known='xai'+'-'+'k'.repeat(24)
 registerCredentialGuards(e.ctx,{roots:()=>[],known:()=>[known]})
 registerSkillContextDedup(e.ctx)
 registerSkillApplicationHint(e.ctx,{visible:async()=>true,warn:()=>{throw Error('不应告警')}})
 // 当前上下文已有同名技能的原生 skill-invocation 指令且正文一致 → 去重生效
 e.agent.session.append('user/message',createUserMessage({source:{kind:'skill-invocation',name:'x-search',form:'instructions'},content:[{type:'text',text:'技能正文 x-search'}]}),{surfaceOp:'append'})
 const lines=texts(await e.call('skill',{name:'x-search'}))
 assert.equal(lines.length,2);assert.match(lines[0]!,/已在当前上下文提供/);assert.match(lines[1]!,/^【Teloa】技能 x-search/)
 // 正文含已存值（与上下文不一致 → 不去重）：全局脱敏替换正文，提示仍追加
 e.setLeak(known)
 const other=texts(await e.call('skill',{name:'x-search'}))
 assert.equal(other.length,2);assert.doesNotMatch(other.join('\n'),new RegExp(known.slice(4,12)));assert.match(other[0]!,/^技能正文 x-search \[已隐藏\]$/);assert.match(other[1]!,/^【Teloa】技能 x-search/)
})
