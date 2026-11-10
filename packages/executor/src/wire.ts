import {isAbsolute} from 'node:path'
import {invalid,maxNetworkBodyBytes,type ContainerProgram} from './protocol.ts'

export const executorRoute='/v1/executions'
export const maxProgramFrame=180*1024*1024
export function controlPath(value:string):string{if(typeof value!=='string'||!isAbsolute(value)||/[\x00-\x20:?%#]/.test(value)||Buffer.byteLength(value)>100)throw invalid();return value}
export function controlToken(value:string):string{if(typeof value!=='string'||!/^[a-f0-9]{64}$/.test(value))throw invalid();return value}
export function record(value:unknown,keys:string[]):Record<string,unknown>{if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>!keys.includes(key)))throw invalid();return value as Record<string,unknown>}
export function bytes(value:unknown,max:number):Buffer{if(typeof value!=='string'||value.length>Math.ceil(max/3)*4)throw invalid();const data=Buffer.from(value,'base64');if(data.length>max||data.toString('base64')!==value)throw invalid();return data}
export function programFromWire(value:unknown):ContainerProgram{
 const row=record(value,['format','isolationKey','files','entry','args','environment','baseUrlVariable'])
 if(row.format!=='teloa.execution/v1'||typeof row.isolationKey!=='string'||typeof row.entry!=='string'||!Array.isArray(row.args)||row.args.some(item=>typeof item!=='string')||!row.environment||typeof row.environment!=='object'||Array.isArray(row.environment)||Object.values(row.environment).some(item=>typeof item!=='string')||row.baseUrlVariable!==undefined&&typeof row.baseUrlVariable!=='string'||!Array.isArray(row.files)||row.files.length>20000)throw invalid()
 let total=0;const files=row.files.map(value=>{const item=record(value,['path','content']);if(typeof item.path!=='string')throw invalid();const content=bytes(item.content,128*1024*1024);if((total+=content.length)>128*1024*1024)throw invalid();return {path:item.path,content}})
 return {isolationKey:row.isolationKey,entry:row.entry,args:row.args as string[],environment:row.environment as Record<string,string>,files,...(row.baseUrlVariable===undefined?{}:{baseUrlVariable:row.baseUrlVariable as string})}
}
export const programToWire=(value:ContainerProgram)=>({format:'teloa.execution/v1',...value,files:value.files.map(file=>({path:file.path,content:Buffer.from(file.content).toString('base64')}))})
export async function responseToWire(response:Response,signal:AbortSignal){
 const chunks:Uint8Array[]=[];let size=0;const reader=response.body?.getReader(),cancel=()=>{void reader?.cancel().catch(()=>{})}
 signal.addEventListener('abort',cancel,{once:true})
 try{if(reader)while(true){signal.throwIfAborted();const next=await reader.read();if(next.done)break;if((size+=next.value.length)>maxNetworkBodyBytes)throw invalid();chunks.push(next.value)}signal.throwIfAborted();return {status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.concat(chunks).toString('base64')}}
 finally{signal.removeEventListener('abort',cancel);await reader?.cancel().catch(()=>{});reader?.releaseLock()}
}
export function responseFromWire(value:unknown):Response{
 const row=record(value,['status','headers','body']);if(!Number.isInteger(row.status)||(row.status as number)<200||(row.status as number)>599)throw invalid()
 const headers=record(row.headers,Object.keys(row.headers??{}));if(Object.keys(headers).length>64)throw invalid();let size=0
 for(const [key,value] of Object.entries(headers)){if(typeof value!=='string'||(size+=key.length+value.length)>32768)throw invalid()}
 const body=bytes(row.body,maxNetworkBodyBytes);return new Response(body.length?new Uint8Array(body):null,{status:row.status as number,headers:headers as Record<string,string>})
}
