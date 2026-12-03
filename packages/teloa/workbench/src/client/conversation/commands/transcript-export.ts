import type { VisibleMessage } from '@teloa/protocol'
import { teamRequest } from '../../teams-client.ts'

export async function downloadTranscript(
  conversation: string,
  includeNative: boolean,
  signal: AbortSignal,
) {
  const base = '/conversations/' + conversation
  const native = includeNative
    ? await teamRequest<{ data: { log: string } | null }>(
        base + '/context-inspection?view=export',
        'GET',
        undefined,
        signal,
      )
    : undefined
  const pages: VisibleMessage[][] = []
  let before = 'latest'
  for (;;) {
    const page = await teamRequest<{ messages: VisibleMessage[]; hasMore: boolean }>(
      base + '/messages?before=' + before,
      'GET',
      undefined,
      signal,
    )
    pages.push(page.messages)
    if (!page.hasMore) break
    const next = page.messages[0]?.cursor
    if (!next || next === before) throw Error('invalid_export_page')
    before = next
  }
  const { strToU8, zip } = await import('fflate')
  const transcript = pages
    .reverse()
    .flat()
    .map(({ role, body, createdAt, attachments }) => ({ role, text: body, createdAt, attachments }))
  const files: Record<string, Uint8Array> = {
    'conversation.json': strToU8(JSON.stringify(transcript, null, 2)),
  }
  if (native?.data) files['session.v2.jsonl'] = strToU8(native.data.log)
  const bytes = await new Promise<Uint8Array>((resolve, reject) =>
    zip(files, { level: 4 }, (error, out) => (error ? reject(error) : resolve(out))),
  )
  signal.throwIfAborted()
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/zip' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'teloa-' + new Date().toISOString().slice(0, 10) + '.zip'
  document.body.append(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 60000)
}
