import { teamRequest } from '../../teams-client.ts'
import type { RetrievalModelApi } from './model-preparation.ts'
const path = '/api/settings/retrieval-model'
export const platformRetrievalApi: RetrievalModelApi = {
  modelStatus: (signal, provider) =>
    teamRequest(
      path + (provider ? '?provider=' + encodeURIComponent(provider) : ''),
      'GET',
      undefined,
      signal,
    ),
  prepare: (expected, signal, source) =>
    teamRequest(path + '/prepare', 'POST', { provider: expected.id, expected, source }, signal),
  cancelPreparation: (signal, provider) =>
    teamRequest(path + '/cancel', 'POST', { provider }, signal),
  select: (provider, profileHash, signal) =>
    teamRequest(path + '/selection', 'PUT', { provider, profileHash }, signal),
  useKeywords: (provider, profileHash, signal) =>
    teamRequest(path + '/selection', 'PUT', { provider, profileHash, keywords: true }, signal),
}
