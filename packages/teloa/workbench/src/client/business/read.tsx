import { useEffect, useMemo, useState } from 'react'
import { teamRequest } from '../teams-client.ts'
import { useI18n } from '../i18n/provider.tsx'
export function useBusinessRead<T>(path: string | null, revision = 0, keepSamePath = false) {
  const selection = useMemo(() => ({ path }), [path])
  const [last, setLast] = useState<{
    selection: typeof selection
    revision: number
    data?: T
    error?: string
  }>()
  useEffect(() => {
    if (selection.path === null) return
    const controller = new AbortController()
    void teamRequest<T>(selection.path, 'GET', undefined, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setLast({ selection, revision, data })
      },
      (error: Error) => {
        if (!controller.signal.aborted) setLast({ selection, revision, error: error.message })
      },
    )
    return () => controller.abort()
  }, [selection, revision])
  // Returning to a previously selected object requires a fresh read, even if the intervening read never finished.
  return last?.selection === selection && (last.revision === revision || keepSamePath)
    ? last
    : { data: undefined, error: undefined }
}
export function RequestStatus({ error }: { error?: string | undefined }) {
  const { t, locale } = useI18n()
  if (error)
    return (
      <p role="alert">
        {t('business.records.readError')} · {error}
      </p>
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
