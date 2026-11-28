import { useEffect, useMemo, useState, type Dispatch, type SetStateAction } from 'react'
import type { ZodType } from 'zod'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { useI18n } from '../i18n/provider.tsx'
export function useBusinessRead<T>(
  path: string | null,
  revision = 0,
  keepSamePath: boolean | 'error' = false,
  schema?: ZodType<T>,
) {
  const selection = useMemo(() => ({ path }), [path])
  const [last, setLast] = useState<{
    selection: typeof selection
    revision: number
    data?: T
    error?: string
    failure?: 'unavailable' | 'unreadable' | 'temporary'
  }>()
  useEffect(() => {
    if (selection.path === null) return
    const controller = new AbortController()
    void teamRequest<T>(selection.path, 'GET', undefined, controller.signal).then(
      (data) => {
        if (controller.signal.aborted) return
        if (schema) {
          const parsed = schema.safeParse(data)
          if (!parsed.success) {
            setLast({
              selection,
              revision,
              error: 'invalid_business_response',
              failure: 'unreadable',
            })
            return
          }
          data = parsed.data
        }
        setLast({ selection, revision, data })
      },
      (error: Error) => {
        if (controller.signal.aborted) return
        const failure =
          error instanceof TeamRequestError && [403, 404].includes(error.status)
            ? 'unavailable'
            : error instanceof SyntaxError
              ? 'unreadable'
              : 'temporary'
        setLast({ selection, revision, error: error.message, failure })
      },
    )
    return () => controller.abort()
  }, [selection, revision, schema])
  // Returning to a previously selected object requires a fresh read, even if the intervening read never finished.
  return last?.selection === selection &&
    (last.revision === revision ||
      keepSamePath === true ||
      (keepSamePath === 'error' && last.error))
    ? last
    : { data: undefined, error: undefined, failure: undefined }
}

/** Schedule the next poll only after the requested revision has returned. */
export function usePollAfterRead(
  read: ReturnType<typeof useBusinessRead>,
  revision: number,
  enabled: boolean,
  delayMs: number,
  refresh: Dispatch<SetStateAction<number>>,
) {
  const ready = enabled && 'revision' in read && read.revision === revision
  useEffect(() => {
    if (!ready) return
    const timer = window.setTimeout(() => refresh((n) => n + 1), delayMs)
    return () => window.clearTimeout(timer)
  }, [ready, revision, delayMs, refresh])
}

export function RequestStatus({
  error,
  retry,
}: {
  error?: string | undefined
  retry?: () => void
}) {
  const { t, locale } = useI18n()
  if (error)
    return (
      <>
        <p role="alert">
          {t('business.records.readError')} · {error}
        </p>
        {retry && (
          <button type="button" onClick={retry}>
            {t('common.retry')}
          </button>
        )}
      </>
    )
  return <p role="status">{locale.startsWith('zh') ? '正在读取…' : 'Loading…'}</p>
}
export function scopePath(
  path: string,
  employee: string | null,
  extra: Record<string, string | null> = {},
) {
  const params = new URLSearchParams()
  if (employee) params.set('asEmployee', employee)
  for (const [k, v] of Object.entries(extra)) if (v !== null) params.set(k, v)
  return params.size ? path + '?' + params : path
}
