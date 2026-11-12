import {hasWorkspacePaths,workspacePathsUnsafeTool,workspacePathSchema,type TaskToolArgumentRule,runContextMode,runContextToolNames,readAnalysisSelfAuthorizedTools,runAnalysisSelfAuthorizedTools} from '@teloa/contract'
import type {TaskRun} from '@teloa/backend'
import type {PromptAssembly} from '@deepseek-ai/dsh-system-prompt'
import {selfAuthorizedToolNames} from './self-authorized-tools.ts'
import {groupAttachToolName} from './group-attach-tool.ts'
import {groupReactToolName} from './group-react-tool.ts'
import {groupMentionToolName} from './group-mention-tool.ts'
import {roleDailyDigestToolNames} from './role-daily-log.ts'
import {teamDelegationTools,employeeHostToolIssue} from './role-tool-grants.ts'
import {taskRunPlanReportOccurrence} from './task-run-group-publisher.ts'

export type RunToolApplicability={group:boolean;digest:boolean;report?:boolean;context?:boolean;text?:boolean;employee?:boolean;selfAuthorizedTools?:readonly string[];scopedFiles?:boolean;fileRules?:readonly TaskToolArgumentRule[]|undefined}
const groupRunToolNames:readonly string[]=[groupAttachToolName,groupReactToolName,groupMentionToolName]
const scopedWriteGuidance='Create a new authorized destination directly with write. Reading or probing a destination, including existence checks, overwrite pre-reads and read-back verification, requires read permission for that path; write permission alone does not authorize it. Before replacing an existing file, read its current version only when that read is authorized. Keep the filesystem observation precondition: if write cannot safely proceed because the destination already exists or has not been observed, stop without reading or probing the destination outside the read authorization. Use edit only within both read and write authorization.'

/** 父运行与真实子会话共用固定Run的适用范围，不从工具名或模型正文猜测。 */
export function runToolApplicability(run:Pick<TaskRun,'groupContext'|'inputText'>&Partial<Pick<TaskRun,'analysisScope'|'contextMode'|'argumentRules'|'roleId'|'roleSnapshot'>>,digest:boolean,text=false):RunToolApplicability{
 const auxiliary=text?runAnalysisSelfAuthorizedTools(run.analysisScope):[]
 return {fileRules:run.argumentRules,scopedFiles:hasWorkspacePaths(run.argumentRules),group:run.groupContext!==undefined,context:run.contextMode===runContextMode,digest,report:taskRunPlanReportOccurrence(run)!==undefined,text,employee:typeof run.roleId==='string'&&run.roleSnapshot?.kind!=='twin',...(auxiliary.length?{selfAuthorizedTools:auxiliary}:{})}
}
export function runToolNames(allowedTools:readonly string[],applicable:RunToolApplicability):Set<string>{
 const safe=(names:readonly string[])=>new Set(names.filter(name=>!applicable.scopedFiles||!workspacePathsUnsafeTool(name)))
 if(applicable.text)return safe(readAnalysisSelfAuthorizedTools(applicable.selfAuthorizedTools))
 if(applicable.digest)return safe(roleDailyDigestToolNames)
 const inapplicable=new Set<string>([...(applicable.context?[]:runContextToolNames),...(applicable.group?[]:groupRunToolNames.filter(name=>!applicable.report||name!==groupAttachToolName&&name!==groupMentionToolName)),...roleDailyDigestToolNames])
 const keep=new Set<string>([...allowedTools,...selfAuthorizedToolNames].filter(name=>!inapplicable.has(name)&&(!applicable.scopedFiles||!workspacePathsUnsafeTool(name))&&(!applicable.employee||!employeeHostToolIssue(name))))
 if(!applicable.employee&&!applicable.scopedFiles&&allowedTools.some(name=>name.startsWith('mcp__playwright-mcp__')))keep.add('mcp__playwright-mcp__browser_close')
 return keep
}

/** 最终白名单覆盖子会话自有和迟注册schema；同时撤下不再可调用的工具说明。 */
export function filterRunToolAssembly(assembly:PromptAssembly,keep:ReadonlySet<string>,fileRules?:readonly TaskToolArgumentRule[]):PromptAssembly{
 const permitted=(name:string)=>{const tool=name.match(/^tool:([^:]+)(?::.*)?$/)?.[1];return tool===undefined||keep.has(tool)}
 const team=teamDelegationTools.some(name=>keep.has(name))
 return {...assembly,tools:assembly.tools.filter(tool=>keep.has(tool.name)).map(tool=>{const restriction=workspacePathSchema(fileRules??[],tool.name);if(!restriction)return tool;const parameters=tool.parameters as {type:'object';properties:Record<string,any>};if(tool.name==='present'){const files=parameters.properties.files;return {...tool,parameters:{...parameters,properties:{...parameters.properties,files:{...files,items:{...files.items,properties:{...files.items.properties,path:{...files.items.properties.path,...restriction}}}}}}}}return {...tool,parameters:{...parameters,properties:{...parameters.properties,file_path:{...parameters.properties.file_path,...restriction}}}}}),sections:assembly.sections.filter(section=>permitted(section.name)&&(section.name!=='team:policy'||team)).map(section=>section.name==='tool:write'&&hasWorkspacePaths(fileRules)?{...section,text:scopedWriteGuidance}:section),contexts:assembly.contexts.filter(context=>permitted(context.name))}
}
