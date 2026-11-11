import {createHash,createHmac,randomUUID} from 'node:crypto'
import {assertApplicationSignatureKeyId} from '@teloa/contract'
import type {ApplicationHttpRequest} from './application-http.ts'

/** RFC 9421 签名覆盖最终方法、URI 和请求头。RFC 9530 摘要绑定实际发送的正文。 */
export function signApplicationHttpRequest(request:ApplicationHttpRequest,keyId:string,key:string):string[]{
 assertApplicationSignatureKeyId(keyId)
 const {url,method,headers,body}=request
 headers['content-digest']='sha-256=:'+createHash('sha256').update(body??'').digest('base64')+':'
 const headerNames=Object.keys(headers).sort()
 const components=['@method','@target-uri',...headerNames]
 const created=Math.floor(Date.now()/1000)
 const parameters=`(${components.map(name=>JSON.stringify(name)).join(' ')});created=${created};expires=${created+60};nonce=${JSON.stringify(randomUUID())};keyid=${JSON.stringify(keyId)};alg="hmac-sha256"`
 const lines=[`"@method": ${method}`,`"@target-uri": ${url.href}`]
 for(const name of headerNames)lines.push(`${JSON.stringify(name)}: ${headers[name]!.replace(/^[ \t]+|[ \t]+$/g,'')}`)
 lines.push(`"@signature-params": ${parameters}`)
 const signature=createHmac('sha256',Buffer.from(key,'base64')).update(lines.join('\n')).digest('base64')
 headers['signature-input']='sig1='+parameters
 headers.signature='sig1=:'+signature+':'
 // 上游可能回显认证头。去除头值及其中可单独使用的签名。
 return [headers['signature-input'],signature]
}
