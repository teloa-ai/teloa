import assert from 'node:assert/strict'
import type {TestContext} from 'node:test'
import {mkdtemp,writeFile,readFile,rm} from 'node:fs/promises'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {execFile} from 'node:child_process'
import {promisify} from 'node:util'

/** 每次生成短期公开证书和临时私钥；不修改系统信任或宿主环境。 */
export async function applicationTestCertificate(t:TestContext,subjectAltName='IP:127.0.0.1'){
 // 8.8.8.8 仅用于回环代理夹具中的目标身份，测试不会向该地址建连。
 assert.match(subjectAltName,/^(?:IP:(?:127\.0\.0\.1|8\.8\.8\.8)|DNS:[a-z.-]+)$/)
 const directory=await mkdtemp(join(tmpdir(),'teloa-app-certificate-'));t.after(()=>rm(directory,{recursive:true,force:true}))
 const config=join(directory,'openssl.cnf'),key=join(directory,'server.key'),certificate=join(directory,'server.crt')
 await writeFile(config,'[req]\ndistinguished_name=dn\nx509_extensions=ext\nprompt=no\n[dn]\nCN=Teloa application test\n[ext]\nsubjectAltName='+subjectAltName+'\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,digitalSignature,keyCertSign\nextendedKeyUsage=serverAuth\n')
 await promisify(execFile)('openssl',['req','-x509','-newkey','rsa:2048','-nodes','-days','1','-config',config,'-keyout',key,'-out',certificate],{timeout:15000})
 return {key:await readFile(key,'utf8'),cert:await readFile(certificate,'utf8')}
}
