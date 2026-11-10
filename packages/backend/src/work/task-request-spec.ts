import type {taskDefinition} from '@teloa/contract'

/** 默认群与技能不进入请求指纹，兼容只有 title/goal/scope 的历史创建回执。 */
export function taskRequestFields({groupId,skills,...base}:ReturnType<typeof taskDefinition>){
 return {...base,...(groupId===null?{}:{groupId}),...(skills.length?{skills}:{})}
}
export function taskRequestSpec(definition:ReturnType<typeof taskDefinition>,assignee:unknown){
 return {fields:taskRequestFields(definition),assignee}
}
