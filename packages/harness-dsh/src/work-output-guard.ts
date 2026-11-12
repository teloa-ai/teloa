import type {Context} from '@deepseek-ai/cordis'
import type {Agent} from '@deepseek-ai/dsh-agent'
import {assertUnrestrictedWorkOutput,type ArtifactAvailabilityService} from '@teloa/backend'
import {WorkError} from '@teloa/contract'
import {resolveSessionLineage} from './subagent-lineage.ts'

const fileOrCommand=/^(?:write|edit|write_file|write_text_file|write_multiple_files|edit_file|apply_patch|bash|pwsh|shell|python|node|exec|execute_code|run_code|run_script|ptc|job_start|job_submit)$/
const denied=()=>new WorkError('teloa/forbidden','无法核对当前工作的来源限制，请重新打开原会话。')

export function createWorkOutputGuard(ctx:Context,pool:ArtifactAvailabilityService['pool'],owner:string){
 return async(agent:Agent,signal:AbortSignal):Promise<void>=>{
  const current=()=>{signal.throwIfAborted();if(ctx.agents.get(agent.id)!==agent)throw denied()}
  current()
  let ancestors:readonly string[]
  try{({ancestors}=resolveSessionLineage(ctx,agent.session))}catch{throw denied()}
  const db=await pool.connect()
  try{
   await db.query('begin isolation level repeatable read read only')
   await assertUnrestrictedWorkOutput(db,owner,agent.id,ancestors)
   current()
   await db.query('commit')
  }catch(error){await db.query('rollback');throw error}finally{db.release()}
 }
}

/** 在实际执行前核对，审批期间新增的来源也须保留限制。 */
export function registerWorkOutputGuard(ctx:Context,assertAllowed:ReturnType<typeof createWorkOutputGuard>,mcpWriteLabel:(tool:string)=>string|undefined){
 const stop=ctx.on('tools/execute',async(exec,next)=>{
  if(exec.agent&&(fileOrCommand.test(exec.name)||mcpWriteLabel(exec.name)))await assertAllowed(exec.agent,exec.signal)
  return next()
 },{global:true,prepend:true})
 return()=>{stop()}
}
