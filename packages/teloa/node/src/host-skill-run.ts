import { connect } from 'node:net'
import { isAbsolute, join } from 'node:path'
import { WebSocket } from 'ws'
import {
  canonicalJson,
  localSkillArchiveTicket,
  localSkillRun,
  sha256,
  skillGrantCheck,
  type SkillGrantCheck,
  type SkillHostReceipt,
  type TeamProgramPermit,
} from '@teloa/protocol/node'
import { postToSkillHost, verifiedHostReceipt } from './host-skill-receipt.ts'
import { answerCliCredential } from './local-cli-credential.ts'

/** The operator supplies the socket. A script cannot choose a destination or a host path. */
export async function runOnSkillHost(
  directory: string,
  permit: TeamProgramPermit,
  digest: string,
  input: Record<string, unknown>,
  readArchive: (signal: AbortSignal) => Promise<Buffer>,
  recheck: (check: SkillGrantCheck, signal: AbortSignal) => Promise<string>,
  caller: AbortSignal,
) {
  const unavailable = () => Error('Team skill execution unavailable')
  const remaining = permit.claim.expiresAt - Date.now()
  if (!process.getuid || !isAbsolute(directory) || directory.includes('\0') || remaining <= 0)
    throw unavailable()
  const body = JSON.stringify({ permit, input })
  if (
    Buffer.byteLength(body) > localSkillRun.controlBytes ||
    Buffer.byteLength(JSON.stringify(input)) > localSkillRun.inputBytes ||
    sha256(canonicalJson(input)) !== permit.claim.inputDigest
  )
    throw unavailable()
  const stop = new AbortController()
  const signal = AbortSignal.any([caller, stop.signal, AbortSignal.timeout(remaining)])
  signal.throwIfAborted()
  const path = join(directory, localSkillRun.socket)
  const socket = new WebSocket('ws://localhost' + localSkillRun.control, {
    createConnection: () => connect(path),
    perMessageDeflate: false,
    maxPayload: localSkillRun.controlBytes,
    handshakeTimeout: 10_000,
  })
  let complete!: (receipt: SkillHostReceipt) => void
  let fail!: (error: Error) => void
  const reply = new Promise<SkillHostReceipt>((resolve, reject) => {
    complete = resolve
    fail = reject
  })
  let uploading = false
  let credentialRequested = false
  const abort = () => {
    fail(unavailable())
    socket.terminate()
  }
  signal.addEventListener('abort', abort, { once: true })
  socket.once('open', () => socket.send(body))
  socket.on('error', abort)
  socket.once('close', () => fail(unavailable()))
  async function answer(raw: string) {
    const value: unknown = JSON.parse(raw)
    if (value && typeof value === 'object' && 'kind' in value && value.kind === 'cliCredential') {
      if (!uploading || credentialRequested) throw unavailable()
      credentialRequested = true
      const reply = await answerCliCredential(value, permit, digest, recheck, signal)
      signal.throwIfAborted()
      socket.send(JSON.stringify(reply))
      return
    }
    const ready = localSkillArchiveTicket.safeParse(value)
    if (ready.success) {
      if (uploading) throw unavailable()
      uploading = true
      const archive = await readArchive(signal)
      const response = await postToSkillHost(
        path,
        localSkillRun.upload + ready.data.ticket,
        archive,
        'application/octet-stream',
        signal,
      )
      complete(verifiedHostReceipt(permit, digest, response))
      return
    }
    const check = skillGrantCheck.parse(value)
    if (check.invocationId !== permit.claim.invocationId || check.permitDigest !== digest)
      throw unavailable()
    const proof = await recheck(check, signal)
    signal.throwIfAborted()
    socket.send(JSON.stringify({ nonce: check.nonce, proof }))
  }
  socket.on('message', (raw, binary) => {
    if (binary) abort()
    else void answer(raw.toString()).catch(abort)
  })
  try {
    return await reply
  } finally {
    signal.removeEventListener('abort', abort)
    stop.abort()
    socket.terminate()
  }
}
