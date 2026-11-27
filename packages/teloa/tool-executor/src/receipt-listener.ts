import { createServer, type IncomingMessage } from 'node:http'
import {
  localSkillReceipt,
  publicIdentity,
  skillReceiptConfirmation,
  teamProgramPermit,
  teamSkillHostPin,
  type SkillHostReceipt,
  skillHostStatusPath,
  signedHostQuery,
  matchesHostQuery,
  signHostStatus,
  type SkillHostStatus,
} from '@teloa/protocol/node'
import { scopedSkillReceipt } from './scoped-skill-receipts.ts'
import { SkillReceiptStore } from './skill-receipts.ts'
import { skillSocketPath, listenOnSkillSocket } from './local-socket.ts'

async function readRequest(request: IncomingMessage) {
  if (request.headers['content-type'] !== 'application/json') throw Error('invalid request')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > localSkillReceipt.requestBytes) throw Error('request too large')
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks, size).toString('utf8')) as unknown
}

/** Only the socket directory is shared with the team. The receipt database stays on the host. */
export async function listenForSkillReceipts(
  directory: string,
  socketDirectory: string,
  pin: unknown,
  readStatus: (signal: AbortSignal) => Promise<SkillHostStatus> = async () => ({
    mode: 'receipts-only',
  }),
) {
  const registration = teamSkillHostPin.parse(pin)
  const path = await skillSocketPath(directory, socketDirectory, localSkillReceipt.socket)
  const store = new SkillReceiptStore(directory, 'read-only')
  if (publicIdentity(store.key) !== registration.executorKey) {
    store.close()
    throw Error('The registered public key does not match the executor')
  }
  const pending = new Map<
    string,
    {
      expires: number
      finish: (proof: string) => SkillHostReceipt
    }
  >()
  const server = createServer(
    { maxHeaderSize: 4096, requestTimeout: 10_000 },
    async (request, response) => {
      const send = (status: number, value: unknown) => {
        response.writeHead(status, {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        })
        response.end(JSON.stringify(value))
      }
      if (
        request.method !== 'POST' ||
        (request.url !== localSkillReceipt.challenge &&
          request.url !== localSkillReceipt.confirm &&
          request.url !== skillHostStatusPath)
      )
        return send(404, null)
      try {
        const data = await readRequest(request)
        const now = Date.now()
        if (request.url === skillHostStatusPath) {
          const query = signedHostQuery.parse(data)
          if (!matchesHostQuery(registration, query, now)) return send(403, null)
          const status = await readStatus(AbortSignal.timeout(Math.max(1, query.expiresAt - now)))
          return send(200, signHostStatus(store.key, query, status))
        }
        for (const [nonce, item] of pending) if (item.expires <= now) pending.delete(nonce)
        if (request.url === localSkillReceipt.challenge) {
          if (pending.size >= 8) return send(429, null)
          const permit = teamProgramPermit.parse(data)
          const job = scopedSkillReceipt(
            store,
            registration.binding,
            registration.platformKey,
            permit,
            permit.claim.receiptId,
          )
          const check = job.challenge('receipt')
          pending.set(check.nonce, {
            expires: now + localSkillReceipt.lifetimeMs,
            finish: (proof) => {
              job.accept(check, proof)
              return job.receipt()
            },
          })
          return send(200, check)
        }
        const { nonce, proof } = skillReceiptConfirmation.parse(data)
        const target = pending.get(nonce)
        pending.delete(nonce)
        if (!target) return send(403, null)
        return send(200, target.finish(proof))
      } catch {
        return send(403, null)
      }
    },
  )
  server.maxConnections = 16
  server.setTimeout(10_000, (socket) => socket.destroy())
  try {
    await listenOnSkillSocket(server, path)
  } catch (error) {
    if (server.listening) await new Promise<void>((resolve) => server.close(() => resolve()))
    store.close()
    throw error
  }
  return {
    async close() {
      pending.clear()
      const done = new Promise<void>((resolve) => server.close(() => resolve()))
      server.closeAllConnections()
      await done
      store.close()
    },
  }
}
