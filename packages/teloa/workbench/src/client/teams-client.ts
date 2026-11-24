import type {
  PreparationInput,
  PreparationConfirm,
  TeamPreview,
  TeamPreparationReceipt,
  TeamDetail,
  TeamReadiness,
  CatalogEntry,
  MarketDirectory,
} from '@teloa/protocol'
export class TeamRequestError extends Error {
  readonly status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export async function teamRequest<T>(
  path: string,
  method = 'GET',
  body?: unknown,
  signal?: AbortSignal,
): Promise<T> {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    cache: 'no-store',
    ...(signal ? { signal } : {}),
    headers: { 'content-type': 'application/json' },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  if (!response.ok) {
    const detail = await response.json().catch(() => ({}))
    throw new TeamRequestError(
      response.status,
      typeof detail.error === 'string' ? detail.error : 'HTTP ' + response.status,
    )
  }
  return response.json() as Promise<T>
}
export const teamApi = {
  catalog: (signal: AbortSignal) =>
    teamRequest<{ teams: CatalogEntry[]; revision: number; market: MarketDirectory | null }>(
      '/api/catalog/teams',
      'GET',
      undefined,
      signal,
    ),
  list: (signal?: AbortSignal) =>
    teamRequest<{ teams: Pick<TeamDetail, 'id' | 'name' | 'isGeneral' | 'isExample'>[] }>(
      '/api/teams',
      'GET',
      undefined,
      signal,
    ),
  preview: (input: PreparationInput, signal?: AbortSignal) =>
    teamRequest<TeamPreview>('/api/team-preparations/preview', 'POST', input, signal),
  adopt: (input: PreparationConfirm) =>
    teamRequest<TeamPreparationReceipt>('/api/team-preparations', 'POST', input),
  preparationReceipt: (requestId: string, signal?: AbortSignal) =>
    teamRequest<TeamPreparationReceipt>(
      '/api/team-preparations/requests/' + encodeURIComponent(requestId),
      'GET',
      undefined,
      signal,
    ),
  detail: (id: string, signal?: AbortSignal) =>
    teamRequest<TeamDetail>('/api/teams/' + encodeURIComponent(id), 'GET', undefined, signal),
  ready: (id: string, signal?: AbortSignal) =>
    teamRequest<TeamReadiness>(
      '/api/teams/' + encodeURIComponent(id) + '/readiness',
      'GET',
      undefined,
      signal,
    ),
}
