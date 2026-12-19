import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import type {
  AuthScheme,
  InputModality,
  OutputLimitField,
  Provider,
  ProviderModel,
  ProviderType,
  ProxyConfig,
  ReasoningEffort,
  ThinkingEffortKey,
} from 'solaris-agent'
import { validateProvider } from 'solaris-agent'
import { writeFileAtomic } from '../credentials/atomic-file.ts'
import type { TeloaCredentialStore } from '../credentials/store.ts'
import { isLocalAddress } from './ollama-client.ts'

export type StoredModelConfig = Readonly<{
  id: string
  label?: string
  wireModelId?: string
  contextTokens: number
  maxOutputTokens: number
  inputModalities?: readonly InputModality[]
  reasoningEfforts?: readonly ReasoningEffort[]
  thinkingBudgets?: Readonly<Partial<Record<ThinkingEffortKey, number>>>
  type?: ProviderType
  outputLimitField?: OutputLimitField
}>

export type StoredProviderConfig = Readonly<{
  id: string
  label: string
  type: ProviderType
  baseUrl: string
  authScheme: AuthScheme
  authHeader?: string
  credentialRef: string
  requiresCredential: boolean
  outputLimitField?: OutputLimitField
  enabled: boolean
  builtIn?: boolean
  models: readonly StoredModelConfig[]
}>

export type ModelSettingsDocument = Readonly<{
  schema: 'teloa.solaris-models/v1'
  defaultModel?: string
  defaultEffort?: ReasoningEffort
  proxy?: ProxyConfig
  providers: readonly StoredProviderConfig[]
}>

export type ModelCatalogGroupView = Readonly<{
  id: string
  label: string
  type: ProviderType
  baseUrl: string
  credentialRef: string
  requiresCredential: boolean
  hasCredential: boolean
  enabled: boolean
  remote: boolean
  models: readonly StoredModelConfig[]
}>

export type ModelCatalogSnapshot = Readonly<{
  defaultModel: string | null
  defaultEffort: ReasoningEffort | null
  routableProviders: readonly string[]
  missingCredentialProviders: readonly string[]
  groups: readonly ModelCatalogGroupView[]
  hasRunnableModel: boolean
}>

export const BUILTIN_PROVIDERS: readonly StoredProviderConfig[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek',
    type: 'chat-completions',
    baseUrl: 'https://api.deepseek.com/v1',
    authScheme: 'bearer',
    credentialRef: 'DEEPSEEK_API_KEY',
    requiresCredential: true,
    outputLimitField: 'max_tokens',
    enabled: true,
    builtIn: true,
    models: [
      {
        id: 'deepseek-chat',
        label: 'DeepSeek Chat',
        contextTokens: 128_000,
        maxOutputTokens: 8_192,
        inputModalities: ['text'],
      },
      {
        id: 'deepseek-reasoner',
        label: 'DeepSeek Reasoner',
        contextTokens: 128_000,
        maxOutputTokens: 32_768,
        inputModalities: ['text'],
        reasoningEfforts: ['low', 'medium', 'high'],
      },
    ],
  },
  {
    id: 'openai',
    label: 'OpenAI',
    type: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    authScheme: 'bearer',
    credentialRef: 'OPENAI_API_KEY',
    requiresCredential: true,
    outputLimitField: 'max_output_tokens',
    enabled: true,
    builtIn: true,
    models: [
      {
        id: 'gpt-4o',
        label: 'GPT-4o',
        contextTokens: 128_000,
        maxOutputTokens: 16_384,
        inputModalities: ['text', 'image'],
      },
      {
        id: 'o3-mini',
        label: 'o3-mini',
        contextTokens: 200_000,
        maxOutputTokens: 65_536,
        inputModalities: ['text'],
        reasoningEfforts: ['low', 'medium', 'high'],
      },
    ],
  },
  {
    id: 'anthropic',
    label: 'Anthropic',
    type: 'anthropic-messages',
    baseUrl: 'https://api.anthropic.com',
    authScheme: 'x-api-key',
    credentialRef: 'ANTHROPIC_API_KEY',
    requiresCredential: true,
    outputLimitField: 'max_tokens',
    enabled: true,
    builtIn: true,
    models: [
      {
        id: 'claude-sonnet-4-20250514',
        label: 'Claude Sonnet 4',
        contextTokens: 200_000,
        maxOutputTokens: 16_384,
        inputModalities: ['text', 'image'],
        reasoningEfforts: ['low', 'medium', 'high'],
        thinkingBudgets: { low: 2048, medium: 8192, high: 16384 },
      },
    ],
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    type: 'chat-completions',
    baseUrl: 'https://api.minimaxi.com/v1',
    authScheme: 'bearer',
    credentialRef: 'MINIMAX_API_KEY',
    requiresCredential: true,
    outputLimitField: 'max_tokens',
    enabled: true,
    builtIn: true,
    models: [
      {
        id: 'MiniMax-M2',
        label: 'MiniMax M2',
        contextTokens: 200_000,
        maxOutputTokens: 16_384,
        inputModalities: ['text'],
      },
      {
        id: 'MiniMax-M2-Flash',
        label: 'MiniMax M2 Flash',
        contextTokens: 200_000,
        maxOutputTokens: 8_192,
        inputModalities: ['text'],
      },
    ],
  },
  {
    id: 'ollama',
    label: 'Ollama (Local)',
    type: 'chat-completions',
    baseUrl: 'http://127.0.0.1:11434/v1',
    authScheme: 'bearer',
    credentialRef: 'OLLAMA_API_KEY',
    requiresCredential: false,
    outputLimitField: 'max_tokens',
    enabled: true,
    builtIn: true,
    models: [],
  },
]

function toSolarisModel(model: StoredModelConfig): ProviderModel {
  return {
    id: model.id,
    contextTokens: model.contextTokens,
    maxOutputTokens: model.maxOutputTokens,
    ...(model.wireModelId !== undefined ? { wireModelId: model.wireModelId } : {}),
    ...(model.inputModalities !== undefined ? { inputModalities: [...model.inputModalities] } : {}),
    ...(model.reasoningEfforts !== undefined && model.reasoningEfforts.length > 0
      ? { reasoningEfforts: [...model.reasoningEfforts] }
      : {}),
    ...(model.thinkingBudgets !== undefined ? { thinkingBudgets: { ...model.thinkingBudgets } } : {}),
    ...(model.type !== undefined ? { type: model.type } : {}),
    ...(model.outputLimitField !== undefined ? { outputLimitField: model.outputLimitField } : {}),
  }
}

export function toSolarisProvider(config: StoredProviderConfig): Provider {
  const auth =
    config.authScheme === 'x-api-key' && config.authHeader
      ? { scheme: 'x-api-key' as const, credentialRef: config.credentialRef, header: config.authHeader }
      : { scheme: config.authScheme, credentialRef: config.credentialRef }
  const provider: Provider = {
    id: config.id,
    type: config.type,
    baseUrl: config.baseUrl,
    auth,
    models: config.models.map(toSolarisModel),
    ...(config.outputLimitField !== undefined ? { outputLimitField: config.outputLimitField } : {}),
  }
  validateProvider(provider)
  return provider
}

export class TeloaModelCatalog {
  private readonly settingsPath: string
  private readonly credentials: TeloaCredentialStore
  private doc: ModelSettingsDocument
  private readonly listeners = new Set<() => void>()

  constructor(options: {
    runtimeRoot: string
    credentials: TeloaCredentialStore
    initialProviders?: readonly StoredProviderConfig[]
    initialDefaultModel?: string
  }) {
    this.settingsPath = join(options.runtimeRoot, 'model-settings.json')
    this.credentials = options.credentials
    this.doc = {
      schema: 'teloa.solaris-models/v1',
      ...(options.initialDefaultModel !== undefined ? { defaultModel: options.initialDefaultModel } : {}),
      providers: options.initialProviders ?? BUILTIN_PROVIDERS,
    }
  }

  async load(): Promise<void> {
    try {
      const raw = await readFile(this.settingsPath, 'utf8')
      const parsed = JSON.parse(raw) as Partial<ModelSettingsDocument>
      if (parsed.schema === 'teloa.solaris-models/v1' && Array.isArray(parsed.providers)) {
        const merged = new Map<string, StoredProviderConfig>()
        for (const builtIn of BUILTIN_PROVIDERS) {
          merged.set(builtIn.id, builtIn)
        }
        for (const provider of parsed.providers) {
          if (provider && typeof provider.id === 'string' && provider.id.trim()) {
            merged.set(provider.id, provider)
          }
        }
        this.doc = {
          schema: 'teloa.solaris-models/v1',
          ...(typeof parsed.defaultModel === 'string' ? { defaultModel: parsed.defaultModel } : {}),
          ...(parsed.defaultEffort !== undefined ? { defaultEffort: parsed.defaultEffort } : {}),
          ...(parsed.proxy !== undefined ? { proxy: parsed.proxy } : {}),
          providers: [...merged.values()],
        }
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error
      }
    }
  }

  async save(): Promise<void> {
    await writeFileAtomic(this.settingsPath, JSON.stringify(this.doc, null, 2) + '\n', {
      mode: 0o600,
      dirMode: 0o700,
    })
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  private emitChange(): void {
    for (const listener of this.listeners) {
      try {
        listener()
      } catch {
        // isolate listeners
      }
    }
  }

  proxyConfig(): ProxyConfig | undefined {
    return this.doc.proxy
  }

  async setProxyConfig(proxy: ProxyConfig | undefined): Promise<void> {
    this.doc = {
      schema: 'teloa.solaris-models/v1',
      ...(this.doc.defaultModel !== undefined ? { defaultModel: this.doc.defaultModel } : {}),
      ...(this.doc.defaultEffort !== undefined ? { defaultEffort: this.doc.defaultEffort } : {}),
      ...(proxy !== undefined ? { proxy } : {}),
      providers: this.doc.providers,
    }
    await this.save()
    this.emitChange()
  }

  async upsertProvider(config: StoredProviderConfig): Promise<void> {
    if (!config.id || config.id.includes('/')) {
      throw new Error(`Invalid provider id: ${config.id}`)
    }
    if (config.models.length > 0) {
      toSolarisProvider(config)
    }
    const next = this.doc.providers.filter(p => p.id !== config.id)
    next.push(config)
    this.doc = {
      ...this.doc,
      providers: next,
    }
    await this.save()
    this.emitChange()
  }

  async removeProvider(providerId: string): Promise<boolean> {
    const existing = this.doc.providers.find(p => p.id === providerId)
    if (!existing || existing.builtIn) return false
    const next = this.doc.providers.filter(p => p.id !== providerId)
    const defaultCleared = this.doc.defaultModel?.startsWith(`${providerId}/`)
    this.doc = {
      schema: 'teloa.solaris-models/v1',
      ...(!defaultCleared && this.doc.defaultModel !== undefined
        ? { defaultModel: this.doc.defaultModel }
        : {}),
      ...(!defaultCleared && this.doc.defaultEffort !== undefined
        ? { defaultEffort: this.doc.defaultEffort }
        : {}),
      ...(this.doc.proxy !== undefined ? { proxy: this.doc.proxy } : {}),
      providers: next,
    }
    await this.save()
    this.emitChange()
    return true
  }

  async setDefaultModel(modelRef: string | undefined, effort?: ReasoningEffort): Promise<void> {
    if (modelRef !== undefined) {
      const resolved = this.findModel(modelRef)
      if (!resolved) {
        throw new Error(`Unknown model reference: ${modelRef}`)
      }
      if (effort !== undefined && !(resolved.model.reasoningEfforts ?? []).includes(effort)) {
        throw new Error(`Model ${modelRef} does not support reasoning effort ${effort}`)
      }
    }
    this.doc = {
      schema: 'teloa.solaris-models/v1',
      ...(modelRef !== undefined ? { defaultModel: modelRef } : {}),
      ...(effort !== undefined ? { defaultEffort: effort } : {}),
      ...(this.doc.proxy !== undefined ? { proxy: this.doc.proxy } : {}),
      providers: this.doc.providers,
    }
    await this.save()
    this.emitChange()
  }

  /** Sync discovered Ollama local models into the `ollama` provider entry. */
  async syncOllamaModels(
    endpoint: string,
    models: readonly { name: string; contextTokens: number; supportsVision: boolean }[],
  ): Promise<void> {
    const existing = this.doc.providers.find(p => p.id === 'ollama')
    const baseUrl = `${endpoint.replace(/\/+$/, '')}/v1`
    const updated: StoredProviderConfig = {
      id: 'ollama',
      label: existing?.label ?? 'Ollama (Local)',
      type: 'chat-completions',
      baseUrl,
      authScheme: 'bearer',
      credentialRef: existing?.credentialRef ?? 'OLLAMA_API_KEY',
      requiresCredential: false,
      outputLimitField: 'max_tokens',
      enabled: true,
      builtIn: true,
      models: models.map(m => ({
        id: m.name,
        label: m.name,
        contextTokens: m.contextTokens,
        maxOutputTokens: Math.min(8_192, Math.max(1_024, Math.floor(m.contextTokens / 4))),
        inputModalities: m.supportsVision ? (['text', 'image'] as const) : (['text'] as const),
      })),
    }
    await this.upsertProvider(updated)
  }

  findModel(modelRef: string): { provider: StoredProviderConfig; model: StoredModelConfig } | undefined {
    const slash = modelRef.indexOf('/')
    if (slash <= 0) return undefined
    const providerId = modelRef.slice(0, slash)
    const modelId = modelRef.slice(slash + 1)
    const provider = this.doc.providers.find(p => p.id === providerId)
    if (!provider) return undefined
    const model = provider.models.find(m => m.id === modelId)
    if (!model) return undefined
    return { provider, model }
  }

  isRemoteModel(modelRef: string): boolean {
    const found = this.findModel(modelRef)
    if (!found) return false
    return !isLocalAddress(found.provider.baseUrl)
  }

  modelSupportsImages(modelRef: string): boolean {
    const found = this.findModel(modelRef)
    if (!found) return false
    return (found.model.inputModalities ?? ['text']).includes('image')
  }

  hasCredentialForProvider(provider: StoredProviderConfig): boolean {
    if (!provider.requiresCredential) return true
    return this.credentials.hasSecret(provider.credentialRef)
  }

  isModelRunnable(modelRef: string): boolean {
    const found = this.findModel(modelRef)
    if (!found || !found.provider.enabled) return false
    return this.hasCredentialForProvider(found.provider)
  }

  /**
   * Build non-empty Solaris Provider[] suitable for createAgentServer / updateSurface.
   * Only enabled providers with >=1 models are included; falls back to a local stub provider
   * if a user has disabled every provider.
   */
  buildSolarisProviders(): Provider[] {
    const active: Provider[] = []
    for (const provider of this.doc.providers) {
      if (!provider.enabled || provider.models.length === 0) continue
      active.push(toSolarisProvider(provider))
    }
    if (active.length === 0) {
      active.push({
        id: 'teloa-unconfigured',
        type: 'chat-completions',
        baseUrl: 'http://127.0.0.1:9/v1',
        auth: { scheme: 'bearer', credentialRef: 'TELOA_UNCONFIGURED' },
        models: [
          {
            id: 'setup-required',
            contextTokens: 32_768,
            maxOutputTokens: 4_096,
            inputModalities: ['text'],
          },
        ],
      })
    }
    return active
  }

  /** Resolve a guaranteed-valid default model ref existing inside buildSolarisProviders(). */
  resolveEffectiveDefaultModel(): { model: string; effort?: ReasoningEffort } {
    const solarisProviders = this.buildSolarisProviders()
    const validRefs = new Map<string, ProviderModel>()
    for (const provider of solarisProviders) {
      for (const model of provider.models) {
        validRefs.set(`${provider.id}/${model.id}`, model)
      }
    }

    if (this.doc.defaultModel && validRefs.has(this.doc.defaultModel)) {
      const model = validRefs.get(this.doc.defaultModel)!
      const effort =
        this.doc.defaultEffort && (model.reasoningEfforts ?? []).includes(this.doc.defaultEffort)
          ? this.doc.defaultEffort
          : undefined
      return effort !== undefined
        ? { model: this.doc.defaultModel, effort }
        : { model: this.doc.defaultModel }
    }

    // Prefer first runnable model (credential configured or local Ollama)
    for (const provider of this.doc.providers) {
      if (!provider.enabled || provider.models.length === 0) continue
      if (!this.hasCredentialForProvider(provider)) continue
      const first = provider.models[0]!
      const ref = `${provider.id}/${first.id}`
      if (validRefs.has(ref)) return { model: ref }
    }

    // Otherwise fall back to first declared model in Solaris providers
    const firstProvider = solarisProviders[0]!
    const firstModel = firstProvider.models[0]!
    return { model: `${firstProvider.id}/${firstModel.id}` }
  }

  allAllowedModelRefs(): string[] {
    const refs: string[] = []
    for (const provider of this.buildSolarisProviders()) {
      for (const model of provider.models) {
        refs.push(`${provider.id}/${model.id}`)
      }
    }
    return refs
  }

  /** Solaris resolveCredential implementation: supplies dummy non-empty key for local cred-free providers like Ollama. */
  resolveCredential = (ref: string): string => {
    const secret = this.credentials.resolve(ref)
    if (secret.length > 0) return secret
    const provider = this.doc.providers.find(p => p.credentialRef === ref)
    if (provider && !provider.requiresCredential) {
      return 'ollama'
    }
    return ''
  }

  snapshot(): ModelCatalogSnapshot {
    const routableProviders: string[] = []
    const missingCredentialProviders: string[] = []
    const groups: ModelCatalogGroupView[] = []

    for (const provider of this.doc.providers) {
      const hasCredential = this.hasCredentialForProvider(provider)
      const remote = !isLocalAddress(provider.baseUrl)
      if (provider.enabled && provider.models.length > 0) {
        if (hasCredential) {
          routableProviders.push(provider.id)
        } else {
          missingCredentialProviders.push(provider.id)
        }
      }
      groups.push({
        id: provider.id,
        label: provider.label,
        type: provider.type,
        baseUrl: provider.baseUrl,
        credentialRef: provider.credentialRef,
        requiresCredential: provider.requiresCredential,
        hasCredential,
        enabled: provider.enabled,
        remote,
        models: provider.models,
      })
    }

    const effective = this.resolveEffectiveDefaultModel()
    const defaultRunnable = this.isModelRunnable(effective.model)
    return {
      defaultModel: defaultRunnable ? effective.model : (this.doc.defaultModel ?? null),
      defaultEffort: effective.effort ?? null,
      routableProviders,
      missingCredentialProviders,
      groups,
      hasRunnableModel: routableProviders.length > 0,
    }
  }
}
