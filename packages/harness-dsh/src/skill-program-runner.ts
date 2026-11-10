import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {WorkError,applicationFields,applicationId,applicationText,applicationVersion,readApplicationSubject,readApplicationCall,skillProgramJson,skillProgramInputBytes,skillProgramResultBytes,type ApplicationSubject,type ApplicationSkillHttpSource} from '@teloa/contract'
import {openExecutorProgram,type ExecutorClientOptions} from '@teloa/executor/client'
import {ExecutorError,type RunningProgram} from '@teloa/executor'
import type {PreparedSkillProgram} from './skill-program-source.ts'
import {skillProgramBootstrap} from './skill-program-bootstrap.ts'

/** 只能由宿主权限服务生成：同时核对安装运行许可、本人／员工使用许可及当前工作归属。 */
export type SkillProgramAuthorization={ownerId:string;subject:ApplicationSubject;runId:string;invocationId:string;programDigest:string;permissionVersion:number;availabilityVersion:number;state:'granted'}
export type SkillProgramApplicationRequest={callId:string;call:ReturnType<typeof readApplicationCall>;source:ApplicationSkillHttpSource;signal:AbortSignal;assertCurrent:()=>Promise<void>}
export type SkillProgramPorts={
 executor:ExecutorClientOptions
 authorize:()=>Promise<SkillProgramAuthorization>
 /** 必须走应用授权、单次确认、响应脱敏与审计，并在实际发送前调用 assertCurrent；不得直接代发 URL。 */
 application:(request:SkillProgramApplicationRequest)=>Promise<string>
}
const denied=()=>new WorkError('teloa/forbidden','技能脚本的运行许可、安装来源或执行身份已变化。')
const failed=()=>new WorkError('teloa/dependency-unavailable','技能脚本未取得可确认结果；请核对已发出的应用操作，不要自动重跑。',{reason:'skill-program-incomplete'})
function authorization(input:SkillProgramAuthorization,program:PreparedSkillProgram):SkillProgramAuthorization{
 const row=applicationFields(input,['ownerId','subject','runId','invocationId','programDigest','permissionVersion','availabilityVersion','state'])
 if(row.ownerId!==program.ownerId||row.programDigest!==program.digest||row.state!=='granted')throw denied()
 return {ownerId:applicationText(row.ownerId,128),subject:readApplicationSubject(row.subject),runId:applicationId(row.runId),invocationId:applicationText(row.invocationId,160),programDigest:program.digest,permissionVersion:applicationVersion(row.permissionVersion),availabilityVersion:applicationVersion(row.availabilityVersion),state:'granted'}
}
/** 一次调用一个工作容器，固定文件可以缓存；程序不接收密钥、连接地址、宿主路径或任意环境变量。 */
export async function runSkillProgram(prepared:PreparedSkillProgram,input:Record<string,unknown>,ports:SkillProgramPorts,signal:AbortSignal):Promise<string>{
 if(!input||typeof input!=='object'||Array.isArray(input))throw new WorkError('teloa/invalid-input','技能脚本输入必须是 JSON 对象。')
 // 复制后续会用到的固定对象，防止调用方在等待授权时改写附件或声明。
 const program=structuredClone(prepared),parameters=JSON.parse(skillProgramJson(input,skillProgramInputBytes)),control=new AbortController()
 const cancel=AbortSignal.any([signal,control.signal,AbortSignal.timeout(5*60*1000)])
 let resolve=(_value:string)=>{},reject=(_error:unknown)=>{},settled=false,started=false,active=false,sequence=0,running:RunningProgram|undefined
 const result=new Promise<string>((yes,no)=>{resolve=yes;reject=no});void result.catch(()=>{})
 const stop=(error:unknown=failed())=>{if(settled)return;settled=true;reject(error);control.abort()}
 const abort=()=>stop(failed());cancel.addEventListener('abort',abort,{once:true})
 const bounded=async<T>(read:()=>Promise<T>):Promise<T>=>{
  cancel.throwIfAborted();let aborted=()=>{}
  const promise=Promise.resolve().then(()=>{cancel.throwIfAborted();return read()})
  try{return await Promise.race([promise,new Promise<never>((_,no)=>{aborted=()=>no(failed());cancel.addEventListener('abort',aborted,{once:true});if(cancel.aborted)aborted()})])}finally{cancel.removeEventListener('abort',aborted)}
 }
 try{
  cancel.throwIfAborted()
  const fixed=authorization(await bounded(()=>ports.authorize()),program)
  const current=async()=>{cancel.throwIfAborted();const value=authorization(await bounded(()=>ports.authorize()),program);if(!isDeepStrictEqual(value,fixed))throw denied();cancel.throwIfAborted()}
  const message=(input:unknown)=>{
   try{
    if(settled||!started||active)throw failed()
    const row=applicationFields(input,['kind','id','call','value'])
    if(row.kind==='result'){
     applicationFields(row,['kind','value']);const value=skillProgramJson(row.value,skillProgramResultBytes)
     active=true;void current().then(()=>{if(!settled){settled=true;resolve(value)}}).catch(stop);return
    }
    if(row.kind!=='application')throw failed()
    applicationFields(row,['kind','id','call']);if(row.id!==sequence+1||sequence>=32)throw failed()
    const call=readApplicationCall(row.call)
    if(!program.script.applications.some(item=>item.application===call.application&&item.operation===call.operation))throw denied()
    sequence++;active=true
    const request:SkillProgramApplicationRequest={callId:fixed.invocationId+'/skill/'+sequence,call,source:structuredClone(program.source),signal:cancel,assertCurrent:current}
    void (async()=>{
     await current();const value=await bounded(()=>ports.application(request));await current()
     if(typeof value!=='string'||Buffer.byteLength(value)>skillProgramResultBytes)throw failed()
     // 在发送前开放接收下一条消息；send 自身仍由执行器重新检查当前许可。
     active=false;await running!.send({kind:'application-result',id:sequence,value})
    })().catch(stop)
   }catch(error){stop(error instanceof WorkError&&error.code==='teloa/forbidden'?error:failed())}
  }
  const isolationKey=createHash('sha256').update(JSON.stringify({fixed,source:program.source,script:program.script.id})).digest('hex')
  running=await openExecutorProgram(ports.executor,{isolationKey,entry:'skill-runner.cjs',args:[program.script.entry],files:[{path:'skill-runner.cjs',content:Buffer.from(skillProgramBootstrap)},...program.files],environment:{}},{assertCurrent:current,message,closed:()=>stop()},cancel)
  await current();started=true;await running.send({kind:'start',input:parameters})
  const value=await result;await current();await running.close();await current();return value
 }catch(error){if(error instanceof ExecutorError&&error.code==='executor/cleanup-unverified')throw error;if(error instanceof WorkError&&(error.code==='teloa/forbidden'||error.code==='teloa/version-conflict'))throw denied();throw failed()}
 finally{
  settled=true;cancel.removeEventListener('abort',abort);control.abort()
  // 清理失败不能被成功结果覆盖；调用者必须看到未确认清理的失败。
  await running?.close()
 }
}
