import { readFile } from 'node:fs/promises'
import type { ToolIdentity } from '@teloa/protocol'
import { toolIdentity } from '@teloa/protocol'
import { canonicalJson, type ControlFrame } from '@teloa/protocol/node'

export type ToolPermit = Extract<ControlFrame, { type: 'operationPermit' }>
type HttpOperation = Pick<ToolPermit, 'operationId' | 'digest' | 'parameters'>
export interface OperationDriver {
  write(request: ToolPermit, signal: AbortSignal): Promise<void>
  inspect(request: ToolPermit, signal: AbortSignal): Promise<string | undefined>
}
type Target = {
  identity: ToolIdentity
  url: URL
  credentialFile?: string
  credentialEnvironment?: string
}
async function receipt(response: Response, request: Pick<HttpOperation, 'operationId' | 'digest'>) {
  if (!response.ok || !response.body) {
    await response.body?.cancel()
    return
  }
  const reader = response.body.getReader()
  let size = 0
  const parts: Uint8Array[] = []
  try {
    for (;;) {
      const part = await reader.read()
      if (part.done) break
      size += part.value.length
      if (size > 8192) {
        await reader.cancel()
        return
      }
      parts.push(part.value)
    }
  } finally {
    reader.releaseLock()
  }
  return operationReceipt(JSON.parse(Buffer.concat(parts).toString('utf8')), request)
}
export function operationReceipt(
  value: unknown,
  request: Pick<HttpOperation, 'operationId' | 'digest'>,
) {
  if (!value || typeof value !== 'object') return
  const parsed = value as Record<string, unknown>
  if (
    parsed?.operationId === request.operationId &&
    parsed.digest === request.digest &&
    typeof parsed.receipt === 'string' &&
    parsed.receipt.length > 0 &&
    parsed.receipt.length <= 2048
  )
    return parsed.receipt
}
/** Addresses and accounts come from the installed target descriptors. Tool arguments cannot choose a HTTP endpoint. */
export async function loadOperationTargets(file: string): Promise<OperationDriver> {
  const list: unknown = JSON.parse(await readFile(file, 'utf8'))
  if (!Array.isArray(list) || list.length > 128) throw new Error('Invalid Node tool targets')
  const targets = new Map<string, Target>()
  for (const value of list) {
    const identity = toolIdentity.parse(value.identity),
      key = canonicalJson(identity),
      url = new URL(value.url)
    if (
      !['http:', 'https:'].includes(url.protocol) ||
      url.username ||
      url.password ||
      url.hash ||
      url.search ||
      targets.has(key)
    )
      throw new Error('Invalid Node tool target')
    if (
      (value.credentialFile && typeof value.credentialFile !== 'string') ||
      (value.credentialEnvironment && !/^[A-Z][A-Z0-9_]*$/.test(value.credentialEnvironment)) ||
      (value.credentialFile && value.credentialEnvironment)
    )
      throw new Error('Invalid tool credential source')
    targets.set(key, {
      identity,
      url,
      credentialFile: value.credentialFile,
      credentialEnvironment: value.credentialEnvironment,
    })
  }
  return httpOperationDriver(async (request: ToolPermit) => {
    const target = targets.get(canonicalJson(request.identity))
    if (!target) throw new Error('Tool target unavailable')
    let bearer: string | undefined
    if (target.credentialFile || target.credentialEnvironment) {
      const key = target.credentialFile
        ? (await readFile(target.credentialFile, 'utf8')).trim()
        : process.env[target.credentialEnvironment!]
      if (!key) throw new Error('Tool account unavailable')
      bearer = key
    }
    return { url: target.url, bearer }
  })
}

export function httpOperationDriver<Operation extends HttpOperation>(
  resolve: (
    request: Operation,
    mode: 'write' | 'inspect',
    signal: AbortSignal,
  ) => Promise<{ url: URL; bearer?: string | undefined }>,
) {
  async function call(request: Operation, method: 'GET' | 'POST', signal: AbortSignal) {
    const target = await resolve(request, method === 'POST' ? 'write' : 'inspect', signal)
    const url = new URL(target.url),
      headers: Record<string, string> = { accept: 'application/json' }
    if (target.bearer) headers.authorization = 'Bearer ' + target.bearer
    if (method === 'GET')
      url.pathname = url.pathname.replace(/\/$/, '') + '/' + encodeURIComponent(request.operationId)
    else {
      headers['content-type'] = 'application/json'
      headers['idempotency-key'] = request.operationId
    }
    return fetch(url, {
      method,
      headers,
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(15_000)]),
      ...(method === 'POST'
        ? {
            body: JSON.stringify({
              operationId: request.operationId,
              digest: request.digest,
              parameters: request.parameters,
            }),
          }
        : {}),
    })
  }
  return {
    async write(request: Operation, signal: AbortSignal) {
      const response = await call(request, 'POST', signal)
      await response.body?.cancel()
      if (!response.ok) throw new Error('Tool write response is unconfirmed')
    },
    async inspect(request: Operation, signal: AbortSignal) {
      return receipt(await call(request, 'GET', signal), request)
    },
  }
}
