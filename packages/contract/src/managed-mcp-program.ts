import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'

/** 展示本机程序及固定内容身份；不含密钥，也不表示员工获得工具权限或执行隔离。 */
export type ManagedMcpProgram={digest:string;package:string;version:string;bin:string;args:string[];environmentVariables:string[];permission:'required'|'granted'}
export function readManagedMcpProgram(value:unknown):ManagedMcpProgram{
 const fail=()=>new WorkError('teloa/invalid-input','本地 MCP 程序运行许可格式不正确。')
 if(!isRecord(value)||Object.keys(value).some(key=>!['digest','package','version','bin','args','environmentVariables','permission'].includes(key)))throw fail()
 if(typeof value.digest!=='string'||!/^[a-f0-9]{64}$/.test(value.digest)||(value.permission!=='required'&&value.permission!=='granted'))throw fail()
 const text=(raw:unknown,max:number)=>{if(typeof raw!=='string'||!raw||raw.length>max||/[\x00-\x1f\x7f]/.test(raw))throw fail();return raw}
 if(!Array.isArray(value.args)||value.args.length>64||!Array.isArray(value.environmentVariables)||value.environmentVariables.length>64)throw fail()
 const environmentVariables=value.environmentVariables.map(raw=>text(raw,128));if(environmentVariables.some(name=>!/^[_A-Za-z][_A-Za-z0-9]*$/.test(name))||new Set(environmentVariables).size!==environmentVariables.length)throw fail()
 return {digest:value.digest,package:text(value.package,214),version:text(value.version,128),bin:text(value.bin,512),args:value.args.map(raw=>{if(raw==='')return '';return text(raw,4096)}),environmentVariables,permission:value.permission as ManagedMcpProgram['permission']}
}
