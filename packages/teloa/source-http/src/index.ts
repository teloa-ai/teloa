import { historyFeed, sourcePage, type SourcePage, type TeamResource } from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
export class SourceReadError extends Error {
  readonly status: number
  constructor(status: number, code: string) {
    super(code)
    this.status = status
  }
}

type Mapping = Extract<TeamResource, { kind: 'data-source' }>['definition']
function field(record: Record<string, unknown>, name: string | undefined) {
  if (!name) return undefined
  if (Object.hasOwn(record, name)) return record[name]
  let value: unknown = record
  for (const part of name.split('.')) {
    if (!value || typeof value !== 'object' || !Object.hasOwn(value, part)) return undefined
    value = (value as Record<string, unknown>)[part]
  }
  return value
}
async function readJsonResponse(url: URL, init: RequestInit): Promise<unknown> {
  let response: Response
  try {
    const timeout = AbortSignal.timeout(15000)
    response = await fetch(url, {
      ...init,
      signal: init.signal ? AbortSignal.any([init.signal, timeout]) : timeout,
      redirect: 'error',
    })
  } catch {
    throw new SourceReadError(503, 'source_unreachable')
  }
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    if (response.status === 401 || response.status === 403)
      throw new SourceReadError(403, 'source_access_denied')
    if (response.status === 429) throw new SourceReadError(429, 'source_rate_limited')
    throw new SourceReadError(503, 'source_unavailable')
  }
  const reader = response.body.getReader(),
    chunks: Uint8Array[] = []
  let bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.length
      if (bytes > 2 * 1024 * 1024) {
        await reader.cancel()
        throw new SourceReadError(413, 'source_page_too_large')
      }
      chunks.push(value)
    }
  } catch (error) {
    if (error instanceof SourceReadError) throw error
    throw new SourceReadError(503, 'source_interrupted')
  } finally {
    reader.releaseLock()
  }
  try {
    return JSON.parse(
      new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, bytes)),
    )
  } catch {
    throw new SourceReadError(422, 'invalid_source_response')
  }
}
export async function readHistory(
  endpoint: string,
  cursor: string | null,
  mapping: Mapping,
  credential?: string,
  signal?: AbortSignal,
): Promise<{ page: SourcePage; hasMore: boolean }> {
  const url = new URL(endpoint)
  if (cursor !== null) url.searchParams.set('cursor', cursor)
  url.searchParams.set('limit', '256')
  const headers: Record<string, string> = { accept: 'application/json' }
  if (credential !== undefined) headers.authorization = 'Bearer ' + credential
  const parsed = historyFeed.safeParse(
    await readJsonResponse(url, { method: 'GET', headers, ...(signal ? { signal } : {}) }),
  )
  if (!parsed.success) throw new SourceReadError(422, 'invalid_source_response')
  const feed = parsed.data
  if (feed.hasMore && (feed.nextCursor === null || feed.nextCursor === cursor))
    throw new SourceReadError(422, 'source_cursor_did_not_advance')
  const readings = feed.items.map((item) => {
    const id = field(item.record, mapping.externalId)
    if (typeof id !== 'string' && !(typeof id === 'number' && Number.isSafeInteger(id)))
      throw new SourceReadError(422, 'invalid_external_record_id')
    const fields = Object.fromEntries(
      Object.entries(mapping.mapping)
        .map(([target, source]) => [target, field(item.record, source)])
        .filter(([, value]) => value !== undefined && value !== null),
    )
    const withdrawn = field(item.record, mapping.withdrawn)
    if (withdrawn !== undefined && withdrawn !== null && typeof withdrawn !== 'boolean')
      throw new SourceReadError(422, 'invalid_withdrawal_marker')
    return {
      eventKey: item.eventKey,
      revision: item.revision,
      order: item.order,
      externalId: String(id),
      occurredAt: field(item.record, mapping.changedAt) ?? null,
      withdrawn: withdrawn === true,
      fields,
    }
  })
  if (readings.length && feed.nextCursor === null)
    throw new SourceReadError(422, 'source_checkpoint_missing')
  const page = sourcePage.safeParse({
    batchKey: sha256(canonicalJson([cursor, feed.batchKey])),
    cursor,
    nextCursor: feed.nextCursor ?? cursor,
    coverage: feed.coverage,
    gaps: feed.gaps,
    readings,
  })
  if (!page.success) throw new SourceReadError(422, 'invalid_mapped_source_data')
  return { page: page.data, hasMore: feed.hasMore }
}
