import { homedir, totalmem } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { embeddingDefaultVariant } from '@teloa/contract'
import {
  assetsCacheDir,
  inspectAssets,
  prepareAssets,
  variantFiles,
  type AssetsManifest,
  type EmbeddingVariant,
} from './assets.ts'
import {
  spawnLocalSubprocess,
  startWorkerEngine,
  type SubprocessHandle,
  type SubprocessSpawnSpec,
} from './engine.ts'
import { memoryPolicy, ortSessionOptions } from './memory-policy.ts'
import { embeddingCatalogId, embeddingCatalogVersion, embeddingProfile, profileHash } from './profile.ts'
import { createRuntimeStage } from './runtime.ts'
import {
  createEmbeddingProvider,
  createEmbeddingService,
  type TeloaEmbeddingService,
} from './service.ts'
import assetsManifest from '../runtime/assets.json' with { type: 'json' }
import { retrievalPreparationDetails } from './preparation-details.ts'
import { createOllamaEmbeddingProvider, type OllamaEmbeddingOptions } from './ollama.ts'

export type { TeloaEmbeddingService } from './service.ts'
export {
  createOllamaEmbeddingProvider,
  embeddingGemma2ProviderId,
  embeddingGemma2CatalogId,
  embeddingGemma2CatalogVersion,
  embeddingGemma2Model,
  embeddingGemma2Digest,
  embeddingGemma2Profile,
  embeddingGemma2ProfileHash,
  ollamaPreparationDetails,
} from './ollama.ts'

export const name = 'teloa-local-embedding'
export const embeddingProviderId = 'qwen3-embedding-0.6b'

export type LocalEmbeddingPluginOptions = Readonly<{
  runtimeRoot: string
  homePath?: (...segments: string[]) => string
  totalmem?: number
  env?: Readonly<Record<string, string | undefined>>
  ollama?: Pick<OllamaEmbeddingOptions, 'endpoint' | 'fetch'>
  spawn?: (spec: SubprocessSpawnSpec) => SubprocessHandle
  onWarn?: (message: string) => void
}>

export type LocalEmbeddingPluginHandle = Readonly<{
  service: TeloaEmbeddingService
  dispose: () => Promise<void>
}>

export function defaultTeloaHomePath(...segments: string[]): string {
  const base = process.env.TELOA_HOME?.trim() || join(homedir(), '.teloa')
  return join(base, ...segments)
}

export function selectVariant(env: Readonly<Record<string, string | undefined>>): EmbeddingVariant {
  return env.TELOA_BROWSER_ACCEPTANCE === '1' &&
    env.TELOA_LOCAL_EMBEDDING_ACCEPTANCE === '1' &&
    env.TELOA_LOCAL_EMBEDDING_VARIANT === 'int8'
    ? 'int8'
    : embeddingDefaultVariant
}

/** 启用只检查运行时目录与模型缓存，不下载、不安装、不加载；准备只经界面确认后的端点调用 `prepare`。 */
export function createLocalEmbeddingPlugin(
  options: LocalEmbeddingPluginOptions,
): LocalEmbeddingPluginHandle {
  const manifest = assetsManifest as AssetsManifest
  const variant = selectVariant(options.env ?? {})
  const files = variantFiles(manifest, variant)
  const cacheDir = assetsCacheDir(manifest, variant, options.homePath ?? defaultTeloaHomePath)
  const runtime = createRuntimeStage(options.runtimeRoot)
  const policy = memoryPolicy(options.totalmem ?? totalmem())
  const profile = manifest.profile
  const model = files.find(file => file.path.endsWith('.onnx'))!
  const workerPath = fileURLToPath(
    new URL('./worker' + extname(fileURLToPath(import.meta.url)), import.meta.url),
  )
  const spawnFn = options.spawn ?? spawnLocalSubprocess

  const provider = createEmbeddingProvider({
    preparationDetails: retrievalPreparationDetails(variant, cacheDir, runtime.dir),
    id: embeddingProviderId,
    catalogId: embeddingCatalogId,
    catalogVersion: embeddingCatalogVersion,
    variant,
    profileHash: profileHash(embeddingProfile(manifest, variant)),
    runtime: {
      resource: `${runtime.recipe.package}@${runtime.recipe.version}`,
      source: 'registry.npmjs.org',
      check: runtime.check,
      install: runtime.install,
    },
    assets: {
      resource: files[0]!.path,
      inspect: () => inspectAssets(cacheDir, files),
      prepare: (signal, onProgress, source) =>
        prepareAssets({
          dir: cacheDir,
          files,
          allowedHosts: manifest.allowedHosts,
          redirectHosts: manifest.redirectHosts,
          source,
          mirrors: manifest.mirrors,
          signal,
          onProgress,
        }),
    },
    startEngine: signal =>
      startWorkerEngine({
        spawn: spawnFn,
        workerPath,
        cwd: cacheDir,
        signal,
        config: {
          runtimeDir: runtime.dir,
          modelPath: join(cacheDir, model.path),
          tokenizerPath: join(cacheDir, 'tokenizer.json'),
          tokenizerConfigPath: join(cacheDir, 'tokenizer_config.json'),
          maxTokens: profile.maxTokens,
          appendedTokenId: profile.appendedTokenId,
          padTokenId: profile.padTokenId,
          queryInstruction: profile.queryInstruction,
          documentPrefix: profile.documentPrefix,
          kvLayers: profile.kvLayers,
          kvHeads: profile.emptyKvShape[1]!,
          headDim: profile.emptyKvShape[3]!,
          batchSize: policy.batchSize,
          dimensions: profile.dimensions,
          sessionOptions: ortSessionOptions(manifest.sessionOptions?.[variant]),
        },
      }),
    idleTimeoutMs: policy.idleTimeoutMs,
    totalMemoryBytes: options.totalmem ?? totalmem(),
    onChange: state => {
      if (state.phase === 'failed') {
        options.onWarn?.(`本地检索模型准备失败（${state.download?.reason ?? 'load'}）。`)
      }
    },
  })

  const ollama = createOllamaEmbeddingProvider({
    ...options.ollama,
    totalMemoryBytes: options.totalmem ?? totalmem(),
    onChange: state => {
      if (state.phase === 'failed') {
        options.onWarn?.(`EmbeddingGemma 2 准备失败（${state.download?.reason ?? 'load'}）。`)
      }
    },
  })

  const service = createEmbeddingService([provider, ollama])
  return {
    service,
    async dispose() {
      await Promise.all([provider.dispose(), ollama.dispose()])
    },
  }
}
