import {createHash} from 'node:crypto'
import type {Context} from '@deepseek-ai/cordis'
import {defineTool,type PreToolDecision} from '@deepseek-ai/dsh-tools'
import type {TeamConfigurationRestoreAuthority,TeamConfigurationRestoreService,TeamConfigurationRevisionService} from '@teloa/backend'
import {WorkError,industryUpdateCanonical,readTeamConfigurationRestoreConfirm,readTeamConfigurationRestoreRequest,taskInput,type TeamConfigurationRestoreRequest} from '@teloa/contract'
import {createResourceManagementGate,type ResourceManagementAuthorization,type ResourceManagementPorts} from './conversation-resource-management.ts'
import {readConversationInstructionText} from './conversation-instruction-identity.ts'
import {planRequestIdentity} from './plan-tools.ts'

export const teamConfigurationChatToolName='teloa_business_configuration_history'
type Ports={
 authorization:ResourceManagementPorts
 history:()=>Promise<Pick<TeamConfigurationRevisionService,'history'>>
 restore:(authority?:TeamConfigurationRestoreAuthority)=>Promise<Pick<TeamConfigurationRestoreService,'preview'|'confirm'>>
 admitText:(text:string)=>void
}
const changed=()=>new WorkError('teloa/version-conflict','本人指令、业务范围或恢复目标已变化，请重新预览。')
const hash=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
const reviewDigest=(owner:string,management:ResourceManagementAuthorization,target:TeamConfigurationRestoreRequest,previewHash:string)=>
 hash([owner,management.sessionId,management.fingerprint,management.project,management.instruction,target,previewHash])

function readInput(value:unknown,owner:string,management:ResourceManagementAuthorization){
 const row=taskInput(value,['action','before','version','selection','previewHash','reviewDigest'])
 const scope=management.scope
 if(row.action==='history'){
  const {before}=taskInput(value,['action','before'])
  if(before!==undefined&&(!Number.isSafeInteger(before)||Number(before)<1||Number(before)>2147483647))throw new WorkError('teloa/invalid-input','历史分页需要有效的修订号。')
  return {action:row.action,scope,before:before as number|undefined} as const
 }
 if(row.action!=='preview'&&row.action!=='restore')throw new WorkError('teloa/invalid-input','请选择读取历史、预览或恢复。')
 const {version,selection}=taskInput(value,row.action==='preview'?['action','version','selection']:['action','version','selection','previewHash','reviewDigest'])
 const target=readTeamConfigurationRestoreRequest({scope,version,...selection===undefined?{}:{selection}})
 if(row.action==='preview')return {action:row.action,target} as const
 if(typeof row.previewHash!=='string'||!/^[a-f0-9]{64}$/.test(row.previewHash)||
   row.reviewDigest!==reviewDigest(owner,management,target,row.previewHash))throw changed()
 const requestId=planRequestIdentity(owner,management.sessionId,teamConfigurationChatToolName,row.reviewDigest as string)
 return {action:row.action,request:readTeamConfigurationRestoreConfirm({...target,requestId,previewHash:row.previewHash})} as const
}

export function registerTeamConfigurationChat(ctx:Context,ports:Ports):()=>void{
 const owner=ports.authorization.owner,gate=createResourceManagementGate(ports.authorization,owner)
 const approved=new WeakMap<object,string>()
 ctx.tools.register(defineTool({name:teamConfigurationChatToolName,
  description:'查看当前业务的团队配置历史，并用页面相同的版本服务恢复所选修订。action=history 返回最新一页，翻页用 nextBefore。action=preview 填目标 version，可用 selection 选择差异键。仅本人要求恢复并生效时，action=restore 填同一目标及本轮返回的 previewHash、reviewDigest。本人确认后才提交。恢复仅作用于配置，接单、凭据和员工授权分别核验。',
  parameters:{action:{type:'string',enum:['history','preview','restore'],required:true},before:{type:'integer'},version:{type:'integer'},
   selection:{type:'array',items:{type:'string'}},previewHash:{type:'string'},reviewDigest:{type:'string'}},
  output:{schema:{type:'string'},render:(_args,value)=>[{type:'text',text:value}]},
  execute:async(args,exec)=>{
   const read=taskInput(args,['action','before','version','selection','previewHash','reviewDigest']).action==='history'
   const management=await gate(exec,false,!read),input=readInput(args,owner,management),scope=management.scope
   const actor={ownerId:owner,scopeIds:[scope]}
   const response=async()=>{
    if(input.action==='history')return (await ports.history()).history(actor,{scope,...input.before===undefined?{}:{before:input.before}})
    if(input.action==='preview'){
     const {comparison,previewHash,employees,blockers,packageLayout}=await (await ports.restore()).preview(actor,input.target)
     const differences=comparison.differences.map(({key,layer,action,label})=>({key,layer,action,label}))
     const attach=employees.filter(e=>e.membership==='attach').map(e=>e.roleId),detach=employees.filter(e=>e.membership==='detach').map(e=>e.roleId)
     return {scope,version:comparison.target.version,currentRevisionHash:comparison.currentRevisionHash,differences,blockers,
      pausedEmployees:employees.filter(item=>item.pause).map(({roleId})=>roleId),connectionsToPrepare:packageLayout?.instanceAdoptions?.needsPreparation.length??0,
      ...(attach.length||detach.length?{employeeMembership:{attach,detach}}:{}),
      previewHash,reviewDigest:reviewDigest(owner,management,input.target,previewHash)}
    }
    if(approved.get(exec)!==input.request.requestId)throw changed()
    const instruction=management.instruction!
    const authority:TeamConfigurationRestoreAuthority={
     authorize:async(actual,request)=>{
      if(actual.ownerId!==owner||request.scope!==scope)throw new WorkError('teloa/forbidden','只能恢复当前所选业务的配置。')
      await management.assertCurrent()
      return {assertCurrent:()=>exec.signal.throwIfAborted()}
     },
     assertCurrentInTransaction:db=>management.assertCurrent(db),
     conversation:{sessionId:management.sessionId,instructionId:instruction.messageId,instructionSeq:instruction.seq},
    }
    const receipt=await (await ports.restore(authority)).confirm(actor,input.request)
    return {scope,requestId:receipt.request.requestId,targetVersion:receipt.target.version,version:receipt.result.version,
     revisionHash:receipt.result.hash,receiptHash:receipt.receiptHash,pausedRoleIds:receipt.pausedRoleIds,
     ...(receipt.employeeMembership?{employeeMembership:receipt.employeeMembership}:{}),change:receipt.result.change}
   }
   try{
    const value=JSON.stringify(await response())
    await management.assertCurrent()
    ports.admitText(value)
    return value
   }catch(error){
    if(exec.signal.aborted)throw error
    if(error instanceof WorkError){ports.admitText(error.message);throw new WorkError(error.code,error.message)}
    throw new WorkError('teloa/host-unavailable','暂时无法核对团队配置，请按原恢复请求重试。')
   }
  },
 }))
 return ctx.on('tools/pre-execute',async(exec,next):Promise<PreToolDecision>=>{
  if(exec.name!==teamConfigurationChatToolName)return next()
  try{
   const row=taskInput(exec.arguments,['action','before','version','selection','previewHash','reviewDigest'])
   const management=await gate(exec,true,row.action!=='history'),input=readInput(row,owner,management)
   ports.admitText(JSON.stringify(row))
   if(input.action!=='restore')return next()
   if(!readConversationInstructionText(exec.agent!).trim())throw new WorkError('teloa/forbidden','恢复需要本轮本人文字指令。')
   const decision=await next()
   if(decision.kind==='deny')return decision
   approved.set(exec,input.request.requestId)
   const target=input.request.selection?`所选 ${input.request.selection.length} 项配置`:'团队配置'
   return {kind:'ask',reason:`确认将业务「${management.scope}」的${target}恢复到修订 ${input.request.version}？`+(decision.kind==='ask'&&decision.reason?' '+decision.reason:'')}
  }catch(error){return {kind:'deny',reason:error instanceof WorkError?error.message:'无法核对恢复请求。'}}
 })
}
