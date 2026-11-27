import { request } from 'node:http'
import { isAbsolute, join } from 'node:path'
import {
  matchesHostQuery,
  signedHostStatus,
  skillHostStatusPath,
  verifyHostStatus,
  type Pairing,
  type SignedHostQuery,
  localSkillReceipt,
  sha256,
  skillGrantCheck,
  skillHostReceipt,
  skillResultByteLimit,
  verifySkillReceipt,
  type SkillGrantCheck,
  type TeamProgramPermit,
} from '@teloa/protocol/node'

const invalid = () => Error('Team executor receipt unavailable')

export async function postToSkillHost(
  socketPath: string,
  path: string,
  bytes: Buffer,
  contentType: string,
  signal: AbortSignal,
  responseBytes: number = localSkillReceipt.responseBytes,
) {
  const response = await new Promise<import('node:http').IncomingMessage>((resolve, reject) => {
    const call = request(
      {
        socketPath,
        path,
        method: 'POST',
        agent: false,
        signal,
        headers: { 'content-type': contentType, 'content-length': bytes.length },
      },
      resolve,
    )
    call.once('error', reject)
    call.end(bytes)
  })
  if (response.statusCode !== 200 || response.headers['content-type'] !== 'application/json') {
    response.destroy()
    throw invalid()
  }
  const parts: Buffer[] = []
  let size = 0
  for await (const part of response) {
    size += part.length
    if (size > responseBytes) throw invalid()
    parts.push(part)
  }
  return JSON.parse(Buffer.concat(parts, size).toString('utf8')) as unknown
}

function post(socketPath: string, path: string, data: unknown, signal: AbortSignal) {
  const bytes = Buffer.from(JSON.stringify(data))
  if (bytes.length > localSkillReceipt.requestBytes) throw invalid()
  return postToSkillHost(socketPath, path, bytes, 'application/json', signal)
}

export async function readHostStatus(directory: string, pairing: Pairing, query: SignedHostQuery) {
  if (
    !process.getuid ||
    !isAbsolute(directory) ||
    directory.includes('\0') ||
    !pairing.binding.teamId ||
    query.pin.platformKey !== pairing.platformKey ||
    !matchesHostQuery(
      { ...query.pin, binding: { ...pairing.binding, teamId: pairing.binding.teamId } },
      query,
    )
  )
    throw invalid()
  const signal = AbortSignal.timeout(Math.max(1, query.expiresAt - Date.now()))
  const status = signedHostStatus.parse(
    await post(join(directory, localSkillReceipt.socket), skillHostStatusPath, query, signal),
  )
  if (!verifyHostStatus(query, status)) throw invalid()
  return status
}

export function verifiedHostReceipt(permit: TeamProgramPermit, digest: string, value: unknown) {
  const receipt = skillHostReceipt.parse(value)
  const { claim } = permit
  if (!verifySkillReceipt(claim.executorKey, digest, claim.receiptId, receipt.body, receipt.proof))
    throw invalid()
  if (receipt.body.state === 'confirmed') {
    const result = receipt.result
    if (
      typeof result !== 'string' ||
      Buffer.byteLength(result) > skillResultByteLimit ||
      sha256(result) !== receipt.body.resultDigest
    )
      throw invalid()
  } else if (receipt.result !== undefined) throw invalid()
  return receipt
}

/** The local endpoint comes only from the deployment. It can ask for a receipt check, never a run. */
export async function readHostSkillReceipt(
  directory: string,
  permit: TeamProgramPermit,
  digest: string,
  recheck: (check: SkillGrantCheck, signal: AbortSignal) => Promise<string>,
  caller: AbortSignal,
) {
  if (!process.getuid || !isAbsolute(directory) || directory.includes('\0')) throw invalid()
  const signal = AbortSignal.any([caller, AbortSignal.timeout(localSkillReceipt.lifetimeMs)])
  const path = join(directory, localSkillReceipt.socket)
  const check = skillGrantCheck.parse(await post(path, localSkillReceipt.challenge, permit, signal))
  const { claim } = permit
  if (
    check.invocationId !== claim.invocationId ||
    check.permitDigest !== digest ||
    check.purpose !== 'receipt'
  )
    throw invalid()
  const proof = await recheck(check, signal)
  return verifiedHostReceipt(
    permit,
    digest,
    await post(
      path,
      localSkillReceipt.confirm,
      {
        nonce: check.nonce,
        proof,
      },
      signal,
    ),
  )
}
