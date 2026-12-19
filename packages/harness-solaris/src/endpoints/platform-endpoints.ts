import { readFile, writeFile, mkdir } from 'node:fs/promises'
import { join } from 'node:path'
import os from 'node:os'
import {
  OLLAMA_DEFAULT_ADDRESS,
  WorkError,
  bundledExtensions,
  isBundledExtensionId,
  readPersonalDisplayProfile,
  type BundledExtensionView,
  type CapabilitySnapshot,
  type ModelOptionsDirectory,
} from '@teloa/contract'
import { sessionInput } from '@teloa/backend'
import type { TeloaCredentialStore } from '../credentials/store.ts'
import { OllamaClient, type TeloaModelCatalog } from '../models/index.ts'
import type { SolarisRuntime } from '../runtime/solaris-runtime.ts'
import type { SolarisMcpManager } from '../surface/mcp-manager.ts'
import type { SolarisSkillSync } from '../surface/skills-sync.ts'
import type { TeloaBackendContext } from './backend-context.ts'

export type SolarisRuntimeEndpointPorts = Readonly<{
  runtime?: SolarisRuntime
  credentials?: TeloaCredentialStore
  modelCatalog?: TeloaModelCatalog
  mcpManager?: SolarisMcpManager
  skillSync?: SolarisSkillSync
  workspaceRoot?: string
  runtimeRoot?: string
}>

function asObj(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {}
}

export function createPlatformEndpointDispatcher(
  backend: TeloaBackendContext,
  ports: SolarisRuntimeEndpointPorts = {},
) {
  const runtimeRoot = ports.runtimeRoot ?? backend.runtimeRoot
  const profilePath = join(runtimeRoot, 'personal-profile.json')
  const voiceSettingsPath = join(runtimeRoot, 'voice-service.json')
  const extensionsState = new Map<string, boolean>([
    ['im-gateway', false],
    ['local-embedding', false],
  ])
  let conversationWatchRevision = 1

  const readProfile = async (): Promise<{ displayName: string }> => {
    try {
      const raw = JSON.parse(await readFile(profilePath, 'utf8'))
      return readPersonalDisplayProfile(raw)
    } catch {
      return { displayName: '' }
    }
  }

  const writeProfile = async (displayName: string): Promise<{ displayName: string }> => {
    const valid = readPersonalDisplayProfile({ displayName })
    await mkdir(runtimeRoot, { recursive: true, mode: 0o700 })
    await writeFile(profilePath, JSON.stringify(valid), 'utf8')
    return valid
  }

  const listSkillsCatalog = async (): Promise<CapabilitySnapshot['skills']> => {
    const server = ports.runtime?.getAgentServer()
    if (!server) return []
    try {
      const listed = await server.listSkills()
      const items = Array.isArray(listed) ? listed : (listed as { items?: any[] })?.items ?? []
      return items.map((s: any) => ({
        name: String(s.name ?? s.id ?? 'skill'),
        description: String(s.description ?? ''),
        source: String(s.source ?? 'solaris'),
        provider: String(s.provider ?? 'solaris'),
        modelInvocable: s.modelInvocable !== false,
        userInvocable: s.userInvocable !== false,
      }))
    } catch {
      return []
    }
  }

  const listBundledExtensionViews = (): BundledExtensionView[] =>
    bundledExtensions.map(ext => ({
      id: ext.id,
      packageName: ext.packageName,
      version: '0.3.0',
      state: extensionsState.get(ext.id) ? 'active' : 'available',
      configuredChannels: 0,
    }))

  const readModelOptions = (): ModelOptionsDirectory => {
    const snap = ports.modelCatalog?.snapshot()
    if (!snap) return { default: null, groups: [], failures: [] }
    let defRef: ModelOptionsDirectory['default'] = null
    if (snap.defaultModel && snap.defaultModel.includes('/')) {
      const idx = snap.defaultModel.indexOf('/')
      defRef = {
        provider: snap.defaultModel.slice(0, idx),
        model: snap.defaultModel.slice(idx + 1),
        ...(snap.defaultEffort ? { reasoningEffort: snap.defaultEffort } : {}),
      }
    }
    return {
      default: defRef,
      groups: snap.groups.map(g => ({
        id: g.id,
        name: g.label,
        remote: g.remote,
        ...(g.requiresCredential && !g.hasCredential ? { credentialMissing: true as const } : {}),
        models: g.models.map(m => ({
          id: m.id,
          name: m.label ?? m.id,
          ...(m.reasoningEfforts?.length
            ? {
                reasoning: {
                  efforts: m.reasoningEfforts.map(e => ({ id: e, name: e })),
                  ...(m.reasoningEfforts[0] ? { defaultEffort: m.reasoningEfforts[0] } : {}),
                },
              }
            : {}),
        })),
      })),
      failures: [],
    }
  }

  const buildLocalModelsOverview = async (customBaseUrl?: string) => {
    const endpoint = customBaseUrl ?? OLLAMA_DEFAULT_ADDRESS
    const client = new OllamaClient({ endpoint })
    const inspected = await client.inspect().catch(() => ({
      available: false,
      endpoint,
      models: [] as Array<{ name: string; size?: number }>,
    }))
    const totalMemGb = Math.max(1, Math.round(os.totalmem() / 1024 ** 3))
    return {
      runtime: {
        state: inspected.available ? ('running' as const) : ('missing' as const),
        version: inspected.available ? '0.6.0' : null,
        outdated: false,
        address: {
          baseURL: endpoint,
          custom: endpoint !== OLLAMA_DEFAULT_ADDRESS,
          local: endpoint.includes('127.0.0.1') || endpoint.includes('localhost'),
        },
      },
      hardware: {
        totalMemGb,
        unified: process.platform === 'darwin',
        diskFreeBytes: null,
      },
      rows: [],
      offCatalog: (inspected.models ?? []).map(m => ({
        name: m.name,
        sizeBytes: typeof m.size === 'number' ? m.size : 0,
        family: null,
        parameterSize: null,
        loaded: false,
        status: 'unverified' as const,
      })),
      pull: null,
    }
  }

  return async (
    method: string,
    payload: Record<string, unknown>,
    owner: string,
    signal: AbortSignal,
  ): Promise<{ handled: boolean; value?: unknown }> => {
    switch (method) {
      case 'runtime/readiness':
        return { handled: true, value: { ready: true, runtime: 'solaris-agent' } }

      case 'app/edition':
        return { handled: true, value: { edition: 'personal' } }

      // ---- Personal Display Profile ----
      case 'profile/get':
        return { handled: true, value: await readProfile() }
      case 'profile/initialize': {
        const current = await readProfile()
        if (current.displayName) return { handled: true, value: current }
        const valid = readPersonalDisplayProfile(payload)
        return { handled: true, value: await writeProfile(valid.displayName) }
      }
      case 'profile/save': {
        const valid = readPersonalDisplayProfile(payload)
        return { handled: true, value: await writeProfile(valid.displayName) }
      }

      // ---- Credential Store ----
      case 'credential-store/status':
        return { handled: true, value: { tier: 'file', fault: null, copies: [] } }
      case 'credential-store/plaintext-copies/delete':
        return { handled: true, value: { tier: 'file', fault: null, copies: [], refused: 0 } }

      // ---- Bundled Extensions ----
      case 'bundled-extensions/list':
        return { handled: true, value: listBundledExtensionViews() }
      case 'bundled-extensions/set': {
        const id = payload.extensionId
        if (!isBundledExtensionId(id) || typeof payload.enabled !== 'boolean') {
          throw new WorkError('teloa/invalid-input', '官方扩展请求格式不正确。')
        }
        extensionsState.set(id, payload.enabled)
        return {
          handled: true,
          value: listBundledExtensionViews().find(item => item.id === id)!,
        }
      }

      // ---- Model Options & Local Models ----
      case 'model-options/list':
        return { handled: true, value: readModelOptions() }
      case 'local-models/overview':
        return { handled: true, value: await buildLocalModelsOverview() }
      case 'local-models/address': {
        const baseURL = typeof payload.baseURL === 'string' ? payload.baseURL : undefined
        return { handled: true, value: await buildLocalModelsOverview(baseURL) }
      }
      case 'local-models/pull-status':
        return { handled: true, value: null }

      // ---- Capabilities & Session Introspection ----
      case 'capabilities/home-skills':
        return { handled: true, value: await listSkillsCatalog() }
      case 'capabilities/read': {
        const sid = sessionInput(payload)
        const conversation = await backend.conversations.ensure(owner, { sessionId: sid })
        const [skills, resourceDir] = await Promise.all([
          listSkillsCatalog(),
          backend.resources.service
            .list({ kind: 'human', ownerId: owner, scopeIds: ['general'] })
            .catch(() => ({ resources: [] })),
        ])
        const snapshot: CapabilitySnapshot = {
          schema: 'teloa.capabilities/v1',
          conversation,
          observedAt: new Date().toISOString(),
          skills,
          knowledge: { status: 'ready', resources: resourceDir.resources },
          connections: { status: 'observed', tools: [] },
          writes: { status: 'draft-only' },
        }
        return { handled: true, value: snapshot }
      }
      case 'session-capabilities/read': {
        const sid = sessionInput(payload)
        return {
          handled: true,
          value: {
            schema: 'teloa.session-capabilities/v1',
            sessionId: sid,
            status: 'ready',
            requiredCapabilities: ['general-agent'],
          },
        }
      }
      case 'session-browser/status':
        return { handled: true, value: { state: 'ready' } }
      case 'session-continuations/inspect': {
        const sid = sessionInput(payload)
        return { handled: true, value: { sessionId: sid, available: false } }
      }
      case 'session-continuations/resume':
        throw new WorkError('teloa/not-found', '当前会话没有待恢复的原会话续接点。')
      case 'resource-use/list':
        return { handled: true, value: [] }
      case 'external-harness/list':
        return { handled: true, value: [] }
      case 'external-harness/stop':
        return { handled: true, value: { accepted: true } }

      // ---- Conversations & Copies & Work Context ----
      case 'conversations/list':
        return { handled: true, value: await backend.conversations.list(owner, payload, true, signal) }
      case 'conversations/page':
        return { handled: true, value: await backend.conversations.listPage(owner, payload, true, signal) }
      case 'conversations/read':
        return { handled: true, value: await backend.conversations.read(owner, payload, signal) }
      case 'conversations/ensure':
        return { handled: true, value: await backend.conversations.ensure(owner, payload) }
      case 'conversations/create': {
        conversationWatchRevision += 1
        return { handled: true, value: await backend.conversations.create(owner, payload) }
      }
      case 'conversations/adopt': {
        conversationWatchRevision += 1
        return { handled: true, value: await backend.conversations.adopt(owner, payload) }
      }
      case 'conversations/assistant': {
        conversationWatchRevision += 1
        return {
          handled: true,
          value: await backend.conversations.ensureAssistant(owner, payload, async (_sid, register) => {
            await register()
            return true
          }),
        }
      }
      case 'conversations/watch': {
        const requested = typeof payload.revision === 'number' ? payload.revision : undefined
        if (requested !== undefined && requested === conversationWatchRevision) {
          await new Promise<void>(resolve => {
            const timer = setTimeout(resolve, 15_000)
            signal.addEventListener(
              'abort',
              () => {
                clearTimeout(timer)
                resolve()
              },
              { once: true },
            )
          })
        }
        return { handled: true, value: { revision: conversationWatchRevision } }
      }
      case 'conversations/search': {
        const query = typeof payload.query === 'string' ? payload.query.trim().toLowerCase() : ''
        const list = await backend.conversations.list(owner, {}, true, signal)
        const items = query
          ? list
              .filter(c => c.title.toLowerCase().includes(query))
              .slice(0, 50)
              .map(c => ({
                conversationId: c.id,
                sessionId: c.sessionId,
                title: c.title,
                snippet: c.title,
                seq: 1,
                type: 'user/message',
              }))
          : []
        return { handled: true, value: { items, hasMore: false } }
      }

      case 'copies/create':
        return { handled: true, value: await backend.copies.create(owner, payload) }
      case 'copies/list':
        return { handled: true, value: await backend.copies.list(owner, payload) }
      case 'copies/resolve':
        return { handled: true, value: await backend.copies.resolve(owner, payload) }
      case 'copies/release':
        return { handled: true, value: await backend.copies.release(owner, payload) }

      case 'work-context/read':
        return { handled: true, value: await backend.conversationWork.context(owner, payload) }
      case 'work-context/set':
        return { handled: true, value: await backend.conversationWork.setContext(owner, payload) }
      case 'work-context/eligibility': {
        const sid = sessionInput(payload)
        return { handled: true, value: { sessionId: sid, eligible: true } }
      }
      case 'conversation-budgets/read':
        return { handled: true, value: await backend.conversationBudgets.read(owner, payload) }
      case 'conversation-budgets/configure':
        return { handled: true, value: await backend.conversationBudgets.configure(owner, payload) }
      case 'work-requests/list':
        return { handled: true, value: [] }

      // ---- IM Channels (unconfigured defaults when im-gateway extension is off) ----
      case 'im/channels/list':
      case 'im/bindings/list':
      case 'im/groups/list':
        return { handled: true, value: [] }

      // ---- Local Retrieval / Embedding ----
      case 'retrieval/status':
        return {
          handled: true,
          value: {
            enabled: false,
            modelReady: false,
            items: [],
          },
        }
      case 'retrieval-model/status':
        return {
          handled: true,
          value: {
            state: 'not-installed',
            selectedModelId: null,
            models: [],
          },
        }
      case 'retrieval/search':
        return { handled: true, value: { items: [] } }

      // ---- Voice & Devices (clean default statuses) ----
      case 'voice-service/settings': {
        try {
          const saved = JSON.parse(await readFile(voiceSettingsPath, 'utf8'))
          return { handled: true, value: saved }
        } catch {
          return {
            handled: true,
            value: {
              configured: false,
              enabled: false,
              provider: 'minimax',
              hasApiKey: false,
              groupId: '',
              voiceId: '',
            },
          }
        }
      }
      case 'voice-service/save': {
        await mkdir(runtimeRoot, { recursive: true, mode: 0o700 })
        const next = {
          configured: Boolean(payload.apiKey || payload.groupId),
          enabled: payload.enabled !== false,
          provider: 'minimax',
          hasApiKey: Boolean(payload.apiKey),
          groupId: typeof payload.groupId === 'string' ? payload.groupId : '',
          voiceId: typeof payload.voiceId === 'string' ? payload.voiceId : '',
        }
        await writeFile(voiceSettingsPath, JSON.stringify(next), 'utf8')
        return { handled: true, value: next }
      }
      case 'voice-calls/readiness':
        return { handled: true, value: { ready: false, reason: 'voice-not-configured' } }
      case 'devices/status':
        return { handled: true, value: { enabled: false, devices: [] } }
      case 'devices/direct/status':
        return { handled: true, value: { enabled: false, devices: [], helper: null } }

      default:
        return { handled: false }
    }
  }
}
