import type {PoolClient} from 'pg'
import {WorkError,applicationProgramDigest,readApplicationProgramPermission,type ApplicationConnection,type ApplicationProgramPermission} from '@teloa/contract'

export function storedApplicationProgramPermission(row:Record<string,any>):ApplicationProgramPermission{
 try{const permission=readApplicationProgramPermission(row.value);if(permission.connectionId!==row.connection_id||permission.version!==row.version)throw Error();return permission}catch{throw new WorkError('teloa/storage-corrupt','程序运行许可记录不完整。')}
}
export function assertApplicationProgramPermission(connection:ApplicationConnection,permission:ApplicationProgramPermission|undefined):void{
 const digest=applicationProgramDigest(connection)
 if(!digest){if(permission)throw new WorkError('teloa/storage-corrupt','远程应用不能携带本地程序运行许可。');return}
 if(!permission||permission.connectionId!==connection.id||permission.digest!==digest||permission.state!=='granted')throw new WorkError('teloa/dependency-unavailable','请先核对并允许此应用的本地程序运行。',{reason:'application-program-permission-required'})
}
export async function currentApplicationProgramPermission(db:Pick<PoolClient,'query'>,owner:string,connection:ApplicationConnection,lock=false):Promise<ApplicationProgramPermission|undefined>{
 if(!applicationProgramDigest(connection))return
 const row=(await db.query('select * from teloa_application_program_permissions where owner_id=$1 and connection_id=$2'+(lock?' for share':''),[owner,connection.id])).rows[0],permission=row?storedApplicationProgramPermission(row):undefined
 assertApplicationProgramPermission(connection,permission);return permission
}
export async function applicationProgramPermissionFacts(db:Pick<PoolClient,'query'>,owner:string,connections:Iterable<ApplicationConnection>,lock=false):Promise<Map<string,ApplicationProgramPermission>>{
 const ids=[...connections].filter(c=>applicationProgramDigest(c)).map(c=>c.id);if(!ids.length)return new Map()
 const rows=(await db.query('select * from teloa_application_program_permissions where owner_id=$1 and connection_id=any($2::uuid[]) order by connection_id'+(lock?' for share':''),[owner,ids])).rows
 return new Map(rows.map(row=>{const permission=storedApplicationProgramPermission(row);return [permission.connectionId,permission]}))
}
