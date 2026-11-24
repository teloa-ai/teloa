type MarketCatalogText = { 'zh-CN': string; 'zh-TW'?: string; en: string }
export const OLLAMA_MIN_VERSION = '0.6.0'
export function meetsOllamaMinimum(version: string) {
  const semver = /^v?(\d+)\.(\d+)\.(\d+)(?:[-+][a-z0-9.-]+)?$/iu.exec(version)
  if (!semver) return false
  const minimum = OLLAMA_MIN_VERSION.split('.').map(Number)
  for (const [i, floor] of minimum.entries()) {
    const actual = Number(semver[i + 1])
    if (actual !== floor) return actual > floor
  }
  return true
}
export const localModelStatuses = [
  'runtime-missing',
  'not-pulled',
  'pulling',
  'verifying',
  'ready',
  'unverified',
  'route-pending',
  'missing',
  'attached',
] as const
export type LocalModelStatus = (typeof localModelStatuses)[number]
export const pullJobPhases = ['pulling', 'verifying', 'done', 'failed', 'cancelled'] as const
export type PullJobPhase = (typeof pullJobPhases)[number]

/** 只评估内存；不代表实测速度、完整能力或当前已加载的上下文。 */
export type LocalModelMemoryEstimate = {
  sourceVersion: '1.1.16'
  contextTokens: number
  contextSupported: boolean
  requiredMemoryBytes: number
  availableMemoryBytes: number
  fit: 'good' | 'slow' | 'poor'
}
export type LocalModelRow = {
  entryId: string
  version: string
  variant: number
  name: string
  title: MarketCatalogText
  quant: string
  sizeBytes: number
  fit: 'good' | 'slow' | 'poor'
  licenseTier: 'commercial' | 'restricted'
  licenseName: string
  licenseURL: string
  restrictions: MarketCatalogText[]
  catalogDigest: string | null
  status: LocalModelStatus
  loaded: boolean | null
  runtimeContextLength?: number | null
  memoryEstimate?: LocalModelMemoryEstimate
}
export type PullJobView = {
  pullId: string
  name: string
  phase: PullJobPhase
  completed: number
  total: number | null
  error: string | null
}
export type LocalModelsOverview = {
  runtime: {
    state: 'missing' | 'running'
    version: string | null
    outdated: boolean
    address: { baseURL: string; custom: boolean; local: boolean }
  }
  hardware: { totalMemGb: number; unified: boolean; diskFreeBytes: number | null } | null
  rows: LocalModelRow[]
  offCatalog: {
    name: string
    sizeBytes: number
    family: string | null
    parameterSize: string | null
    loaded: boolean | null
    runtimeContextLength?: number | null
    status: 'attached' | 'unverified'
  }[]
  pull: PullJobView | null
}
export function formatBytes(value: number | null): string {
  if (value === null) return '—'
  if (value < 1024) return `${value} B`
  const units = ['KiB', 'MiB', 'GiB', 'TiB'],
    power = Math.min(4, Math.floor(Math.log(value) / Math.log(1024)))
  return `${Number((value / 1024 ** power).toFixed(1))} ${units[power - 1]}`
}

export const catalogText = (text: MarketCatalogText, locale: string) =>
  locale === 'zh-TW' && text['zh-TW']
    ? text['zh-TW']
    : locale.startsWith('zh')
      ? text['zh-CN']
      : text.en
