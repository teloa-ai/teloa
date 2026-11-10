import {X509Certificate} from 'node:crypto'
import {WorkError,applicationTlsCertificates,type ApplicationTls} from '@teloa/contract'

/** 只解析公开证书，不读取文件、私钥或系统信任配置。TLS 握手继续检查有效期与主机名。 */
export function validateApplicationTls(value:ApplicationTls|undefined):void{
 if(!value)return
 try{
  for(const pem of applicationTlsCertificates(value)){
   const certificate=new X509Certificate(pem),der=Buffer.from(pem.replace(/-----BEGIN CERTIFICATE-----|-----END CERTIFICATE-----|\s/g,''),'base64')
   if(!certificate.raw.equals(der))throw Error('invalid certificate')
  }
 }catch{throw new WorkError('teloa/invalid-input','自定义信任证书不是完整有效的 X.509 证书。')}
}
