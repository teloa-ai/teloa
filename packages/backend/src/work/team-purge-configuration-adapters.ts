import {WorkError} from '@teloa/contract'
import {teamPurgeManifestEvidenceHash as hash,type TeamPurgeManifest,type TeamPurgeDatabaseRow} from './team-purge-manifests.ts'

/** 清除当前团队的完整配置恢复点，不修改其中引用的独立资源。 */
export const teamPurgeConfigurationAdapters=[
 {
  "table": "teloa_team_configuration_connection_refs",
  "keys": [
   "owner_id",
   "scope",
   "version",
   "connection_id"
  ]
 },
 {
  "table": "teloa_team_configuration_data_source_refs",
  "keys": [
   "owner_id",
   "scope",
   "version",
   "instance_id"
  ]
 },
 {
  "table": "teloa_team_configuration_execution_tool_refs",
  "keys": [
   "owner_id",
   "scope",
   "version",
   "instance_id"
  ]
 },
 {
  "table": "teloa_team_configuration_knowledge_refs",
  "keys": [
   "owner_id",
   "scope",
   "version",
   "resource_id"
  ]
 },
 {
  "table": "teloa_team_configuration_mcp_refs",
  "keys": [
   "owner_id",
   "scope",
   "version",
   "instance_id"
  ]
 },
 {
  "table": "teloa_team_configuration_plan_refs",
  "keys": [
   "owner_id",
   "scope",
   "version",
   "plan_id"
  ]
 },
 {
  "table": "teloa_team_configuration_plan_source_refs",
  "keys": [
   "owner_id",
   "scope",
   "version",
   "plan_id"
  ]
 },
 {
  "table": "teloa_team_configuration_plugin_refs",
  "keys": [
   "owner_id",
   "scope",
   "version",
   "instance_id"
  ]
 },
 {
  "table": "teloa_team_configuration_restores",
  "keys": [
   "owner_id",
   "request_id"
  ]
 },
 {
  "table": "teloa_team_configuration_skill_refs",
  "keys": [
   "owner_id",
   "scope",
   "version",
   "installation_id"
  ]
 },
 {
  "table": "teloa_team_configuration_heads",
  "keys": [
   "owner_id",
   "scope"
  ]
 },
 {
  "table": "teloa_team_configuration_revisions",
  "keys": [
   "owner_id",
   "scope",
   "version"
  ]
 }
] as const
for(const a of teamPurgeConfigurationAdapters){Object.freeze(a.keys);Object.freeze(a)}Object.freeze(teamPurgeConfigurationAdapters)
export function teamPurgeConfigurationRows(manifest:TeamPurgeManifest):TeamPurgeDatabaseRow[]{
 const known=new Map<string,readonly string[]>(teamPurgeConfigurationAdapters.map(a=>[a.table,a.keys]))
 return manifest.body.database.rows.filter(r=>r.action==='purge'&&known.has(r.table)).map(r=>{
  if(Object.keys(r.key).sort().join(',')!==[...known.get(r.table)!].sort().join(',')||'owner_id'in r.key&&r.key.owner_id!==manifest.body.ownerId||'scope'in r.key&&r.key.scope!==manifest.body.scope)throw new WorkError('teloa/invalid-input','配置历史清除主键或范围不正确。')
  return r
 })
}
export function teamPurgeConfigurationReceiptSelection(manifest:TeamPurgeManifest){const rows=teamPurgeConfigurationRows(manifest);return {ownerId:manifest.body.ownerId,requestId:manifest.body.requestId,step:'configuration-history/v1' as const,manifestHash:manifest.manifestHash,selectionHash:hash(rows),deletedCount:rows.length}}
