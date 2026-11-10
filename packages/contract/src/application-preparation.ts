import {WorkError} from './work-error.ts'
import {applicationFields,applicationId,applicationText,readApplicationSubject,type ApplicationSubject} from './application-access.ts'
import {readMarketResourceIdentity} from './market-resource-identity.ts'
import {hash} from 'fast-sha256'
import {industryUpdateCanonical} from './industry-update-compare.ts'
import type {ApplicationDefinition} from './application-definition.ts'

export const applicationPreparationStates=['employee','connection','selection','configuration','target','ready'] as const
export const applicationPreparationConnectionStates=['ready','disabled','unsupported','program-permission','proxy-credential','binding','credential','discovery','no-tools','required-tools','operations'] as const
export type ApplicationPreparationConnection={id:string;name:string;selected:boolean;state:typeof applicationPreparationConnectionStates[number]}
export type ApplicationPreparationCheck={subject:ApplicationSubject|null;roleItemId:string|null;state:typeof applicationPreparationStates[number];connections:ApplicationPreparationConnection[]}
/** 清单只包含配置缺项。完整定义、账号和操作目录由对应配置详情按需读取。 */
export type ApplicationPreparation={application:string;version:string;definitionHash:string;local:boolean;checks:ApplicationPreparationCheck[]}
export function applicationDefinitionHash(definition:ApplicationDefinition):string{return [...hash(new TextEncoder().encode(industryUpdateCanonical(definition)))].map(byte=>byte.toString(16).padStart(2,'0')).join('')}
const invalid=()=>new WorkError('teloa/invalid-input','应用准备清单格式不正确。')
export function readApplicationPreparation(input:unknown):ApplicationPreparation{
 const row=applicationFields(input,['application','version','definitionHash','local','checks'])
 const application=applicationText(row.application,241),version=applicationText(row.version,80)
 const parts=application.split('/');if(parts.length!==2)throw invalid();readMarketResourceIdentity({namespace:parts[0],name:parts[1]})
 if(!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/.test(version)||typeof row.definitionHash!=='string'||!/^[a-f0-9]{64}$/.test(row.definitionHash)||typeof row.local!=='boolean'||!Array.isArray(row.checks)||!row.checks.length||row.checks.length>1000)throw invalid()
 const checks=row.checks.map(value=>{
  const check=applicationFields(value,['subject','roleItemId','state','connections']),subject=check.subject===null?null:readApplicationSubject(check.subject),roleItemId=check.roleItemId===null?null:applicationId(check.roleItemId)
  if(!applicationPreparationStates.includes(check.state as never)||!Array.isArray(check.connections)||check.connections.length>1000||subject?.kind==='service'||subject?.kind==='owner'&&roleItemId!==null||subject?.kind!=='owner'&&roleItemId===null)throw invalid()
  const connections=check.connections.map(value=>{const c=applicationFields(value,['id','name','selected','state']);if(typeof c.selected!=='boolean'||!applicationPreparationConnectionStates.includes(c.state as never))throw invalid();return {id:applicationId(c.id),name:applicationText(c.name),selected:c.selected,state:c.state as ApplicationPreparationConnection['state']}})
  if(new Set(connections.map(c=>c.id)).size!==connections.length||check.state==='employee'&&(subject!==null||connections.length!==0)||check.state!=='employee'&&subject===null||check.state==='ready'&&!connections.some(c=>c.selected&&c.state==='ready')||check.state==='connection'&&connections.length!==0)throw invalid()
  return {subject,roleItemId,state:check.state as ApplicationPreparationCheck['state'],connections}
 })
 if(new Set(checks.map(c=>c.roleItemId??'owner')).size!==checks.length)throw invalid()
 return {application,version,definitionHash:row.definitionHash,local:row.local,checks}
}
