import {
  diagnosticCopyBytes,
  diagnosticRow,
  type DiagnosticSelection,
  type DiagnosticRow,
} from '@teloa/protocol'

export type DiagnosticDownload = { blob: Blob; filename: string; incomplete: boolean }
const failure = (code: string) =>
  Object.assign(new Error('diagnostic/' + code), { code: 'diagnostic/' + code })
export const downloadConversation = (id: string, signal: AbortSignal) =>
  downloadDiagnostic({ conversationId: id }, signal)
export const downloadExecution = (id: string, signal: AbortSignal) =>
  downloadDiagnostic({ executionId: id }, signal)

export async function downloadDiagnostic(
  selection: DiagnosticSelection,
  signal: AbortSignal,
  send: typeof fetch = fetch,
): Promise<DiagnosticDownload> {
  const rows = await readDiagnosticRows(selection, signal, send)
  const last = rows.at(-1)!
  const byRun = 'executionId' in selection
  return {
    blob: new Blob(
      rows.map((row) => JSON.stringify(row) + '\n'),
      { type: 'application/x-ndjson' },
    ),
    filename:
      'teloa-' +
      (byRun
        ? 'execution-diagnostic-' + selection.executionId
        : 'conversation-diagnostic-' + selection.conversationId) +
      '.ndjson',
    incomplete: last.kind === 'summary' && (!last.complete || last.truncated),
  }
}

export async function readDiagnosticRows(
  selection: DiagnosticSelection,
  signal: AbortSignal,
  send: typeof fetch = fetch,
): Promise<DiagnosticRow[]> {
  const byRun = 'executionId' in selection,
    id = byRun ? selection.executionId : selection.conversationId
  signal.throwIfAborted()
  const response = await send(
    '/' + (byRun ? 'executions' : 'conversations') + '/' + encodeURIComponent(id) + '/diagnostic',
    {
      method: 'GET',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: { accept: 'application/x-ndjson' },
      signal,
    },
  )
  if (
    !response.ok ||
    !response.body ||
    !response.headers.get('content-type')?.startsWith('application/x-ndjson')
  ) {
    await response.body?.cancel()
    throw failure(
      [401, 403].includes(response.status)
        ? 'forbidden'
        : response.status === 404
          ? 'not-found'
          : 'invalid-response',
    )
  }
  const reader = response.body.getReader(),
    cancel = () => {
      void reader.cancel().catch(() => {})
    }
  const parts: Uint8Array<ArrayBuffer>[] = []
  let size = 0,
    finished = false
  signal.addEventListener('abort', cancel, { once: true })
  try {
    signal.throwIfAborted()
    for (;;) {
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      size += value.byteLength
      if (size > diagnosticCopyBytes) throw failure('output-limit')
      parts.push(new Uint8Array(value))
    }
    finished = true
    const raw = new TextDecoder('utf-8', { fatal: true }).decode(
      await new Blob(parts).arrayBuffer(),
    )
    const rows = raw
      .trimEnd()
      .split('\n')
      .map((line) => diagnosticRow.parse(JSON.parse(line)))
    const first = rows[0],
      last = rows.at(-1)
    if (
      first?.kind !== 'manifest' ||
      last?.kind !== 'summary' ||
      (byRun ? first.executionId !== id : first.conversationId !== id || first.executionId !== null)
    )
      throw failure('invalid-response')
    const watermarks = new Map<string, number>()
    let events = 0
    for (const row of rows.slice(1, -1)) {
      if (row.kind === 'execution') {
        if (watermarks.has(row.id) || (byRun && row.id !== id)) throw failure('invalid-response')
        watermarks.set(row.id, row.confirmedThrough)
      } else if (row.kind === 'event') {
        if ((watermarks.get(row.executionId) ?? 0) < row.sequence) throw failure('invalid-response')
        events++
      } else throw failure('invalid-response')
    }
    if (
      watermarks.size !== last.executions ||
      events !== last.events ||
      last.complete !== (last.reasons.length === 0)
    )
      throw failure('invalid-response')
    signal.throwIfAborted()
    return rows
  } finally {
    signal.removeEventListener('abort', cancel)
    if (!finished) await reader.cancel().catch(() => {})
    reader.releaseLock()
  }
}
