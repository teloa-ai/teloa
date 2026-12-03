import { totalmem } from 'node:os'
import { extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import manifestFile from './runtime/assets.json' with { type: 'json' }
import {
  assetsCacheDir,
  inspectAssets,
  prepareAssets,
  variantFiles,
  type AssetsManifest,
} from './assets.ts'
import { createRuntimeStage } from './runtime.ts'
import { createEmbeddingProvider } from './service.ts'
import { createOllamaEmbeddingProvider, type OllamaEmbeddingOptions } from './ollama.ts'
import {
  embeddingProfile,
  profileHash,
  embeddingCatalogId,
  embeddingCatalogVersion,
} from './profile.ts'
import { retrievalPreparationDetails } from './preparation-details.ts'
import { memoryPolicy } from './memory-policy.ts'
import { startWorkerEngine } from './engine.ts'

export function platformEmbeddingModels(root: string, ollama?: OllamaEmbeddingOptions) {
  const manifest = manifestFile as AssetsManifest,
    variant = 'fp32'
  const files = variantFiles(manifest, variant),
    cacheDir = assetsCacheDir(manifest, variant, (...parts) => join(root, ...parts))
  const runtime = createRuntimeStage(join(root, 'runtime')),
    memory = totalmem(),
    policy = memoryPolicy(memory)
  const profile = manifest.profile,
    model = files.find((f) => f.path.endsWith('.onnx'))!
  const workerPath = fileURLToPath(
    new URL('./worker' + extname(fileURLToPath(import.meta.url)), import.meta.url),
  )
  const qwen = createEmbeddingProvider({
    preparationDetails: retrievalPreparationDetails(variant, cacheDir, runtime.dir),
    id: 'qwen3-embedding-0.6b',
    catalogId: embeddingCatalogId,
    catalogVersion: embeddingCatalogVersion,
    variant,
    profileHash: profileHash(embeddingProfile(manifest, variant)),
    runtime: {
      resource: runtime.recipe.package + '@' + runtime.recipe.version,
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
          mirrors: manifest.mirrors,
          source,
          signal,
          onProgress,
        }),
    },
    startEngine: (signal) =>
      startWorkerEngine({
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
          sessionOptions: { ...manifest.sessionOptions?.[variant] },
        },
      }),
    idleTimeoutMs: policy.idleTimeoutMs,
    totalMemoryBytes: memory,
  })
  return { 'qwen3-embedding-0.6b': qwen, 'embeddinggemma-2': createOllamaEmbeddingProvider(ollama) }
}
