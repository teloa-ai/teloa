import {WorkError,readBusinessConfigurationCandidateV2,businessSetupRestoreKey,type BusinessSetupRestoreSelection,type BusinessSetupHistoryVersion,type BusinessSetupRestoration,type BusinessConfigurationCandidate,type BusinessConfigurationCandidateV2,type BusinessSetupPlan} from '@teloa/contract'
import {businessConfigurationHash,type BusinessConfigurationCurrent} from './business-configuration-store.ts'

export type BusinessSetupRestorationSource=Omit<BusinessSetupRestoration,'status'>&{candidateHash:string}
export function businessSetupRestoreCandidate(current:Pick<BusinessConfigurationCurrent,'manifest'|'leaves'>):BusinessConfigurationCandidateV2{
 return readBusinessConfigurationCandidateV2({...current.manifest,format:'teloa.business-configuration/v2',definitions:current.leaves.map(leaf=>({kind:leaf.kind,definition:{...JSON.parse(leaf.body),...(leaf.kind==='object-type'?{format:'teloa.business-object-type/v2'}:{})}}))})
}
export function businessSetupRestoreResources(current:BusinessConfigurationCandidate|BusinessConfigurationCandidateV2,target:BusinessConfigurationCandidateV2):BusinessSetupHistoryVersion['resources']{
 const rows=new Map<string,BusinessSetupHistoryVersion['resources'][number]>()
 for(const [candidate,inTarget] of [[current,false],[target,true]] as const){
  const items=[...candidate.definitions.map(d=>({kind:d.kind,localId:d.definition.id,title:d.definition.title})),...candidate.pages.map(p=>({kind:'page' as const,localId:p.id,title:p.title}))]
  for(const item of items){const key=businessSetupRestoreKey(item),old=rows.get(key);rows.set(key,{...item,inTarget:inTarget||old?.inTarget===true,inCurrent:!inTarget||old?.inCurrent===true})}
 }
 return [...rows.values()].sort((a,b)=>businessSetupRestoreKey(a).localeCompare(businessSetupRestoreKey(b)))
}
/** 只替换选定的稳定资源身份；其余定义、业务名称、首页、来源及页面顺序沿用当前草案。 */
export function selectBusinessSetupRestoration(current:BusinessConfigurationCandidate|BusinessConfigurationCandidateV2,target:BusinessConfigurationCandidateV2,selection:BusinessSetupRestoreSelection):BusinessConfigurationCandidateV2{
 if(selection.kind==='all')return target
 const available=new Set(businessSetupRestoreResources(current,target).map(businessSetupRestoreKey)),selected=new Set(selection.resources.map(businessSetupRestoreKey))
 if([...selected].some(key=>!available.has(key)))throw new WorkError('teloa/invalid-input','所选资源不属于当前配置或目标历史版本。')
 const chosen=(kind:string,localId:string)=>selected.has(kind+':'+localId)
 const definitions=[...current.definitions.filter(d=>!chosen(d.kind,d.definition.id)),...target.definitions.filter(d=>chosen(d.kind,d.definition.id))]
 const pages=current.pages.flatMap(page=>{if(!chosen('page',page.id))return [page];const old=target.pages.find(p=>p.id===page.id);return old?[old]:[]})
 pages.push(...target.pages.filter(page=>chosen('page',page.id)&&!current.pages.some(p=>p.id===page.id)))
 // 完整候选校验发现缺失的字段/看板/首页等依赖；不能偷偷扩大恢复范围。
 return readBusinessConfigurationCandidateV2({...current,format:'teloa.business-configuration/v2',definitions:definitions.map(d=>({...d,definition:{...d.definition,...(d.kind==='object-type'?{format:'teloa.business-object-type/v2'}:{})}})),pages})
}
export function businessSetupRestorationStatus(source:BusinessSetupRestorationSource,candidate:BusinessConfigurationCandidate|BusinessConfigurationCandidateV2,plan:Pick<BusinessSetupPlan,'roleEdits'|'rejected'|'resources'>):BusinessSetupRestoration{
 const {candidateHash,...rest}=source
 const exact=source.selection.kind==='all'&&candidateHash===businessConfigurationHash(candidate)&&!plan.roleEdits.some(edit=>!plan.rejected.includes('role:'+edit.roleId))&&plan.resources.every(r=>r.kind==='business-configuration')
 return {...rest,status:exact?'exact':'customized'}
}
