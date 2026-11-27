import { useEffect, useRef, useState } from 'react'
import { useI18n } from '../i18n/provider.tsx'

export function ResourceFileUpload({
  path,
  accept,
  label,
  limit,
  sizeMessage,
  explain,
  reload,
}: {
  path: string
  accept: string
  label: string
  limit: number
  sizeMessage: string
  explain: (code: string) => string
  reload: () => void
}) {
  const { t } = useI18n()
  const [file, setFile] = useState<File | null>(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null),
    active = useRef<AbortController | null>(null)
  useEffect(
    () => () => {
      active.current?.abort()
    },
    [],
  )
  async function upload() {
    if (!file || active.current) return
    if (!file.size || file.size > limit) {
      setError(sizeMessage)
      return
    }
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError('')
    try {
      const result = await fetch(path, {
        method: 'PUT',
        credentials: 'same-origin',
        signal: controller.signal,
        headers: { 'content-type': 'application/octet-stream' },
        body: file,
      })
      if (!result.ok) {
        const detail = await result.json().catch(() => ({}))
        throw Error(explain(detail.error ?? 'HTTP ' + result.status))
      }
      if (controller.signal.aborted) return
      if (input.current) input.current.value = ''
      setFile(null)
      reload()
    } catch (cause) {
      if (!controller.signal.aborted) setError((cause as Error).message)
    } finally {
      if (!controller.signal.aborted) setBusy(false)
      active.current = null
    }
  }
  return (
    <>
      <label>
        {label}
        <input
          ref={input}
          type="file"
          accept={accept}
          disabled={busy}
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null)
            setError('')
          }}
        />
      </label>
      <button type="button" disabled={!file || busy} onClick={() => void upload()}>
        {t('program.save')}
      </button>
      {error && (
        <div role="alert">
          {error}{' '}
          <button type="button" disabled={busy} onClick={reload}>
            {t('market.skill.list.refresh')}
          </button>
        </div>
      )}
    </>
  )
}
