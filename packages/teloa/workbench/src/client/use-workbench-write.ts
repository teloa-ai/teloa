import { useEffect, useRef, useState } from 'react'
import { hash } from 'fast-sha256'
import { isWorkQueueFull, teamRequest, TeamRequestError } from './teams-client.ts'
import { useI18n } from './i18n/provider.tsx'

export function useWorkbenchWrite(
  scope: string,
  area:
    | 'record-conversation'
    | 'conversation-management'
    | 'conversation-copy'
    | 'conversation-plan'
    | 'task-dialogue-draft'
    | 'task-environment-copy'
    | 'dialogue-folders'
    | 'project-folders'
    | 'material-library'
    | 'message-material'
    | 'conversation-task'
    | 'employee-dialogue'
    | 'employee-profile'
    | 'employee-lifecycle'
    | 'plan-handoff'
    | 'plan-archive'
    | 'task-responsibility'
    | 'task-control'
    | 'work-delivery'
    | 'conversation'
    | 'group-reply-draft'
    | 'group'
    | 'project'
    | 'handoff'
    | 'model'
    | 'profile'
    | 'display'
    | 'presentation'
    | 'memory'
    | 'side'
    | 'terminal'
    | 'resource-draft'
    | 'skill-adoption'
    | 'team-skill-detach'
    | 'dialogue-tool-grants'
    | 'employee-forward'
    | 'mcp-check'
    | 'mcp-application'
    | 'mcp-connection'
    | 'publication-rule',
) {
  const { t } = useI18n()
  const lock = useRef(false),
    mounted = useRef(true),
    fallback = useRef<{ key: string; value: string }>()
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const [status, setStatus] = useState<number>()
  async function withRequest<T>(
    path: string,
    retryIdentity: object,
    perform: (requestId: string, retrying: boolean) => Promise<T>,
    existingRequestId?: string,
  ): Promise<T | undefined> {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    setError('')
    setStatus(undefined)
    const key = 'teloa:' + area + '-request:' + scope + ':' + path
    const signature = Array.from(
      hash(new TextEncoder().encode(JSON.stringify(retryIdentity))),
      (b) => b.toString(16).padStart(2, '0'),
    ).join('')
    const attempt = crypto.randomUUID()
    let id = existingRequestId ?? attempt
    try {
      let stored = fallback.current?.key === key ? fallback.current.value : ''
      try {
        stored = sessionStorage.getItem(key) ?? stored
      } catch {
        /* Storage may be unavailable. */
      }
      if (stored) {
        try {
          const previous = JSON.parse(stored)
          if (
            !existingRequestId &&
            previous.signature === signature &&
            typeof previous.id === 'string'
          )
            id = previous.id
        } catch {
          /* Ignore incomplete browser data. */
        }
      }
      const value = JSON.stringify({ id, signature, attempt })
      fallback.current = { key, value }
      try {
        sessionStorage.setItem(key, value)
      } catch {
        /* A same-tab retry still has its request id. */
      }
      const result = await perform(id, id !== attempt)
      fallback.current = undefined
      try {
        // Another view may already be sending a different change or retrying this same command.
        if (sessionStorage.getItem(key) === value) sessionStorage.removeItem(key)
      } catch {
        /* The committed request remains idempotent. */
      }
      if (mounted.current) return result
    } catch (reason) {
      if (mounted.current) {
        setError(isWorkQueueFull(reason) ? t('task.queueFull') : (reason as Error).message)
        setStatus(reason instanceof TeamRequestError ? reason.status : undefined)
      }
    } finally {
      lock.current = false
      if (mounted.current) setBusy(false)
    }
  }
  function send<T>(
    path: string,
    body: object,
    method: 'POST' | 'PUT' | 'DELETE' = 'POST',
    existingRequestId?: string,
    retryIdentity: object = body,
  ) {
    return withRequest(
      path,
      retryIdentity,
      (id) =>
        teamRequest<T>(path, method, method === 'DELETE' ? undefined : { ...body, requestId: id }),
      existingRequestId,
    )
  }
  return {
    send,
    withRequest,
    busy,
    error,
    status,
    clearError: () => {
      setError('')
      setStatus(undefined)
    },
  }
}
