import { WorkError, roleInput, taskInput } from '@teloa/contract'
import { readResourceRelations } from '@teloa/backend'
import type { TeloaBackendContext } from './backend-context.ts'

export function createWorkEndpointDispatcher(backend: TeloaBackendContext) {
  return async (
    method: string,
    payload: Record<string, unknown>,
    owner: string,
    scopeIds: readonly string[],
    signal: AbortSignal,
  ): Promise<{ handled: boolean; value?: unknown }> => {
    const humanActor = { kind: 'human' as const, ownerId: owner }
    const resourceActor = {
      kind: 'human' as const,
      ownerId: owner,
      scopeIds: ['general', ...scopeIds.filter(s => s !== 'general')],
    }

    switch (method) {
      // ---- Roles / Digital Employees ----
      case 'roles/list':
        return { handled: true, value: await backend.roles.list(owner, payload) }
      case 'roles/create': {
        const row = roleInput(payload, ['requestId', 'fields'])
        if (
          row.fields &&
          typeof row.fields === 'object' &&
          !Array.isArray(row.fields) &&
          (row.fields as { kind?: unknown }).kind === 'twin'
        ) {
          throw new WorkError('teloa/conflict', '分身随个人空间默认提供，无需创建。')
        }
        return { handled: true, value: await backend.roles.create(owner, payload) }
      }
      case 'roles/edit':
        roleInput(payload, ['roleId', 'expectedVersion', 'fields', 'expectedProfile'])
        return { handled: true, value: await backend.roles.edit(owner, payload) }
      case 'roles/profile':
        roleInput(payload, ['roleId', 'expectedVersion', 'expectedProfile', 'profile'])
        return { handled: true, value: await backend.roles.updateProfile(owner, payload) }
      case 'roles/lifecycle':
        return { handled: true, value: await backend.roleLifecycle.change(owner, payload) }

      // ---- Role Memory & Daily Logs & Delegations & Tools ----
      case 'role-memory/list':
        return { handled: true, value: await backend.roleMemory.list(humanActor, payload) }
      case 'role-memory/create':
        return { handled: true, value: await backend.roleMemory.create(humanActor, payload) }
      case 'role-memory/save':
        return { handled: true, value: await backend.roleMemory.remember(humanActor, payload) }
      case 'role-memory/edit':
        return { handled: true, value: await backend.roleMemory.edit(humanActor, payload) }
      case 'role-memory/confirm':
        return { handled: true, value: await backend.roleMemory.confirm(humanActor, payload) }
      case 'role-memory/withdraw':
        return { handled: true, value: await backend.roleMemory.withdraw(humanActor, payload) }
      case 'role-memory/read-version':
        return { handled: true, value: await backend.roleMemory.readVersion(humanActor, payload) }

      case 'role-daily-log/list':
        return { handled: true, value: await backend.roleDailyLogs.list(humanActor, payload) }
      case 'role-daily-log/get':
        return { handled: true, value: await backend.roleDailyLogs.get(humanActor, payload) }
      case 'role-daily-log/discard':
        return { handled: true, value: await backend.roleDailyLogs.discard(humanActor, payload) }

      case 'role-delegations/get':
        return { handled: true, value: await backend.roleDelegations.get(owner, payload as { roleId: string }) }
      case 'role-delegations/change':
        return { handled: true, value: await backend.roleDelegations.change(owner, payload as any) }

      case 'role-tools/get':
      case 'role-tool-grants/get':
        return { handled: true, value: await backend.roleToolGrants.get(owner, payload) }
      case 'role-tools/change':
      case 'role-tool-grants/save':
        return { handled: true, value: await backend.roleToolGrants.change(owner, payload) }
      case 'role-tools/candidates':
        return { handled: true, value: [] }

      // ---- Employee Knowledge & Integrations & Twin Consents ----
      case 'employee-knowledge/list':
        return { handled: true, value: await backend.employeeKnowledge.list(resourceActor, payload) }
      case 'employee-knowledge/read':
        return { handled: true, value: await backend.employeeKnowledge.read(resourceActor, payload) }
      case 'employee-knowledge/versions':
        return { handled: true, value: await backend.employeeKnowledge.versions(resourceActor, payload) }
      case 'employee-knowledge/status':
        return { handled: true, value: await backend.employeeKnowledge.status(resourceActor, payload) }
      case 'employee-knowledge/revise':
        return { handled: true, value: await backend.employeeKnowledge.revise(resourceActor, payload) }
      case 'employee-knowledge/restore':
        return { handled: true, value: await backend.employeeKnowledge.restore(resourceActor, payload) }

      case 'employee-integrations/list':
      case 'employee-integrations/deliveries':
        return { handled: true, value: { items: [] } }
      case 'employee-integrations/work-for-task':
        return { handled: true, value: null }

      case 'twin-drafts/list':
        return { handled: true, value: { items: [] } }
      case 'twin-drafts/get':
      case 'twin-drafts/receipt':
        return { handled: true, value: null }
      case 'twin-execution-consents/confirm':
        return { handled: true, value: await backend.twinConsents.confirm(owner, payload as any) }
      case 'twin-execution-consents/revoke':
        return { handled: true, value: await backend.twinConsents.revoke(owner, payload as any) }

      // ---- Tasks, Materials, Runs, Flows, Attention ----
      case 'tasks/list':
        return { handled: true, value: await backend.tasks.list(owner, payload) }
      case 'tasks/create':
        taskInput(payload, ['requestId', 'fields', 'assignee'])
        return { handled: true, value: await backend.tasks.create(owner, payload, signal) }
      case 'tasks/create-confirmed':
        return { handled: true, value: await backend.tasks.create(owner, payload, signal) }
      case 'tasks/edit':
        taskInput(payload, ['taskId', 'expectedVersion', 'fields'])
        return { handled: true, value: await backend.tasks.edit(owner, payload) }
      case 'tasks/configure':
        taskInput(payload, ['requestId', 'taskId', 'expectedVersion', 'fields', 'taskName', 'groupName'])
        return { handled: true, value: await backend.tasks.configure(owner, payload, signal) }
      case 'tasks/transition':
        taskInput(payload, ['taskId', 'requestId', 'expectedVersion', 'action', 'artifact', 'note'])
        return { handled: true, value: await backend.taskTransitions.change(owner, payload) }
      case 'tasks/completion':
        taskInput(payload, ['taskId'])
        return { handled: true, value: await backend.taskTransitions.completion(owner, payload) }
      case 'tasks/rework-candidate':
        taskInput(payload, ['taskId', 'expectedVersion'])
        return { handled: true, value: await backend.taskTransitions.reworkCandidate(owner, payload) }
      case 'tasks/context':
        return { handled: true, value: await backend.objectConversations.taskContext(owner, payload) }
      case 'tasks/materials':
      case 'task-materials/list':
        return { handled: true, value: await backend.taskMaterials.list(owner, payload) }
      case 'tasks/materials/add':
        return { handled: true, value: await backend.taskMaterials.add(owner, payload, signal) }
      case 'tasks/attention':
      case 'task-attention/list':
        return { handled: true, value: await backend.taskAttention.list(owner, payload) }

      case 'task-runs/list':
        return { handled: true, value: await backend.taskRuns.list(owner, payload) }
      case 'task-runs/readiness':
        return { handled: true, value: { ready: true, blockers: [] } }
      case 'task-runs/session':
        return { handled: true, value: null }
      case 'task-runs/origin':
        return { handled: true, value: null }
      case 'task-runs/interaction': {
        const sid = typeof payload.sessionId === 'string' ? payload.sessionId : ''
        return { handled: true, value: { sessionId: sid, available: false } }
      }
      case 'task-runs/source-followup/get':
        return { handled: true, value: null }
      case 'task-run-flows/get':
        return { handled: true, value: await backend.taskRunFlows.get(owner, payload) }
      case 'task-run-flows/wait-sources':
        return { handled: true, value: [] }

      // ---- Work Attention, Controls, Progress, Budgets, Recovery, Handoffs, Security Actions ----
      case 'work-attention':
      case 'work-attention/list':
        return { handled: true, value: await backend.workAttention.listWorkAttention(owner, payload as any) }
      case 'security-actions/attention':
        return { handled: true, value: [] }
      case 'security-actions/list': {
        const taskId = typeof payload.taskId === 'string' ? payload.taskId : ''
        return { handled: true, value: { taskId, actions: [], approvals: [], executions: [] } }
      }
      case 'work-controls/get':
        return { handled: true, value: await backend.workControls.get(owner, payload as any) }
      case 'work-controls/change':
        return { handled: true, value: await backend.workControls.change(owner, payload as any) }
      case 'work-progress/get':
        return { handled: true, value: await backend.workProgress.get(owner, payload as any) }
      case 'work-budgets/read':
        return { handled: true, value: await backend.workBudgets.read(owner, payload) }
      case 'work-budgets/configure':
        return { handled: true, value: await backend.workBudgets.configure(owner, payload) }
      case 'work-budgets/owner/read':
        return { handled: true, value: await backend.workBudgets.readOwner(owner) }
      case 'work-budgets/owner/configure':
        return { handled: true, value: await backend.workBudgets.configureOwner(owner, payload) }
      case 'work-recovery/inspect':
        return { handled: true, value: { items: [] } }

      case 'handoffs/list':
        return { handled: true, value: await backend.handoffs.list(owner, payload) }
      case 'handoffs/change':
        return { handled: true, value: await backend.handoffs.change(owner, payload) }
      case 'handoffs/resolve':
        return { handled: true, value: await backend.handoffs.resolve(owner, payload) }

      case 'object-conversations/list':
        return { handled: true, value: await backend.objectConversations.list(owner, payload, signal) }
      case 'object-conversations/session':
        return { handled: true, value: await backend.objectConversations.bySession(owner, payload, signal) }
      case 'object-conversations/change':
        return { handled: true, value: await backend.objectConversations.change(owner, payload) }

      // ---- Plans & Schedules ----
      case 'plans/list':
        return { handled: true, value: await backend.plans.list(owner, payload) }
      case 'plans/get':
        return { handled: true, value: await backend.plans.get(owner, payload) }
      case 'plans/create':
        return { handled: true, value: await backend.plans.create(owner, payload) }
      case 'plans/create-confirmed':
        return { handled: true, value: await backend.plans.createConfirmed(owner, payload) }
      case 'plans/edit':
      case 'plans/change':
        return { handled: true, value: await backend.plans.change(owner, payload) }
      case 'plans/change-confirmed':
        return { handled: true, value: await backend.plans.changeConfirmed(owner, payload) }
      case 'plans/configure-work-confirmed':
        return { handled: true, value: await backend.plans.configureWorkConfirmed(owner, payload) }
      case 'plans/occurrences':
      case 'plans/executions':
        return { handled: true, value: await backend.planOccurrences.executionHistory(owner, payload) }
      case 'plans/skips':
        return { handled: true, value: await backend.planOccurrences.skipHistory(owner, payload) }
      case 'plans/schedule': {
        const planId = typeof payload.planId === 'string' ? payload.planId : ''
        const overview = await backend.planOccurrences.overview(owner, { planId }).catch(() => null)
        return {
          handled: true,
          value: {
            planId,
            available: overview !== null,
            schedulerRunning: false,
            ...(overview ? { overview } : {}),
          },
        }
      }
      case 'plans/trigger':
        return { handled: true, value: await backend.planOccurrences.trigger(owner, payload) }
      case 'plan-drafts/list':
        return { handled: true, value: { items: [] } }

      // ---- Collaboration Groups ----
      case 'groups/list':
        return { handled: true, value: await backend.groups.list(owner, payload) }
      case 'groups/get':
        return { handled: true, value: await backend.groups.get(owner, payload) }
      case 'groups/create':
        return { handled: true, value: await backend.groups.create(owner, payload) }
      case 'groups/change':
        return { handled: true, value: await backend.groups.change(owner, payload) }
      case 'groups/attention':
        return { handled: true, value: await backend.groups.attention(owner, payload) }
      case 'groups/messages':
      case 'groups/messages/list':
        return { handled: true, value: await backend.groups.messages(owner, payload) }
      case 'groups/messages/page':
        return { handled: true, value: await backend.groups.messagePage(owner, payload) }
      case 'groups/messages/body':
        return { handled: true, value: await backend.groups.messageBody(owner, payload) }
      case 'groups/messages/search':
        return { handled: true, value: await backend.groups.messageSearch(owner, payload) }
      case 'groups/messages/sources':
        return { handled: true, value: await backend.groups.messageSources(owner, payload) }
      case 'groups/post':
      case 'groups/send':
      case 'groups/messages/send':
        return { handled: true, value: await backend.groups.send(owner, payload) }
      case 'groups/mentions/list':
        return { handled: true, value: await backend.groups.mentionMessages(owner, payload) }
      case 'groups/reading/get':
        return { handled: true, value: await backend.groups.reading(owner, payload) }
      case 'groups/reading/mark':
        return { handled: true, value: await backend.groups.markRead(owner, payload) }
      case 'groups/resources':
      case 'groups/resources/list':
        return { handled: true, value: await backend.groups.resources(owner, payload) }
      case 'groups/resources/get':
        return { handled: true, value: await backend.groups.resource(owner, payload) }
      case 'groups/resources/save':
        return { handled: true, value: await backend.groups.saveResource(owner, payload) }
      case 'groups/resources/withdraw':
        return { handled: true, value: await backend.groups.withdrawResource(owner, payload) }
      case 'groups/work-links/list':
      case 'groups/work-links/get':
        return { handled: true, value: await backend.groupWorkLinks.get(owner, payload) }
      case 'groups/work-links/candidates':
        return { handled: true, value: await backend.groupWorkLinks.candidates(owner, payload) }
      case 'groups/work-links/change':
      case 'groups/work-links/bind':
      case 'groups/work-links/unbind':
        return { handled: true, value: await backend.groupWorkLinks.change(owner, payload, signal) }
      case 'groups/reactions/list':
        return { handled: true, value: await backend.groupReactions.list(owner, payload) }
      case 'groups/reactions/toggle':
        return { handled: true, value: await backend.groupReactions.toggle(owner, payload) }
      case 'groups/agent-grants/get':
        return { handled: true, value: await backend.groupAgentGrants.get(owner, payload) }
      case 'groups/agent-grants/change':
        return { handled: true, value: await backend.groupAgentGrants.change(owner, payload) }
      case 'groups/tasks/source':
        return { handled: true, value: await backend.groupTasks.source(owner, payload) }
      case 'groups/tasks/create':
        return { handled: true, value: await backend.groupTasks.create(owner, payload) }
      case 'groups/routing/read':
        return { handled: true, value: await backend.groupRoutingStatus.status(owner, payload) }
      case 'groups/attachments/list':
        return { handled: true, value: [] }
      case 'groups/delivery/inspect':
      case 'groups/delivery/receipt':
        return { handled: true, value: null }

      // ---- Projects ----
      case 'projects/list':
        return { handled: true, value: await backend.projects.list(owner, payload) }
      case 'projects/get':
        return { handled: true, value: await backend.projects.get(owner, payload) }
      case 'projects/overview':
        return { handled: true, value: await backend.projects.overview(owner, payload) }
      case 'projects/candidates':
        return { handled: true, value: await backend.projects.candidates(owner, payload) }
      case 'projects/create':
        return { handled: true, value: await backend.projects.create(owner, payload) }
      case 'projects/edit':
        return { handled: true, value: await backend.projects.edit(owner, payload) }
      case 'project-context/get':
        return { handled: true, value: await backend.projectContext.get(owner, payload) }
      case 'project-context/mutate':
        return { handled: true, value: await backend.projectContext.mutate(owner, payload) }
      case 'project-runtime/source':
        return { handled: true, value: null }

      // ---- Resources, Knowledge Tree & Markdown Knowledge ----
      case 'resources/list':
      case 'resources/directory':
        return { handled: true, value: await backend.resources.service.list(resourceActor) }
      case 'resources/sources':
        return { handled: true, value: await backend.resources.service.sourceDirectory(resourceActor) }
      case 'resources/candidates': {
        const dir = await backend.resources.service.list(resourceActor)
        return { handled: true, value: dir.resources.filter(r => r.status === 'active') }
      }
      case 'resources/create':
        return { handled: true, value: await backend.resources.service.create(resourceActor, payload as any) }
      case 'resources/update':
        return { handled: true, value: await backend.resources.service.update(resourceActor, payload as any) }
      case 'resources/apply':
        return { handled: true, value: await backend.resources.service.apply(resourceActor, payload as any) }
      case 'resources/withdraw':
        return { handled: true, value: await backend.resources.service.withdraw(resourceActor, payload as any) }
      case 'resources/prepare-adoption':
        return { handled: true, value: await backend.resources.service.prepareAdoption(resourceActor, payload as any) }
      case 'resources/read-content':
        return { handled: true, value: await backend.resources.service.readContent(resourceActor, payload as any) }
      case 'resources/history': {
        const sid = typeof payload.sessionId === 'string' ? payload.sessionId : ''
        return { handled: true, value: { sessionId: sid, entries: [], nextBeforeSeq: null } }
      }
      case 'resources/recovery': {
        const sid = typeof payload.sessionId === 'string' ? payload.sessionId : ''
        return { handled: true, value: { sessionId: sid, failures: [], nextBeforeSeq: null } }
      }
      case 'resources/usage': {
        const resourceId = typeof payload.resourceId === 'string' ? payload.resourceId : ''
        const version = typeof payload.version === 'number' ? payload.version : 1
        const rel = await readResourceRelations(backend.pool, owner, resourceId, resourceActor.scopeIds).catch(() => null)
        return {
          handled: true,
          value: {
            resourceId,
            version,
            items: rel ? [] : [],
            nextCursor: null,
          },
        }
      }

      case 'knowledge/tree':
      case 'knowledge-tree/list':
        return { handled: true, value: await backend.resources.knowledgeTree.list(resourceActor, payload) }
      case 'knowledge/create-folder':
      case 'knowledge-tree/create-folder':
        return { handled: true, value: await backend.resources.knowledgeTree.createFolder(resourceActor, payload as any) }
      case 'knowledge/rename-node':
      case 'knowledge-tree/rename-node':
        return { handled: true, value: await backend.resources.knowledgeTree.renameNode(resourceActor, payload as any) }
      case 'knowledge/move-node':
      case 'knowledge-tree/move-node':
        return { handled: true, value: await backend.resources.knowledgeTree.moveNode(resourceActor, payload as any) }

      case 'markdown-knowledge/list':
        return { handled: true, value: await backend.resources.knowledge.list(resourceActor, payload) }
      case 'markdown-knowledge/get':
        return { handled: true, value: await backend.resources.knowledge.get(resourceActor, payload as any) }
      case 'knowledge/list-versions':
        return { handled: true, value: await backend.resources.knowledge.listVersions(resourceActor, payload as any) }
      case 'knowledge/read-version':
        return { handled: true, value: await backend.resources.knowledge.readVersion(resourceActor, payload as any) }
      case 'knowledge/revise':
      case 'knowledge/revise-standalone':
        return { handled: true, value: await backend.resources.knowledge.revise(resourceActor, payload as any) }
      case 'knowledge/restore':
      case 'knowledge/restore-standalone':
        return { handled: true, value: await backend.resources.knowledge.restore(resourceActor, payload as any) }
      case 'knowledge/revise-resource':
        return { handled: true, value: await backend.resources.knowledgeResources.revise(resourceActor, payload as any) }
      case 'knowledge/restore-resource':
        return { handled: true, value: await backend.resources.knowledgeResources.restore(resourceActor, payload as any) }
      case 'knowledge/copy-preview':
        return { handled: true, value: await backend.knowledgeCopies.preview(resourceActor, payload as any) }
      case 'knowledge/copy':
        return { handled: true, value: await backend.knowledgeCopies.create(resourceActor, payload as any) }
      case 'knowledge/copy-origin':
        return { handled: true, value: await backend.knowledgeCopies.origin(resourceActor, payload as any) }
      case 'knowledge/local-copy-preview':
        return { handled: true, value: await backend.localKnowledgeCopies.preview(resourceActor, payload as any) }
      case 'knowledge/local-copy':
        return { handled: true, value: await backend.localKnowledgeCopies.create(resourceActor, payload as any) }
      case 'knowledge/local-copy-origin':
        return { handled: true, value: await backend.localKnowledgeCopies.origin(resourceActor, payload as any) }

      // ---- Artifacts ----
      case 'artifacts/list':
        return { handled: true, value: await backend.artifacts.list(owner, payload) }
      case 'artifacts/create':
        return { handled: true, value: await backend.artifacts.create(owner, payload) }
      case 'artifacts/revise':
        return { handled: true, value: await backend.artifacts.revise(owner, payload) }
      case 'artifacts/withdraw':
        return { handled: true, value: await backend.artifacts.withdraw(owner, payload) }
      case 'artifacts/versions': {
        const artifactId = typeof payload.artifactId === 'string' ? payload.artifactId : String(payload.id ?? '')
        const version = typeof payload.version === 'number' ? payload.version : 1
        return { handled: true, value: await backend.artifacts.readVersion(backend.pool, owner, artifactId, version) }
      }
      case 'artifacts/availability':
        return { handled: true, value: await backend.artifacts.availability(owner, payload) }
      case 'artifacts/source':
        return { handled: true, value: await backend.artifacts.listSource(owner, payload as any) }
      case 'artifacts/task/list':
        return { handled: true, value: await backend.artifacts.listTask(owner, payload as any) }
      case 'artifacts/role/list':
        return { handled: true, value: await backend.artifacts.listByRole(owner, String(payload.roleId ?? '')) }
      case 'artifacts/conversation/list':
        return { handled: true, value: { items: [] } }
      case 'artifacts/feedback/list':
        return { handled: true, value: await backend.artifactFeedback.list(owner, payload) }
      case 'artifacts/feedback/add':
        return { handled: true, value: await backend.artifactFeedback.add(owner, payload) }
      case 'artifacts/revision/list':
        return { handled: true, value: await backend.artifactRevisions.list(owner, String(payload.artifactId ?? '')) }
      case 'artifacts/revision/request':
        return { handled: true, value: await backend.artifactRevisions.request(owner, payload) }
      case 'artifacts/files/list':
        return { handled: true, value: { items: [] } }

      // ---- Web Access Policy ----
      case 'web-access/get':
        return { handled: true, value: await backend.webAccess.get(owner, payload) }
      case 'web-access/update':
      case 'web-access/change':
        return { handled: true, value: await backend.webAccess.change(owner, payload) }

      default:
        return { handled: false }
    }
  }
}
