import type {PoolClient} from 'pg'
import {WorkError,applicationFields,applicationId,readApplicationProxyCredential,type ApplicationConnection,type ApplicationProxyCredential} from '@teloa/contract'

export type ApplicationProxyIdentity={credential:ApplicationProxyCredential;materialId:string}
const unavailable=()=>new WorkError('teloa/dependency-unavailable','代理账号尚未配置、未确认或已撤销，请在应用连接页处理。')
export function storedApplicationProxyCredential(row:Record<string,any>):ApplicationProxyIdentity{
 try{const value=applicationFields(row.value,['credential','materialId']),credential=readApplicationProxyCredential(value.credential);if(credential.connectionId!==row.connection_id||credential.version!==row.version)throw Error();return {credential,materialId:applicationId(value.materialId)}}catch{throw new WorkError('teloa/storage-corrupt','代理账号记录不完整。')}
}
export function assertApplicationProxyCredential(c:ApplicationConnection,credential:ApplicationProxyCredential|undefined):void{
 if(!c.proxy?.authentication){if(credential)throw new WorkError('teloa/storage-corrupt','无认证代理不能携带账号材料。');return}
 if(!credential||credential.state!=='confirmed'||credential.connectionId!==c.id||credential.username!==c.proxy.authentication.username)throw unavailable()
}
export async function currentApplicationProxyIdentity(db:Pick<PoolClient,'query'>,owner:string,c:ApplicationConnection,lock=false):Promise<ApplicationProxyIdentity|undefined>{
 if(!c.proxy?.authentication)return
 const row=(await db.query('select * from teloa_application_proxy_credentials where owner_id=$1 and connection_id=$2'+(lock?' for share':''),[owner,c.id])).rows[0]
 const result=row?storedApplicationProxyCredential(row):undefined;assertApplicationProxyCredential(c,result?.credential);return result
}
export function validateApplicationProxyMaterial(c:ApplicationConnection,material:Record<string,string>):void{
 if(!c.proxy?.authentication||Object.keys(material).sort().join(',')!=='password,username'||material.username!==c.proxy.authentication.username||Object.values(material).some(v=>typeof v!=='string'||!v||v.length>8192||/[\x00-\x1f\x7f]/.test(v)))throw new WorkError('teloa/invalid-input','代理材料必须属于此连接固定的代理账号。')
}
export async function applicationProxyCredentialFacts(db:Pick<PoolClient,'query'>,owner:string,connections:Iterable<ApplicationConnection>,lock=false):Promise<Map<string,ApplicationProxyCredential>>{
 const ids=[...connections].filter(c=>c.proxy?.authentication).map(c=>c.id)
 if(!ids.length)return new Map()
 const rows=(await db.query('select * from teloa_application_proxy_credentials where owner_id=$1 and connection_id=any($2::uuid[]) order by connection_id'+(lock?' for share':''),[owner,ids])).rows
 return new Map(rows.map(row=>{const {credential}=storedApplicationProxyCredential(row);return [credential.connectionId,credential]}))
}
