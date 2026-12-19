export {
  BUILTIN_PROVIDERS,
  TeloaModelCatalog,
  toSolarisProvider,
  type ModelCatalogGroupView,
  type ModelCatalogSnapshot,
  type ModelSettingsDocument,
  type StoredModelConfig,
  type StoredProviderConfig,
} from './catalog.ts'
export {
  OllamaClient,
  extractOllamaContextTokens,
  extractOllamaSupportsVision,
  isLocalAddress,
  normalizeOllamaEndpoint,
  type OllamaModelInfo,
  type OllamaStatus,
} from './ollama-client.ts'
