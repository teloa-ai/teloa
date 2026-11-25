import { useRef, useState } from 'react'
import type { CreateMaterial, MaterialSource, MaterialVersion } from '@teloa/protocol'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { useI18n } from '../i18n/provider.tsx'
import { KnowledgeMarkdownEditor } from './KnowledgeMarkdownEditor.tsx'
import { LibraryReaderHeader } from './LibraryReaderHeader.tsx'
import css from './KnowledgeDocument.module.css'

export type DraftMaterial = {
  title: string
  body: string
  format: 'markdown' | 'text'
  source: CreateMaterial['source']
  copyOrigin?: Extract<MaterialSource, { kind: 'edition-copy' }>
  teamId?: string
  documentId?: string
  version?: number
}
export function MaterialEditor({
  initial,
  finish,
  cancel,
}: {
  initial: DraftMaterial
  finish: (id: string, version: number) => void
  cancel: () => void
}) {
  const { t } = useI18n(),
    [title, setTitle] = useState(initial.title),
    [body, setBody] = useState(initial.body)
  const [base, setBase] = useState(initial.version ?? 0),
    [conflict, setConflict] = useState<(MaterialVersion & { body: string }) | null>(null)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const pending = useRef<{ key: string; id: string } | null>(null),
    running = useRef(false)
  async function save() {
    if (running.current || !title.trim() || !body.trim()) return
    running.current = true
    setBusy(true)
    setError('')
    const payload = {
      title: title.trim(),
      body,
      format: initial.format,
      ...(initial.documentId ? { expectedVersion: base } : { source: initial.source }),
    }
    const path = initial.teamId ? '/api/teams/' + initial.teamId + '/materials' : '/api/materials'
    const key = JSON.stringify(payload)
    if (pending.current?.key !== key) pending.current = { key, id: crypto.randomUUID() }
    try {
      const saved = await teamRequest<{ documentId: string; version: number }>(
        initial.documentId ? path + '/' + initial.documentId + '/versions' : '/api/materials',
        'POST',
        { ...payload, requestId: pending.current.id },
      )
      finish(saved.documentId, saved.version)
    } catch (e) {
      if (
        e instanceof TeamRequestError &&
        e.message === 'material_version_changed' &&
        initial.documentId
      ) {
        try {
          if (initial.teamId)
            setConflict(await teamRequest(path + '/' + initial.documentId + '/current'))
          else {
            const versions = await teamRequest<{ head: number }>(
              path + '/' + initial.documentId + '/versions',
            )
            setConflict(
              await teamRequest(path + '/' + initial.documentId + '/versions/' + versions.head),
            )
          }
        } catch (cause) {
          setError((cause as Error).message)
        }
      } else setError((e as Error).message)
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  return (
    <section className={css.document}>
      <LibraryReaderHeader title={initial.documentId ? t('material.edit') : t('library.add')}>
        <button disabled={busy} onClick={cancel}>
          {t('market.common.cancel')}
        </button>
        <button
          className={css.save}
          disabled={busy || !!conflict || !title.trim() || !body.trim()}
          onClick={() => void save()}
        >
          {t('material.save')}
        </button>
      </LibraryReaderHeader>
      <label>
        {t('library.name')}
        <input
          maxLength={240}
          value={title}
          readOnly={busy}
          onChange={(e) => setTitle(e.target.value)}
        />
      </label>
      <KnowledgeMarkdownEditor
        value={body}
        onChange={setBody}
        readOnly={busy}
        initialMode="write"
      />
      {error && <p role="alert">{error}</p>}
      {conflict && (
        <section role="alert">
          <h3>
            {t('library.sourceVersionChanged')} · v{conflict.version}
          </h3>
          <p>{conflict.title}</p>
          <pre>{conflict.body}</pre>
          <button
            onClick={() => {
              setBase(conflict.version)
              setConflict(null)
            }}
          >
            {t('material.useLatest')}
          </button>
        </section>
      )}
    </section>
  )
}
