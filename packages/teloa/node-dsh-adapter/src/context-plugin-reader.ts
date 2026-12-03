import type { Context } from '@deepseek-ai/cordis'
import type { ContextTimelineDetail, Snapshot } from 'dsh-context'

export const name = 'teloa-context-plugin-reader'
type Handler = (request: Request) => Response | Promise<Response>
export type ContextPartRequest =
  { kind: 'detail' } | import('@teloa/protocol/node').ContextPluginRead

export interface ContextPluginReader {
  read(sessionId: string, query: ContextPartRequest): Promise<unknown>
}

/** The read-only inspector dispatches the published plugin's routes in process. */
export function apply(ctx: Context) {
  const routes = new Map<string, Handler>()
  ctx.provide('connection', {
    fetch: {
      register: (route: { path: string; methods: string[]; fetch: Handler }) => {
        if (route.methods.includes('POST')) routes.set(route.path, route.fetch)
        return () => routes.delete(route.path)
      },
    },
  })
  ctx.provide('teloaContextPluginReader', {
    async read(sessionId, { kind, ...query }) {
      const path = '/api/dsh-context/' + kind
      const route = routes.get(path)
      if (!route) throw Error('context_unavailable')
      const response = await route(
        new Request(new URL(path, 'http://localhost'), {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ ...query, sessionId }),
        }),
      )
      const body = await response.json()
      if (!response.ok || body?.ok !== true) throw Error('context_unavailable')
      return body.value
    },
  } satisfies ContextPluginReader)
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    teloaContextPluginReader: ContextPluginReader
  }
}

/** A full wire view lets the dashboard open without six concurrent native reads. */
export async function readContextTimeline(
  reader: ContextPluginReader,
  sessionId: string,
): Promise<Snapshot | null> {
  const detail = (await reader.read(sessionId, { kind: 'detail' })) as ContextTimelineDetail | null
  if (!detail?.head || !Array.isArray(detail.requests) || !Array.isArray(detail.nodes)) return null
  const { rev, head, ...collections } = detail
  if (head.detailRev !== rev) return null
  const summary = { ...head }
  delete summary.detailRev
  return { ...summary, ...collections }
}
