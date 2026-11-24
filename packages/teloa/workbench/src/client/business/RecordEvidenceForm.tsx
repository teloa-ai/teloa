import { useRef, useState } from 'react'
import { hash } from 'fast-sha256'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { useMousePress } from '../use-mouse-press.ts'
import css from './BusinessRecordPage.module.css'

export function RecordEvidenceForm({ path, onSaved }: { path: string; onSaved: () => void }) {
  const { locale } = useI18n(),
    zh = locale.startsWith('zh')
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const mouse = useMousePress()
  const last = useRef<{ key: string; id: string } | null>(null)
  return (
    <details className={css.editor}>
      <summary {...mouse}>{zh ? '保存证据片段' : 'Save an evidence excerpt'}</summary>
      <form
        className={css.formGrid}
        onSubmit={async (e) => {
          e.preventDefault()
          const form = e.currentTarget,
            fields = new FormData(form),
            text = String(fields.get('text')),
            title = String(fields.get('title')).trim()
          const digest = Array.from(hash(new TextEncoder().encode(text)), (b) =>
            b.toString(16).padStart(2, '0'),
          ).join('')
          const key = JSON.stringify([path, title, digest])
          if (last.current?.key !== key) last.current = { key, id: crypto.randomUUID() }
          setBusy(true)
          setError('')
          try {
            await teamRequest(path, 'POST', {
              requestId: last.current.id,
              title,
              digest,
              content: { kind: 'excerpt', text },
            })
            last.current = null
            form.reset()
            onSaved()
          } catch (err) {
            setError((err as Error).message)
          } finally {
            setBusy(false)
          }
        }}
      >
        <label className={css.field}>
          {zh ? '证据名称' : 'Evidence title'}
          <input required name="title" maxLength={240} />
        </label>
        <label className={css.field}>
          {zh ? '证据正文' : 'Excerpt'}
          <textarea required name="text" maxLength={65536} />
        </label>
        <button className={css.primary} type="submit" disabled={busy}>
          {zh ? '固定到本版' : 'Pin to this version'}
        </button>
        {error && <p role="alert">{error}</p>}
      </form>
    </details>
  )
}
