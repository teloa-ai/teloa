import {industryUpdateCanonical as canonical} from './industry-update-compare.ts'
import {materializeTeamPackageRestoration,type TeamPackageRestoration} from './team-configuration-package-restore.ts'
import {WorkError} from './work-error.ts'
import {isRecord} from './resources.ts'
import type {TeamConfigurationComparison} from './team-configuration-comparison.ts'
export type TeamConfigurationRestoreAutomations={stateHash:string;plans:{planId:string;version:number;configVersion:number;state:'active'|'paused'|'archived';action:'restore'|'detach'}[]}
export function automationRestorationDifferences(comparison:TeamConfigurationComparison,layout?:TeamPackageRestoration){
 const target=layout?materializeTeamPackageRestoration(comparison.current,comparison.target.snapshot,layout):comparison.target.snapshot
 if(!('plans'in comparison.current)||!('plans'in target))return []
 const before=new Map(comparison.current.plans.map(p=>[p.planId,p])),after=new Map(target.plans.map(p=>[p.planId,p])),removed=new Set(layout?.removedLoadIds)
 return [...new Set([...before.keys(),...after.keys()])].sort().flatMap(id=>{const a=before.get(id),b=after.get(id);return canonical(a??null)!==canonical(b??null)||a?.packageSource&&removed.has(a.packageSource.loadId)?[{layer:'automation-definitions' as const,key:'automation-definitions:'+id,action:!b?'remove' as const:!a?'add' as const:'replace' as const}]:[]})
}
export function readTeamConfigurationRestoreAutomations(value:unknown,comparison:TeamConfigurationComparison,layout?:TeamPackageRestoration):TeamConfigurationRestoreAutomations{
 const bad=()=>new WorkError('teloa/invalid-input','自动化恢复计划不完整。')
 if(!isRecord(value)||Object.keys(value).length!==2||typeof value.stateHash!=='string'||!/^[a-f0-9]{64}$/.test(value.stateHash)||!Array.isArray(value.plans))throw bad()
 const differences=new Map(automationRestorationDifferences(comparison,layout).map(d=>[d.key.slice('automation-definitions:'.length),d]))
 const seen=new Set<string>(),plans=value.plans.map(v=>{
  if(!isRecord(v)||Object.keys(v).length!==5||typeof v.planId!=='string'||seen.has(v.planId)||!Number.isSafeInteger(v.version)||Number(v.version)<1||!Number.isSafeInteger(v.configVersion)||Number(v.configVersion)<1||Number(v.configVersion)>Number(v.version)||!['active','paused','archived'].includes(String(v.state)))throw bad()
  const d=differences.get(v.planId);if(!d||v.action!==(d.action==='remove'?'detach':'restore'))throw bad();seen.add(v.planId)
  return v as TeamConfigurationRestoreAutomations['plans'][number]
 })
 return {stateHash:value.stateHash,plans:plans.sort((a,b)=>a.planId<b.planId?-1:1)}
}
