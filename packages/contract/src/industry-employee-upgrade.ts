import {WorkError} from './work-error.ts'
import {isRecord,resourceId} from './resources.ts'
import {marketResourceIdentityKey} from './market-resource-identity.ts'
import {readMarketEmployeeTemplateChange,type MarketEmployeeTemplateChange} from './market-library.ts'
import type {IndustryUpdateManifest} from './industry-update-compare.ts'

export type IndustryEmployeeUpgradeItem={itemInstanceId:string;change:MarketEmployeeTemplateChange}
export type IndustryEmployeeUpgradePreview={loadId:string;candidateContentId:string;digest:string;items:IndustryEmployeeUpgradeItem[]}

/** 包内编号可换，员工模板的发行身份用来关联前后两个加载项。 */
export function industryEmployeeTemplateSuccessors(before:IndustryUpdateManifest,after:IndustryUpdateManifest){
 const candidates=new Map(after.resources.flatMap(item=>item.kind==='role'&&item.identity?[[marketResourceIdentityKey(item.identity),item] as const]:[]))
 return new Map(before.resources.flatMap(item=>{
  const next=item.kind==='role'&&item.identity?candidates.get(marketResourceIdentityKey(item.identity)):undefined
  return next?[[item.id,next] as const]:[]
 }))
}

const bad=()=>new WorkError('teloa/invalid-input','员工模板升级预览格式不正确。')
export function readIndustryEmployeeUpgradePreview(value:unknown):IndustryEmployeeUpgradePreview{
 if(!isRecord(value)||Object.keys(value).length!==4)throw bad()
 const {loadId,candidateContentId,digest,items}=value
 if(!resourceId(loadId)||!resourceId(candidateContentId)||typeof digest!=='string'||!(/^[a-f0-9]{64}$/).test(digest)||!Array.isArray(items)||!items.length||items.length>500)throw bad()
 const changes=items.map(item=>{
  if(!isRecord(item)||Object.keys(item).length!==2||!resourceId(item.itemInstanceId))throw bad()
  return {itemInstanceId:item.itemInstanceId,change:readMarketEmployeeTemplateChange(item.change)}
 })
 if(new Set(changes.map(item=>item.itemInstanceId)).size!==changes.length||new Set(changes.map(item=>item.change.roleId)).size!==changes.length)throw bad()
 return {loadId,candidateContentId,digest,items:changes}
}

export function industryEmployeeUpgradeFromError(error:unknown):IndustryEmployeeUpgradePreview|undefined{
 if(!isRecord(error)||error.rejected!==true||!['teloa/conflict','teloa/version-conflict'].includes(String(error.code))||!isRecord(error.details)||error.details.reason!=='industry-employee-template-review')return
 return readIndustryEmployeeUpgradePreview(error.details.employeeTemplates)
}
