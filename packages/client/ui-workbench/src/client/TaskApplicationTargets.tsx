import {useMemo} from 'react'
import {WorkError} from '@teloa/contract'
import type {TaskApplicationTargetsApi} from './task-application-targets-api.js'
import type {PreviewTask} from './task-preview.js'
import {ApplicationTargetsEditor,type ApplicationTargetEditorApi} from './ApplicationTargetsEditor.js'

export function TaskApplicationTargets({api,task,changed}:{api:TaskApplicationTargetsApi;task:PreviewTask;changed?:()=>void}){
 const editor=useMemo<ApplicationTargetEditorApi>(()=>({
  get:async id=>{const {configuration,candidates,taskVersion}=await api.get(id);return {configuration:{id:configuration.taskId,version:configuration.version,targets:configuration.targets,basisVersion:taskVersion},candidates}},
  change:configuration=>{if(configuration.basisVersion===undefined)throw new WorkError('teloa/version-conflict','请先读取当前任务。');return api.change(configuration.id,configuration.basisVersion,configuration.version,configuration.targets)},
  pending:()=>{const request=api.pending();return request?{id:request.taskId}:undefined},retry:api.retry,
 }),[api])
 return <ApplicationTargetsEditor api={editor} id={task.id} kind="task" unavailable={task.state==='completed'||task.state==='cancelled'}
  {...task.version===undefined?{}:{basisVersion:task.version}} {...changed?{changed}:{}}/>
}
