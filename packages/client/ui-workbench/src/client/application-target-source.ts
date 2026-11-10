import type {InputTriggerSource} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import {WorkError,applicationFields,applicationKey,encodeApplicationTargetReference,readApplicationTargetCandidates,readApplicationTargetContext,readApplicationTargetReferenceRequest,singleEmployeeMention,type ApplicationTargetCandidates} from '@teloa/contract'

type Ports={call:(endpoint:string,input:unknown,signal:AbortSignal)=>Promise<unknown>;currentSession:()=>string|null|undefined;generation:()=>unknown;draft:(sessionId:string)=>string;now?:()=>number}
const source='teloa-application-targets'
/** 使用原生引用节点保存每次选择；草稿与队列各自持有请求，不保存会话级“下一次目标”。 */
export function applicationTargetSource(ports:Ports):InputTriggerSource{
 let cached:{context:string;generation:unknown;expires:number;promise:Promise<ApplicationTargetCandidates>}|undefined
 const context=(sessionId:string)=>{const employee=singleEmployeeMention(ports.draft(sessionId));return readApplicationTargetContext({sessionId,...(employee?{employee}:{})})}
 const current=(sessionId:string,generation:unknown,signal:AbortSignal)=>{
  signal.throwIfAborted()
  if(ports.currentSession()!==sessionId||ports.generation()!==generation)throw new WorkError('teloa/version-conflict','会话或连接已变化，请回到原消息重新选择应用目标。')
 }
 return {
  trigger:'@',name:source,order:12,showGroupTitle:false,
  async candidates(session,{query,signal,quoted,drilled}){
   if(quoted||drilled||ports.currentSession()!==session.sessionId)return []
   const sessionId=session.sessionId,generation=ports.generation(),now=(ports.now??Date.now)(),selected=context(sessionId),key=JSON.stringify(selected)
   if(!cached||cached.context!==key||cached.generation!==generation||cached.expires<=now){
    const promise=ports.call('applications/conversation-targets/list',selected,AbortSignal.timeout(15000)).then(value=>{
     const result=readApplicationTargetCandidates(value)
     if(JSON.stringify({sessionId:result.sessionId,...(result.employee?{employee:result.employee}:{})})!==key)throw new WorkError('teloa/invalid-host-response','应用目标所属会话或员工不一致。')
     if(cached?.promise===promise)cached.expires=(ports.now??Date.now)()+5000
     return result
    }).catch(error=>{
     if(cached?.promise===promise)cached=undefined
     if(error?.code==='teloa/forbidden')return {...selected,candidates:[]}
     throw error
    })
    cached={context:key,generation,expires:Infinity,promise}
   }
   const result=await cached.promise;current(sessionId,generation,signal)
   if(JSON.stringify(context(sessionId))!==key)throw new WorkError('teloa/version-conflict','接手员工已变化，请重新选择应用目标。')
   const search=query.toLocaleLowerCase()
   return result.candidates.filter(c=>[c.name,c.environment,c.definition.title,applicationKey(c.definition)].some(text=>text.toLocaleLowerCase().includes(search))).map(c=>({
    name:c.definition.title+' · '+c.name+'（'+c.environment+'）',section:'应用目标',description:(selected.employee?'所选员工':'本条消息')+' · '+c.environment,icon:'file',
    value:JSON.stringify({...selected,target:{application:applicationKey(c.definition),connectionId:c.id}}),
   }))
  },
  onPick({candidate,session}){
   if(!candidate.value)return undefined
   const row=applicationFields(JSON.parse(candidate.value),['sessionId','employee','target'])
   if(row.sessionId!==session.sessionId||ports.currentSession()!==session.sessionId)throw new WorkError('teloa/version-conflict','请在原消息中重新选择应用目标。')
   const selected=readApplicationTargetContext({sessionId:row.sessionId,...(row.employee===undefined?{}:{employee:row.employee})}),key=JSON.stringify(selected)
   if(key!==JSON.stringify(context(session.sessionId))||cached?.context!==key||cached.generation!==ports.generation())throw new WorkError('teloa/version-conflict','接手员工或连接已变化，请重新选择应用目标。')
   const request=readApplicationTargetReferenceRequest({requestId:crypto.randomUUID(),...row})
   return {insert:{source,ref:JSON.stringify(request),label:candidate.name,appearance:'file',clipboardText:encodeApplicationTargetReference(request.requestId)}}
  },
  codec:{
   clipboardText:ref=>encodeApplicationTargetReference(readApplicationTargetReferenceRequest(JSON.parse(ref)).requestId),
   async serialize(ref,signal){
    // 原生发送会先清空可见草稿；此处只用引用内的固定选择，真实消息由宿主准入核验。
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
