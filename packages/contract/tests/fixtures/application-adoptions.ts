import {createHash} from 'node:crypto'
import {industryUpdateCanonical} from '../../src/industry-update-compare.ts'
import {readApplicationAdoptionPreview,readApplicationAdoptionReceipt,type ApplicationAdoptionState,type ApplicationAdoptionResource,type ApplicationAdoptionSource} from '../../src/application-adoptions.ts'
export const adoptionId=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
export const adoptionHash=(value:unknown)=>createHash('sha256').update(industryUpdateCanonical(value)).digest('hex')
export function applicationAdoptionFixture(count=2){
 const owner='owner',loadId=adoptionId(10),scope='SOC'
 const target=(i:number,version:string):ApplicationAdoptionResource=>({contentId:adoptionId(version==='1.0.0'?20:21),contentHash:(version==='1.0.0'?'a':'b').repeat(64),resourceId:'logs-'+i,libraryEntryId:version==='1.0.0'?null:adoptionId(1000+i),definition:{format:'teloa.application/v1',identity:{namespace:'example.apps',name:'logs-'+i},version,title:'日志应用 '+(i+1),description:'查询工作日志',authentication:{kind:'bearer'},capabilities:{kind:'http',restrictedHttp:false,operations:[{id:'search',title:'查询日志',description:'读取日志',effect:'read',method:'GET',path:'/search',parameters:[]}]},companionSkills:[]}})
 const items:ApplicationAdoptionState[]=Array.from({length:count},(_,i)=>({loadId,itemInstanceId:adoptionId(100+i),scope,teamTitle:'日志团队',title:'应用条目 '+(i+1),revision:0,original:target(i,'1.0.0'),current:target(i,'1.0.0')})),candidates=items.map((_,i)=>target(i,'2.0.0'))
 const source:ApplicationAdoptionSource={kind:'select',changes:items.slice(0,2).map((s,i)=>({loadId,itemInstanceId:s.itemInstanceId,libraryEntryId:candidates[i]!.libraryEntryId}))},changes=items.slice(0,2).map((s,i)=>({...s,target:candidates[i]!,employees:[{roleId:adoptionId(1),name:'分析员',version:1,ready:i!==0}],stateHash:'c'.repeat(64)})),body={ownerId:owner,source,changes},preview=readApplicationAdoptionPreview({...body,impactDigest:adoptionHash(body)}),command={requestId:adoptionId(5000),source,expectedImpactDigest:preview.impactDigest}
 const receipt=readApplicationAdoptionReceipt({ownerId:owner,requestId:command.requestId,preview,results:changes.map(c=>({loadId,itemInstanceId:c.itemInstanceId,revision:c.revision+1})),createdAt:'2026-11-09T04:00:00.000Z'})
 const latest={items:items.map((s,i)=>i<2?{...s,revision:1,current:candidates[i]!}:s)}
 return {owner,scope,loadId,directory:{items},latest,candidates,source,preview,command,receipt}
}
