import {useMemo} from 'react'
import type {WorkProject} from '@teloa/contract'
import type {ProjectApplicationTargetsApi} from './project-application-targets-api.js'
import {ApplicationTargetsEditor,type ApplicationTargetEditorApi} from './ApplicationTargetsEditor.js'

export function ProjectApplicationTargets({api,project}:{api:ProjectApplicationTargetsApi;project:WorkProject}){
 const editor=useMemo<ApplicationTargetEditorApi>(()=>({
  get:async id=>{const {configuration,candidates}=await api.get(id);return {configuration:{id:configuration.projectId,version:configuration.version,targets:configuration.targets},candidates}},
  change:configuration=>api.change(configuration.id,configuration.version,configuration.targets),
  pending:()=>{const request=api.pending();return request?{id:request.projectId}:undefined},retry:api.retry,
 }),[api])
 return <ApplicationTargetsEditor api={editor} id={project.id} kind="project" unavailable={project.state==='archived'}/>
}
