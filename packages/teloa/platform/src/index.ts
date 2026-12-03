import { Context, type Plugin } from 'cordis'
import { httpPlugin } from './domains/http/index.ts'
import { identityPlugin } from './domains/identity/index.ts'
import { deploymentPlugin, describePlatformModules } from './domains/deployment/index.ts'
import { applicationProgramsPlugin } from './domains/application-programs/index.ts'
import { workbenchPlugin } from './domains/workbench/index.ts'
import { diagnosticCopiesPlugin } from './domains/diagnostics/index.ts'
import { employeeProfilesPlugin } from './domains/employee-profiles/index.ts'
import { profilesPlugin } from './domains/profiles/index.ts'
import { storagePlugin } from './domains/storage/index.ts'
import { sideChatsPlugin } from './domains/side-chats/index.ts'
import { terminalsPlugin } from './domains/terminals/index.ts'
import { voicePlugin } from './domains/voice/index.ts'
import { conversationMessagingPlugin } from './domains/conversation-messaging/index.ts'
import { employeeDialoguesPlugin } from './domains/employee-dialogues/index.ts'
import { conversationsPlugin } from './domains/conversations/index.ts'
import { nodesPlugin } from './domains/nodes/index.ts'
import { environmentsPlugin } from './domains/environments/index.ts'
import { executionsPlugin } from './domains/executions/index.ts'
import { approvalsPlugin } from './domains/approvals/index.ts'
import {
  delegatedApprovalsPlugin,
  readAssessments,
  installAssessments,
} from './domains/delegated-approvals/index.ts'
import { backgroundControlPlugin } from './domains/background-control/index.ts'
import { filesPlugin } from './domains/files/index.ts'
import { skillLibraryPlugin } from './domains/skill-library/index.ts'
import { catalogPlugin, type CatalogOptions } from './domains/catalog/index.ts'
import { resourcesPlugin } from './domains/resources/index.ts'
import { teamsPlugin } from './domains/teams/index.ts'
import {
  materialsPlugin,
  trackedMaterialsPlugin,
  indexInstalledMaterials,
} from './domains/materials/index.ts'
import { briefingsPlugin } from './domains/briefings/index.ts'
import {
  modelsPlugin,
  personalModelPlugin,
  modelDiagnosticsPlugin,
} from './domains/models/index.ts'
import {
  auxiliaryPlugin,
  conversationAuxiliaryPlugin,
  memoryAuxiliaryPlugin,
} from './domains/auxiliary/index.ts'
import { memoriesPlugin } from './domains/memories/index.ts'
import { projectsPlugin, retrospectiveAdoptionsPlugin } from './domains/projects/index.ts'
import { groupReplyDraftsPlugin } from './domains/group-reply-drafts/index.ts'
import { groupsPlugin } from './domains/groups/index.ts'
import { teamExportPlugin } from './domains/team-export/index.ts'
import { resourceDraftsPlugin } from './domains/resource-drafts/index.ts'
import { teamPresentationsPlugin } from './domains/team-presentations/index.ts'
import { examplesPlugin } from './domains/team-examples/index.ts'
import { credentialsPlugin } from './domains/credentials/index.ts'
import { applicationOAuthPlugin } from './domains/application-oauth/index.ts'
import { employeeApiPlugin } from './domains/employee-api/index.ts'
import { taskResponsibilityPlugin } from './domains/task-responsibility/index.ts'
import { teamAccessPlugin } from './domains/team-access/index.ts'
import { mcpToolsPlugin } from './domains/mcp-tools/index.ts'
import { sourcesPlugin } from './domains/sources/index.ts'
import { recordChangesPlugin } from './domains/record-changes/index.ts'
import { recordsPlugin } from './domains/records/index.ts'
import { plansPlugin } from './domains/plans/index.ts'
import {
  assignmentsPlugin,
  conversationAssignmentsPlugin,
  taskEnvironmentCopiesPlugin,
} from './domains/assignments/index.ts'
import {
  handoffAccessPlugin,
  handoffRulesPlugin,
  handoffsPlugin,
} from './domains/handoffs/index.ts'
import { deliveriesPlugin } from './domains/deliveries/index.ts'
import { publicationsPlugin } from './domains/publications/index.ts'
import { workActionsPlugin } from './domains/work-actions/index.ts'
import { workRunsPlugin } from './domains/work-runs/index.ts'
import { workQuotaPlugin } from './domains/work-quotas/index.ts'
import { workDirectoryPlugin, workspaceSearchPlugin } from './domains/work-directory/index.ts'
import { collectionPlugin } from './domains/collection/index.ts'
import { visibilityPlugin } from './domains/record-visibility/index.ts'
import { evidencePlugin } from './domains/evidence/index.ts'
import { viewsPlugin } from './domains/views/index.ts'
import { workbenchEventsPlugin } from './domains/workbench-events/index.ts'
import type { KeyObject } from 'node:crypto'

declare module 'cordis' {
  interface Events {
    'platform-stopping': () => void | Promise<void>
  }
}
class PlatformContext extends Context {
  private shutdown?: Promise<void>
  override stop() {
    return (this.shutdown ??= stopPlatform(this))
  }
}
async function stopPlatform(context: Context) {
  const database = context.get('database')
  try {
    await context.parallel('platform-stopping')
  } finally {
    // Cordis resets plugin scopes synchronously and does not await their asynchronous disposers.
    await context.lifecycle.stop()
    await database?.close()
  }
}

export async function createPlatform(options: {
  connectionString: string
  secureCookies?: boolean
  manualFeedback?: boolean
  publicOrigin?: string
  nodeSigningKey?: KeyObject
  embeddingOllamaEndpoint?: string
  contentDirectory?: string
  catalog?: CatalogOptions
  toolAssessmentFile?: string
  credentialMasterFile?: string
  nativeStateDirectory?: string
}) {
  const ctx = new PlatformContext()
  const modules = new Map<string, object>([['workbench', workbenchPlugin]])
  function install(name: string, plugin: Plugin<Context, undefined>): void
  function install<T>(name: string, plugin: Plugin<Context, T>, config: T): void
  function install<T>(name: string, plugin: Plugin<Context, T>, config?: T) {
    ctx.registry.plugin(plugin, config)
    modules.set(name, plugin)
  }
  install('http', httpPlugin)
  install('storage', storagePlugin, { connectionString: options.connectionString })
  install('identity', identityPlugin, { secureCookies: options.secureCookies ?? false })
  install('deployment', deploymentPlugin, {
    modules: () => describePlatformModules(ctx, modules),
    manualFeedback: options.manualFeedback ?? true,
  })
  install('application-programs', applicationProgramsPlugin)
  install('diagnostic-copies', diagnosticCopiesPlugin)
  install('profiles', profilesPlugin)
  install('employee-profiles', employeeProfilesPlugin)
  install('models', modelsPlugin)
  install('model-diagnostics', modelDiagnosticsPlugin)
  install('auxiliary', auxiliaryPlugin)
  install('conversation-auxiliary', conversationAuxiliaryPlugin)
  install('memory-auxiliary', memoryAuxiliaryPlugin)
  install('briefings', briefingsPlugin)
  install('conversations', conversationsPlugin)
  install(
    'employee-dialogues',
    employeeDialoguesPlugin,
    options.nodeSigningKey ? { key: options.nodeSigningKey } : {},
  )
  install('catalog', catalogPlugin, options.catalog ?? {})
  install('resources', resourcesPlugin)
  install('handoff-rules', handoffRulesPlugin)
  install('teams', teamsPlugin)
  install('materials', materialsPlugin, {
    contentDirectory: options.contentDirectory,
    ollamaEndpoint: options.embeddingOllamaEndpoint,
  })
  install('groups', groupsPlugin)
  install('group-reply-drafts', groupReplyDraftsPlugin)
  install('team-export', teamExportPlugin)
  install('resource-drafts', resourceDraftsPlugin)
  install('team-presentations', teamPresentationsPlugin)
  install(
    'credentials',
    credentialsPlugin,
    options.credentialMasterFile ? { masterFile: options.credentialMasterFile } : {},
  )
  install('files', filesPlugin, options.contentDirectory ? { root: options.contentDirectory } : {})
  install('skill-library', skillLibraryPlugin)
  install('executions', executionsPlugin)
  install('approvals', approvalsPlugin)
  install('background-control', backgroundControlPlugin)
  install('workbench-events', workbenchEventsPlugin)
  if (options.nodeSigningKey) {
    install('personal-model', personalModelPlugin, { key: options.nodeSigningKey })
    install('nodes', nodesPlugin, { key: options.nodeSigningKey })
    install('environments', environmentsPlugin)
    install('conversation-messaging', conversationMessagingPlugin)
    install(
      'terminals',
      terminalsPlugin,
      options.publicOrigin ? { publicOrigin: options.publicOrigin } : {},
    )
    install('side-chats', sideChatsPlugin)
    install('delegated-approvals', delegatedApprovalsPlugin)
    install('voice', voicePlugin)
    install('tracked-materials', trackedMaterialsPlugin)
  }
  install(
    'team-access',
    teamAccessPlugin,
    options.nativeStateDirectory ? { nativeStateDirectory: options.nativeStateDirectory } : {},
  )
  install(
    'application-oauth',
    applicationOAuthPlugin,
    options.publicOrigin ? { publicOrigin: options.publicOrigin } : {},
  )
  install('projects', projectsPlugin)
  install(
    'mcp-tools',
    mcpToolsPlugin,
    options.nodeSigningKey ? { key: options.nodeSigningKey } : {},
  )
  install('sources', sourcesPlugin)
  install('visibility', visibilityPlugin)
  install('evidence', evidencePlugin)
  install('views', viewsPlugin)
  install('examples', examplesPlugin)
  install('records', recordsPlugin)
  install('record-changes', recordChangesPlugin)
  install('assignments', assignmentsPlugin)
  install('conversation-assignments', conversationAssignmentsPlugin)
  install('task-environment-copies', taskEnvironmentCopiesPlugin)
  install('employee-api', employeeApiPlugin)
  install('handoff-access', handoffAccessPlugin)
  install('deliveries', deliveriesPlugin)
  install('task-responsibility', taskResponsibilityPlugin)
  install('publications', publicationsPlugin)
  install('memories', memoriesPlugin, options.nodeSigningKey ? { key: options.nodeSigningKey } : {})
  install('project-retrospective-adoptions', retrospectiveAdoptionsPlugin)
  install('handoffs', handoffsPlugin)
  install(
    'work-actions',
    workActionsPlugin,
    options.nodeSigningKey ? { key: options.nodeSigningKey } : {},
  )
  install(
    'work-runs',
    workRunsPlugin,
    options.nodeSigningKey ? { key: options.nodeSigningKey } : {},
  )
  install('plans', plansPlugin)
  install('work-quota', workQuotaPlugin)
  install('work-directory', workDirectoryPlugin)
  install('workspace-search', workspaceSearchPlugin)
  install(
    'collection',
    collectionPlugin,
    options.nodeSigningKey ? { key: options.nodeSigningKey } : {},
  )
  try {
    await ctx.start()
    await ctx.database.initialize()
    if (options.toolAssessmentFile) {
      try {
        const assessed = await readAssessments(
          options.toolAssessmentFile,
          await ctx.teamCatalog.verificationKey(),
        )
        await ctx.database.transaction((c) => installAssessments(c, assessed))
      } catch {
        // The last verified edition keeps its original expiry. A failed optional import cannot take the workbench offline.
        console.error(
          'Reviewed tool catalog was not applied. Check its signature, revision and review IDs.',
        )
      }
    }
    await ctx.database.transaction((c) => indexInstalledMaterials(c))
    if (options.nodeSigningKey) await ctx.nodes.registry.initialize()
    return ctx
  } catch (error) {
    await ctx.stop()
    throw error
  }
}
