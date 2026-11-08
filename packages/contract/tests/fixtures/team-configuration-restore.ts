import {createHash} from 'node:crypto'
import {industryUpdateCanonical} from '../../src/industry-update-compare.ts'
import {compareTeamConfiguration} from '../../src/team-configuration-comparison.ts'
import {readTeamConfigurationRevision,type TeamConfigurationComposition} from '../../src/team-configuration.ts'
import {readTeamConfigurationRestorePreview,readTeamConfigurationRestoreReceipt,type TeamConfigurationRestoreConfirm} from '../../src/team-configuration-restore.ts'
export const restoreHash=(v:unknown)=>createHash('sha256').update(industryUpdateCanonical(v)).digest('hex')
export const restoreId=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
export function restoreFixture(scope='SOC',pause=false){
 const roleId=restoreId(1),ownerId='owner',createdAt='2026-11-08T00:00:00.000Z'
 const snapshot=(duty:string):TeamConfigurationComposition=>({format:'teloa.team-configuration/v6',packages:[],skills:[],businessConfiguration:null,employees:[{roleId,definition:{name:'分析员',kind:'employee',scopes:[scope],duty,dataScope:'项目资料',executionScope:'只读',skills:[],knowledge:[]}}],knowledge:{resources:[],packages:[],employees:[]},applications:{connections:[],employees:[]},packageInstances:[],plans:[]})
 function revision(version:number,value:TeamConfigurationComposition,parentHash:string|null,requestId:string|null=null){const body={ownerId,scope,version,parentHash,snapshot:value,snapshotHash:restoreHash(value),change:{kind:requestId?'configuration-restore':'observed',requestId},createdAt};return readTeamConfigurationRevision({...body,hash:restoreHash(body)})}
 const target=revision(1,snapshot('原职责'),null),current=revision(2,snapshot('新版职责'),target.hash)
 const body={ownerId,scope,target,current:current.snapshot,currentRevisionHash:current.hash,matchesCurrentRevision:true,...compareTeamConfiguration(current.snapshot,target.snapshot)},comparison={...body,comparisonHash:restoreHash(body)}
 const prepare={comparison,employees:[{roleId,version:2,state:'active',pause}],blockers:[]},preview=readTeamConfigurationRestorePreview({...prepare,previewHash:restoreHash(prepare)})
 const request:TeamConfigurationRestoreConfirm={scope,version:1,requestId:restoreId(10),previewHash:preview.previewHash}
 const receipt=(request:TeamConfigurationRestoreConfirm)=>{const body={ownerId,request,target,result:revision(3,target.snapshot,current.hash,request.requestId),base:{revisionHash:current.hash,snapshotHash:current.snapshotHash},pausedRoleIds:pause?[roleId]:[]};return readTeamConfigurationRestoreReceipt({...body,receiptHash:restoreHash(body)})}
 return {roleId,ownerId,target,current,comparison,preview,request,receipt}
}

export function restoreBusinessFixture(scope='SOC',blocked=false){
 const f=restoreFixture(scope,true)
 const revision=(value:typeof f.target,snapshot:TeamConfigurationComposition,parentHash:string|null)=>{const {hash:_,...body}=value;const next={...body,snapshot,snapshotHash:restoreHash(snapshot),parentHash};return readTeamConfigurationRevision({...next,hash:restoreHash(next)})}
 const target=revision(f.target,{...f.target.snapshot,businessConfiguration:{version:1,hash:'a'.repeat(64)}},null),current=revision(f.current,{...f.current.snapshot,businessConfiguration:{version:2,hash:'b'.repeat(64)}},target.hash)
 const {comparisonHash:_,...oldComparison}=f.comparison,body={...oldComparison,target,current:current.snapshot,currentRevisionHash:current.hash,...compareTeamConfiguration(current.snapshot,target.snapshot)},comparison={...body,comparisonHash:restoreHash(body)}
 const businessConfiguration={currentVersion:2,targetVersion:1,dataRevision:'4',changes:{rows:[{path:'$.pages[0].title',before:'新版记录页',after:'原记录页'}],truncated:false},impact:{blocked,affectedRecords:blocked?1:0,fields:blocked?[{objectType:'ticket',field:'state',reason:'changed-rule',affectedRecords:1}]:[],newSourceRequirements:[]}}
 const prepare={comparison,employees:f.preview.employees,businessConfiguration,blockers:blocked?[{layer:'business-configuration',key:'business-configuration:configuration',code:'business-data-incompatible'}]:[]},preview=readTeamConfigurationRestorePreview({...prepare,previewHash:restoreHash(prepare)}),request={...f.request,previewHash:preview.previewHash}
 const receipt=(request:TeamConfigurationRestoreConfirm)=>{const old=f.receipt(request),result=revision(old.result,{...target.snapshot,businessConfiguration:{version:3,hash:'a'.repeat(64)}},current.hash),{receiptHash:_,...oldBody}=old,body={...oldBody,target,result,base:{revisionHash:current.hash,snapshotHash:current.snapshotHash}};return readTeamConfigurationRestoreReceipt({...body,receiptHash:restoreHash(body)})}
 return {...f,target,current,comparison,preview,request,receipt}
}
