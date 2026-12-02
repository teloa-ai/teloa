import { randomUUID } from 'node:crypto'
import { EventEmitter, once } from 'node:events'
import { createServer, type IncomingMessage } from 'node:http'
import { WebSocketServer, type WebSocket } from 'ws'
import {
  localSkillRun,
  localSkillRunStart,
  localApplicationExecutionTimeoutMs,
  disableSkillApplicationsHeader,
  localMcpCatalogPath,
  localMcpSessionPath,
  localMcpSessionPermit,
  localMcpSessionLifetime,
  requestProof,
  localMcpCatalogPermit,
  type LocalMcpCatalogResult,
  type SkillGrantCheck,
  localSkillReceipt,
  publicIdentity,
  skillPermitLifetimeMs,
  skillReceiptConfirmation,
  cliCredentialDelivery,
  cliCredentialPayload,
  openScopedInput,
  scopedKey,
  signCliCredentialChallenge,
  canonicalJson,
  sha256,
  signSkillApplicationCall,
  skillApplicationHostRequest,
  skillApplicationHostReply,
  skillApplicationHostStatusPath,
  teamSkillHostPin,
  type SkillHostReceipt,
} from '@teloa/protocol/node'
import { listenOnSkillSocket, skillSocketPath } from './local-socket.ts'
import { openTeamSkillHost, type SkillHostOptions } from './skill-host.ts'
import { SkillReceiptStore } from './skill-receipts.ts'
import { prepareMcpCatalogInspection } from './mcp-catalog-inspection.ts'
import { LocalMcpSessions } from './local-mcp-sessions.ts'

type Upload = {
  bytes: number
  signal: AbortSignal
  cancel: () => void
  run: (archive: Buffer) => Promise<SkillHostReceipt | LocalMcpCatalogResult>
}

async function receiveArchive(request: IncomingMessage, upload: Upload) {
  if (
    request.headers['content-type'] !== 'application/octet-stream' ||
    request.headers['content-length'] !== String(upload.bytes)
  )
    throw Error('Unexpected archive')
  upload.signal.throwIfAborted()
  const abort = () => request.destroy()
  upload.signal.addEventListener('abort', abort, { once: true })
  try {
    const archive = Buffer.allocUnsafe(upload.bytes)
    let size = 0
    for await (const chunk of request) {
      if (size + chunk.length > archive.length) throw Error('Unexpected archive size')
      size += (chunk as Buffer).copy(archive, size)
    }
    if (size !== archive.length) throw Error('Incomplete archive')
    return await upload.run(archive)
  } finally {
    upload.signal.removeEventListener('abort', abort)
  }
}

/** Each authenticated control socket gets one private upload ticket and its own live grant challenges. */
export async function listenForSkillRuns(
  directory: string,
  socketDirectory: string,
  pin: unknown,
  driver: SkillHostOptions['driver'],
  archive?: SkillHostOptions['archive'],
) {
  const registration = teamSkillHostPin.parse(pin)
  const path = await skillSocketPath(directory, socketDirectory, localSkillRun.socket)
  const identity = new SkillReceiptStore(directory, 'read-only')
  const signingKey = identity.key
  try {
    if (publicIdentity(identity.key) !== registration.executorKey)
      throw Error('The registered public key does not match the executor')
  } finally {
    identity.close()
  }
  const uploads = new Map<string, Upload>()
  const connections = new Set<Promise<void>>()
  const leases = new Set<Promise<void>>()
  const sessions = new LocalMcpSessions(registration, driver, directory, archive)
  const server = createServer({ maxHeaderSize: 4096, requestTimeout: 30_000 }, async (req, res) => {
    const target = req.url ?? ''
    if (target === skillApplicationHostStatusPath && req.method === 'HEAD') {
      res.writeHead(204, { connection: 'close', 'cache-control': 'no-store' }).end()
      return
    }
    const upload = uploads.get(target)
    if (!upload || req.method !== 'POST') {
      res.writeHead(404, { connection: 'close' }).end()
      return
    }
    uploads.delete(target)
    res.once('close', () => {
      if (!res.writableFinished) upload.cancel()
    })
    try {
      const receipt = await receiveArchive(req, upload)
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      res.end(JSON.stringify(receipt))
    } catch {
      res.writeHead(403, { connection: 'close' }).end()
      upload.cancel()
    }
  })
  server.maxConnections = 16
  const sockets = new WebSocketServer({
    noServer: true,
    perMessageDeflate: false,
    maxPayload: localSkillRun.controlBytes,
  })
  server.on('upgrade', (request, socket, head) => {
    const target = request.url
    const pool = target === localMcpSessionPath ? leases : connections
    if (
      ![localMcpSessionPath, localMcpCatalogPath, localSkillRun.control].includes(target ?? '') ||
      pool.size >= 4
    ) {
      socket.destroy()
      return
    }
    // Older Nodes omit this header. The header only disables the callback and never grants access.
    const scriptApplications = request.headers[disableSkillApplicationsHeader] !== '1'
    sockets.handleUpgrade(request, socket, head, (ws) => {
      const done = session(ws, target!, scriptApplications).catch(() => ws.terminate())
      pool.add(done)
      void done.then(() => pool.delete(done))
    })
  })
  async function session(ws: WebSocket, target: string, scriptApplications: boolean) {
    const stop = new AbortController()
    const closed = new Promise<void>((resolve) =>
      ws.once('close', () => {
        stop.abort()
        resolve()
      }),
    )
    ws.on('error', () => ws.terminate())
    const start = await once(ws, 'message', {
      signal: AbortSignal.any([stop.signal, AbortSignal.timeout(10_000)]),
    })
    if (start[1]) throw Error('Expected control message')
    const value: unknown = JSON.parse(start[0].toString())
    const selected =
      target === localMcpSessionPath
        ? { kind: 'session' as const, permit: localMcpSessionPermit.parse(value) }
        : target === localMcpCatalogPath
          ? { kind: 'catalog' as const, permit: localMcpCatalogPermit.parse(value) }
          : { kind: 'program' as const, ...localSkillRunStart.parse(value) }
    const remaining = Math.min(
      selected.kind === 'session' ? localMcpSessionLifetime : skillPermitLifetimeMs,
      selected.permit.claim.expiresAt - Date.now(),
    )
    if (remaining <= 0) throw Error('Expired permit')
    const deadline = setTimeout(() => ws.terminate(), remaining)
    const confirmations = new EventEmitter()
    ws.on('message', (raw, binary) => {
      try {
        if (binary) throw Error('Expected proof')
        const message: unknown = JSON.parse(raw.toString())
        const application = skillApplicationHostReply.safeParse(message)
        if (application.success) {
          const { index, value } = application.data
          if (!confirmations.emit('application:' + index, value)) ws.terminate()
          return
        }
        const delivery = cliCredentialDelivery.safeParse(message)
        if (delivery.success) {
          if (!confirmations.emit(delivery.data.ticket, delivery.data.sealed)) ws.terminate()
          return
        }
        const { nonce, proof } = skillReceiptConfirmation.parse(message)
        if (!confirmations.emit(nonce, proof)) ws.terminate()
      } catch {
        ws.terminate()
      }
    })
    const ticket = randomUUID()
    const uploadPath = localSkillRun.upload + ticket
    let host: ReturnType<typeof openTeamSkillHost> | undefined
    let running: Promise<SkillHostReceipt | LocalMcpCatalogResult> | undefined
    async function recheck(check: SkillGrantCheck, caller: AbortSignal) {
      const signal = AbortSignal.any([
        stop.signal,
        caller,
        AbortSignal.timeout(localSkillReceipt.lifetimeMs),
      ])
      signal.throwIfAborted()
      const reply = once(confirmations, check.nonce, { signal })
      ws.send(JSON.stringify(check))
      return (await reply)[0] as string
    }
    try {
      if (selected.kind === 'session') {
        const lease = await sessions.attach(selected.permit, recheck, stop.signal)
        try {
          const { sessionId } = selected.permit.claim
          ws.send(
            JSON.stringify({
              sessionId,
              proof: requestProof(
                signingKey,
                sessionId,
                'READY',
                localMcpSessionPath,
                lease.digest,
              ),
            }),
          )
          await closed
        } finally {
          await lease.close()
        }
        return
      }
      if (selected.kind === 'catalog') {
        const probe = await prepareMcpCatalogInspection(
          registration,
          selected.permit,
          signingKey,
          directory,
          driver,
          archive,
          recheck,
          stop.signal,
        )
        uploads.set(uploadPath, {
          bytes: probe.bytes,
          signal: stop.signal,
          cancel: () => ws.terminate(),
          run: (bytes) => (running = probe.run(bytes)),
        })
        ws.send(JSON.stringify({ ticket }))
        await closed
        return
      }
      const { permit, input } = selected
      const application: NonNullable<SkillHostOptions['application']> = async (
        program,
        call,
        caller,
      ) => {
        // The Node bounds the application call. Allow time for authorization and the local result.
        const signal = AbortSignal.any([
          caller,
          stop.signal,
          AbortSignal.timeout(localApplicationExecutionTimeoutMs + 30_000),
        ])
        signal.throwIfAborted()
        const index = Number(call.callId.slice(call.callId.lastIndexOf('/') + 1))
        const claim = program.claim
        const message = skillApplicationHostRequest.parse({
          kind: 'skillApplication',
          call: signSkillApplicationCall(signingKey, {
            invocationId: claim.invocationId,
            permitDigest: sha256(canonicalJson(claim)),
            index,
            application: call.application,
            operation: call.operation,
            parametersDigest: sha256(canonicalJson(call.parameters)),
          }),
          parameters: call.parameters,
        })
        const frame = JSON.stringify(message)
        if (Buffer.byteLength(frame) > localSkillRun.controlBytes)
          throw Error('The script application input is too large')
        const response = once(confirmations, 'application:' + index, { signal })
        ws.send(frame)
        const [result] = await response
        return result as string
      }
      host = openTeamSkillHost({
        directory,
        binding: registration.binding,
        platformKey: registration.platformKey,
        driver,
        mcpSessions: sessions,
        ...(archive ? { archive } : {}),
        ...(scriptApplications ? { application } : {}),
        async credentialValue(permitDigest, caller) {
          const signal = AbortSignal.any([
            caller,
            stop.signal,
            AbortSignal.timeout(localSkillReceipt.lifetimeMs),
          ])
          const keys = await scopedKey()
          signal.throwIfAborted()
          const ticket = randomUUID()
          const reply = once(confirmations, ticket, { signal })
          const request = signCliCredentialChallenge(signingKey, {
            kind: 'cliCredential',
            ticket,
            permitDigest,
            key: keys.publicKey,
          })
          ws.send(JSON.stringify(request))
          const [sealed] = await reply
          const payload = await openScopedInput(
            keys.privateKey,
            cliCredentialPayload,
            sealed as string,
          )
          if (payload.ticket !== ticket || payload.permitDigest !== permitDigest)
            throw Error('Invalid CLI credential delivery')
          signal.throwIfAborted()
          return payload.value
        },
        recheck,
      })
      await host.authorizeUpload(permit, input, stop.signal)
      uploads.set(uploadPath, {
        bytes: permit.claim.artifact.bytes,
        signal: stop.signal,
        cancel: () => ws.terminate(),
        run: (archive) =>
          (running = host!.run(permit, permit.claim.receiptId, archive, input, stop.signal)),
      })
      ws.send(JSON.stringify({ ticket }))
      await closed
    } finally {
      clearTimeout(deadline)
      uploads.delete(uploadPath)
      stop.abort()
      await running?.catch(() => {})
      host?.close()
    }
  }
  try {
    await listenOnSkillSocket(server, path)
  } catch (reason) {
    sockets.close()
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()))
    throw reason
  }
  return {
    async close() {
      const closed = new Promise<void>((resolve) => server.close(() => resolve()))
      for (const ws of sockets.clients) ws.terminate()
      sockets.close()
      server.closeAllConnections()
      await Promise.all([closed, ...connections, ...leases])
    },
  }
}
