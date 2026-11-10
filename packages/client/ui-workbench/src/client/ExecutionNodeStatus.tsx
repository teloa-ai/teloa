import {useEffect,useSyncExternalStore} from 'react'
import type {ExecutionNodeApi} from './execution-node-api.js'
import {useI18n} from './i18n/provider.js'

/** 健康检查只读运行节点，不启动程序、发现工具或变更许可。 */
export function ExecutionNodeStatus({api}:{api:ExecutionNodeApi}){
 const state=useSyncExternalStore(api.subscribe,api.getSnapshot,api.getSnapshot),{locale}=useI18n(),c=(zh:string,en:string)=>locale.startsWith('zh')?zh:en
 useEffect(()=>{void api.refresh().catch(()=>{})},[api,state.generation])
 return <div>
  <p>{c('程序在平台运行节点的隔离容器中执行。使用浏览器的设备无需安装容器环境。','Programs run in isolated containers on the platform execution node. Your browser device does not need a container environment.')}</p>
  <p role="status">{state.executorLoading?c('正在检查运行节点…','Checking execution node…'):state.executor?.state==='ready'?c('运行节点已就绪。','Execution node is ready.'):state.executor?.state==='unconfigured'?c('运行节点尚未配置，请联系管理员完成隔离执行器准备。','The execution node is not configured. Ask an administrator to prepare the isolated executor.'):state.executor?.state==='unavailable'?c('运行节点暂不可用，请联系管理员检查执行器后重试。','The execution node is unavailable. Ask an administrator to check the executor, then retry.'):c('未能读取运行节点状态，请重新检查。','Could not read execution node status. Check again.')}</p>
  <button type="button" disabled={state.executorLoading} onClick={()=>void api.refresh(true).catch(()=>{})}>{c('重新检查运行节点','Check execution node again')}</button>
 </div>
}
