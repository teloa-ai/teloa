import type {InputTriggerSource} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import {WorkError,applicationFields,applicationKey,encodeApplicationTargetReference,readApplicationTargetCandidates,readApplicationTargetReferenceRequest,type ApplicationTargetCandidates} from '@teloa/contract'

type Ports={call:(endpoint:string,input:unknown,signal:AbortSignal)=>Promise<unknown>;currentSession:()=>string|null|undefined;generation:()=>unknown;now?:()=>number}
const source='teloa-application-targets'
/** 使用原生引用节点保存每次选择；草稿与队列各自持有请求，不保存会话级“下一次目标”。 */
export function applicationTargetSource(ports:Ports):InputTriggerSource{
 let cached:{sessionId:string;generation:unknown;expires:number;promise:Promise<ApplicationTargetCandidates>}|undefined
 const current=(sessionId:string,generation:unknown,signal:AbortSignal)=>{
  signal.throwIfAborted()
  if(ports.currentSession()!==sessionId||ports.generation()!==generation)throw new WorkError('teloa/version-conflict','会话或连接已变化，请回到原消息重新选择应用目标。')
 }
 return {
  trigger:'@',name:source,order:12,showGroupTitle:false,
  async candidates(session,{query,signal,quoted,drilled}){
   if(quoted||drilled||ports.currentSession()!==session.sessionId)return []
   const sessionId=session.sessionId,generation=ports.generation(),now=(ports.now??Date.now)()
   if(!cached||cached.sessionId!==sessionId||cached.generation!==generation||cached.expires<=now){
    const promise=ports.call('applications/conversation-targets/list',{sessionId},AbortSignal.timeout(15000)).then(value=>{
     const result=readApplicationTargetCandidates(value)
     if(result.sessionId!==sessionId)throw new WorkError('teloa/invalid-host-response','应用目标所属会话不一致。')
     if(cached?.promise===promise)cached.expires=(ports.now??Date.now)()+5000
     return result
    }).catch(error=>{
     if(cached?.promise===promise)cached=undefined
     if(error?.code==='teloa/forbidden')return {sessionId,candidates:[]}
     throw error
    })
    cached={sessionId,generation,expires:Infinity,promise}
   }
   const result=await cached.promise;current(sessionId,generation,signal)
   const search=query.toLocaleLowerCase()
   return result.candidates.filter(c=>[c.name,c.environment,c.definition.title,applicationKey(c.definition)].some(text=>text.toLocaleLowerCase().includes(search))).map(c=>({
    name:c.definition.title+' · '+c.name+'（'+c.environment+'）',section:'应用目标',description:'本条消息 · '+c.environment,icon:'file',
    value:JSON.stringify({sessionId,target:{application:applicationKey(c.definition),connectionId:c.id}}),
   }))
  },
  onPick({candidate,session}){
   if(!candidate.value)return undefined
   const row=applicationFields(JSON.parse(candidate.value),['sessionId','target'])
   if(row.sessionId!==session.sessionId||ports.currentSession()!==session.sessionId)throw new WorkError('teloa/version-conflict','请在原消息中重新选择应用目标。')
   const request=readApplicationTargetReferenceRequest({requestId:crypto.randomUUID(),...row})
   return {insert:{source,ref:JSON.stringify(request),label:candidate.name,appearance:'file',clipboardText:encodeApplicationTargetReference(request.requestId)}}
  },
  codec:{
   clipboardText:ref=>encodeApplicationTargetReference(readApplicationTargetReferenceRequest(JSON.parse(ref)).requestId),
   async serialize(ref,signal){
    const request=readApplicationTargetReferenceRequest(JSON.parse(ref)),generation=ports.generation()
    current(request.sessionId,generation,signal)
    const receipt=readApplicationTargetReferenceRequest(await ports.call('applications/conversation-targets/select',request,signal))
    current(request.sessionId,generation,signal)
    if(JSON.stringify(receipt)!==JSON.stringify(request))throw new WorkError('teloa/invalid-host-response','应用目标回执不一致，请核对原选择。')
    return encodeApplicationTargetReference(request.requestId)
   },
  },
 }
}
