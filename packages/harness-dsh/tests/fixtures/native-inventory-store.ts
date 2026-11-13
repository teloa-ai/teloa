import {mkdtemp,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {Context} from '@deepseek-ai/cordis'
import {Session,SessionId,SessionSeq,type SessionHeader} from '@deepseek-ai/dsh-session'
import '@deepseek-ai/dsh-session-title'
import {patchedNativePackage} from './native-patched-package.ts'
export async function nativeInventoryStore(t:{after:(action:()=>unknown)=>void},compression:'none'|'zstd'='none',withAgentLoop=false){
 const base=await patchedNativePackage<typeof import('@deepseek-ai/dsh-session-persistence')>(t,{packageName:'@deepseek-ai/dsh-session-persistence',compatBasename:'dsh-session-persistence-0.2.1-rc.2-open-admission'})
 const backend=await patchedNativePackage<typeof import('@deepseek-ai/dsh-session-persistence-jsonl')>(t,{packageName:'@deepseek-ai/dsh-session-persistence-jsonl',compatBasename:'dsh-session-persistence-jsonl-0.2.1-rc.2-open-admission',overrides:{'@deepseek-ai/dsh-session-persistence':base.root}})
 const root=await mkdtemp(join(tmpdir(),'teloa-native-inventory-'));t.after(()=>rm(root,{recursive:true,force:true}))
 const ctx=new Context();t.after(()=>ctx.fiber.dispose());await ctx.plugin(backend.namespace,{root,compression})
 if(withAgentLoop){
  const loop=await patchedNativePackage<typeof import('@deepseek-ai/dsh-agent-loop')>(t,{packageName:'@deepseek-ai/dsh-agent-loop',compatBasename:'dsh-agent-loop-0.2.1-rc.2-work-admission',overrides:{'@deepseek-ai/dsh-session-persistence':base.root}})
  const [{AgentRegistry},{SessionStore},{SystemPrompt},{ToolRuntime},{LlmRuntime},{SessionProjectionRegistry}]=await Promise.all([
   import('@deepseek-ai/dsh-agent'),import('@deepseek-ai/dsh-session'),import('@deepseek-ai/dsh-system-prompt'),import('@deepseek-ai/dsh-tools'),import('@deepseek-ai/dsh-llm'),import('@deepseek-ai/dsh-session-projection'),
  ])
  for(const plugin of [LlmRuntime,SystemPrompt,ToolRuntime,SessionStore,SessionProjectionRegistry,AgentRegistry])await ctx.plugin(plugin)
  await ctx.plugin(loop.namespace.AgentLoop,{agents:[]})
 }
 return {root,ctx,store:ctx.sessionPersistence,async seed(id:string,meta:Partial<SessionHeader>={}){
  const session=Session.create(SessionId(id),[],{...Session.create(SessionId(id)).header,...meta}),writer=await ctx.sessionPersistence.create(session.header)
  try{await writer.append([{type:'session/title',seq:SessionSeq(0),time:1,data:{title:'不可泄漏的原生正文',messageSeqs:[],source:{kind:'user'}}}]);await writer.flush()}finally{await writer.close()}
  return session
 }}
}
