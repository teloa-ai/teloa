import {useSyncExternalStore} from 'react'
import {applicationProgramDigest,type ApplicationConnection,type ApplicationDefinition} from '@teloa/contract'
import type {ApplicationAccessApi} from './application-access-api.js'
import {useI18n} from './i18n/provider.js'
import {ExecutionNodeStatus} from './ExecutionNodeStatus.js'
import css from './ApplicationAccessPanel.module.css'

export function ApplicationProgramPanel({api,definition,connection,run}:{api:ApplicationAccessApi;definition:ApplicationDefinition;connection:ApplicationConnection|undefined;run:(action:()=>Promise<unknown>)=>Promise<void>}){
 const state=useSyncExternalStore(api.subscribe,api.getSnapshot,api.getSnapshot),{locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 const caps=definition.capabilities;if(caps.kind!=='mcp'||caps.transport!=='stdio')return null
 const digest=connection&&applicationProgramDigest(connection),permission=state.value?.programPermissions?.find(row=>row.connectionId===connection?.id),permitted=permission?.state==='granted'&&permission.digest===digest,disabled=state.saving||state.pending||state.loading||state.executorLoading
 return <section className={css.program} aria-label={c('本地程序准备','Local program preparation')}>
  <h4>{c('本地程序','Local program')}</h4>
  <p>{caps.program.package} · {caps.program.version}</p>
  <ExecutionNodeStatus api={api.executionNode}/>
  {connection&&<>
   <p>{permitted?c('已允许运行此连接的固定程序。','The fixed program is allowed for this connection.'):c('尚未允许运行此连接的程序。','Program execution has not been allowed for this connection.')}</p>
   <p className={css.muted}>{c('运行许可由此连接的使用者共用；每人的账号绑定和工具授权仍需单独配置。首次发现工具会启动程序，并向程序提供当前身份的凭据。','Program permission is shared by users of this connection; accounts and tool grants remain individual. Initial tool discovery starts the program and provides the current identity’s credentials.')}</p>
   {permitted?<><p className={css.muted}>{c('撤销会停止此连接的后续调用并回收运行实例；重新允许后需要重新发现工具并开始新的工作。','Revoking stops further calls and releases this connection’s running instances. Allowing it again requires rediscovering tools and starting new work.')}</p><button type="button" disabled={disabled} onClick={()=>void run(()=>api.change('applications/program-permission',{connectionId:connection.id,expectedVersion:permission.version,digest,action:'revoke'}))}>{c('撤销此连接的程序运行许可','Revoke program permission for this connection')}</button></>:<p>{c('先完成下方身份绑定，再允许程序并发现工具。','Complete an identity binding below, then allow the program and discover its tools.')}</p>}
  </>}
 </section>
}
