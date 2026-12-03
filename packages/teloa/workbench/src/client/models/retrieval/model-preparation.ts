import type {
  EmbeddingProviderId,
  EmbeddingDownloadSource,
  RetrievalModelStatus,
  RetrievalPreparationExpected,
} from '@teloa/protocol'
export {
  embeddingProviderForCatalog,
  captureRetrievalPreparation,
  sameRetrievalPreparation,
  type EmbeddingProviderId,
  type EmbeddingDownloadSource,
  type RetrievalModelStatus,
  type RetrievalPreparationDetails,
  type RetrievalPreparationExpected,
} from '@teloa/protocol'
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
  useKeywords?(
    id: EmbeddingProviderId,
    profileHash: string,
    signal: AbortSignal,
  ): Promise<RetrievalModelStatus>
  select(
    id: EmbeddingProviderId,
    profileHash: string,
    signal: AbortSignal,
  ): Promise<RetrievalModelStatus>
}
