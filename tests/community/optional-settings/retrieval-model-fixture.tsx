import { renderReview } from '../team-editions/review-renderer.tsx'
import { LocalRetrievalSettings } from '../../../packages/teloa/workbench/src/client/models/retrieval/LocalRetrievalSettings.tsx'
import type {
  EmbeddingProviderId,
  RetrievalModelApi,
  RetrievalModelStatus,
  RetrievalProvider,
} from '../../../packages/teloa/workbench/src/client/models/retrieval/model-preparation.ts'

const qwen: RetrievalProvider = {
  id: 'qwen3-embedding-0.6b',
  catalogId: 'teloa.model.qwen3-embedding-0-6b',
  catalogVersion: '1.0.0',
  profileHash: 'a'.repeat(64),
  location: 'host-local',
  totalMemoryBytes: 2 ** 34,
  variant: 'fp32',
  memoryRisk: false,
  preparation: { phase: 'unprepared' },
  preparationDetails: {
    modelName: 'Qwen3 Embedding 0.6B',
    license: 'Apache-2.0',
    upstreamRepo: 'upstream/example',
    conversionRepo: 'community/example',
    modelDirectory: '/models/example',
    runtimeDirectory: '/runtime/example',
    files: [
      {
        path: 'model.onnx',
        source: 'huggingface.co',
        bytes: 1048576,
        sha256: 'a'.repeat(64),
        shared: false,
      },
    ],
    runtime: {
      package: 'example-runtime',
      version: '1.0.0',
      source: 'registry.npmjs.org',
      integrity: 'sha512-example',
      unpackedBytesEstimate: 1048576,
    },
    reserveBytes: 1048576,
    memoryBytesEstimate: [2 ** 30, 2 ** 31],
    downloadSources: [
      { id: 'official', host: 'huggingface.co' },
      { id: 'hf-mirror', host: 'hf-mirror.com' },
    ],
  },
}
const gemma: RetrievalProvider = {
  ...qwen,
  id: 'embeddinggemma-2',
  catalogId: 'teloa.model.embeddinggemma-2',
  variant: 'ollama',
  preparationDetails: {
    kind: 'ollama',
    modelName: 'EmbeddingGemma 2',
    license: 'example',
    upstreamRepo: 'https://huggingface.co/google/embeddinggemma-2',
    runtime: {
      name: 'Ollama',
      endpoint: 'http://127.0.0.1:11434',
      managed: false,
      minimumVersion: '0.40.0',
    },
    model: {
      name: 'embeddinggemma-2:latest',
      source: 'registry.ollama.ai',
      digest: 'sha256:' + 'b'.repeat(64),
      bytes: 2097152,
    },
    nativeDimensions: 768,
    storageDimensions: 1024,
    downloadSources: [{ id: 'official', host: 'registry.ollama.ai' }],
  },
}
const writes: string[] = []
function connection(label: string) {
  const models = structuredClone({ 'qwen3-embedding-0.6b': qwen, 'embeddinggemma-2': gemma })
  let selected: EmbeddingProviderId | undefined,
    failing = false
  let release: (() => void) | undefined,
    holding = false,
    reads = 0
  const status = (id: EmbeddingProviderId = 'qwen3-embedding-0.6b'): RetrievalModelStatus =>
    structuredClone({
      enabled: true,
      provider: models[id],
      building: false,
      guidance: null,
      ...(selected ? { selectedProviderId: selected } : {}),
    })
  const api: RetrievalModelApi = {
    async modelStatus(_signal, id) {
      reads++
      if (holding) {
        holding = false
        await new Promise<void>((resolve) => {
          release = resolve
        })
      }
      if (failing) throw Error('unavailable')
      return status(id)
    },
    async prepare(expected, _signal, source) {
      writes.push(
        [label, 'prepare', expected.id, source ?? 'official', expected.profileHash].join('/'),
      )
      const id = expected.id as EmbeddingProviderId
      models[id].preparation = {
        phase: 'downloading',
        stage: 'assets',
        resource: 'model',
        completedBytes: 2 ** 20,
        totalBytes: 2 ** 21,
      }
      return status(id)
    },
    async cancelPreparation(_signal, id = 'qwen3-embedding-0.6b') {
      writes.push(label + '/cancel/' + id)
      models[id].preparation = { phase: 'cancelled' }
      return status(id)
    },
    async select(id) {
      writes.push(label + '/select/' + id)
      selected = id
      return status(id)
    },
  }
  return {
    api,
    reads: () => reads,
    changeArtifact() {
      models['qwen3-embedding-0.6b'].profileHash = 'c'.repeat(64)
    },
    ready() {
      models['embeddinggemma-2'].preparation = { phase: 'ready' }
    },
    failure(value: boolean) {
      failing = value
    },
    hold() {
      holding = true
    },
    waiting: () => !!release,
    release() {
      release?.()
      release = undefined
    },
  }
}
const first = connection('first'),
  second = connection('second')
function render(which: 'first' | 'second' | 'closed' = 'first') {
  renderReview(
    <LocalRetrievalSettings
      api={which === 'first' ? first.api : which === 'second' ? second.api : undefined}
    />,
  )
}
Object.assign(globalThis, { retrievalModel: { first, second, writes, render } })
render('closed')
