/** 执行器内部协议；不得直接作为浏览器或模型可自由填写的执行接口。 */
export type ProgramFile={path:string;content:Uint8Array}
export type ContainerProgram={
 /** 由授权装配层从工作空间、主体和固定运行许可计算的摘要，不接收账号或密钥明文。 */
 isolationKey:string
 files:ProgramFile[]
 entry:string
 args:string[]
 environment:Record<string,string>
 baseUrlVariable?:string
}
export type NetworkRequest={method:string;path:string;headers:Record<string,string>;body:Uint8Array}
export type ExecutionPorts={
 assertCurrent:()=>Promise<void>
 request?:(request:NetworkRequest,signal:AbortSignal)=>Promise<Response>
 message:(message:unknown)=>void
 closed:()=>void
}
export class ExecutorError extends Error{
 readonly code:string
 constructor(code='executor/unavailable'){super(code==='executor/invalid-input'?'执行程序描述不符合受控运行要求。':'隔离执行器不可用，未回退到宿主运行。');this.name='ExecutorError';this.code=code}
}
export const invalid=()=>new ExecutorError('executor/invalid-input')
export const unavailable=()=>new ExecutorError()
export const maxMessageBytes=2*1024*1024
export const maxNetworkBodyBytes=1024*1024
export function programPath(value:string):string{
 if(typeof value!=='string'||Buffer.byteLength(value)>240||!value||!/^[-A-Za-z0-9_@./]+$/.test(value)||value.split('/').some(part=>!part||part==='.'||part==='..')||value.startsWith('.teloa-'))throw invalid()
 return value
}
export function environmentName(value:string):string{
 if(typeof value!=='string'||!/^[A-Za-z_][A-Za-z0-9_]{0,127}$/.test(value)||/^(?:NODE_|NPM_|LD_|DYLD_|DOCKER_|TELOA_)/i.test(value)||/^(?:PATH|HOME|PWD|SHELL|USER|TMPDIR|TMP|TEMP)$/i.test(value))throw invalid()
 return value
}
export function networkRequest(value:unknown):NetworkRequest{
 if(!value||typeof value!=='object'||Array.isArray(value))throw invalid()
 const row=value as Record<string,unknown>
 if(Object.keys(row).some(k=>!['method','path','headers','body'].includes(k))||typeof row.method!=='string'||!['GET','HEAD','POST','PUT','PATCH','DELETE','OPTIONS'].includes(row.method)||typeof row.path!=='string'||row.path.length>8192||!row.path.startsWith('/')||row.path.startsWith('//')||/[\\\s#]/.test(row.path)||!row.headers||typeof row.headers!=='object'||Array.isArray(row.headers)||typeof row.body!=='string')throw invalid()
 const headers:Record<string,string>={}
 for(const [key,value] of Object.entries(row.headers)){
  if(Object.keys(headers).length>=64||!/^[-!#$%&'*+.^_`|~0-9a-z]+$/.test(key)||typeof value!=='string'||value.length>8192||/[\x00-\x1f\x7f]/.test(value))throw invalid()
  if(!['host','connection','proxy-connection','proxy-authorization','proxy-authenticate','transfer-encoding','content-length','upgrade','trailer','te'].includes(key))headers[key]=value
 }
 if(row.body.length>Math.ceil(maxNetworkBodyBytes/3)*4||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(row.body))throw invalid()
 const body=Buffer.from(row.body,'base64');if(body.length>maxNetworkBodyBytes)throw invalid()
 return {method:row.method,path:row.path,headers,body}
}
