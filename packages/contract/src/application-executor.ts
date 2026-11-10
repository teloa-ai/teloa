import {applicationFields} from './application-access.ts'
import {WorkError} from './work-error.ts'

/** 浏览器仅获知运行节点是否就绪；内部地址、控制令牌和镜像配置不进入此接口。 */
export type ApplicationExecutorStatus={state:'ready'|'unconfigured'|'unavailable'}
export function readApplicationExecutorStatus(input:unknown):ApplicationExecutorStatus{
 const row=applicationFields(input,['state'])
 if(row.state!=='ready'&&row.state!=='unconfigured'&&row.state!=='unavailable')throw new WorkError('teloa/invalid-input','运行节点状态格式不正确。')
 return {state:row.state}
}
