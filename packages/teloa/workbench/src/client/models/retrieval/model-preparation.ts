export const embeddingProviderIds = ['qwen3-embedding-0.6b', 'embeddinggemma-2'] as const
export type EmbeddingProviderId = (typeof embeddingProviderIds)[number]
export const embeddingProviderForCatalog = (id: string): EmbeddingProviderId | undefined =>
  id === 'teloa.model.qwen3-embedding-0-6b'
    ? 'qwen3-embedding-0.6b'
    : id === 'teloa.model.embeddinggemma-2'
      ? 'embeddinggemma-2'
      : undefined
export const embeddingDownloadSources = ['official', 'hf-mirror'] as const
export type EmbeddingDownloadSource = (typeof embeddingDownloadSources)[number]
export const embeddingPreparationStages = ['runtime', 'assets'] as const
export type EmbeddingPreparationStage = (typeof embeddingPreparationStages)[number]
export const embeddingDownloadFailureReasons = [
  'network',
  'dns',
  'timeout',
  'certificate',
  'http',
  'integrity',
  'storage',
  'runtime-version',
  'runtime-unsupported',
  'unknown',
] as const
export type EmbeddingDownloadFailure = {
  resource: string
  source: string
  reason: (typeof embeddingDownloadFailureReasons)[number]
}
export type EmbeddingPreparationState =
  | { phase: 'unprepared' | 'ready' | 'standby' | 'cancelled' }
  | {
      phase: 'downloading'
      stage: EmbeddingPreparationStage
      resource: string
      completedBytes: number
      totalBytes?: number
    }
  | { phase: 'checking' | 'loading' | 'cancelling'; startedAt: number }
  | { phase: 'failed'; message: string; download?: EmbeddingDownloadFailure }

/** 由随附扩展从固定 manifest/配方及宿主路径生成；不来自市场条目的展示文案。 */
export type OnnxRetrievalPreparationDetails = {
  kind?: undefined
  modelName: string
  license: string
  upstreamRepo: string
  conversionRepo: string
  modelDirectory: string
  runtimeDirectory: string
  files: { path: string; source: string; bytes: number; sha256: string; shared: boolean }[]
  runtime: {
    package: string
    version: string
    source: string
    integrity: string
    unpackedBytesEstimate: number
  }
  reserveBytes: number
  memoryBytesEstimate: [number, number]
  /** 确认卡上可选的下载来源（首项为官方，来自扩展固定清单）；缺省表示只能用官方来源。 */
  downloadSources?: { id: EmbeddingDownloadSource; host: string }[]
}
export type OllamaRetrievalPreparationDetails = {
  kind: 'ollama'
  modelName: string
  license: string
  upstreamRepo: string
  runtime: { name: 'Ollama'; endpoint: string; managed: false; minimumVersion: '0.40.0' }
  model: { name: string; source: string; digest: string; bytes: number }
  nativeDimensions: 768
  storageDimensions: 1024
  downloadSources: { id: 'official'; host: string }[]
}
export type RetrievalPreparationDetails =
  OnnxRetrievalPreparationDetails | OllamaRetrievalPreparationDetails
/** 用户实际确认的固定配置；不含会随进度变化的 preparation 状态。 */
export type RetrievalPreparationExpected = {
  id: string
  location: 'host-local'
  catalogId: string
  catalogVersion: string
  profileHash: string
  variant: 'fp32' | 'int8' | 'ollama'
  totalMemoryBytes: number
  memoryRisk: boolean
  preparationDetails: RetrievalPreparationDetails
}
export type RetrievalProvider = Omit<RetrievalPreparationExpected, 'preparationDetails'> & {
  preparation: EmbeddingPreparationState
  preparationDetails?: RetrievalPreparationDetails
}
export type RetrievalModelStatus = {
  enabled: boolean
  provider: RetrievalProvider | null
  building: boolean
  guidance: string | null
  selectedProviderId?: EmbeddingProviderId
}

/** 每个实例绑定一个可选检索提供方所在的环境，所有读取和操作沿用该实例。 */
export interface RetrievalModelApi {
  modelStatus(signal: AbortSignal, provider?: EmbeddingProviderId): Promise<RetrievalModelStatus>
  prepare(
    expected: RetrievalPreparationExpected,
    signal: AbortSignal,
    source?: EmbeddingDownloadSource,
  ): Promise<RetrievalModelStatus>
  cancelPreparation(
    signal: AbortSignal,
    provider?: EmbeddingProviderId,
  ): Promise<RetrievalModelStatus>
  select(
    id: EmbeddingProviderId,
    profileHash: string,
    signal: AbortSignal,
  ): Promise<RetrievalModelStatus>
}
export function captureRetrievalPreparation(
  provider: RetrievalProvider,
): RetrievalPreparationExpected {
  const {
    id,
    location,
    catalogId,
    catalogVersion,
    profileHash,
    variant,
    totalMemoryBytes,
    memoryRisk,
    preparationDetails,
  } = provider
  if (!preparationDetails) throw Error('retrieval_model_changed')
  return structuredClone({
    id,
    location,
    catalogId,
    catalogVersion,
    profileHash,
    variant,
    totalMemoryBytes,
    memoryRisk,
    preparationDetails,
  })
}

/** JSON 对象的字段顺序可以变化。文件清单和下载源的顺序是确认内容的一部分。 */
function configurationText(input: RetrievalPreparationExpected) {
  return JSON.stringify(input, (_key, value: unknown) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value
    const record = value as Record<string, unknown>
    return Object.fromEntries(
      Object.keys(record)
        .sort()
        .map((key) => [key, record[key]]),
    )
  })
}
export function sameRetrievalPreparation(
  current: RetrievalProvider,
  confirmed: RetrievalPreparationExpected,
) {
  return configurationText(captureRetrievalPreparation(current)) === configurationText(confirmed)
}
