import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import {isBusinessScopeKey} from './business-scopes.ts'
import {industryUpdateCanonical as canonical} from './industry-update-compare.ts'
import {readTeamConfigurationComparison,compareTeamConfiguration,type TeamConfigurationComparison,type TeamConfigurationLayer} from './team-configuration-comparison.ts'
import {readTeamConfigurationRevision,teamConfigurationCoverage,type TeamConfigurationRevision} from './team-configuration.ts'

export type TeamConfigurationRestoreRequest={scope:string;version:number}
export type TeamConfigurationRestoreConfirm=TeamConfigurationRestoreRequest&{requestId:string;previewHash:string}
export const teamConfigurationRestoreBlockerCodes=['unrecorded-layer','unsupported-change','shared-employee','employee-unavailable','employee-work-outstanding','employee-dependency-unavailable'] as const
export type TeamConfigurationRestoreBlocker={layer:TeamConfigurationLayer;key:string;code:typeof teamConfigurationRestoreBlockerCodes[number]}
export type TeamConfigurationRestoreEmployee={roleId:string;version:number;state:'active'|'paused'|'retired';pause:boolean}
export type TeamConfigurationRestorePreview={comparison:TeamConfigurationComparison;employees:TeamConfigurationRestoreEmployee[];blockers:TeamConfigurationRestoreBlocker[];previewHash:string}
export type TeamConfigurationRestoreReceipt={ownerId:string;request:TeamConfigurationRestoreConfirm;target:TeamConfigurationRevision;result:TeamConfigurationRevision;base:{revisionHash:string|null;snapshotHash:string};pausedRoleIds:string[];receiptHash:string}
const bad=()=>new WorkError('teloa/invalid-input','团队配置恢复记录不完整。')
const hash=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v)
const uuid=(v:unknown):v is string=>typeof v==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(v)
const positive=(v:unknown):v is number=>Number.isSafeInteger(v)&&Number(v)>0&&Number(v)<=2147483647
function exact(v:unknown,keys:readonly string[]){if(!isRecord(v)||Object.keys(v).length!==keys.length||keys.some(k=>!Object.hasOwn(v,k)))throw bad();return v}
export function readTeamConfigurationRestoreRequest(value:unknown):TeamConfigurationRestoreRequest{const row=exact(value,['scope','version']);if(!isBusinessScopeKey(row.scope)||!positive(row.version))throw bad();return {scope:row.scope,version:row.version}}
export function readTeamConfigurationRestoreConfirm(value:unknown):TeamConfigurationRestoreConfirm{const row=exact(value,['scope','version','requestId','previewHash']),request=readTeamConfigurationRestoreRequest({scope:row.scope,version:row.version});if(!uuid(row.requestId)||!hash(row.previewHash))throw bad();return {...request,requestId:row.requestId,previewHash:row.previewHash}}
export function readTeamConfigurationRestorePreview(value:unknown):TeamConfigurationRestorePreview{
 const row=exact(value,['comparison','employees','blockers','previewHash']),comparison=readTeamConfigurationComparison(row.comparison)
 if(!hash(row.previewHash)||!Array.isArray(row.employees)||row.employees.length>10000||!Array.isArray(row.blockers)||row.blockers.length>100000)throw bad()
 const changedEmployees=new Set(comparison.differences.filter(d=>d.layer==='employee-definitions').map(d=>d.key.slice('employee-definitions:'.length)))
 const employees=row.employees.map(value=>{const item=exact(value,['roleId','version','state','pause']);if(!uuid(item.roleId)||!positive(item.version)||!['active','paused','retired'].includes(String(item.state))||typeof item.pause!=='boolean'||item.pause&&item.state!=='active'||!changedEmployees.has(item.roleId))throw bad();return item as TeamConfigurationRestoreEmployee})
 if(new Set(employees.map(e=>e.roleId)).size!==employees.length)throw bad()
 const differences=new Set(comparison.differences.map(d=>d.key))
 const blockers=row.blockers.map(value=>{const item=exact(value,['layer','key','code']);if(!teamConfigurationCoverage.includes(item.layer as TeamConfigurationLayer)||typeof item.key!=='string'||!teamConfigurationRestoreBlockerCodes.includes(item.code as TeamConfigurationRestoreBlocker['code']))throw bad();if(item.code==='unrecorded-layer'?item.key!==item.layer||!comparison.unrecordedLayers.includes(item.layer as TeamConfigurationLayer):!differences.has(item.key)||!comparison.differences.some(d=>d.key===item.key&&d.layer===item.layer))throw bad();return item as TeamConfigurationRestoreBlocker})
 if(new Set(blockers.map(b=>b.key+':'+b.code)).size!==blockers.length||comparison.unrecordedLayers.some(layer=>!blockers.some(b=>b.layer===layer&&b.code==='unrecorded-layer')))throw bad()
 for(const roleId of changedEmployees)if(!employees.some(e=>e.roleId===roleId)&&!blockers.some(b=>b.key==='employee-definitions:'+roleId))throw bad()
 // 当前恢复协议只有员工替换写口；其它变化必须显式阻止，不能漏报后显示可确认。
 for(const difference of comparison.differences)if((difference.layer!=='employee-definitions'||difference.action!=='replace')&&!blockers.some(b=>b.key===difference.key))throw bad()
 return {comparison,employees,blockers,previewHash:row.previewHash}
}
export function readTeamConfigurationRestoreReceipt(value:unknown):TeamConfigurationRestoreReceipt{
 const row=exact(value,['ownerId','request','target','result','base','pausedRoleIds','receiptHash']),request=readTeamConfigurationRestoreConfirm(row.request),target=readTeamConfigurationRevision(row.target),result=readTeamConfigurationRevision(row.result),base=exact(row.base,['revisionHash','snapshotHash'])
 if(row.ownerId!==target.ownerId||result.ownerId!==target.ownerId||request.scope!==target.scope||result.scope!==target.scope||request.version!==target.version||result.version<=target.version||result.change.kind!=='configuration-restore'||result.change.requestId!==request.requestId||base.revisionHash!==null&&!hash(base.revisionHash)||!hash(base.snapshotHash)||!hash(row.receiptHash))throw bad()
 const comparison=compareTeamConfiguration(result.snapshot,target.snapshot);if(comparison.differences.length||comparison.unrecordedLayers.length)throw bad()
 if(!Array.isArray(row.pausedRoleIds)||!row.pausedRoleIds.every(uuid)||new Set(row.pausedRoleIds).size!==row.pausedRoleIds.length||!('employees'in result.snapshot))throw bad()
 const employees=new Set(result.snapshot.employees.map(e=>e.roleId));if(row.pausedRoleIds.some(id=>!employees.has(id)))throw bad()
 if(canonical([...row.pausedRoleIds].sort())!==canonical(row.pausedRoleIds))throw bad()
 return {ownerId:target.ownerId,request,target,result,base:{revisionHash:base.revisionHash as string|null,snapshotHash:base.snapshotHash},pausedRoleIds:row.pausedRoleIds,receiptHash:row.receiptHash}
}
