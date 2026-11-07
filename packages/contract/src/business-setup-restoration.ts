import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {businessConfigurationDefinitionKinds,type BusinessConfigurationDefinitionKind} from './business-configuration.ts'

export type BusinessSetupRestoreResource={kind:BusinessConfigurationDefinitionKind|'page';localId:string}
export type BusinessSetupRestoreSelection={kind:'all'}|{kind:'resources';resources:BusinessSetupRestoreResource[]}
export type BusinessSetupRestoration={sourceVersion:number;sourceHash:string;selection:BusinessSetupRestoreSelection;status:'exact'|'customized'}
export type BusinessSetupHistoryVersion={scope:string;version:number;hash:string;currentVersion:number;currentHash:string;resources:(BusinessSetupRestoreResource&{title:string;inTarget:boolean;inCurrent:boolean})[]}
const bad=()=>new WorkError('teloa/invalid-input','配置恢复范围或来源格式不正确。')
const exact=(value:unknown,keys:string[])=>{if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key)))throw bad();return value}
const positive=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
export const businessSetupRestoreKey=(value:BusinessSetupRestoreResource)=>value.kind+':'+value.localId
function resource(value:unknown):BusinessSetupRestoreResource{
 const r=exact(value,['kind','localId'])
 if(![...businessConfigurationDefinitionKinds,'page'].includes(r.kind as BusinessSetupRestoreResource['kind'])||typeof r.localId!=='string'||!/^[a-zA-Z0-9][a-zA-Z0-9-]{0,119}$/.test(r.localId))throw bad()
 return {kind:r.kind,localId:r.localId} as BusinessSetupRestoreResource
}
export function readBusinessSetupRestoreSelection(value:unknown):BusinessSetupRestoreSelection{
 const r=exact(value,['kind','resources'])
 if(r.kind==='all'){if(Object.hasOwn(r,'resources'))throw bad();return {kind:'all'}}
 if(r.kind!=='resources'||!Array.isArray(r.resources)||!r.resources.length||r.resources.length>560)throw bad()
 const resources=r.resources.map(resource).sort((a,b)=>businessSetupRestoreKey(a).localeCompare(businessSetupRestoreKey(b)))
 if(new Set(resources.map(businessSetupRestoreKey)).size!==resources.length)throw bad()
 return {kind:'resources',resources}
}
export function readBusinessSetupRestoration(value:unknown):BusinessSetupRestoration{
 const r=exact(value,['sourceVersion','sourceHash','selection','status'])
 if(!positive(r.sourceVersion)||!hash(r.sourceHash)||!['exact','customized'].includes(String(r.status)))throw bad()
 const selection=readBusinessSetupRestoreSelection(r.selection)
 if(selection.kind==='resources'&&r.status==='exact')throw bad()
 return {...r,selection} as BusinessSetupRestoration
}
export function readBusinessSetupHistoryVersion(value:unknown):BusinessSetupHistoryVersion{
 const r=exact(value,['scope','version','hash','currentVersion','currentHash','resources'])
 if(typeof r.scope!=='string'||!/^[a-zA-Z0-9_-]{1,64}$/.test(r.scope)||r.scope==='general'||!positive(r.version)||!positive(r.currentVersion)||r.version>r.currentVersion||!hash(r.hash)||!hash(r.currentHash)||!Array.isArray(r.resources)||r.resources.length>560)throw bad()
 const resources=r.resources.map(value=>{
  const row=exact(value,['kind','localId','title','inTarget','inCurrent']),ref=resource({kind:row.kind,localId:row.localId})
  if(typeof row.title!=='string'||!row.title.trim()||row.title.length>120||typeof row.inTarget!=='boolean'||typeof row.inCurrent!=='boolean'||!row.inTarget&&!row.inCurrent)throw bad()
  return {...row,...ref} as BusinessSetupHistoryVersion['resources'][number]
 })
 if(new Set(resources.map(businessSetupRestoreKey)).size!==resources.length)throw bad()
 return {...r,resources} as BusinessSetupHistoryVersion
}
