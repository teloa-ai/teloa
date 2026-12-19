import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as plugin from '../src/index.ts'
import { embeddingProfile, profileHash } from '../src/profile.ts'
import { assetsCacheDir, type AssetsManifest } from '../src/assets.ts'
import { retrievalPreparationDetails } from '../src/preparation-details.ts'
import { embeddingGemma2ProfileHash, ollamaPreparationDetails } from '../src/ollama.ts'
import assets from '../runtime/assets.json' with { type: 'json' }

const unavailableOllama: typeof fetch = async () => {
  throw new TypeError('隔离测试：Ollama 未运行')
}

test('本地检索插件：启用只检查（不 spawn、不安装、不下载），缺缓存为 unprepared；停用不动运行时与缓存', async t => {
  assert.equal(plugin.name, 'teloa-local-embedding')
  const root = await mkdtemp(join(tmpdir(), 'teloa-embed-plugin-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const home = (...segments: string[]) => join(root, 'teloa-home', ...segments)
  const cache = assetsCacheDir(assets as AssetsManifest, 'fp32', home)
  await mkdir(cache, { recursive: true })
  await writeFile(join(cache, 'tokenizer.json'), 'partial')
  await mkdir(join(root, 'runtime', 'packages', 'onnxruntime-node@1.30.0'), { recursive: true })
  const spawned: unknown[] = []

  const handle = plugin.createLocalEmbeddingPlugin({
    runtimeRoot: join(root, 'runtime'),
    homePath: home,
    totalmem: 8 * 1024 ** 3,
    env: {},
    ollama: { fetch: unavailableOllama },
    spawn: spec => {
      spawned.push(spec)
      throw new Error('不应启动子进程')
    },
  })
  const service = handle.service
  for (let i = 0; i < 200 && service.snapshot().providers.some(p => p.preparation.phase === 'checking'); i++) {
    await new Promise(done => setTimeout(done, 5))
  }
  assert.deepEqual(service.snapshot(), {
    providers: [
      {
        id: 'qwen3-embedding-0.6b',
        location: 'host-local',
        catalogId: 'teloa.model.qwen3-embedding-0-6b',
        catalogVersion: '1.0.0',
        profileHash: profileHash(embeddingProfile(assets as AssetsManifest, 'fp32')),
        variant: 'fp32',
        totalMemoryBytes: 8 * 1024 ** 3,
        memoryRisk: true,
        preparation: { phase: 'unprepared' },
        preparationDetails: retrievalPreparationDetails(
          'fp32',
          cache,
          join(root, 'runtime', 'packages', 'onnxruntime-node@1.30.0'),
        ),
      },
      {
        id: 'embeddinggemma-2',
        location: 'host-local',
        catalogId: 'teloa.model.embeddinggemma-2',
        catalogVersion: '1.0.0',
        profileHash: embeddingGemma2ProfileHash(),
        variant: 'ollama',
        totalMemoryBytes: 8 * 1024 ** 3,
        memoryRisk: false,
        preparation: { phase: 'unprepared' },
        preparationDetails: ollamaPreparationDetails(),
      },
    ],
  })
  await assert.rejects(
    service.embed('qwen3-embedding-0.6b', { kind: 'query', texts: ['报销'] }, new AbortController().signal),
    { code: 'teloa/dependency-unavailable' },
  )
  assert.equal(spawned.length, 0)
  await handle.dispose()
  assert.deepEqual(await readdir(cache), ['tokenizer.json'])
  assert.ok(existsSync(join(root, 'runtime', 'packages', 'onnxruntime-node@1.30.0')))
})

test('变体选择：默认 fp32；仅显式传入启动层验收开关时才用 int8（不从 process.env 泄漏）', async t => {
  const root = await mkdtemp(join(tmpdir(), 'teloa-embed-env-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  assert.equal((assets as AssetsManifest).defaultVariant, 'fp32')
  assert.equal(plugin.selectVariant({}), 'fp32')
  assert.equal(plugin.selectVariant({ TELOA_LOCAL_EMBEDDING_VARIANT: 'int8' }), 'fp32')
  assert.equal(plugin.selectVariant({ TELOA_LOCAL_EMBEDDING_ACCEPTANCE: '1' }), 'fp32')
  assert.equal(
    plugin.selectVariant({ TELOA_LOCAL_EMBEDDING_ACCEPTANCE: '1', TELOA_LOCAL_EMBEDDING_VARIANT: 'int8' }),
    'fp32',
  )
  assert.equal(
    plugin.selectVariant({
      TELOA_BROWSER_ACCEPTANCE: '1',
      TELOA_LOCAL_EMBEDDING_ACCEPTANCE: '1',
      TELOA_LOCAL_EMBEDDING_VARIANT: 'int8',
    }),
    'int8',
  )
  const h1 = plugin.createLocalEmbeddingPlugin({
    runtimeRoot: join(root, 'runtime'),
    homePath: (...segments) => join(root, 'home', ...segments),
    totalmem: 16 * 1024 ** 3,
    ollama: { fetch: unavailableOllama },
    spawn: () => {
      throw new Error('不应启动子进程')
    },
  })
  assert.equal(h1.service.snapshot().providers[0]!.variant, 'fp32')
  await h1.dispose()
})
