import { useRef, useState } from 'react'
import type {
  CreateMaterial,
  MaterialHistoryPage,
  MaterialSource,
  MaterialVersion,
} from '@teloa/protocol'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { KnowledgeMarkdownEditor } from './KnowledgeMarkdownEditor.tsx'
import { LibraryReaderHeader } from './LibraryReaderHeader.tsx'
import { matchesMaterialHistory, verifiedEdition } from './checked-body.ts'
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
    [checkingConflict, setCheckingConflict] = useState(false)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const pending = useRef<{ key: string; id: string } | null>(null),
    running = useRef(false)
  async function save() {
    if (running.current || checkingConflict || !title.trim() || !body.trim()) return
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
        setCheckingConflict(true)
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
          disabled={busy || checkingConflict || !title.trim() || !body.trim()}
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
      {checkingConflict && initial.documentId && (
        <ConflictEdition
          documentId={initial.documentId}
          team={initial.teamId ?? null}
          accept={(version) => {
            setBase(version)
            setCheckingConflict(false)
          }}
        />
      )}
    </section>
  )
}

function ConflictEdition({
  documentId,
  team,
  accept,
}: {
  documentId: string
  team: string | null
  accept: (version: number) => void
}) {
  const { t } = useI18n()
  const [attempt, retry] = useState(0)
  const path = team
    ? '/api/teams/' + team + '/materials/' + documentId
    : '/api/materials/' + documentId
  const history = useBusinessRead<MaterialHistoryPage>(team ? null : path + '/versions', attempt)
  const latest =
    history.data && matchesMaterialHistory(history.data, documentId) ? history.data.head : null
  const read = useBusinessRead<MaterialVersion & { body: string }>(
    team ? path + '/current' : latest ? path + '/versions/' + latest : null,
    attempt,
  )
  const conflict = verifiedEdition(read.data, documentId, latest, team)
  if (!conflict)
    return (
      <RequestStatus
        error={
          history.error ??
          read.error ??
          (read.data || (history.data && !latest) ? t('library.sourceReadFailed') : undefined)
        }
        retry={() => retry((n) => n + 1)}
      />
    )
  return (
    <section role="alert">
      <h3>
        {t('library.sourceVersionChanged')} · v{conflict.version}
      </h3>
      <p>{conflict.title}</p>
      <pre>{conflict.body}</pre>
      <button onClick={() => accept(conflict.version)}>{t('material.useLatest')}</button>
    </section>
  )
}
