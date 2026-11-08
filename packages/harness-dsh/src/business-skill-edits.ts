import {WorkError,isRecord} from '@teloa/contract'
import type {BusinessSkillEditService,SkillAdoptionManagement} from '@teloa/backend'
import type {SkillEditPorts,SkillEditResult} from './skill-edit-tools.ts'

export const businessSkillReadEndpoint='business-skill-edits/get'
export function createBusinessSkillEditHandler(ports:Pick<SkillEditPorts,'owner'|'selection'|'availability'|'admitText'>&{service:()=>Promise<Pick<BusinessSkillEditService,'read'|'save'>>}){
 return async(endpoint:string,payload:unknown,signal:AbortSignal,management:SkillAdoptionManagement):Promise<SkillEditResult>=>{
  if(!['skill-edits/get','skill-edits/save',businessSkillReadEndpoint].includes(endpoint))throw new WorkError('teloa/not-found','未提供此业务技能编辑接口。')
  const checked={scope:management.scope,assertCurrent:async()=>{signal.throwIfAborted();await management.assertCurrent()}}
  await checked.assertCurrent();ports.admitText(JSON.stringify(payload))
  const service=await ports.service(),write=endpoint==='skill-edits/save',snapshot=await(write?service.save(ports.owner,payload,checked):service.read(ports.owner,payload,checked)),installation=snapshot.installation
  const [selection,availability]=await Promise.all([ports.selection('skill-selections/get',{nativeName:installation.native.name},signal),ports.availability('skill-availability/get',{installationId:installation.id},signal)])
  if(!isRecord(selection)||!isRecord(availability)||selection.ownerId!==ports.owner||selection.nativeName!==installation.native.name||typeof selection.installationId!=='string'||!Number.isSafeInteger(selection.version)||Number(selection.version)<1||availability.ownerId!==ports.owner||availability.installationId!==installation.id||!['enabled','disabled'].includes(String(availability.availability))||snapshot.business.scope!==management.scope)throw new WorkError('teloa/invalid-host-response','技能身份、业务采用或可用状态不一致。')
  const selected=selection.installationId===installation.id,available=availability.availability as 'enabled'|'disabled'
  const result:SkillEditResult={schema:'teloa.skill-result/v1',sessionId:'',operation:write?'edit':'get',skill:{id:installation.source.resourceId,ownerId:ports.owner,nativeName:installation.native.name,installationId:installation.id,contentId:installation.source.kind==='industry-public'?installation.source.sourceContentId:installation.source.contentId,title:snapshot.title,description:snapshot.description,version:installation.source.resourceVersion,state:selected?available:'saved',availability:available,selected,private:true},body:snapshot.body,selection:{installationId:selection.installationId,version:Number(selection.version)},expectedBundleHash:installation.bundleHash,business:snapshot.business,...(snapshot.requestId?{requestId:snapshot.requestId}:{})}
  await checked.assertCurrent();ports.admitText(JSON.stringify(result));return result
 }
}
export type BusinessSkillEditHandler=ReturnType<typeof createBusinessSkillEditHandler>
