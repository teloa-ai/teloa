import {WorkError} from './work-error.ts'
import {applicationFields,applicationId,applicationText,applicationVersion,readApplicationConnection,type ApplicationConnection} from './application-access.ts'

/** 目标只选择连接；项目不是调用主体，不保存或授予账号身份。 */
export type ApplicationTarget={application:string;connectionId:string}
export type ProjectApplicationTargets={projectId:string;version:number;targets:ApplicationTarget[]}
export type ProjectApplicationTargetChange={requestId:string;projectId:string;expectedVersion:number;targets:ApplicationTarget[]}
export type ProjectApplicationTargetView={configuration:ProjectApplicationTargets;candidates:ApplicationConnection[]}
export type TaskApplicationTargets={taskId:string;version:number;targets:ApplicationTarget[]}
export type TaskApplicationTargetChange={requestId:string;taskId:string;expectedTaskVersion:number;expectedVersion:number;targets:ApplicationTarget[]}
export type TaskApplicationTargetView={configuration:TaskApplicationTargets;taskVersion:number;candidates:ApplicationConnection[]}
export function readApplicationTargets(value:unknown):ApplicationTarget[]{
 if(!Array.isArray(value)||value.length>128)throw new WorkError('teloa/invalid-input','应用目标数量不正确。')
 const targets=value.map(item=>{const row=applicationFields(item,['application','connectionId']),application=applicationText(row.application,260);if(!application.includes('/'))throw new WorkError('teloa/invalid-input','应用标识不正确。');return {application,connectionId:applicationId(row.connectionId)}}).sort((a,b)=>a.application<b.application?-1:a.application>b.application?1:0)
 if(new Set(targets.map(row=>row.application)).size!==targets.length)throw new WorkError('teloa/invalid-input','同一应用只能选择一个目标。')
 return targets
}
export function readProjectApplicationTargets(value:unknown):ProjectApplicationTargets{
 const row=applicationFields(value,['projectId','version','targets']),version=applicationVersion(row.version,true)
 if(version>2147483647)throw new WorkError('teloa/invalid-input','项目应用配置版本不正确。')
 return {projectId:applicationId(row.projectId),version,targets:readApplicationTargets(row.targets)}
}
export function readProjectApplicationTargetChange(value:unknown):ProjectApplicationTargetChange{
 const row=applicationFields(value,['requestId','projectId','expectedVersion','targets']),configuration=readProjectApplicationTargets({projectId:row.projectId,version:row.expectedVersion,targets:row.targets})
 if(configuration.version===2147483647)throw new WorkError('teloa/conflict','项目应用配置版本已达上限。')
 return {requestId:applicationId(row.requestId),projectId:configuration.projectId,expectedVersion:configuration.version,targets:configuration.targets}
}
export function readProjectApplicationTargetView(value:unknown):ProjectApplicationTargetView{
 const row=applicationFields(value,['configuration','candidates']);if(!Array.isArray(row.candidates))throw new WorkError('teloa/invalid-input','项目应用候选不完整。')
 const candidates=row.candidates.map(readApplicationConnection)
 if(new Set(candidates.map(c=>c.id)).size!==candidates.length||candidates.some(c=>c.state!=='active'))throw new WorkError('teloa/invalid-input','项目应用候选不一致。')
 return {configuration:readProjectApplicationTargets(row.configuration),candidates}
}
export function readTaskApplicationTargets(value:unknown):TaskApplicationTargets{
 const row=applicationFields(value,['taskId','version','targets']),valueOf=readProjectApplicationTargets({projectId:row.taskId,version:row.version,targets:row.targets})
 return {taskId:valueOf.projectId,version:valueOf.version,targets:valueOf.targets}
}
export function readTaskApplicationTargetChange(value:unknown):TaskApplicationTargetChange{
 const row=applicationFields(value,['requestId','taskId','expectedTaskVersion','expectedVersion','targets']),valueOf=readProjectApplicationTargetChange({requestId:row.requestId,projectId:row.taskId,expectedVersion:row.expectedVersion,targets:row.targets})
 return {requestId:valueOf.requestId,taskId:valueOf.projectId,expectedTaskVersion:applicationVersion(row.expectedTaskVersion),expectedVersion:valueOf.expectedVersion,targets:valueOf.targets}
}
export function readTaskApplicationTargetView(value:unknown):TaskApplicationTargetView{
 const row=applicationFields(value,['configuration','taskVersion','candidates']),configuration=readTaskApplicationTargets(row.configuration),view=readProjectApplicationTargetView({configuration:{projectId:configuration.taskId,version:configuration.version,targets:configuration.targets},candidates:row.candidates})
 return {configuration,taskVersion:applicationVersion(row.taskVersion),candidates:view.candidates}
}
