import { Context } from 'cordis'
import { httpPlugin } from './domains/http/index.ts'
import { identityPlugin } from './domains/identity/index.ts'
import { deploymentPlugin } from './domains/deployment/index.ts'
import { diagnosticCopiesPlugin } from './domains/diagnostics/index.ts'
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
import { projectsPlugin } from './domains/projects/index.ts'
import { groupReplyDraftsPlugin } from './domains/group-reply-drafts/index.ts'
import { groupsPlugin } from './domains/groups/index.ts'
import { teamExportPlugin } from './domains/team-export/index.ts'
import { resourceDraftsPlugin } from './domains/resource-drafts/index.ts'
import { teamPresentationsPlugin } from './domains/team-presentations/index.ts'
import { examplesPlugin } from './domains/team-examples/index.ts'
import { credentialsPlugin } from './domains/credentials/index.ts'
import { employeeApiPlugin } from './domains/employee-api/index.ts'
import { teamAccessPlugin } from './domains/team-access/index.ts'
import { sourcesPlugin } from './domains/sources/index.ts'
import { recordsPlugin } from './domains/records/index.ts'
import { plansPlugin } from './domains/plans/index.ts'
import { assignmentsPlugin } from './domains/assignments/index.ts'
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
  publicOrigin?: string
  nodeSigningKey?: KeyObject
  contentDirectory?: string
  catalog?: CatalogOptions
  toolAssessmentFile?: string
  credentialMasterFile?: string
  nativeStateDirectory?: string
}) {
  const ctx = new PlatformContext()
  ctx.plugin(httpPlugin)
  ctx.plugin(storagePlugin, { connectionString: options.connectionString })
  ctx.plugin(identityPlugin, { secureCookies: options.secureCookies ?? false })
  ctx.plugin(deploymentPlugin)
  ctx.plugin(diagnosticCopiesPlugin)
  ctx.plugin(profilesPlugin)
  ctx.plugin(modelsPlugin)
  ctx.plugin(modelDiagnosticsPlugin)
  ctx.plugin(auxiliaryPlugin)
  ctx.plugin(conversationAuxiliaryPlugin)
  ctx.plugin(memoryAuxiliaryPlugin)
  ctx.plugin(briefingsPlugin)
  ctx.plugin(conversationsPlugin)
  ctx.plugin(employeeDialoguesPlugin, options.nodeSigningKey ? { key: options.nodeSigningKey } : {})
  ctx.plugin(catalogPlugin, options.catalog ?? {})
  ctx.plugin(resourcesPlugin)
  ctx.plugin(handoffRulesPlugin)
  ctx.plugin(teamsPlugin)
  ctx.plugin(materialsPlugin)
  ctx.plugin(groupsPlugin)
  ctx.plugin(groupReplyDraftsPlugin)
  ctx.plugin(teamExportPlugin)
  ctx.plugin(resourceDraftsPlugin)
  ctx.plugin(teamPresentationsPlugin)
  ctx.plugin(
    credentialsPlugin,
    options.credentialMasterFile ? { masterFile: options.credentialMasterFile } : {},
  )
  ctx.plugin(filesPlugin, options.contentDirectory ? { root: options.contentDirectory } : {})
  ctx.plugin(executionsPlugin)
  ctx.plugin(approvalsPlugin)
  ctx.plugin(backgroundControlPlugin)
  ctx.plugin(workbenchEventsPlugin)
  if (options.nodeSigningKey) {
    ctx.plugin(personalModelPlugin, { key: options.nodeSigningKey })
    ctx.plugin(nodesPlugin, { key: options.nodeSigningKey })
    ctx.plugin(environmentsPlugin)
    ctx.plugin(conversationMessagingPlugin)
    ctx.plugin(terminalsPlugin, options.publicOrigin ? { publicOrigin: options.publicOrigin } : {})
    ctx.plugin(sideChatsPlugin)
    ctx.plugin(delegatedApprovalsPlugin)
    ctx.plugin(voicePlugin)
    ctx.plugin(trackedMaterialsPlugin)
  }
  ctx.plugin(
    teamAccessPlugin,
    options.nativeStateDirectory ? { nativeStateDirectory: options.nativeStateDirectory } : {},
  )
  ctx.plugin(projectsPlugin)
  ctx.plugin(sourcesPlugin)
  ctx.plugin(visibilityPlugin)
  ctx.plugin(evidencePlugin)
  ctx.plugin(viewsPlugin)
  ctx.plugin(examplesPlugin)
  ctx.plugin(recordsPlugin)
  ctx.plugin(assignmentsPlugin)
  ctx.plugin(employeeApiPlugin)
  ctx.plugin(handoffAccessPlugin)
  ctx.plugin(deliveriesPlugin)
  ctx.plugin(publicationsPlugin)
  ctx.plugin(memoriesPlugin, options.nodeSigningKey ? { key: options.nodeSigningKey } : {})
  ctx.plugin(handoffsPlugin)
  ctx.plugin(workActionsPlugin, options.nodeSigningKey ? { key: options.nodeSigningKey } : {})
  ctx.plugin(workRunsPlugin, options.nodeSigningKey ? { key: options.nodeSigningKey } : {})
  ctx.plugin(plansPlugin)
  ctx.plugin(workQuotaPlugin)
  ctx.plugin(workDirectoryPlugin)
  ctx.plugin(workspaceSearchPlugin)
  ctx.plugin(collectionPlugin, options.nodeSigningKey ? { key: options.nodeSigningKey } : {})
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
