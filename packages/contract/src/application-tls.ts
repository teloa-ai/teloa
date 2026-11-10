import {isRecord} from './resources.ts'
import {WorkError} from './work-error.ts'

/** 连接级附加信任证书；不接受私钥、跳过校验或替换服务主机名。 */
export type ApplicationTls={caBundle:string}
const bad=()=>new WorkError('teloa/invalid-input','请提供有效的 PEM 信任证书，不能包含私钥或关闭证书校验。')
function certificates(value:unknown):string[]{
 if(typeof value!=='string'||!value.trim()||value.length>65536)throw bad()
 const pem=value.replace(/\r\n/g,'\n').trim(),pattern=/-----BEGIN CERTIFICATE-----\n([A-Za-z0-9+/=\n]+)\n-----END CERTIFICATE-----/g,result:string[]=[]
 let end=0
 for(const match of pem.matchAll(pattern)){
  if(pem.slice(end,match.index).trim())throw bad()
  const base64=match[1]!.replace(/\n/g,'')
  if(!base64||!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)||result.length>=16)throw bad()
  result.push('-----BEGIN CERTIFICATE-----\n'+base64.match(/.{1,64}/g)!.join('\n')+'\n-----END CERTIFICATE-----')
  end=match.index+match[0].length
 }
 if(!result.length||pem.slice(end).trim())throw bad()
 return [...new Set(result)]
}
/** 浏览器先检查文本外形，服务端另以 X.509 解析验证实际证书。 */
export function readApplicationTls(value:unknown):ApplicationTls{
 if(!isRecord(value)||Object.keys(value).some(key=>key!=='caBundle'))throw bad()
 return {caBundle:certificates(value.caBundle).join('\n')}
}
export const applicationTlsCertificates=(value:ApplicationTls):string[]=>certificates(value.caBundle)
