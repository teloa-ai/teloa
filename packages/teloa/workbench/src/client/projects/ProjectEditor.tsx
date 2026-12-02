import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import {
  canonicalJson,
  projectCommandReceipt,
  projectDefinition,
  savedProject,
  type ProjectDetail,
  type ProjectConversationOrigin,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { usePendingCommand } from '../use-pending-command.ts'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { contentDigest } from '../content-digest.ts'
import { projectEditorDraft, type ProjectEditorDraft } from './editor-draft.ts'
import { ProjectForm } from './ProjectForm.tsx'
import css from './ProjectWorkspace.module.css'

const pendingSave = z.strictObject({
  requestId: z.uuid(),
  projectId: z.uuid().nullable(),
  revision: z.int().nonnegative(),
  digest: z.hex().length(64),
})

export function ProjectEditor({
  storageKey,
  projectId,
  initial,
  visible,
  revision,
  close,
  saved,
  refresh,
  origin,
  proposal,
}: {
  storageKey: string
  projectId: string | null
  initial: ProjectDetail | null
  visible: boolean
  revision: number
  close: () => void
  saved: (id: string) => void
  refresh: () => void
  origin?: ProjectConversationOrigin
  proposal?: ProjectEditorDraft
}) {
  const { t } = useI18n()
  const draft = usePendingCommand(storageKey + ':draft', projectEditorDraft)
  const command = usePendingCommand(storageKey + ':request', pendingSave)
  const [action, setAction] = useState<'writing' | 'checking' | null>(null),
    [error, setError] = useState('')
  const busy = action !== null
  const [canDiscard, setCanDiscard] = useState(false)
  const locked = useRef(false),
    mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const damagedDraft =
    draft.pending === 'damaged' || (draft.pending && (draft.pending.base?.id ?? null) !== projectId)
  const damagedCommand =
    command.pending === 'damaged' || (command.pending && command.pending.projectId !== projectId)
  const pending =
    command.pending && command.pending !== 'damaged' && !damagedCommand ? command.pending : null
  const storageError = draft.storageError || command.storageError
  const message = error || (storageError ? t(storageError) : '')

  function finish(id: string) {
    if (mounted.current && draft.remember(null) && command.remember(null)) saved(id)
  }
  async function save(value: ProjectEditorDraft) {
    if (locked.current || command.pending || damagedDraft || (value.base?.id ?? null) !== projectId)
      return
    const fields = projectDefinition.safeParse(value.fields)
    if (!fields.success) {
      setError(t('error.invalidInput'))
      return
    }
    const base = value.base,
      requestId = crypto.randomUUID()
    const change = { kind: 'settings', fields: fields.data }
    const body = base
      ? { expectedRevision: base.revision, change }
      : { fields: fields.data, ...(origin && { origin }) }
    const operation = base ? { id: base.id, ...body } : { kind: 'create', ...body }
    const revision = base ? base.revision + 1 : 0
    if (
      !draft.remember(value) ||
      !command.remember({
        requestId,
        projectId,
        revision,
        digest: contentDigest(new TextEncoder().encode(canonicalJson(operation))),
      })
    )
      return
    locked.current = true
    setAction('writing')
    setCanDiscard(false)
    setError('')
    try {
      const raw = await teamRequest(
        base ? '/api/projects/' + base.id + '/changes' : '/api/projects',
        'POST',
        { requestId, ...body },
      )
      const receipt = savedProject.parse(raw)
      if ((projectId && receipt.id !== projectId) || revision !== receipt.revision)
        throw Error('project_receipt_mismatch')
      finish(receipt.id)
    } catch (e) {
      if (!mounted.current) return
      if (
        e instanceof TeamRequestError &&
        [400, 401, 403, 404, 409, 413, 422].includes(e.status) &&
        e.message !== 'project_request_changed'
      ) {
        command.remember(null)
        setError(e.message)
        if (e.status === 409) refresh()
      } else setError(t('business.records.unknown'))
    } finally {
      locked.current = false
      if (mounted.current) setAction(null)
    }
  }
  async function recover() {
    if (locked.current || !pending) return
    locked.current = true
    setAction('checking')
    setError('')
    setCanDiscard(false)
    try {
      const checked = projectCommandReceipt.safeParse(
        await teamRequest('/api/projects/requests/' + pending.requestId),
      )
      if (!mounted.current) return
      const receipt = checked.data
      if (
        !receipt ||
        receipt.requestId !== pending.requestId ||
        receipt.digest !== pending.digest ||
        receipt.revision !== pending.revision ||
        (projectId && receipt.id !== projectId)
      ) {
        setCanDiscard(true)
        setError(t('error.browserRecoveryStorage'))
        return
      }
      finish(receipt.id)
    } catch (e) {
      if (!mounted.current) return
      if (e instanceof TeamRequestError && e.status === 404) {
        setCanDiscard(true)
        setError(t('recovery.nextStep'))
      } else setError((e as Error).message)
    } finally {
      locked.current = false
      if (mounted.current) setAction(null)
    }
  }
  if ((command.pending || damagedDraft) && action !== 'writing') {
    const notice = (
      <section className={css.notice} aria-live="polite">
        <p>
          {t(
            damagedCommand || damagedDraft
              ? 'error.browserRecoveryStorage'
              : projectId
                ? 'business.records.unknown'
                : 'project.pending',
          )}
        </p>
        {pending && (
          <button type="button" disabled={busy} onClick={() => void recover()}>
            {t('project.recover')}
          </button>
        )}
        {(canDiscard || damagedCommand || damagedDraft) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              if (damagedDraft && !draft.remember(null)) return
              if (!command.remember(null)) return
              setCanDiscard(false)
              setError('')
              close()
            }}
          >
            {t('project.discard')}
          </button>
        )}
        {message && <p role="alert">{message}</p>}
      </section>
    )
    return visible ? (
      <ContextDrawer title={t('project.recover')} close={close} canClose={!busy} padded>
        {notice}
      </ContextDrawer>
    ) : (
      notice
    )
  }
  return visible && (!projectId || initial?.id === projectId) ? (
    <ProjectForm
      initial={initial}
      stored={draft.pending === 'damaged' ? null : (draft.pending ?? proposal ?? null)}
      persist={draft.remember}
      revision={revision}
      close={close}
      save={save}
      busy={busy}
      error={message}
    />
  ) : null
}
