import { connect } from 'node:net'
import { request } from 'node:http'
import { isAbsolute, join } from 'node:path'
import { WebSocket } from 'ws'
import {
  canonicalJson,
  localSkillArchiveTicket,
  localSkillRun,
  disableSkillApplicationsHeader,
  localMcpCatalogPath,
  localMcpCatalogResult,
  maxMcpInventoryBytes,
  sameBinding,
  verifyLocalMcpCatalogPermit,
  verifyLocalMcpCatalogResult,
  type LocalMcpCatalogPermit,
  type Pairing,
  sha256,
  skillGrantCheck,
  skillApplicationHostRequest,
  skillApplicationHostReply,
  skillApplicationHostStatusPath,
  verifySkillApplicationCall,
  type SkillGrantCheck,
  type TeamProgramPermit,
} from '@teloa/protocol/node'
import { postToSkillHost, verifiedHostReceipt } from './host-skill-receipt.ts'
import { answerCliCredential } from './local-cli-credential.ts'

const unavailable = () => Error('Team skill execution unavailable')
type LiveCheck = (check: SkillGrantCheck, signal: AbortSignal) => Promise<string>
type Archive = (signal: AbortSignal) => Promise<Buffer>
type Application = (
  request: ReturnType<typeof skillApplicationHostRequest.parse>,
  signal: AbortSignal,
) => Promise<string>
export function hostSupportsScriptApplications(directory: string, caller: AbortSignal) {
  const signal = AbortSignal.any([caller, AbortSignal.timeout(1000)])
  return new Promise<boolean>((resolve) => {
    const call = request(
      {
        socketPath: join(directory, localSkillRun.socket),
        path: skillApplicationHostStatusPath,
        method: 'HEAD',
        agent: false,
        signal,
      },
      (response) => {
        response.resume()
        resolve(response.statusCode === 204)
      },
    )
    call.once('error', () => resolve(false))
    call.end()
  })
}
/** The operator supplies the socket. A script cannot choose a destination or a host path. */
export async function runOnSkillHost(
  directory: string,
  permit: TeamProgramPermit,
  digest: string,
  input: Record<string, unknown>,
  readArchive: (signal: AbortSignal) => Promise<Buffer>,
  recheck: (check: SkillGrantCheck, signal: AbortSignal) => Promise<string>,
  caller: AbortSignal,
  application?: Application,
) {
  const body = JSON.stringify({ permit, input })
  if (
    Buffer.byteLength(body) > localSkillRun.controlBytes ||
    Buffer.byteLength(JSON.stringify(input)) > localSkillRun.inputBytes ||
    sha256(canonicalJson(input)) !== permit.claim.inputDigest
  )
    throw unavailable()
  return exchange(
    directory,
    {
      control: localSkillRun.control,
      body,
      expiresAt: permit.claim.expiresAt,
      id: permit.claim.invocationId,
      digest,
      verify: (response) => verifiedHostReceipt(permit, digest, response),
      credential: (value, signal) => answerCliCredential(value, permit, digest, recheck, signal),
      ...(application
        ? {
            application: async (data, signal) => {
              if (
                data.call.invocationId !== permit.claim.invocationId ||
                data.call.permitDigest !== digest ||
                !verifySkillApplicationCall(permit.claim.executorKey, data.call) ||
                sha256(canonicalJson(data.parameters)) !== data.call.parametersDigest
              )
                throw unavailable()
              return application(data, signal)
            },
          }
        : {}),
    },
    readArchive,
    recheck,
    caller,
  )
}

export function inspectMcpOnSkillHost(
  directory: string,
  pairing: Pairing,
  permit: LocalMcpCatalogPermit,
  readArchive: Archive,
  recheck: LiveCheck,
  caller: AbortSignal,
) {
  const { pin } = permit.claim
  if (pin.platformKey !== pairing.platformKey || !sameBinding(pin.binding, pairing.binding))
    throw unavailable()
  const digest = verifyLocalMcpCatalogPermit(pin, permit)
  return exchange(
    directory,
    {
      control: localMcpCatalogPath,
      body: JSON.stringify(permit),
      expiresAt: permit.claim.expiresAt,
      id: permit.claim.id,
      digest,
      responseBytes: maxMcpInventoryBytes + 1024,
      verify: (response) => {
        const result = localMcpCatalogResult.parse(response)
        verifyLocalMcpCatalogResult(permit, result)
        return result
      },
    },
    readArchive,
    recheck,
    caller,
  )
}

async function exchange<T>(
  directory: string,
  job: {
    control: string
    body: string
    expiresAt: number
    id: string
    digest: string
    responseBytes?: number
    verify: (value: unknown) => T
    credential?: (value: unknown, signal: AbortSignal) => Promise<unknown>
    application?: Application
  },
  readArchive: Archive,
  recheck: LiveCheck,
  caller: AbortSignal,
) {
  const remaining = job.expiresAt - Date.now()
  if (!process.getuid || !isAbsolute(directory) || directory.includes('\0') || remaining <= 0)
    throw unavailable()
  const stop = new AbortController()
  const signal = AbortSignal.any([caller, stop.signal, AbortSignal.timeout(remaining)])
  signal.throwIfAborted()
  const path = join(directory, localSkillRun.socket)
  const socket = new WebSocket('ws://localhost' + job.control, {
    createConnection: () => connect(path),
    ...(job.control === localSkillRun.control && !job.application
      ? { headers: { [disableSkillApplicationsHeader]: '1' } }
      : {}),
    perMessageDeflate: false,
    maxPayload: localSkillRun.controlBytes,
    handshakeTimeout: 10_000,
  })
  let complete!: (receipt: T) => void
  let fail!: (error: Error) => void
  const reply = new Promise<T>((resolve, reject) => {
    complete = resolve
    fail = reject
  })
  let uploading = false
  let credentialRequested = false
  let applicationIndex = 0
  const abort = () => {
    fail(unavailable())
    socket.terminate()
  }
  signal.addEventListener('abort', abort, { once: true })
  socket.once('open', () => socket.send(job.body))
  socket.on('error', abort)
  socket.once('close', () => fail(unavailable()))
  async function answer(raw: string) {
    const value: unknown = JSON.parse(raw)
    const app = skillApplicationHostRequest.safeParse(value)
    if (app.success) {
      if (!uploading || !job.application || app.data.call.index !== applicationIndex + 1)
        throw unavailable()
      applicationIndex = app.data.call.index
      const result = await job.application(app.data, signal)
      signal.throwIfAborted()
      socket.send(
        JSON.stringify(
          skillApplicationHostReply.parse({
            kind: 'skillApplicationResult',
            index: applicationIndex,
            value: result,
          }),
        ),
      )
      return
    }
    if (value && typeof value === 'object' && 'kind' in value && value.kind === 'cliCredential') {
      if (!uploading || credentialRequested || !job.credential) throw unavailable()
      credentialRequested = true
      const reply = await job.credential(value, signal)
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
        job.responseBytes,
      )
      complete(job.verify(response))
      return
    }
    const check = skillGrantCheck.parse(value)
    if (check.invocationId !== job.id || check.permitDigest !== job.digest) throw unavailable()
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
