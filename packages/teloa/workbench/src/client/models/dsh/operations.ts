export interface LlmDiscoveredModel {
  id: string
  name?: string | undefined
  contextWindow?: number | undefined
  maxTokens?: number | undefined
  inputModalities?: readonly string[] | undefined
}
export interface ModelsOperations {
  discoverModels(
    namespace: string,
    probe: { provider?: string; baseURL?: string; api?: string; apiKey?: string },
  ): Promise<
    { kind: 'found'; models: readonly LlmDiscoveredModel[] } | { kind: 'refused'; message: string }
  >
}
