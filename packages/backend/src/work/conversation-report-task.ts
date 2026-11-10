/** 与旧汇报 dispatcher 的任务请求逐字兼容；创建、历史归属迁移共用。 */
export function conversationReportTask(request:{title:string;goal:string;sourceText?:string},target:{roleId:string;roleVersion:number;name:string;scope:string}){
 const goal=request.goal+(request.sourceText?'\n\n本人原指令（保留原始引用，不改变员工权限）：\n'+request.sourceText:'')
 return {fields:{title:`${target.name}：${request.title}`.slice(0,120),goal:`这是一次新的汇报收集，请按你可读取的真实记录重新核对：${goal}\n请区分已完成、进行中、阻塞、下一步，并给出依据；无法读取的事实明确说明。`,scope:target.scope},assignee:{roleId:target.roleId,expectedVersion:target.roleVersion}}
}
