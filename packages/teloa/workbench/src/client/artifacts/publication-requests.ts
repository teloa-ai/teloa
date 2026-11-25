import { useEffect, useReducer } from 'react'
import { hash } from 'fast-sha256'
import {
  canonicalJson,
  confirmPublication,
  withdrawPublication,
  type DeploymentSession,
  type PublicationCommand,
  type PublicationReceipt,
  type PublicationSource,
} from '@teloa/protocol'
import { teamRequest, TeamRequestError } from '../teams-client.ts'

export type PendingPublication =
  | { kind: 'publish'; command: PublicationCommand }
  | { kind: 'withdraw'; id: string; command: { requestId: string; digest: string; reason: string } }
const memory = new Map<string, PendingPublication>()
const changed = 'teloa-publication-request'
export function originId(source: PublicationSource) {
  return source.kind === 'report'
    ? source.taskId
    : source.kind === 'record'
      ? source.recordId
      : source.fileId
}
function prefix(session: DeploymentSession | undefined) {
  return session?.status === 'signed-in'
    ? 'teloa:publication:' + session.workspace.id + ':' + session.userId + ':'
    : null
}
function parsePending(text: string | null): PendingPublication | null {
  if (!text) return null
  const value = JSON.parse(text)
  if (value?.kind === 'publish') {
    const p = confirmPublication.safeParse(value.command)
    if (p.success) return { kind: 'publish', command: p.data }
  } else if (
    value?.kind === 'withdraw' &&
    typeof value.id === 'string' &&
    /^[a-f0-9-]{36}$/.test(value.id)
  ) {
    const p = withdrawPublication.safeParse(value.command)
    if (p.success) return { kind: 'withdraw', id: value.id, command: p.data }
  }
  return null
}
function pendingFor(scope: string | null) {
  const corrupt: string[] = []
  if (!scope) return { pending: [], corrupt }
  const values = new Map([...memory].filter(([key]) => key.startsWith(scope)))
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i)
      if (!key?.startsWith(scope)) continue
      let restored: PendingPublication | null = null
      try {
        restored = parsePending(localStorage.getItem(key))
      } catch {
        /* Mark malformed entries for explicit cleanup. */
      }
      if (restored && key === scope + restored.command.requestId) values.set(key, restored)
      else corrupt.push(key)
    }
  } catch {
    /* Requests also remain available in this tab if storage is unavailable. */
  }
  return { pending: [...values.values()], corrupt }
}
function remember(key: string, value: PendingPublication | null) {
  if (value) memory.set(key, value)
  else memory.delete(key)
  try {
    if (value) localStorage.setItem(key, JSON.stringify(value))
    else localStorage.removeItem(key)
    memory.delete(key)
  } catch {
    /* The in-memory entry preserves the same request while this tab is open. */
  }
  window.dispatchEvent(new Event(changed))
}
export function usePublicationRequests(owner: DeploymentSession | undefined) {
  const scope = prefix(owner),
    [, refresh] = useReducer((n) => n + 1, 0)
  useEffect(() => {
    window.addEventListener('storage', refresh)
    window.addEventListener(changed, refresh)
    return () => {
      window.removeEventListener('storage', refresh)
      window.removeEventListener(changed, refresh)
    }
  }, [])
  async function check(input: PendingPublication) {
    if (!scope) throw new Error('owner_session_required')
    const { requestId, ...fields } =
      input.kind === 'publish'
        ? confirmPublication.parse(input.command)
        : withdrawPublication.parse(input.command)
    const reviewed = input.kind === 'publish' ? fields : { id: input.id, ...fields }
    const proof = Array.from(hash(new TextEncoder().encode(canonicalJson(reviewed))), (n) =>
      n.toString(16).padStart(2, '0'),
    ).join('')
    const receipt = await teamRequest<PublicationReceipt>(
      '/api/publications/receipts/' + input.kind + '/' + requestId + '?proof=' + proof,
    )
    if (receipt.state === 'missing') return null
    if (
      receipt.state !== 'received' ||
      receipt.digest !== input.command.digest ||
      (input.kind === 'withdraw' && receipt.id !== input.id)
    )
      throw new Error('publication_receipt_changed')
    remember(scope + requestId, null)
    return receipt.id
  }
  async function run(input: PendingPublication) {
    if (!scope) throw new Error('owner_session_required')
    const key = scope + input.command.requestId
    remember(key, input)
    try {
      const path =
        input.kind === 'publish'
          ? '/api/publications'
          : '/api/publications/' + input.id + '/withdraw'
      const result = await teamRequest<{ id: string; digest: string }>(path, 'POST', input.command)
      if (result.digest !== input.command.digest) throw new Error('publication_receipt_changed')
      remember(key, null)
      return result.id
    } catch (e) {
      if (e instanceof TeamRequestError && [400, 401, 403, 404, 409, 410, 422].includes(e.status))
        remember(key, null)
      throw e
    }
  }
  const { pending, corrupt } = pendingFor(scope)
  function clearCorrupt() {
    for (const key of pendingFor(scope).corrupt) remember(key, null)
  }
  return { ready: !!scope, pending, corrupt: corrupt.length, clearCorrupt, check, run }
}
export const publicationLink = (id?: string, employee?: string | null, team?: string | null) =>
  '#materials?' +
  new URLSearchParams({
    view: 'publications',
    ...(id ? { id } : {}),
    ...(employee ? { employee } : {}),
    ...(team ? { team } : {}),
  })
