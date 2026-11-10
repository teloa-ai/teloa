import {WorkError,type ApplicationConnection} from '@teloa/contract'
import {validateApplicationProxyMaterial,type ApplicationMaterialStore,type ApplicationProxyIdentity} from '@teloa/backend'

/** 材料仅在宿主内形成代理认证头，不进入连接、模型、任务或 MCP 目录。 */
export async function applicationProxyMaterial(store:ApplicationMaterialStore,owner:string,c:ApplicationConnection,identity:ApplicationProxyIdentity|undefined):Promise<{authorization:string;materialId:string;secrets:string[]}|undefined>{
 if(!c.proxy?.authentication){if(identity)throw new WorkError('teloa/forbidden','代理身份与连接不一致。');return}
 if(!identity||identity.credential.connectionId!==c.id||identity.credential.username!==c.proxy.authentication.username||identity.credential.state!=='confirmed')throw new WorkError('teloa/dependency-unavailable','代理身份尚未配置。')
 const material=await store.read(owner,identity.materialId);validateApplicationProxyMaterial(c,material)
 const encoded=Buffer.from(material.username+':'+material.password).toString('base64'),authorization='Basic '+encoded
 return {authorization,materialId:identity.materialId,secrets:[material.username!,material.password!,encoded,authorization]}
}
