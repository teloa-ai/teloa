import type {MarketCatalogConnectorEntry} from './market-catalog.ts'
import {industryUpdateCanonical} from './industry-update-compare.ts'
import {isRecord} from './resources.ts'
import {WorkError} from './work-error.ts'

/** 仅表示已保存过认证值，不表示上游认证成功；摘要不包含密钥材料。 */
export type ManagedMcpCredentialState={digest:string;definitionDigest:string;stored:boolean;pending:boolean}
export function readManagedMcpCredentialState(value:unknown):ManagedMcpCredentialState{
 if(!isRecord(value)||Object.keys(value).some(key=>!['digest','definitionDigest','stored','pending'].includes(key))||typeof value.digest!=='string'||!/^[a-f0-9]{64}$/.test(value.digest)||typeof value.definitionDigest!=='string'||!/^[a-f0-9]{64}$/.test(value.definitionDigest)||typeof value.stored!=='boolean'||typeof value.pending!=='boolean'||value.pending&&value.stored)throw new WorkError('teloa/invalid-input','MCP 认证保存状态格式不正确。')
 return {digest:value.digest,definitionDigest:value.definitionDigest,stored:value.stored,pending:value.pending}
}
/** 浏览器和服务端共同固定用户填写时的目标与认证映射，显示文案不改变认证范围。 */
export function managedMcpCredentialDefinition(entry:MarketCatalogConnectorEntry):string{
 const {recipe,auth,serverName}=entry.connector
 const authentication=auth.kind==='secret'?{kind:auth.kind,vars:auth.vars.map(variable=>Object.fromEntries(Object.entries(variable).filter(([key])=>key!=='label'&&key!=='userLabel')))}:auth
 return industryUpdateCanonical({schema:'teloa.mcp-credentials/v1',catalogId:entry.id,serverName,recipe,authentication})
}
