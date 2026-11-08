import {compareTeamConfiguration} from '../../src/team-configuration-comparison.ts'
import {readTeamConfigurationRevision,readTeamConfigurationComposition} from '../../src/team-configuration.ts'
import {readTeamConfigurationRestorePreview,readTeamConfigurationRestoreReceipt,type TeamConfigurationRestoreConfirm} from '../../src/team-configuration-restore.ts'
import {readTeamPackageRestoration,materializeTeamPackageRestoration} from '../../src/team-configuration-package-restore.ts'
import {restoreFixture,restoreHash,restoreId as id} from './team-configuration-restore.ts'
import {applicationAdoptionFixture} from './application-adoptions.ts'

export function restorePackagesFixture(count=13,ready=false,applicationCount=0){
 const f=restoreFixture(),apps=applicationCount?applicationAdoptionFixture(applicationCount):undefined,base=(index:number)=>10000+index*(applicationCount?10000:10),packages=(current:boolean)=>Array.from({length:count},(_,index)=>{
  const n=base(index),appItems=Array.from({length:applicationCount},(_,i)=>({localId:'logs-'+i,instanceId:id(n+(current?500:100)+i),kind:'application',version:'1.0.0',required:true,skipped:false,carriedFrom:null}))
  return {loadId:id(n+(current?2:0)),contentId:id(n+(current?7:6)),contentHash:(current?'b':'a').repeat(64),templateId:'恢复团队-'+(index+1),templateVersion:current?'2.0.0':'1.0.0',mappingHash:'d'.repeat(64),items:[{localId:'analyst',instanceId:id(n+(current?3:1)),kind:'role',version:'1.0.0',required:true,skipped:false,carriedFrom:current?id(n+1):null},...appItems],relations:appItems.map(i=>({kind:'role-connection',from:id(n+(current?3:1)),to:i.instanceId})),entrypoints:[]}
 })
 const revision=(prior:typeof f.target,current:boolean,parentHash:string|null)=>{
  const {hash:_,...old}=prior,layout=packages(current),snapshot=readTeamConfigurationComposition({...f.target.snapshot,packages:layout,...apps?{applicationAdoptions:current?[]:layout.flatMap(p=>p.items.filter(i=>i.kind==='application').map((item,i)=>({loadId:p.loadId,itemInstanceId:item.instanceId,target:apps.candidates[i]!})))}:{}}),body={...old,snapshot,snapshotHash:restoreHash(snapshot),parentHash};return readTeamConfigurationRevision({...body,hash:restoreHash(body)})
 }
 const target=revision(f.target,false,null),current=revision(f.current,true,target.hash),{comparisonHash:_,...old}=f.comparison,body={...old,target,current:current.snapshot,currentRevisionHash:current.hash,...compareTeamConfiguration(current.snapshot,target.snapshot)},comparison={...body,comparisonHash:restoreHash(body)}
 const applicationVersions=apps?{before:current.snapshot.packages.flatMap(p=>p.items.filter(i=>i.kind==='application').map((item,i)=>({loadId:p.loadId,itemInstanceId:item.instanceId,resource:apps.directory.items[Number(item.localId.slice(5))]!.original}))),after:target.snapshot.packages.flatMap(p=>p.items.filter(i=>i.kind==='application').map((item,i)=>({loadId:p.loadId,itemInstanceId:item.instanceId,resource:apps.candidates[Number(item.localId.slice(5))]!,employees:[{roleId:f.roleId,name:'分析员',version:2,ready:i!==0}]}))),stateHash:'d'.repeat(64)}:undefined
 const packageLayout=readTeamPackageRestoration({removedLoadIds:current.snapshot.packages.map(p=>p.loadId).sort(),restored:target.snapshot.packages.map((p,index)=>({sourceLoadId:p.loadId,loadId:id(base(index)+4),mappingHash:'e'.repeat(64),items:p.items.map((item,i)=>({sourceItemId:item.instanceId,itemInstanceId:id(base(index)+(i?2000+i:5)),carriedFrom:item.kind==='role'?item.instanceId:null}))})),...applicationVersions?{applicationVersions}:{},stateHash:'f'.repeat(64)},current.snapshot,target.snapshot)
 const prepare={comparison,employees:[],packageLayout,blockers:ready?[]:comparison.differences.map(d=>({layer:d.layer,key:d.key,code:'unsupported-change'}))},preview=readTeamConfigurationRestorePreview({...prepare,previewHash:restoreHash(prepare)}),request={...f.request,previewHash:preview.previewHash}
 const receipt=(request:TeamConfigurationRestoreConfirm)=>{
  const snapshot=materializeTeamPackageRestoration(current.snapshot,target.snapshot,packageLayout),{hash:_,...previous}=current,revision={...previous,version:current.version+1,parentHash:current.hash,snapshot,snapshotHash:restoreHash(snapshot),change:{kind:'configuration-restore',requestId:request.requestId}},result=readTeamConfigurationRevision({...revision,hash:restoreHash(revision)})
  const body={ownerId:f.ownerId,request,target,result,base:{revisionHash:current.hash,snapshotHash:current.snapshotHash},packageLayout:{base:current,plan:packageLayout},pausedRoleIds:[]};return readTeamConfigurationRestoreReceipt({...body,receiptHash:restoreHash(body)})
 }
 return {ownerId:f.ownerId,roleId:f.roleId,target,current,comparison,preview,request,receipt}
}
