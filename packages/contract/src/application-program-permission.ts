import {hash} from 'fast-sha256'
import {industryUpdateCanonical} from './industry-update-compare.ts'
import {WorkError} from './work-error.ts'
import {applicationFields,applicationId,applicationVersion,type ApplicationConnection} from './application-access.ts'
import {applicationLocalProgram} from './application-definition.ts'

/** 安装级程序运行许可；不包含账号、不授予任何员工操作，也不进入团队配置回滚。 */
export type ApplicationProgramPermission={connectionId:string;version:number;digest:string;state:'granted'|'revoked'}
export function applicationProgramDigest(connection:ApplicationConnection):string|undefined{
 if(!applicationLocalProgram(connection.definition.capabilities))return
 const bytes=hash(new TextEncoder().encode(industryUpdateCanonical({format:'teloa.application-program/v1',definition:connection.definition})))
 return [...bytes].map(byte=>byte.toString(16).padStart(2,'0')).join('')
}
export function readApplicationProgramPermission(input:unknown):ApplicationProgramPermission{
 const row=applicationFields(input,['connectionId','version','digest','state'])
 if(typeof row.digest!=='string'||!/^[a-f0-9]{64}$/.test(row.digest)||!['granted','revoked'].includes(String(row.state)))throw new WorkError('teloa/invalid-input','程序运行许可格式不正确。')
 return {connectionId:applicationId(row.connectionId),version:applicationVersion(row.version),digest:row.digest,state:row.state as ApplicationProgramPermission['state']}
}
