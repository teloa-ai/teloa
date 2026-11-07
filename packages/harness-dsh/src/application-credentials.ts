import {createHash} from 'node:crypto'
import {isDeepStrictEqual} from 'node:util'
import {credentialKey,type CredentialProvider} from '@deepseek-ai/dsh-credentials'
import {WorkError,applicationId} from '@teloa/contract'
import {readApplicationMaterial,type ApplicationMaterialStore} from '@teloa/backend'

/** 请求身份对应不可变材料。数据库提交失败时可以安全重试，不覆盖另一版本的密钥。 */
export function applicationMaterialStore(provider:Pick<CredentialProvider,'describeRecord'|'readRecord'|'modifyRecord'>|undefined):ApplicationMaterialStore{
 const key=(owner:string,id:string)=>credentialKey('teloa-application','m'+createHash('sha256').update(owner+'\0'+applicationId(id)).digest('hex'))
 const mismatch=new WorkError('teloa/conflict','原密钥保存请求不能更换密钥，请重新发起保存。')
 const safe=async<T>(run:()=>Promise<T>):Promise<T>=>{try{return await run()}catch(error){if(error===mismatch)throw error;throw new WorkError('teloa/storage-unavailable','密钥存储不可用，请到设置中的密钥存储处理；不要把密钥发到会话。')}}
 return {
  put:(owner,id,value)=>safe(async()=>{
   if(!provider)throw Error();const ref=key(owner,id),material=readApplicationMaterial(value)
   if(!(await provider.describeRecord(ref)).writable)throw Error()
   await provider.modifyRecord(ref,async prior=>{
    if(prior){if(prior.kind!=='grant'||!isDeepStrictEqual(prior.payload,material))throw mismatch;return prior}
    return {kind:'grant',payload:material}
   })
  }),
  read:(owner,id)=>safe(async()=>{if(!provider)throw Error();const record=await provider.readRecord(key(owner,id));if(record?.kind!=='grant')throw Error();return readApplicationMaterial(record.payload)}),
 }
}
