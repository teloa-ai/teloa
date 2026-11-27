import { connect } from 'node:net'
import { isAbsolute, join } from 'node:path'
import { WebSocket } from 'ws'
import {
  checkRequestProof,
  localMcpSessionPath,
  localMcpSessionReady,
  localSkillRun,
  sameBinding,
  skillGrantCheck,
  verifyLocalMcpSession,
  type LocalMcpSessionPermit,
  type Pairing,
  type SkillGrantCheck,
} from '@teloa/protocol/node'

/** The paired Node keeps a host lease only while its employee task and platform channel are alive. */
export async function openHostMcpSession(
  directory: string,
  pairing: Pairing,
  permit: LocalMcpSessionPermit,
  recheck: (check: SkillGrantCheck, signal: AbortSignal) => Promise<string>,
  lifetime: AbortSignal,
) {
  const { claim } = permit
  const invalid = () => Error('Local MCP session unavailable')
  if (
    !process.getuid ||
    !isAbsolute(directory) ||
    directory.includes('\0') ||
    pairing.platformKey !== claim.pin.platformKey ||
    !sameBinding(pairing.binding, claim.pin.binding)
  )
    throw invalid()
  const digest = verifyLocalMcpSession(claim.pin, permit)
  const end = new AbortController()
  const signal = AbortSignal.any([
    end.signal,
    lifetime,
    AbortSignal.timeout(Math.max(1, claim.expiresAt - Date.now())),
  ])
  signal.throwIfAborted()
  const socket = new WebSocket('ws://localhost' + localMcpSessionPath, {
    createConnection: () => connect(join(directory, localSkillRun.socket)),
    perMessageDeflate: false,
    maxPayload: localSkillRun.controlBytes,
    handshakeTimeout: 10_000,
  })
  let ready!: () => void, fail!: (err: Error) => void
  const accepted = new Promise<void>((resolve, reject) => {
    ready = resolve
    fail = reject
  })
  const closed = new Promise<void>((resolve) => socket.once('close', resolve))
  const close = () => {
    end.abort()
    socket.terminate()
  }
  const abort = () => {
    fail(invalid())
    socket.terminate()
  }
  signal.addEventListener('abort', abort, { once: true })
  socket.once('open', () => socket.send(JSON.stringify(permit)))
  socket.on('error', abort)
  socket.once('close', () => {
    signal.removeEventListener('abort', abort)
    end.abort()
    fail(invalid())
  })
  let confirmed = false,
    checking = 0
  async function receive(raw: string) {
    const value: unknown = JSON.parse(raw),
      ack = localMcpSessionReady.safeParse(value)
    if (ack.success) {
      if (
        confirmed ||
        ack.data.sessionId !== claim.sessionId ||
        !checkRequestProof(
          claim.pin.executorKey,
          claim.sessionId,
          'READY',
          localMcpSessionPath,
          digest,
          ack.data.proof,
        )
      )
        throw invalid()
      confirmed = true
      ready()
      return
    }
    const check = skillGrantCheck.parse(value)
    if (
      check.purpose !== 'continue' ||
      check.invocationId !== claim.sessionId ||
      check.permitDigest !== digest ||
      checking >= 8
    )
      throw invalid()
    checking++
    try {
      const proof = await recheck(check, signal)
      signal.throwIfAborted()
      socket.send(JSON.stringify({ nonce: check.nonce, proof }))
    } finally {
      checking--
    }
  }
  socket.on('message', (value, binary) => {
    if (binary) close()
    else void receive(value.toString()).catch(close)
  })
  const timer = setTimeout(close, 15_000)
  try {
    await accepted
    signal.throwIfAborted()
    return { closed, close }
  } catch (error) {
    close()
    throw error
  } finally {
    clearTimeout(timer)
  }
}
