import {createHash} from 'node:crypto'
import {WorkError,applicationFields,assertApplicationParameters,readApplicationParameterLimits,type ApplicationOperationGrant} from '@teloa/contract'
import type {ApplicationExecutionIdentity,ApplicationMaterial} from '@teloa/backend'
import {openExecutorProgram} from '@teloa/executor/client'
import type {ApplicationHttpTransport} from './application-http.ts'
import {decodeBody,redactThenCut} from './application-response.ts'
import {forwardApplicationProgramRequest} from './application-program-network.ts'
import type {ApplicationProgramProvider} from './application-program-provider.ts'

const maxOutputBytes=256*1024
const entry='teloa-cli-runner.cjs'
const runner=`
const {spawn}=require('node:child_process');
const input=require('node:readline').createInterface({input:process.stdin});
const limit=${maxOutputBytes};
const fail=()=>process.exit(1);
input.once('line',line=>{
  let args;try{args=JSON.parse(line)}catch{return fail()}
  if(!Array.isArray(args)||args.length>100||args.some(arg=>typeof arg!=='string'||arg.length>33000||arg.includes(String.fromCharCode(0)))||Buffer.byteLength(line)>128*1024)return fail();
  const child=spawn(process.execPath,[process.argv[2],...args],{cwd:'/work',env:process.env,stdio:['ignore','pipe','ignore']});
  const stdout=[];let size=0,exceeded=false;
  child.stdout.on('data',chunk=>{
    if((size+=chunk.length)>limit){exceeded=true;child.kill('SIGKILL');return}
    stdout.push(chunk);
  });
  child.once('error',fail);
  child.once('close',(code)=>{
    if(exceeded||code===null)return fail();
    process.stdout.write(JSON.stringify({code,stdout:Buffer.concat(stdout).toString('base64')})+'\\n');
  });
});
`

type Call={operation:string;parameters:Record<string,unknown>}
type CallPorts={
 program:ApplicationProgramProvider
 transport:ApplicationHttpTransport
 material:ApplicationMaterial
 proxy?:{authorization:string;materialId:string}|undefined
 secrets:readonly string[]
 identityKey:string
 recheck:()=>Promise<void>
 beforeStart:()=>Promise<void>
}
const unavailable=()=>new WorkError('teloa/dependency-unavailable','命令行应用没有取得可确认结果。')

/** One invocation gets a fresh work directory. The runner passes arguments directly to Node. */
export async function runApplicationCli(identity:ApplicationExecutionIdentity,grant:ApplicationOperationGrant,call:Call,callId:string,ports:CallPorts,requestSignal:AbortSignal):Promise<string>{
 const {connection}=identity,caps=connection.definition.capabilities
 if(caps.kind!=='cli')throw unavailable()
 const operation=caps.operations.find(operation=>operation.id===call.operation)
 if(!operation)throw unavailable()
 const {parameters}=call
 assertApplicationParameters(operation,parameters,readApplicationParameterLimits(JSON.parse(grant.parameterLimits)))
 const args=[...caps.program.args,...operation.args,...operation.parameters.flatMap(parameter=>
  Object.hasOwn(parameters,parameter.name)?[`${parameter.flag}=${parameters[parameter.name]}`]:[])]
 if(Buffer.byteLength(JSON.stringify(args))>128*1024)throw new WorkError('teloa/invalid-input','命令行参数超过长度上限。')
 const source=await ports.program(identity,requestSignal)
 const signal=AbortSignal.any([requestSignal,AbortSignal.timeout(30000)])
 const environment=Object.fromEntries(caps.program.credentials.map(mapping=>[mapping.variable,ports.material[mapping.field]!]))
 const isolationKey=createHash('sha256').update(JSON.stringify({callId,binding:identity.binding.id,program:source.prepared.digest})).digest('hex')
 const executable={isolationKey,entry,args:['/bundle/'+source.prepared.entry],files:[{path:entry,content:Buffer.from(runner)},...source.prepared.files],environment,
  ...(caps.program.baseUrlVariable?{baseUrlVariable:caps.program.baseUrlVariable}:{})}
 let resolve!:(result:{code:number;stdout:Buffer})=>void,reject!:(error:unknown)=>void,started=false
 const result=new Promise<{code:number;stdout:Buffer}>((yes,no)=>{resolve=yes;reject=no})
 void result.catch(()=>{})
 const abort=()=>reject(unavailable())
 signal.addEventListener('abort',abort,{once:true})
 const current=async()=>{signal.throwIfAborted();await ports.recheck();signal.throwIfAborted()}
 let running:Awaited<ReturnType<typeof openExecutorProgram>>|undefined
 try{
  await current()
  running=await openExecutorProgram(source.executor,executable,{assertCurrent:current,closed:abort,message:value=>{
   try{
    const row=applicationFields(value,['code','stdout'])
    if(!started||typeof row.code!=='number'||!Number.isInteger(row.code)||row.code<0||row.code>255||typeof row.stdout!=='string'||row.stdout.length>Math.ceil(maxOutputBytes/3)*4)throw unavailable()
    const stdout=Buffer.from(row.stdout,'base64');if(stdout.length>maxOutputBytes||stdout.toString('base64')!==row.stdout)throw unavailable()
    resolve({code:row.code,stdout})
   }catch{abort()}
  },...(caps.program.baseUrlVariable?{request:(request,requestSignal)=>{
   const recheck=async()=>{if(!started||requestSignal.aborted)throw unavailable();await current();requestSignal.throwIfAborted()}
   return forwardApplicationProgramRequest({connection,material:ports.material,proxy:ports.proxy,transport:ports.transport,identityKey:ports.identityKey,request,
    signal:AbortSignal.any([signal,requestSignal]),recheck})
  }}:{})},signal)
  await ports.beforeStart();signal.throwIfAborted()
  started=true;await running.send(args)
  const {code,stdout}=await result;started=false
  await running.close();await current()
  const decoded=decodeBody(stdout,false,'text/plain; charset=utf-8')
  return JSON.stringify({exitCode:code,output:decoded?redactThenCut(decoded.text,decoded.cut,ports.secrets):null})
 }finally{started=false;signal.removeEventListener('abort',abort);await running?.close()}
}
