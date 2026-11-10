import type {ApplicationPreparationCheck,ApplicationPreparationConnection,ApplicationExecutorStatus} from '@teloa/contract'
import type {IndustryReadinessRow} from './industry-load-api.js'
import type {ReadinessGroupId} from './IndustryReadinessPanel.js'
import css from './IndustryReadinessPanel.module.css'

export function ApplicationReadinessDetails({rows,executor,locale,onOpen}:{rows:IndustryReadinessRow[];executor:ApplicationExecutorStatus|undefined;locale:string;onOpen:(group:ReadinessGroupId,itemInstanceId?:string)=>void}){
 const applications=rows.filter(row=>row.application),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 if(!applications.length)return null
 const states:Record<ApplicationPreparationCheck['state'],string>={employee:c('先准备员工','Prepare the employee first'),connection:c('需要配置当前版本的连接','Configure a connection for this version'),selection:c('员工尚未选用连接','Select a connection for this employee'),configuration:c('连接或授权尚未完成','Complete the connection and permissions'),target:c('需要明确默认连接','Choose a default connection'),ready:c('身份与操作授权已就绪','Identity and operation permissions are ready')}
 const connectionStates:Record<ApplicationPreparationConnection['state'],string>={ready:c('已就绪','Ready'),disabled:c('连接已停用','Connection disabled'),unsupported:c('此鉴权或运行方式尚未支持','Authentication or runtime is not supported'),'program-permission':c('需要允许固定程序运行','Allow the fixed program'),'proxy-credential':c('需要配置代理账号','Configure the proxy account'),binding:c('需要绑定调用账号','Bind a calling identity'),credential:c('账号待确认或已撤销','Confirm or replace the account'),discovery:c('需要按此账号发现工具','Discover tools for this account'),'no-tools':c('已发现，但当前账号没有可用工具','Discovery completed with no available tools'),'required-tools':c('当前目录缺少必需工具','Required tools are missing from the catalog'),operations:c('需要核对并授予操作权限','Review and grant operation permissions')}
 return <div className={css.programs} aria-label={c('应用准备','Application preparation')}>
  <h4>{c('应用准备','Application preparation')}</h4>
  {applications.some(row=>row.application!.local)&&<p role="status">{executor?.state==='ready'?c('运行节点已就绪。','Execution node is ready.'):executor?.state==='unconfigured'?c('运行节点尚未配置，请联系管理员完成隔离执行器准备。','Ask an administrator to configure the isolated executor.'):c('运行节点暂不可用，请检查执行器后重新核对。','Check the unavailable execution node and refresh readiness.')}</p>}
  <p>{c('安装定义、绑定账号和授权操作分别配置。员工使用自己的身份与权限。','Install definitions, bind accounts and grant operations separately. Each employee uses its own identity and permissions.')}</p>
  <ul className={css.applicationRows}>{applications.map(row=><li key={row.itemInstanceId}>
   <div className={css.modelHeader}><strong>{row.title} · v{row.application!.version}</strong><button type="button" className={css.textButton} onClick={()=>onOpen('applications',row.itemInstanceId)}>{c('配置此应用','Configure application')}</button></div>
   <ul>{row.application!.checks.map(check=><li key={check.roleItemId??'owner'}>
    <span>{check.subject?.kind==='owner'?c('本人','Owner'):rows.find(item=>item.itemInstanceId===check.roleItemId)?.title??c('员工','Employee')} · {states[check.state]}</span>
    {(check.state==='employee'||check.state==='selection')&&check.roleItemId&&<button type="button" className={css.textButton} onClick={()=>onOpen('roles',check.roleItemId!)}>{c('查看员工','View employee')}</button>}
    {!!check.connections.length&&<ul>{check.connections.map(connection=><li key={connection.id}>{connection.name} · {!connection.selected&&c('未选用 · ','Not selected · ')}{connectionStates[connection.state]}</li>)}</ul>}
   </li>)}</ul>
  </li>)}</ul>
 </div>
}
