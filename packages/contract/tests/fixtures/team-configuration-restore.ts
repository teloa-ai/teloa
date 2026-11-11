import {createHash} from 'node:crypto'
import {industryUpdateCanonical} from '../../src/industry-update-compare.ts'
import {compareTeamConfiguration} from '../../src/team-configuration-comparison.ts'
import {readTeamConfigurationRevision,readTeamConfigurationComposition,type TeamConfigurationComposition,type TeamConfigurationKnowledge} from '../../src/team-configuration.ts'
import {readTeamConfigurationRestorePreview,readTeamConfigurationRestoreReceipt,type TeamConfigurationRestoreConfirm} from '../../src/team-configuration-restore.ts'
import {knowledgeAdoptionFixture} from './knowledge-adoptions.ts'
import {applicationAdoptionFixture} from './application-adoptions.ts'
import {applicationRestoreSelections,applicationRestoreDefaults,applicationRestoreRoles} from '../../src/team-configuration-application-restore.ts'
export const restoreHash=(v:unknown)=>createHash('sha256').update(industryUpdateCanonical(v)).digest('hex')
export const restoreId=(n:number)=>'00000000-0000-4000-8000-'+String(n).padStart(12,'0')
export function restoreFixture(scope='SOC',pause=false){
 const roleId=restoreId(1),ownerId='owner',createdAt='2026-11-08T00:00:00.000Z'
 const snapshot=(duty:string):TeamConfigurationComposition=>({format:'teloa.team-configuration/v7',packages:[],skills:[],businessConfiguration:null,employees:[{roleId,definition:{name:'分析员',kind:'employee',scopes:[scope],duty,dataScope:'项目资料',executionScope:'只读',skills:[],knowledge:[]}}],knowledge:{resources:[],packages:[],employees:[]},applications:{connections:[],employees:[]},packageInstances:[],plans:[],applicationAdoptions:[]})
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


export function restoreSkillsFixture(scope='SOC',count=2){
 const f=restoreFixture(scope),loadId=restoreId(100),oldId=restoreId(101),newId=restoreId(102),currentRevision=restoreId(103)
 const items=Array.from({length:count},(_,i)=>({localId:'method-'+i,instanceId:restoreId(1000+i),kind:'skill' as const,version:'1.0.0',required:true,skipped:false,carriedFrom:null}))
 const packages=[{loadId,contentId:restoreId(104),contentHash:'c'.repeat(64),templateId:'restorable-skills',templateVersion:'1.0.0',mappingHash:'d'.repeat(64),items,relations:[],entrypoints:[]}]
 const revision=(value:typeof f.target,installationId:string,bundleHash:string,parentHash:string|null)=>{const {hash:_,...body}=value,snapshot=readTeamConfigurationComposition({...value.snapshot,packages,skills:items.map(item=>({loadId,itemInstanceId:item.instanceId,installationId,bundleHash,revision:currentRevision}))}),next={...body,snapshot,snapshotHash:restoreHash(snapshot),parentHash};return readTeamConfigurationRevision({...next,hash:restoreHash(next)})}
 const target=revision(f.target,oldId,'a'.repeat(64),null),current=revision(f.current,newId,'b'.repeat(64),target.hash)
 const {comparisonHash:_,...previous}=f.comparison,body={...previous,target,current:current.snapshot,currentRevisionHash:current.hash,...compareTeamConfiguration(current.snapshot,target.snapshot)},comparison={...body,comparisonHash:restoreHash(body)}
 const version=(installationId:string,resourceVersion:string,bundleHash:string,availability:'enabled'|'disabled')=>({installationId,resourceVersion,bundleHash,nativeName:'restorable-skill',resourceId:'method',installationVersion:2,trustHash:null,publisher:null,availability,availabilityVersion:1})
 const changes=items.map(item=>({loadId,itemInstanceId:item.instanceId,scope,teamTitle:'研究工作',title:'分析方法 '+item.localId,revision:currentRevision,current:version(newId,'2.0.0','b'.repeat(64),'enabled'),target:version(oldId,'1.0.0','a'.repeat(64),'disabled'),employees:[{id:f.roleId,name:'分析员',version:2}]}))
 const skillAdoptions=[]
 for(let offset=0;offset<changes.length;offset+=100){const rows=changes.slice(offset,offset+100),batch={ownerId:f.ownerId,source:{kind:'select',changes:rows.map(row=>({loadId:row.loadId,itemInstanceId:row.itemInstanceId,targetInstallationId:oldId}))},changes:rows};skillAdoptions.push({...batch,impactDigest:restoreHash(batch)})}
 const prepare={comparison,employees:f.preview.employees,skillAdoptions,blockers:[]},preview=readTeamConfigurationRestorePreview({...prepare,previewHash:restoreHash(prepare)}),request={...f.request,previewHash:preview.previewHash}
 const receipt=(request:TeamConfigurationRestoreConfirm)=>{const old=f.receipt(request),result=revision(old.result,oldId,'a'.repeat(64),current.hash),{receiptHash:_,...prior}=old,body={...prior,target,result,base:{revisionHash:current.hash,snapshotHash:current.snapshotHash}};return readTeamConfigurationRestoreReceipt({...body,receiptHash:restoreHash(body)})}
 return {...f,target,current,comparison,preview,request,receipt}
}

export function restoreKnowledgeFixture(scope='SOC',count=25,bindings=false){
 const f=restoreFixture(scope),origins=Array.from({length:count},(_,i)=>restoreId(5000+i))
 const added=restoreId(9000),removed=restoreId(9001)
 const revision=(prior:typeof f.target,current:boolean,parentHash:string|null)=>{
  const {hash:_,...old}=prior,resources=origins.flatMap((id,i)=>[{resourceId:id,spec:{title:'包原知识 '+i,sourceId:'guide_'+i,sourceVersion:'c'.repeat(64),scopeIds:[scope]}},{resourceId:restoreId((current?8000:7000)+i),spec:{title:'员工规则 '+i,sourceId:'knowledge_'+restoreId(6000+i),sourceVersion:(current?'b':'a').repeat(64),scopeIds:[scope]}}])
  const employees:TeamConfigurationKnowledge['employees']=origins.map((originResourceId,i)=>({roleId:f.roleId,originResourceId,baselineResourceId:originResourceId,resourceId:restoreId((current?8000:7000)+i),copy:{knowledgeId:restoreId(6000+i),version:current?3:2,bytes:17},removed:false}))
  if(bindings){
   const id=current?removed:added
   resources.push({resourceId:id,spec:{title:current?'当前手册':'历史手册',sourceId:current?'guide_current':'guide_previous',sourceVersion:'c'.repeat(64),scopeIds:[scope]}})
   employees.push({roleId:f.roleId,originResourceId:id,baselineResourceId:id,resourceId:id,copy:null,removed:false})
  }
  const snapshot=readTeamConfigurationComposition({...prior.snapshot,employees:[{roleId:f.roleId,definition:{...('employees'in prior.snapshot?prior.snapshot.employees[0]!.definition:{}),knowledge:employees.map(row=>row.originResourceId)}}],knowledge:{resources,packages:[],employees}})
  const body={...old,snapshot,snapshotHash:restoreHash(snapshot),parentHash};return readTeamConfigurationRevision({...body,hash:restoreHash(body)})
 }
 const target=revision(f.target,false,null),current=revision(f.current,true,target.hash),{comparisonHash:_,...old}=f.comparison,body={...old,target,current:current.snapshot,currentRevisionHash:current.hash,...compareTeamConfiguration(current.snapshot,target.snapshot)},comparison={...body,comparisonHash:restoreHash(body)}
 const knowledgeSelections=origins.map((originResourceId,i)=>({roleId:f.roleId,originResourceId,resourceId:restoreId(7000+i),revision:2,available:i!==0,stateHash:'d'.repeat(64)}))
 if(bindings)for(const id of [added,removed])knowledgeSelections.push({roleId:f.roleId,originResourceId:id,resourceId:id,revision:0,available:id===added,stateHash:'d'.repeat(64)})
 const prepare={comparison,employees:f.preview.employees,knowledgeSelections,blockers:[]},preview=readTeamConfigurationRestorePreview({...prepare,previewHash:restoreHash(prepare)}),request={...f.request,previewHash:preview.previewHash}
 const receipt=(request:TeamConfigurationRestoreConfirm)=>{const old=f.receipt(request),result=revision(old.result,false,current.hash),{receiptHash:_,...previous}=old,body={...previous,target,result,base:{revisionHash:current.hash,snapshotHash:current.snapshotHash}};return readTeamConfigurationRestoreReceipt({...body,receiptHash:restoreHash(body)})}
 return {...f,target,current,comparison,preview,request,receipt}
}

export function restorePackageKnowledgeFixture(count=25){
 const f=restoreFixture(),adoption=knowledgeAdoptionFixture(count),{items,candidates}=adoption.directory
 const packages=[{loadId:adoption.loadId,contentId:restoreId(104),contentHash:'c'.repeat(64),templateId:'restorable-knowledge',templateVersion:'1.0.0',mappingHash:'d'.repeat(64),items:items.map((item,i)=>({localId:'guide-'+i,instanceId:item.itemInstanceId,kind:'knowledge',version:'1.0.0',required:true,skipped:false,carriedFrom:null})),relations:[],entrypoints:[]}]
 const revision=(prior:typeof f.target,current:boolean,parentHash:string|null)=>{
  const {hash:_,...old}=prior,resources=items.map((item,i)=>current?candidates[i*2+1]!:item.original)
  const snapshot=readTeamConfigurationComposition({...prior.snapshot,packages,knowledge:{resources:resources.map(r=>({resourceId:r.id,spec:{title:r.title,sourceId:r.sourceId,sourceVersion:r.sourceVersion,scopeIds:r.scopeIds}})),packages:items.map((item,i)=>({loadId:item.loadId,itemInstanceId:item.itemInstanceId,resourceId:resources[i]!.id})),employees:[]}})
  const body={...old,snapshot,snapshotHash:restoreHash(snapshot),parentHash};return readTeamConfigurationRevision({...body,hash:restoreHash(body)})
 }
 const target=revision(f.target,false,null),current=revision(f.current,true,target.hash),{comparisonHash:_,...old}=f.comparison,body={...old,target,current:current.snapshot,currentRevisionHash:current.hash,...compareTeamConfiguration(current.snapshot,target.snapshot)},comparison={...body,comparisonHash:restoreHash(body)}
 const changes=items.map((item,i)=>({...item,current:candidates[i*2+1]!,revision:1,target:item.original,currentPublishedVersion:'2.0.0',targetPublishedVersion:'1.0.0',available:i!==0,employees:[],stateHash:'d'.repeat(64)}))
 const batch={ownerId:f.ownerId,source:{kind:'select',changes:changes.map(c=>({loadId:c.loadId,itemInstanceId:c.itemInstanceId,targetResourceId:c.target.id}))},changes},packageKnowledgeAdoptions=[{...batch,impactDigest:restoreHash(batch)}]
 const prepare={comparison,employees:f.preview.employees,packageKnowledgeAdoptions,blockers:[]},preview=readTeamConfigurationRestorePreview({...prepare,previewHash:restoreHash(prepare)}),request={...f.request,previewHash:preview.previewHash}
 const receipt=(request:TeamConfigurationRestoreConfirm)=>{const old=f.receipt(request),result=revision(old.result,false,current.hash),{receiptHash:_,...previous}=old,body={...previous,target,result,base:{revisionHash:current.hash,snapshotHash:current.snapshotHash}};return readTeamConfigurationRestoreReceipt({...body,receiptHash:restoreHash(body)})}
 return {...f,target,current,comparison,preview,request,receipt}
}

export function restoreApplicationsFixture(count=25,selections=false){
 const f=restoreFixture(),first=restoreId(200),second=restoreId(201),ids=Array.from({length:count},(_,i)=>restoreId(4000+i)),application='example.apps/logs'
 const definition={format:'teloa.application/v1',identity:{namespace:'example.apps',name:'logs'},version:'1.0.0',title:'日志查询',description:'查询日志',authentication:{kind:'bearer'},capabilities:{kind:'http',restrictedHttp:false,operations:[{id:'search',title:'查询',description:'读取记录',effect:'read',method:'GET',path:'/search',parameters:[]}]},companionSkills:[]}
 const revision=(prior:typeof f.target,current:boolean,parentHash:string|null)=>{
  const {hash:_,...old}=prior,base='employees'in f.target.snapshot?f.target.snapshot.employees[0]!.definition:undefined
  const snapshot=readTeamConfigurationComposition({...prior.snapshot,employees:ids.map((id,i)=>({roleId:id,definition:{...base,name:'分析员 '+(i+1)}})),applications:{connections:[{id:first,libraryEntryId:restoreId(202),name:current?'生产日志新名称':'生产日志',environment:'生产',baseUrl:'https://logs.example.com',network:'public',definition},{id:second,libraryEntryId:restoreId(202),name:'验证日志',environment:'验证',baseUrl:'https://test.example.com',network:'public',definition}].filter(c=>!selections||!current||c.id===second),employees:ids.map(roleId=>({roleId,connections:selections&&current?[second]:[first,second],defaults:[{application,connectionId:current?second:first}]}))}})
  const body={...old,snapshot,snapshotHash:restoreHash(snapshot),parentHash};return readTeamConfigurationRevision({...body,hash:restoreHash(body)})
 }
 const target=revision(f.target,false,null),current=revision(f.current,true,target.hash),{comparisonHash:_,...old}=f.comparison,body={...old,target,current:current.snapshot,currentRevisionHash:current.hash,...compareTeamConfiguration(current.snapshot,target.snapshot)},comparison={...body,comparisonHash:restoreHash(body)},keys=comparison.differences.map(d=>d.key).sort()
 const applicationConfiguration={keys,stateHash:'c'.repeat(64),connections:selections?[]:[{id:first,version:2}],...selections?{selections:applicationRestoreSelections(comparison,keys).map((s,i)=>({...s,version:1,ready:i!==0}))}:{},defaults:applicationRestoreDefaults(comparison,keys).map((d,i)=>({...d,ready:i!==0})),employees:applicationRestoreRoles(comparison,keys).map(r=>({roleId:r.roleId,version:2,state:'active',pause:r.connectionChanged}))}
 const prepare={comparison,employees:[],applicationConfiguration,blockers:[]},preview=readTeamConfigurationRestorePreview({...prepare,previewHash:restoreHash(prepare)}),request={...f.request,previewHash:preview.previewHash}
 const receipt=(request:TeamConfigurationRestoreConfirm)=>{const old=f.receipt(request),result=revision(old.result,false,current.hash),{receiptHash:_,...previous}=old,body={...previous,target,result,base:{revisionHash:current.hash,snapshotHash:current.snapshotHash},pausedRoleIds:selections?[]:ids};return readTeamConfigurationRestoreReceipt({...body,receiptHash:restoreHash(body)})}
 return {...f,target,current,comparison,preview,request,receipt}
}

export function restoreApplicationAdoptionsFixture(count=25,mode:'remove'|'add'|'replace'='remove'){
 const f=restoreFixture(),adoption=applicationAdoptionFixture(count),items=adoption.directory.items
 const packages=[{loadId:adoption.loadId,contentId:restoreId(20),contentHash:'a'.repeat(64),templateId:'restorable-applications',templateVersion:'1.0.0',mappingHash:'d'.repeat(64),items:items.map((item,i)=>({localId:'logs-'+i,instanceId:item.itemInstanceId,kind:'application',version:'1.0.0',required:true,skipped:false,carriedFrom:null})),relations:[],entrypoints:[]}]
 const old=mode==='remove'?items.map(i=>i.original):adoption.candidates,next=mode==='add'?items.map(i=>i.original):mode==='remove'?adoption.candidates:adoption.candidates.map((r,i)=>({...r,contentId:restoreId(30),contentHash:'e'.repeat(64),libraryEntryId:restoreId(3000+i),definition:{...r.definition,version:'3.0.0'}}))
 const revision=(prior:typeof f.target,current:boolean,parentHash:string|null)=>{
  const {hash:_,...previous}=prior,resources=current?next:old,snapshot=readTeamConfigurationComposition({...prior.snapshot,packages,employees:'employees'in f.target.snapshot?f.target.snapshot.employees:[],applicationAdoptions:items.flatMap((item,i)=>resources[i]===item.original?[]:[{loadId:item.loadId,itemInstanceId:item.itemInstanceId,target:resources[i]}])})
  const body={...previous,snapshot,snapshotHash:restoreHash(snapshot),parentHash};return readTeamConfigurationRevision({...body,hash:restoreHash(body)})
 }
 const target=revision(f.target,false,null),current=revision(f.current,true,target.hash),{comparisonHash:_,...prior}=f.comparison,body={...prior,target,current:current.snapshot,currentRevisionHash:current.hash,...compareTeamConfiguration(current.snapshot,target.snapshot)},comparison={...body,comparisonHash:restoreHash(body)}
 const applicationAdoptions=items.map((item,i)=>({...item,revision:2,current:next[i]!,target:old[i]!,employees:[{roleId:f.roleId,name:'分析员',version:2,ready:i!==0}],stateHash:'d'.repeat(64)})),prepare={comparison,employees:[],applicationAdoptions,blockers:[]},preview=readTeamConfigurationRestorePreview({...prepare,previewHash:restoreHash(prepare)}),request={...f.request,previewHash:preview.previewHash}
 const receipt=(request:TeamConfigurationRestoreConfirm)=>{const previous=f.receipt(request),result=revision(previous.result,false,current.hash),{receiptHash:_,...rest}=previous,body={...rest,target,result,base:{revisionHash:current.hash,snapshotHash:current.snapshotHash}};return readTeamConfigurationRestoreReceipt({...body,receiptHash:restoreHash(body)})}
 return {...f,target,current,comparison,preview,request,receipt}
}
