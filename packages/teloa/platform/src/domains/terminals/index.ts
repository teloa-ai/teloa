import { randomUUID } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import { TLSSocket } from 'node:tls'
import type { Context } from 'cordis'
import { WebSocket, WebSocketServer } from 'ws'
import {
  openTerminal,
  terminalAttach,
  terminalRename,
  terminalStreamPath,
  terminalWindow,
} from '@teloa/protocol'
import { HttpError, jsonBody } from '../http/index.ts'
import { assertSession, claim, listTerminals, register, terminalRow } from './store.ts'
import { halt, relay } from './relay.ts'
export { terminalRow } from './store.ts'

function sameOrigin(req: IncomingMessage, publicOrigin?: string) {
  if (typeof req.headers.origin !== 'string' || !req.headers.host) return false
  try {
    const expected =
      publicOrigin ??
      (req.socket instanceof TLSSocket && req.socket.encrypted ? 'https://' : 'http://') +
        req.headers.host
    return req.headers.origin === new URL(expected).origin
  } catch {
    return false
  }
}
export const terminalsPlugin = {
  inject: ['http', 'nodes', 'database', 'identity'],
  apply(ctx: Context, options: { publicOrigin?: string } = {}) {
    const api = '/conversations/:id/terminals',
      server = new WebSocketServer({
        noServer: true,
        maxPayload: terminalWindow,
        perMessageDeflate: false,
      })
    const grants = new Map<
      string,
      { id: string; parent: string; session: string; expires: number }
    >()
    const active = new Map<WebSocket, { id: string; session: string }>()
    ctx.http.route(ctx, 'GET', api, async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction((c) => listTerminals(c, owner, params.id!))
    })
    ctx.http.route(ctx, 'POST', api, async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        input = openTerminal.safeParse(await jsonBody(request))
      if (!input.success) throw new HttpError(422, 'invalid_terminal_request')
      return register(ctx, owner, params.id!, input.data)
    })
    ctx.http.route(ctx, 'POST', api + '/:terminal/attach', async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      await jsonBody(request, 1024)
      const row = await ctx.database.transaction((c) =>
        terminalRow(c, owner, params.id!, params.terminal!),
      )
      if (row.state === 'closed') throw new HttpError(409, 'terminal_missing')
      if (!ctx.nodes.terminals.available(row.nodeId))
        throw new HttpError(503, 'terminal_unavailable')
      for (const [id, g] of grants) if (g.expires <= Date.now()) grants.delete(id)
      if (grants.size >= 128) throw new HttpError(429, 'terminal_busy')
      const token = randomUUID()
      grants.set(token, {
        id: row.id,
        parent: params.id!,
        session: owner.sessionId,
        expires: Date.now() + 15000,
      })
      return { token }
    })
    ctx.http.route(ctx, 'PUT', api + '/:terminal/title', async ({ request, params }) => {
      const owner = await ctx.identity.require(request),
        body = terminalRename.safeParse(await jsonBody(request, 1024))
      if (!body.success) throw new HttpError(422, 'invalid_terminal_name')
      return ctx.database.transaction(async (c) => {
        const row = await terminalRow(c, owner, params.id!, params.terminal!, true)
        await c.query('UPDATE workbench_terminals SET title=$2 WHERE id=$1', [
          row.id,
          body.data.title,
        ])
        return body.data
      })
    })
    ctx.http.route(ctx, 'DELETE', api + '/:terminal', async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      const row = await ctx.database.transaction(async (c) => {
        const target = await terminalRow(c, owner, params.id!, params.terminal!, true)
        await c.query("UPDATE workbench_terminals SET state='closed' WHERE id=$1", [target.id])
        return target
      })
      ctx.nodes.terminals.stop(row.nodeId, row.id)
      for (const [ws, a] of active) if (a.id === row.id) ws.close(1000, 'terminal_closed')
      return { closed: true }
    })
    ctx.http.upgrade(ctx, terminalStreamPath, (req, raw, head) => {
      if (!sameOrigin(req, options.publicOrigin) || server.clients.size >= 64) {
        raw.destroy()
        return
      }
      void ctx.identity
        .require(req)
        .then((owner) => {
          if (raw.destroyed || server.clients.size >= 64) {
            raw.destroy()
            return
          }
          server.handleUpgrade(req, raw, head, (browser) => {
            const controller = new AbortController()
            browser.on('error', () => controller.abort())
            const timer = setTimeout(() => halt(browser, 'terminal_access_changed'), 5000).unref()
            browser.once('close', () => {
              clearTimeout(timer)
              controller.abort()
              active.delete(browser)
            })
            browser.once('message', (buf: Buffer, binary: boolean) => {
              clearTimeout(timer)
              void (async () => {
                if (binary || buf.length > 512) throw Error()
                const attach = terminalAttach.parse(JSON.parse(buf.toString('utf8'))),
                  grant = grants.get(attach.token)
                if (
                  !grant ||
                  grant.session !== owner.sessionId ||
                  grant.id !== attach.terminalId ||
                  grant.expires <= Date.now()
                )
                  throw Error()
                grants.delete(attach.token)
                active.set(browser, { id: grant.id, session: owner.sessionId })
                const target = await claim(ctx, owner, grant.parent, grant.id)
                const authorize = () =>
                  ctx.database.transaction(async (c) => {
                    await assertSession(c, owner)
                    const t = await terminalRow(c, owner, grant.parent, grant.id)
                    if (t.state !== 'opened' || t.nodeId !== target.nodeId) throw Error()
                  })
                await ctx.nodes.terminals.attach(
                  target.nodeId,
                  {
                    terminalId: target.id,
                    cols: target.cols,
                    rows: target.rows,
                    directory: target.directory,
                    ...(target.shell ? { shell: target.shell } : {}),
                    create: target.state === 'new',
                  },
                  (node) => {
                    relay(browser, node, authorize, () => {
                      void ctx.database.pool
                        .query("UPDATE workbench_terminals SET state='closed' WHERE id=$1", [
                          target.id,
                        ])
                        .catch(() => {})
                    })
                  },
                  controller.signal,
                )
              })().catch(() => halt(browser, 'terminal_access_changed'))
            })
          })
        })
        .catch(() => raw.destroy())
    })
    function revoked(session: string | null) {
      for (const [ws, a] of active)
        if (!session || a.session === session) halt(ws, 'terminal_access_changed')
      for (const [token, g] of grants) if (!session || g.session === session) grants.delete(token)
    }
    ctx.identity.sessionsChanged.on('revoked', revoked)
    ctx.on('dispose', () => {
      ctx.identity.sessionsChanged.off('revoked', revoked)
      for (const ws of server.clients) ws.terminate()
      server.close()
      grants.clear()
    })
  },
}
