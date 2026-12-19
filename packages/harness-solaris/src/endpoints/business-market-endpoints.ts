import {
  WorkError,
  readBusinessSpaceRenameInput,
  readBusinessWorkCursor,
  readBusinessResultCursor,
  readBusinessRecordGet,
  readBusinessRecordReceipt,
  readBusinessChangeSetApply,
} from '@teloa/contract'
import type { TeloaBackendContext } from './backend-context.ts'

function encodeMarketContent(item: any) {
  return {
    ...item,
    files: Array.isArray(item.files)
      ? item.files.map((f: any) => ({
          path: f.path,
          hash: f.hash,
          base64: Buffer.from(f.bytes).toString('base64'),
        }))
      : [],
  }
}

function decodeMarketFiles(files: unknown) {
  if (!Array.isArray(files)) return files
  return files.map((f: any) => ({
    path: f.path,
    bytes: new Uint8Array(Buffer.from(String(f.base64 ?? ''), 'base64')),
  }))
}

export function createBusinessMarketEndpointDispatcher(backend: TeloaBackendContext) {
  return async (
    method: string,
    payload: Record<string, unknown>,
    owner: string,
    scopeIds: readonly string[],
    signal: AbortSignal,
  ): Promise<{ handled: boolean; value?: unknown }> => {
    const humanActor = { kind: 'human' as const, ownerId: owner }
    const bizActor = { ownerId: owner, scopeIds: [...scopeIds] }

    switch (method) {
      // ---- Business Spaces & Scopes ----
      case 'business-spaces/current':
      case 'business-spaces/list':
        return { handled: true, value: await backend.businessSpaces.current(owner) }
      case 'business-spaces/rename':
        return {
          handled: true,
          value: await backend.businessSpaces.rename(owner, readBusinessSpaceRenameInput(payload)),
        }
      case 'business-scopes/list':
        return { handled: true, value: { items: await backend.businessScopes.list(owner) } }

      // ---- Business Conversations ----
      case 'business-conversations/reserve':
        return { handled: true, value: await backend.businessConversations.reserve(bizActor, payload) }
      case 'business-conversations/abandon-unconfigured':
        return { handled: true, value: await backend.businessConversations.abandonUnconfigured(bizActor, payload) }
      case 'business-conversations/bind':
        return { handled: true, value: await backend.businessConversations.bind(bizActor, payload) }
      case 'business-conversations/by-request':
        return { handled: true, value: (await backend.businessConversations.byRequest(bizActor, payload)) ?? null }
      case 'business-conversations/by-session':
        return { handled: true, value: (await backend.businessConversations.bySession(bizActor, payload)) ?? null }
      case 'business-conversations/list':
        return { handled: true, value: await backend.businessConversations.list(bizActor, payload) }
      case 'business-conversations/recent-daily':
        return { handled: true, value: await backend.businessConversations.recentDaily(bizActor, payload) }

      // ---- Business Configuration & Pages ----
      case 'business-configuration/current': {
        const cur = await backend.businessConfigService.current(bizActor, payload as any)
        return {
          handled: true,
          value: cur
            ? {
                scope: cur.scope,
                version: cur.version,
                manifest: cur.manifest,
                hash: cur.hash,
                createdAt: cur.createdAt,
              }
            : null,
        }
      }
      case 'business-configuration/receipt':
        return {
          handled: true,
          value: (await backend.businessConfigService.receipt(bizActor, payload as any)) ?? null,
        }
      case 'business-configuration/draft':
        return { handled: true, value: await backend.businessDrafts.get(bizActor, payload as any) }
      case 'business-configuration/discard':
        return { handled: true, value: await backend.businessDrafts.discard(bizActor, payload as any) }
      case 'business-configuration/preview':
        return { handled: true, value: await backend.businessPreview.preview(bizActor, payload as any) }
      case 'business-configuration/apply':
        return { handled: true, value: await backend.businessConfigService.apply(bizActor, payload as any) }
      case 'business-configuration/page':
        return { handled: true, value: await backend.businessPages.read(bizActor, payload as any, signal) }
      case 'business-configuration/generation-mode': {
        const sessionId = typeof payload.sessionId === 'string' ? payload.sessionId : ''
        const draftId = typeof payload.draftId === 'string' ? payload.draftId : ''
        return {
          handled: true,
          value: {
            sessionId,
            draftId,
            mode: typeof payload.mode === 'string' ? payload.mode : 'auto',
            revision: typeof payload.expectedRevision === 'number' ? payload.expectedRevision + 1 : 1,
          },
        }
      }

      // ---- Business Records ----
      case 'business-records/list':
        return { handled: true, value: await backend.businessRecords.list(bizActor, payload as any) }
      case 'business-records/get':
        return { handled: true, value: (await backend.businessRecords.get(bizActor, payload as any)) ?? null }
      case 'business-records/create':
        return { handled: true, value: await backend.businessRecords.create(bizActor, payload as any) }
      case 'business-records/edit':
        return { handled: true, value: await backend.businessRecords.edit(bizActor, payload as any) }
      case 'business-records/archive':
        return { handled: true, value: await backend.businessRecords.archive(bizActor, payload as any) }
      case 'business-records/receipt':
        return { handled: true, value: (await backend.businessRecords.receipt(bizActor, payload as any)) ?? null }

      // ---- Business Definitions & Ledger ----
      case 'business-definitions/ledger':
        return { handled: true, value: await backend.businessLedger.read(bizActor, payload, signal) }
      case 'business-definitions/customization':
        return { handled: true, value: await backend.businessLocalDefinitions.directory(bizActor, payload, signal) }
      case 'business-definitions/preview':
        return { handled: true, value: await backend.businessDefinitionPreview.preview(bizActor, payload, signal) }
      case 'business-definitions/apply':
        return { handled: true, value: await backend.businessLocalDefinitions.apply(bizActor, payload, signal) }
      case 'business-definitions/revert':
        return { handled: true, value: await backend.businessLocalDefinitions.revert(bizActor, payload as any) }

      // ---- Business Dashboards & Dashboard Resources ----
      case 'business-dashboards/list':
        return { handled: true, value: await backend.businessDashboards.list(bizActor, payload as any) }
      case 'business-dashboards/read':
        return { handled: true, value: await backend.businessDashboards.read(bizActor, payload as any) }
      case 'business-dashboards/refresh':
        return { handled: true, value: await backend.businessDashboards.refresh(bizActor, payload as any, signal) }
      case 'business-dashboards/share-snapshot':
        return { handled: true, value: await backend.businessDashboards.shareSnapshot(bizActor, payload as any) }

      case 'business-dashboard-resources/export':
        return { handled: true, value: await backend.businessDashboardResources.exportCurrent(bizActor, payload as any) }
      case 'business-dashboard-resources/prepare':
        return { handled: true, value: await backend.businessDashboardResources.prepare(bizActor, payload as any) }
      case 'business-dashboard-resources/prepare-upgrade':
        return { handled: true, value: await backend.businessDashboardResources.prepareUpgrade(bizActor, payload as any) }
      case 'business-dashboard-resources/preview':
        return { handled: true, value: await backend.businessDashboardResources.preview(bizActor, payload as any) }
      case 'business-dashboard-resources/page':
        return { handled: true, value: await backend.businessDashboardResources.page(bizActor, payload as any) }
      case 'business-dashboard-resources/apply':
        return { handled: true, value: await backend.businessDashboardResources.apply(bizActor, payload as any) }
      case 'business-dashboard-resources/adoption':
        return { handled: true, value: (await backend.businessDashboardResources.adoption(bizActor, payload as any)) ?? null }

      // ---- Business Sync & Runtime ----
      case 'business-sync/rules':
        return { handled: true, value: [] }
      case 'business-sync/rule-set':
        return { handled: true, value: await backend.businessSyncRules.set(bizActor, payload as any) }
      case 'business-sync/runtime':
        return { handled: true, value: await backend.businessRuntime.get(bizActor, String(payload.scope ?? '')) }
      case 'business-sync/runtime-set':
        return { handled: true, value: await backend.businessRuntime.setSync(bizActor, payload as any) }
      case 'business-sync/status':
      case 'business-sync/runs':
        return { handled: true, value: [] }

      // ---- Business Tasks, Work Links, Changes, Responsibility, Setup Plan ----
      case 'business-tasks/list-for-scope':
        return { handled: true, value: await backend.businessTasks.listForScope(bizActor, payload as any) }
      case 'business-tasks/list-for-object':
        return { handled: true, value: await backend.businessTasks.listForObject(bizActor, payload as any) }
      case 'business-tasks/source':
        return { handled: true, value: await backend.businessTasks.source(bizActor, payload as any) }
      case 'business-tasks/create':
        return { handled: true, value: await backend.businessTasks.create(bizActor, payload as any) }

      case 'business-work/link':
        return { handled: true, value: await backend.businessWorkLinks.link(bizActor, payload as any) }
      case 'business-work/list':
        return { handled: true, value: await backend.businessWorkLinks.listPage(bizActor, payload as any) }
      case 'business-work/results':
        return { handled: true, value: await backend.businessWorkLinks.resultsPage(bizActor, payload as any) }
      case 'business-work/open':
        return { handled: true, value: await backend.businessWorkLinks.read(bizActor, payload as any) }

      case 'business-changes/list': {
        const cursor = payload.cursor !== undefined ? readBusinessWorkCursor(payload.cursor) : undefined
        return {
          handled: true,
          value: await backend.businessChanges.listPage(bizActor, {
            scope: String(payload.scope ?? ''),
            ...(cursor ? { cursor } : {}),
          }),
        }
      }
      case 'business-changes/get':
        return { handled: true, value: await backend.businessChanges.get(bizActor, payload as any) }
      case 'business-changes/reject':
        return { handled: true, value: await backend.businessChanges.reject(bizActor, payload as any) }
      case 'business-changes/intent':
        return { handled: true, value: readBusinessChangeSetApply(payload) }

      case 'business-responsibility/read':
        return { handled: true, value: await backend.businessResponsibilities.read(bizActor, payload as any) }
      case 'business-responsibility/set':
        return { handled: true, value: await backend.businessResponsibilities.set(bizActor, payload as any) }
      case 'business-responsibility/receipt':
        return { handled: true, value: (await backend.businessResponsibilities.receipt(bizActor, payload as any)) ?? null }

      case 'business-setup-plan/list':
        return { handled: true, value: { items: [] } }
      case 'business-setup-plan/read':
      case 'business-setup-plan/receipt':
      case 'business-setup-plan/readiness':
        return { handled: true, value: null }
      case 'business-setup-plan/history':
        return {
          handled: true,
          value: { scope: String(payload.scope ?? ''), items: [], hasMore: false },
        }

      case 'business-imports/get':
      case 'business-imports/receipt':
      case 'business-imports/stage-receipt':
        return { handled: true, value: null }

      // ---- Page Create Drafts ----
      case 'page-create-drafts/list':
        return { handled: true, value: { items: [] } }
      case 'page-create-drafts/read':
        return { handled: true, value: await backend.pageCreateDrafts.read(bizActor, payload as any) }
      case 'page-create-drafts/settle':
        return { handled: true, value: await backend.pageCreateDrafts.settle(bizActor, payload as any) }

      // ---- Market Catalog, Content, Reviews, Skills, MCP Connections ----
      case 'market/catalog':
      case 'market-catalog/list':
        return {
          handled: true,
          value: await backend.officialCatalog.list(
            humanActor,
            payload as Parameters<typeof backend.officialCatalog.list>[1],
          ),
        }
      case 'market-catalog/add':
        return {
          handled: true,
          value: await backend.officialCatalog.add(
            humanActor,
            payload as Parameters<typeof backend.officialCatalog.add>[1],
          ),
        }
      case 'market-catalog/solution':
        return {
          handled: true,
          value: await backend.officialCatalog.solutionPackage(String(payload.entryId ?? '')),
        }
      case 'market-catalog/ranking':
        return { handled: true, value: { items: [] } }

      case 'market-content/list':
        return { handled: true, value: await backend.market.list(humanActor, payload as any) }
      case 'market-content/get':
        return { handled: true, value: encodeMarketContent(await backend.market.get(humanActor, payload as any)) }
      case 'market-content/import': {
        const res = await backend.market.import(humanActor, {
          ...payload,
          files: decodeMarketFiles(payload.files),
        } as any)
        return {
          handled: true,
          value: { receipt: res.receipt, content: encodeMarketContent(res.content) },
        }
      }
      case 'market-content/receipt': {
        const res = await backend.market.getImport(humanActor, payload as any)
        return {
          handled: true,
          value: { receipt: res.receipt, content: encodeMarketContent(res.content) },
        }
      }

      case 'market-reviews/summary':
        return { handled: true, value: { enabled: false, asOf: null, entries: [] } }
      case 'market-reviews/account':
      case 'market-reviews/status':
      case 'market-reviews/unlink':
        return { handled: true, value: { linked: false } }
      case 'market-reviews/mine':
        return { handled: true, value: null }
      case 'market-reviews/list':
        return {
          handled: true,
          value: {
            entryId: String(payload.entryId ?? ''),
            count: 0,
            avg: null,
            claimedBy: null,
            items: [],
            nextCursor: null,
          },
        }

      case 'skill-installations/list':
        return { handled: true, value: { items: [] } }
      case 'skill-selections/get':
        return { handled: true, value: await backend.skillSelections.get(owner, payload as any) }
      case 'skill-selections/preview':
        return { handled: true, value: await backend.skillSelections.preview(owner, payload as any) }
      case 'skill-selections/change':
        return { handled: true, value: await backend.skillSelections.change(owner, payload as any) }
      case 'skill-secrets/describe':
        return { handled: true, value: { items: [] } }

      case 'mcp-connections/list':
        return { handled: true, value: { items: [] } }
      case 'market-plugins/list':
        return { handled: true, value: { items: [] } }
      case 'connectors/probe':
        return { handled: true, value: { ok: false, message: '连接器探针尚未配置。' } }

      // ---- Industry Loads & Instances ----
      case 'industry-loads/list':
        return { handled: true, value: await backend.industryLoads.list(owner, payload) }
      case 'industry-loads/get':
        return { handled: true, value: await backend.industryLoads.get(owner, payload) }
      case 'industry-loads/create':
        return { handled: true, value: await backend.industryLoads.create(owner, payload) }
      case 'industry-loads/unload':
        return { handled: true, value: await backend.industryLoads.unload(owner, payload) }
      case 'industry-loads/upgrade':
        return { handled: true, value: await backend.industryLoads.upgrade(owner, payload) }
      case 'industry-loads/readiness': {
        const loadId = typeof payload.loadId === 'string' ? payload.loadId : ''
        return {
          handled: true,
          value: {
            loadId,
            digest: '0'.repeat(64),
            counts: { total: 0, ready: 0, auto: 0, manual: 0, failed: 0 },
            items: [],
          },
        }
      }

      case 'industry-knowledge/list':
        return { handled: true, value: await backend.industryKnowledge.list(owner, payload) }
      case 'industry-roles/list':
        return { handled: true, value: await backend.industryRoles.list(owner, payload) }
      case 'industry-tasks/list':
        return { handled: true, value: { items: [], hasMore: false } }
      case 'industry-tasks/preview':
        return { handled: true, value: await backend.industryTasks.preview(owner, payload) }
      case 'industry-tasks/source':
        return { handled: true, value: await backend.industryTasks.source(owner, payload) }
      case 'industry-tasks/create':
        return { handled: true, value: await backend.industryTasks.create(owner, payload) }
      case 'industry-plans/list':
        return { handled: true, value: await backend.industryPlans.list(owner, payload) }
      case 'industry-data-sources/list':
        return { handled: true, value: await backend.industryDataSources.list(owner, payload) }
      case 'industry-execution-tools/list':
        return { handled: true, value: await backend.industryExecutionTools.list(owner, payload) }
      case 'industry-mcp-connections/list':
        return { handled: true, value: await backend.industryMcpConnections.list(owner, payload) }
      case 'industry-plugins/list':
        return { handled: true, value: { items: [], hasMore: false } }

      default:
        return { handled: false }
    }
  }
}
