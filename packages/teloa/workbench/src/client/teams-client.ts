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

export function isWorkQueueFull(error: unknown) {
  return (
    error instanceof TeamRequestError && error.status === 429 && error.message === 'work_queue_full'
  )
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
async function readPreparation(request: Promise<TeamPreparationReceipt>, requestId: string) {
  const receipt = await request
  if (
    !receipt?.id ||
    receipt.requestId !== requestId ||
    !receipt.teamId ||
    receipt.team?.id !== receipt.teamId ||
    !Array.isArray(receipt.team.resources)
  )
    throw new TeamRequestError(502, 'preparation_receipt_mismatch')
  return receipt
}

export function checkPreparationTarget(
  receipt: TeamPreparationReceipt,
  digest: string,
  target: PreparationInput['target'],
  version?: string,
) {
  if (
    receipt.digest !== digest ||
    (version !== undefined && receipt.version !== version) ||
    (target.mode === 'add-resources' && receipt.teamId !== target.teamId)
  )
    throw new TeamRequestError(502, 'preparation_receipt_mismatch')
}

export async function findPreparation(id: string, signal?: AbortSignal) {
  try {
    return await teamApi.preparationReceipt(id, signal)
  } catch (error) {
    if (
      error instanceof TeamRequestError &&
      error.status === 404 &&
      error.message === 'preparation_request_not_found'
    )
      return null
    throw error
  }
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
  preview: async (input: PreparationInput, signal?: AbortSignal) => {
    const view = await teamRequest<TeamPreview>(
      '/api/team-preparations/preview',
      'POST',
      input,
      signal,
    )
    const { source } = input
    if (
      source.kind === 'official' &&
      (view?.source !== source.source ||
        view.key !== source.key ||
        view.version !== source.version ||
        (source.digest && view.digest !== source.digest))
    )
      throw new TeamRequestError(502, 'package_preview_changed')
    return view
  },
  adopt: (input: PreparationConfirm) =>
    readPreparation(
      teamRequest<TeamPreparationReceipt>('/api/team-preparations', 'POST', input),
      input.requestId,
    ),
  preparationReceipt: (requestId: string, signal?: AbortSignal) =>
    readPreparation(
      teamRequest<TeamPreparationReceipt>(
        '/api/team-preparations/requests/' + encodeURIComponent(requestId),
        'GET',
        undefined,
        signal,
      ),
      requestId,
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
