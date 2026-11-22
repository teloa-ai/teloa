import { useEffect, useState } from 'react'
import { teamRequest } from '../teams-client.ts'
import { useI18n } from '../i18n/provider.tsx'
export function useBusinessRead<T>(path: string | null, revision = 0) {
  const key = path === null ? null : JSON.stringify([path, revision])
  const [last, setLast] = useState<{ key: string; data?: T; error?: string }>()
  useEffect(() => {
    if (path === null || key === null) return
    const controller = new AbortController()
    void teamRequest<T>(path, 'GET', undefined, controller.signal).then(
      (data) => {
        if (!controller.signal.aborted) setLast({ key, data })
      },
      (error: Error) => {
        if (!controller.signal.aborted) setLast({ key, error: error.message })
      },
    )
    return () => controller.abort()
  }, [path, key])
  return last && last.key === key ? last : { data: undefined, error: undefined }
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
