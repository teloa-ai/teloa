import { createServer as httpServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as httpsServer, type ServerOptions } from 'node:https'
import { once } from 'node:events'
import { platformProtocolHeader } from '@teloa/protocol/node'
import { WebSocketServer } from 'ws'
import { terminalWindow } from '@teloa/protocol'
import {
  catalogPartsPattern,
  controlLimit,
  controlPath,
  nodeTerminalPath,
} from '@teloa/protocol/node'
import type { TeloaNode } from './index.ts'

export async function listenForPlatform(
  node: TeloaNode,
  address: URL,
  options: { tls?: ServerOptions; platformOrigin?: URL; onReady?: () => void } = {},
) {
  if (
    !['ws:', 'wss:'].includes(address.protocol) ||
    address.pathname !== controlPath ||
    address.search ||
    address.hash ||
    address.username ||
    address.password ||
    (address.protocol === 'wss:') !== Boolean(options.tls)
  )
    throw Error('Invalid paired Node listener')
  if (
    options.platformOrigin &&
    (!['http:', 'https:'].includes(options.platformOrigin.protocol) ||
      options.platformOrigin.href !== options.platformOrigin.origin + '/')
  )
    throw Error('Invalid platform HTTP origin')
  const route = (req: IncomingMessage, res: ServerResponse) => {
    const collection = /^\/node\/collection-results\/([a-f0-9-]{36})\/parts\/(0|[1-9][0-9]?)$/.exec(
      req.url ?? '',
    )
    if (collection) {
      void Promise.resolve(
        node.serveCollectionPart(collection[1]!, Number(collection[2]), req, res),
      ).catch(() => res.destroy())
      return
    }
    const privateRequest =
      /^\/node\/private-inputs\/([a-f0-9-]{36})\/request-parts\/(0|[1-9][0-9]?)$/.exec(
        req.url ?? '',
      )
    if (privateRequest) {
      void Promise.resolve(
        node.servePrivateRequestPart(privateRequest[1]!, Number(privateRequest[2]), req, res),
      ).catch(() => res.destroy())
      return
    }
    const catalog = catalogPartsPattern.exec(req.url ?? '')
    if (catalog) {
      void Promise.resolve(
        catalog[2] === 'inventory'
          ? node.serveInventoryPart(catalog[1]!, Number(catalog[3]), req, res)
          : node.localMcpCatalogs.serve(catalog[1]!, catalog[2]!, Number(catalog[3]), req, res),
      ).catch(() => res.destroy())
      return
    }
    const input = /^\/node\/private-inputs\/([a-f0-9-]{36})$/.exec(req.url ?? '')
    if (input) {
      void node.receivePrivateInput(input[1]!, req, res).catch(() => res.destroy())
      return
    }
    const part = /^\/node\/file-parts\/([a-f0-9-]{36})$/.exec(req.url ?? '')
    if (part) {
      void node.serveExecutionFilePart(part[1]!, req, res).catch(() => res.destroy())
      return
    }
    const upload = req.method === 'PUT' && /^\/node\/voice\/([a-f0-9-]{36})$/.exec(req.url ?? '')
    if (upload && node.speech) {
      void node.speech.upload(upload[1]!, req, res).catch(() => res.destroy())
      return
    }
    const match =
      req.method === 'GET' && /^\/node\/working-files\/([a-f0-9-]{36})$/.exec(req.url ?? '')
    if (match) {
      node.downloadWorkingFile(match[1]!, req, res)
      return
    }
    res.writeHead(404, { 'cache-control': 'no-store' })
    res.end()
  }
  const server = options.tls ? httpsServer(options.tls, route) : httpServer(route)
  const ws = new WebSocketServer({
    noServer: true,
    maxPayload: controlLimit,
    perMessageDeflate: false,
  })
  const terminalServer = new WebSocketServer({
    noServer: true,
    maxPayload: terminalWindow,
    perMessageDeflate: false,
  })
  server.on('upgrade', (req, socket, head) => {
    if (req.url === nodeTerminalPath) {
      const ticket = req.headers['x-teloa-terminal']
      if (
        req.headers.origin !== undefined ||
        typeof ticket !== 'string' ||
        !node.terminals?.expecting(ticket) ||
        terminalServer.clients.size >= 48
      ) {
        socket.destroy()
        return
      }
      terminalServer.handleUpgrade(req, socket, head, (connection) =>
        node.terminals!.accept(ticket, connection),
      )
      return
    }
    if (req.url !== controlPath || req.headers.origin !== undefined || ws.clients.size >= 8) {
      socket.destroy()
      return
    }
    ws.handleUpgrade(req, socket, head, (connection) => {
      void node
        .serveConnection(
          connection,
          options.onReady,
          options.platformOrigin,
          true,
          req.headers[platformProtocolHeader],
        )
        .catch(() => connection.terminate())
    })
  })
  server.listen(
    Number(address.port || (address.protocol === 'ws:' ? 80 : 443)),
    address.hostname.replace(/^\[|\]$/g, ''),
  )
  await once(server, 'listening')
  const bound = server.address()
  if (!bound || typeof bound === 'string') throw Error('Missing bound Node port')
  const endpoint = new URL(address)
  endpoint.port = String(bound.port)
  return {
    endpoint,
    async close() {
      for (const connection of ws.clients) connection.terminate()
      for (const connection of terminalServer.clients) connection.terminate()
      terminalServer.close()
      ws.close()
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
    },
  }
}
