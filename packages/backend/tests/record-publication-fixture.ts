import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import type {Pool} from 'pg'
import * as api from '../src/index.ts'
import {businessObjectReference,type BusinessObjectSnapshot} from '@teloa/contract'
import {BusinessDefinitionSourceReader} from '../src/work/business-definition-source.ts'
import {ProjectEmployeeService} from '../src/work/project-employees.ts'
import {ProjectRuntimeService,type ProjectRuntimeActor} from '../src/work/project-runtime.ts'
import {registerProjectArtifactAccess} from '../src/work/project-artifact-access.ts'

export const recordReference=(record:BusinessObjectSnapshot)=>businessObjectReference({scope:record.scope,type:record.type,id:record.id,version:record.version,snapshotHash:record.snapshotHash})
export async function recordPublicationFixture(pool:Pool,t:{after:(fn:()=>unknown)=>void},owner:string=randomUUID()){
 const identity={id:randomUUID,now:()=>new Date().toISOString()},actor={ownerId:owner,scopeIds:[] as string[]},unavailable=async():Promise<never>=>{throw Error('不读取外部来源')}
 const drafts=new api.BusinessConfigurationDraftService(pool,identity),store=new api.BusinessConfigurationStore(pool),definitions=new BusinessDefinitionSourceReader({get:unavailable,getInTransaction:unavailable},{get:unavailable,getInTransaction:unavailable,listInTransaction:async()=>({items:[],hasMore:false})},{activeSourceIds:unavailable},undefined,store)
 const configuration=new api.BusinessConfigurationService(pool,identity,{drafts,store,definitions,runtime:new api.BusinessRuntimeService(pool,identity),spaces:new api.BusinessSpaceService(pool,identity)}),configurationPreview=new api.BusinessConfigurationPreviewService(pool,drafts,definitions,identity)
 let draft=await drafts.begin(actor,{requestId:randomUUID(),title:'记录发布验收'})
 const scope=draft.scope,definition={format:'teloa.business-object-type/v1',id:'ticket',version:'1.0.0',domain:scope,title:'工单',unit:'条',lead:'固定记录',sourceId:draft.candidate.sources[0]!.sourceId,fields:[{name:'status',label:'状态',from:'状态',type:'text',required:true},{name:'count',label:'数量',from:'数量',type:'number',required:false},{name:'checked',label:'已核对',from:'已核对',type:'boolean',required:false},{name:'related',label:'关联工单',from:'关联工单',type:'reference',referenceType:'ticket',required:false}]}
 draft=await drafts.revise(actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,patch:{upsertDefinitions:[{kind:'object-type',definition}],upsertPages:[{id:'records',title:'工单',kind:'records',objectType:'ticket',fields:['status','count','checked'],allowCreate:true,allowEdit:true,allowArchive:true}],homePageId:'records'}})
 await configuration.apply(actor,{requestId:randomUUID(),draftId:draft.id,expectedRevision:draft.revision,expectedBaseVersion:0,previewReceipt:(await configurationPreview.preview(actor,{draftId:draft.id,expectedRevision:draft.revision})).receipt});actor.scopeIds=[scope]
 const records=new api.BusinessRecordService(pool,identity,{definitions,warehouse:new api.BusinessWarehouseService(pool,identity),references:new api.BusinessSnapshotReferenceService(pool,identity)}),projects=new api.ProjectService(pool,identity),members=new ProjectEmployeeService(pool),roles=new api.RoleService(pool,identity)
 const role=await roles.create(owner,{requestId:randomUUID(),fields:{name:'目标员工',kind:'employee',scopes:[scope],duty:'读取明确发布',dataScope:'已授权资料',executionScope:'已授权工具',skills:[],knowledge:[],responsibility:{triggers:[],autonomousActions:[],confirmationPoints:[],escalationRules:[],deliveryChecks:[]}}})
 const project=async(title:string)=>projects.create(owner,{requestId:randomUUID(),fields:{scope,title,goal:'核对发布',state:'planning',dueDate:null,links:[],references:[]}}),origin=await project('来源项目'),target=await project('目标项目')
 await members.change(owner,{requestId:randomUUID(),projectId:origin.id,expectedRevision:0,changes:[{roleId:role.id,state:'active'}]});await members.change(owner,{requestId:randomUUID(),projectId:target.id,expectedRevision:0,changes:[{roleId:role.id,state:'active'}]})
 const actors=new Map<string,ProjectRuntimeActor>(),originSession=randomUUID(),teamSession=randomUUID(),targetSession=randomUUID()
 for(const id of [originSession,teamSession,targetSession])actors.set(id,{sessionId:id,title:'记录发布工作',scope,scopes:[scope],kind:'ordinary',submitted:false,running:false})
 const runtime=new ProjectRuntimeService(pool,identity,{inspect:async(owned,id)=>{assert.equal(owned,owner);assert.ok(actors.has(id));return actors.get(id)!}}),resources=new api.ResourceService(pool,{list:async()=>({schema:'teloa.reference-list/v1',references:[]}),read:unavailable,current:unavailable},identity)
 t.after(()=>runtime.dispose());t.after(registerProjectArtifactAccess(owner,runtime,resources))
 await runtime.bind(owner,{requestId:randomUUID(),sessionId:originSession,projectId:origin.id,expectedVersion:0,memoryMode:'off'});await runtime.bind(owner,{requestId:randomUUID(),sessionId:targetSession,projectId:target.id,expectedVersion:0,memoryMode:'off'})
 const prepared=await runtime.prepare(owner,{sessionId:originSession,messageId:randomUUID(),query:'创建项目记录'});assert.ok(prepared);await runtime.recordUsed(owner,{manifestId:prepared.manifestId,generation:prepared.binding.generation,promptHash:'a'.repeat(64),stage:'dispatched'})
 for(const id of [teamSession,targetSession])actors.set(id,{...actors.get(id)!,kind:'employee',roleId:role.id,roleKind:'employee',roleVersion:role.version})
 const record=await records.create({...actor,sessionId:originSession},{requestId:randomUUID(),scope,type:'ticket',title:'调查工单第一版',summary:'本次发布仅包含这份工单。',fields:[{name:'status',value:'待核对'},{name:'count',value:12},{name:'checked',value:false}]})
 const readRecord:api.ArtifactPublicationRecordReader=(db,owned,ref)=>records.publicationSourceInTransaction(db,{ownerId:owned,scopeIds:actor.scopeIds},ref),publications=new api.ArtifactPublicationService(pool,identity,undefined,readRecord),artifacts=new api.ArtifactService(pool,identity,async(owned,source)=>{assert.equal(owned,owner);return {source,sessionIds:[source.id]}}),inputs=new api.ArtifactAvailabilityService(pool,identity.now)
 const current=await configuration.current(actor,{scope});assert.ok(current)
 const pages=new api.BusinessConfigurationPageService(pool,identity,{drafts,store,definitions,executor:{schema:'public',execute:unavailable}})
 return {owner,actor,scope,identity,record,records,readRecord,publications,artifacts,inputs,projects,members,role,origin,target,runtime,actors,originSession,teamSession,targetSession,current,pages}
}
