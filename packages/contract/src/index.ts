export * from './browser-crypto.mjs'
export * from './industry-unload.ts'
export * from './market-category-configuration.ts'
export * from './market-resource-identity.ts'
export * from './market-library.ts'
export * from './skill-adoptions.ts'
export * from './market-module-catalog.ts'
export {isMarketCategoryKey,type MarketTaxonomyDimension} from './market-taxonomy.ts'
export * from './tasks.ts'
export type {ConversationDirectoryPage,ConversationDirectoryPageRequest} from './conversation-directory-page.ts'
export * from './devices.ts'
export * from './assistant-channel.ts'
export * from './external-harness.ts'
export * from './projects.ts'
export * from './project-employees.ts'
export * from './project-context.ts'
export * from './task-runs.ts'
export * from './business-data.ts'
export * from './business-spaces.ts'
export * from './business-scopes.ts'
export * from './roles.ts'
export * from './model-policy.ts'
export * from './collaboration.ts'
export * from './group-work-links.ts'
export * from './group-attachments.ts'
export * from './group-reactions.ts'
export * from './group-routing.ts'
export * from './group-message-relation.ts'
export * from './group-reading.ts'
export * from './group-mentions.ts'
export * from './group-messages.ts'
export * from './group-message-sources.ts'
export * from './personal-profile.ts'
export * from './group-work-inputs.ts'
export * from './web-access.ts'
export * from './resource-history.ts'
export * from './artifact-files.ts'
export * from './resources.ts'
export * from './resource-adoption.ts'
export * from './task-materials.ts'
export * from './task-handoffs.ts'
export * from './knowledge.ts'
export * from './employee-knowledge.ts'
export * from './conversation-changes.ts'
export * from './execution-session-identity.ts'
export * from './session-capabilities.ts'
export * from './resource-recovery.ts'
export * from './work-error.ts'
export * from './security-actions.ts'
export * from './industry-definitions.ts'
export * from './grok-recipe.ts'
export * from './business-definitions.ts'
export * from './role-conversation-prompt.ts'
export * from './business-views-v2.ts'
export {businessObjectTypeFormatV2,businessObjectTypeV2LegacyShape,readBusinessObjectTypeDefinitionV2,readBusinessObjectTypeDefinitionVersioned,type BusinessObjectTypeDefinitionV2} from './business-definitions-v2.ts'
export * from './business-rich-fields.ts'
export * from './business-record-constraints.ts'
export * from './industry-update-compare.ts'
export * from './industry-upgrade-preview.ts'
export * from './industry-definition-source.ts'
export * from './industry-connector-adoption.ts'
export * from './industry-workflow-definition.ts'
import { isWorkResource,type WorkResource } from './resources.ts'

export type Conversation = {
  id: string
  ownerId: string
  title: string
  scopeIds: ['general']
  version: 1
  status: 'pending' | 'ready' | 'failed'
  requestedSessionId: string
  sessionId: string
  createdAt: string
  requestId?: string
  /** 创建时固定的工作区；不是当前归属，旧记录可缺省。 */
  requestedWorkspaceId?: string
  /** 服务端运行编排用途；普通会话缺省。 */
  purpose?: 'task-run' | 'assistant'
  /** 运行专用预约首次派生后固定，客户端不得提交或改写。 */
  run?: {taskId:string;taskVersion:number;roleId:string|null;roleVersion:number|null;agentPresetId:string;executor?:Extract<import('./tasks.ts').WorkExecutor,{kind:'owner'}>}
}

export type CapabilitySnapshot = {
  schema: 'teloa.capabilities/v1'
  conversation: Conversation
  observedAt: string
  skills: {name:string;description:string;source:string;provider:string;modelInvocable:boolean;userInvocable:boolean}[]
  knowledge: {status:'not-connected'} | {status:'ready';resources:WorkResource[]} | {status:'unavailable';message:string}
  connections: {status:'not-connected'} | {status:'observed';tools:{name:string;description:string}[]}
  writes: {status:'not-implemented'} | {status:'draft-only'}
}

const record=(v:unknown):v is Record<string,unknown>=>typeof v==='object'&&v!==null&&!Array.isArray(v)
const id=(v:unknown):v is string=>typeof v==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(v)
export function isConversation(value:unknown):value is Conversation {
  if(!record(value))return false
  if(value.requestedWorkspaceId!==undefined&&!id(value.requestedWorkspaceId))return false
  if(value.requestId!==undefined&&(typeof value.requestId!=='string'||!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-5][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(value.requestId)))return false
  const run=value.run
  const validRun=record(run)&&id(run.taskId)&&Number.isSafeInteger(run.taskVersion)&&Number(run.taskVersion)>0&&(run.executor===undefined?id(run.roleId)&&Number.isSafeInteger(run.roleVersion)&&Number(run.roleVersion)>0:record(run.executor)&&run.executor.kind==='owner'&&id(run.executor.grantId)&&Number.isSafeInteger(run.executor.grantVersion)&&Number(run.executor.grantVersion)>0&&Object.keys(run.executor).length===3&&run.roleId===null&&run.roleVersion===null)&&typeof run.agentPresetId==='string'&&/^[a-z0-9][-a-z0-9]{0,119}$/.test(run.agentPresetId)
  if(value.purpose==='task-run'?!validRun||value.requestId===undefined||value.requestedSessionId!==value.sessionId:!['assistant',undefined].includes(value.purpose as 'assistant'|undefined)||value.run!==undefined||value.status==='failed'||value.purpose==='assistant'&&value.requestId===undefined)return false
  return id(value.id)&&id(value.sessionId)&&id(value.requestedSessionId)&&typeof value.ownerId==='string'&&value.ownerId.length>0&&typeof value.title==='string'&&value.title.trim().length>0&&value.title.length<=200&&Array.isArray(value.scopeIds)&&value.scopeIds.length===1&&value.scopeIds[0]==='general'&&value.version===1&&['ready','pending','failed'].includes(String(value.status))&&typeof value.createdAt==='string'&&Number.isFinite(Date.parse(value.createdAt))
}
export function isCapabilitySnapshot(value:unknown):value is CapabilitySnapshot {
  if(!record(value)||value.schema!=='teloa.capabilities/v1'||!isConversation(value.conversation)||typeof value.observedAt!=='string'||!Number.isFinite(Date.parse(value.observedAt))||!Array.isArray(value.skills))return false
  const connections=value.connections
  const validConnections=record(connections)&&(connections.status==='not-connected'||(connections.status==='observed'&&Array.isArray(connections.tools)&&connections.tools.every(tool=>record(tool)&&typeof tool.name==='string'&&/^mcp__[A-Za-z0-9_-]+__.+$/.test(tool.name)&&typeof tool.description==='string')))
  const knowledge=value.knowledge
  const validKnowledge=record(knowledge)&&(knowledge.status==='not-connected'||(knowledge.status==='unavailable'&&typeof knowledge.message==='string')||(knowledge.status==='ready'&&Array.isArray(knowledge.resources)&&knowledge.resources.every(isWorkResource)))
  return isSkillCatalog(value.skills)&&validKnowledge&&validConnections&&record(value.writes)&&['not-implemented','draft-only'].includes(String(value.writes.status))
}

export * from './artifacts.ts'
export * from './artifact-publication.ts'
export * from './artifact-publication-directory.ts'
export * from './artifact-publication-rules.ts'
export * from './artifact-availability.ts'
export function isSkillCatalog(value:unknown):value is CapabilitySnapshot['skills']{
 return Array.isArray(value)&&value.every(skill=>record(skill)&&['name','description','source','provider'].every(k=>typeof skill[k]==='string')&&typeof skill.modelInvocable==='boolean'&&typeof skill.userInvocable==='boolean')
}

export * from './artifact-messages.ts'
export * from './artifact-message-images.ts'

export {readTaskToolArgumentRules,readTaskToolArgumentCandidates,taskToolArgumentsAllowed,isWorkspaceFileRule,workspaceFileToolNames,readWorkspacePaths,workspacePathAllowed,workspacePathSchema,hasWorkspacePaths,workspacePathsUnsafeTool,type WorkspacePaths,type TaskToolArgumentRule} from './task-tool-arguments.ts'

export {readScheduleTrigger,nextScheduleOccurrence,scheduleTimezones,isScheduledOccurrenceId,type ScheduleTrigger} from './plan-schedule.ts'
export * from './work-flows.ts'
export * from './role-memory.ts'
export * from './role-daily-log.ts'
export * from './localized-metadata.ts'
export * from './market-plugin-installation.ts'
export * from './market-catalog.ts'
export * from './market-index.ts'
export * from './semver-range.ts'
export * from './industry-automatic-updates.ts'
export * from './market-index-signature.ts'
export * from './evidence.ts'
export * from './page-create.ts'
export * from './custom-mcp-definition.ts'
export * from './business-field-parse.ts'
export * from './business-sync-schedule.ts'
export * from './business-source-mapping.ts'
export * from './business-chart-spec.ts'
export * from './business-dashboards.ts'

export * from './pending-requests.ts'
export * from './usage-stats.ts'
export * from './market-reviews.ts'
export * from './im-channels.ts'
export * from './secret-shape.ts'
export * from './bundled-extensions.ts'
export * from './local-models.ts'
export * from './model-options.ts'
export * from './industry-model-dependencies.ts'
export * from './local-retrieval.ts'
export * from './retrieval-preparation.ts'

export * from './business-runtime.ts'
export * from './business-configuration.ts'
export * from './business-configuration-v2.ts'
export * from './business-dashboard-resource.ts'
export * from './business-records.ts'

export * from './business-conversations.ts'

export * from './business-configuration-page.ts'
export {readBusinessResponsibilityRead,readBusinessResponsibilitySet,readBusinessResponsibility,type BusinessResponsibilityRead,type BusinessResponsibilitySet,type BusinessResponsibility} from './business-responsibility.ts'
export * from './business-reassignment.ts'
export * from './business-record-import.ts'

export {
 readBusinessImportSheetV2,
 readBusinessImportSourceV2,
 readBusinessImportPolicyV2,
 readBusinessImportCellV2,
 readBusinessImportRowV2,
 readBusinessImportTableV2,
 readBusinessImportMappingV2,
 readBusinessImportWorkbookInputV2,
 readBusinessImportWorkbookV2,
 readBusinessImportStageInputV2,
 readBusinessImportInspectInputV2,
 readBusinessImportPreviewInputV2,
 readBusinessImportInspectionV2,
 readBusinessImportPreviewV2,
 readBusinessImportReceiptV2,
 readBusinessImportDraftV2,
 readBusinessImportAnyDraft,
 readBusinessImportAnyReceipt,
 readBusinessImportAnyInspection,
 readBusinessImportAnyStageInput,
 readBusinessImportAnyInspectInput,
 readBusinessImportAnyPreviewInput,
 readBusinessImportAnyStageReceiptResponse,
 readBusinessImportAnyReceiptResponse
} from './business-record-import-xlsx.ts'
export type {
 BusinessImportSheetV2,
 BusinessImportSourceV2,
 BusinessImportPolicyV2,
 BusinessImportCellV2,
 BusinessImportRowV2,
 BusinessImportTableV2,
 BusinessImportMappingV2,
 BusinessImportWorkbookInputV2,
 BusinessImportWorkbookV2,
 BusinessImportStageInputV2,
 BusinessImportInspectInputV2,
 BusinessImportPreviewInputV2,
 BusinessImportInspectionV2,
 BusinessImportPreviewV2,
 BusinessImportReceiptV2,
 BusinessImportDraftV2,
 BusinessImportXlsxPort,
 BusinessImportAnyDraft,
 BusinessImportAnyReceipt,
 BusinessImportAnyInspection,
 BusinessImportAnyStageInput,
 BusinessImportAnyInspectInput,
 BusinessImportAnyPreviewInput
} from './business-record-import-xlsx.ts'
export {productEventNames,sanitizeProductEvent,type ProductEventName,type ProductAnalyticsEvent} from './product-analytics.ts'
export {isToolResourceUseSnapshot,type RecordedToolResourceUse,type RecordedNestedToolResourceUse,type ToolResourceUseSnapshot} from './tool-resource-use.ts'
export type {RoleWorkAuthorization,TwinExecutionConsent,RoleWorkDelegation,RoleMemoryView,RunRoleSnapshot,WorkBudgetPolicy} from './role-work.ts'
export type {WorkLineage,WorkSource} from './work-lineage.ts'

export {readRoleWorkAuthorization,readRunRoleSnapshot} from './role-work.ts'
export {readWorkLineage,readWorkSource} from './work-lineage.ts'

export {readGoalRunBinding,readGoalContinuationReceipt} from './task-run-goal.ts'
export type {GoalRunBinding,GoalContinuationReceipt,GoalObservationContext} from './task-run-goal.ts'

export {readTaskCompletionPolicy,readCompletionCandidate,type TaskCompletionPolicy,type CompletionCandidate} from './task-completion.ts'

export * from './work-control.ts'
export * from './group-routing-outbox.ts'
export {readWorkBudgetPolicy,readWorkTokenLimit,workBudgetElapsedWindowMs,workBudgetExhaustedCode,readWorkBudgetExhaustedCode,type WorkBudgetExhaustion,type BudgetReservation} from './work-budget.ts'
export * from './plan-work.ts'
export * from './work-events.ts'
export * from './work-progress.ts'
export * from './work-attention.ts'
export * from './method-reuse.ts'
export * from './template-share.mjs'
export * from './voice-calls.ts'
export * from './voice-call-progress.ts'
export * from './voice-service.ts'
export * from './business-change-sets.ts'
export * from './business-work-pagination.ts'
export * from './business-work-results.ts'
export * from './business-share-inspection.ts'
export * from './industry-file-boundary.ts'
export * from './business-template-upgrade-impact.ts'

export * from './project-runtime.ts'

export * from './resource-usage.ts'
export * from './twin-drafts.ts'
export * from './business-setup-plan.ts'
export * from './business-dashboard-share.ts'
export * from './task-run-submission.ts'

export * from './task-run-source-followup.ts'

export * from './knowledge-copy.ts'
export * from './local-knowledge-copy.ts'
export * from './run-text-capability.ts'
export * from './run-analysis-scope.ts'
export * from './group-delivery-recovery.ts'
export * from './artifact-input-source.ts'
export * from './employee-mention.ts'

export * from './task-run-evidence.ts'

export {runContextMode,runContextNotice,runContextToolNames} from './task-run-context.ts'
export * from './project-knowledge.ts'
export * from './application-definition.ts'
export * from './application-tls.ts'
export * from './application-proxy.ts'
export * from './application-oauth.ts'
export * from './application-oauth-login.ts'
export * from './application-oauth-metadata.ts'
export * from './application-access.ts'
export * from './application-targets.ts'
export * from './application-target-references.ts'
export * from './application-restricted-http.ts'
export * from './application-skill-http.ts'
export * from './skill-program.ts'
export * from './skill-program-permission.ts'
export * from './skill-program-grants.ts'
export * from './application-mcp.ts'
export * from './application-program-permission.ts'
export * from './application-preparation.ts'
export * from './application-package-presets.ts'
export * from './application-executor.ts'
export * from './business-setup-restoration.ts'
export * from './managed-mcp-impact.ts'
export * from './managed-mcp-program.ts'
export * from './managed-package-lock.ts'
export * from './managed-mcp-credential-state.ts'
export * from './industry-skill-upgrade.ts'
export * from './team-configuration.ts'
export * from './team-configuration-comparison.ts'
export * from './team-configuration-restore.ts'
export * from './team-work-resume.ts'
export * from './team-purge-impact.ts'
export * from './team-configuration-application-restore.ts'
export * from './business-sync-baseline.ts'
export * from './plan-missed-work.ts'
export * from './plan-catchup.ts'
export * from './knowledge-adoptions.ts'

export * from './application-selections.ts'
export * from './application-adoptions.ts'
export * from './industry-application-upgrade.ts'
export * from './industry-employee-upgrade.ts'
export * from './industry-configuration-upgrade.ts'
export * from './team-configuration-package-restore.ts'
export * from './team-configuration-package-applications.ts'
export * from './team-configuration-package-skills.ts'

export * from './team-configuration-package-knowledge.ts'
export * from './plan-trigger-retirement.ts'
export * from './plan-configuration-restoration.ts'
export * from './team-configuration-automation-restore.ts'
export {readTeamConfigurationPlans} from './team-configuration-plans.ts'

export * from './industry-plan-selection.ts'
