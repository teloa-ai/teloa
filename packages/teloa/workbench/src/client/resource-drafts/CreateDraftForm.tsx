import { useEffect, useRef, useState } from 'react'
import { ArrowUpRight, FilePenLine } from 'lucide-react'
import { z } from 'zod'
import {
  canonicalJson,
  resourceDraftReceipt,
  resourceDraftRequestReceipt,
  type CreateResourceDraft,
  type TeamDetail,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { contentDigest } from '../content-digest.ts'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import fields from './BusinessSetupManualEditor.module.css'
import cards from './BusinessBuilderDirectory.module.css'

const formSchema = z.strictObject({
  title: z.string().max(240),
  teamId: z.uuid().nullable(),
  requestId: z.uuid().nullable(),
})
type Form = z.infer<typeof formSchema>

export function CreateDraftForm({
  scope,
  team,
  origin,
  revision,
  open,
}: {
  scope: string
  team: string | null
  origin: CreateResourceDraft['origin']
  revision: number
  open: (target: string | null, id: string) => void
}) {
  const { t } = useI18n()
  const storage = usePendingCommand(
    'teloa:draft-create:' + scope + ':' + origin + ':' + (team ?? 'new'),
    formSchema,
  )
  const [unsaved, setUnsaved] = useState<Form>()
  const [action, setAction] = useState<'creating' | 'checking' | null>(null),
    [error, setError] = useState('')
  const busy = action !== null
  const [missing, setMissing] = useState(false),
    [mismatch, setMismatch] = useState(false)
  const locked = useRef(false),
    mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  const damaged =
    storage.pending === 'damaged' ||
    Boolean(team && storage.pending && storage.pending.teamId !== team)
  const form =
    unsaved ??
    (storage.pending && storage.pending !== 'damaged'
      ? storage.pending
      : { title: '', teamId: team, requestId: null })
  const teams = useBusinessRead<{ teams: Pick<TeamDetail, 'id' | 'name' | 'isExample'>[] }>(
    team ? null : '/api/teams',
    revision,
    true,
  )
  function change(next: Form) {
    const stored = storage.remember(next)
    setUnsaved(stored ? undefined : next)
    return stored
  }
  async function submit(check: boolean) {
    if (locked.current || damaged || !form.title.trim() || (check && !form.requestId)) return
    const input: CreateResourceDraft = {
      requestId: form.requestId ?? crypto.randomUUID(),
      teamId: team ?? form.teamId,
      origin,
      title: form.title.trim(),
      source: { kind: 'manual', document: '' },
    }
    if (!check && !storage.remember({ ...form, requestId: input.requestId })) return
    setUnsaved(undefined)
    locked.current = true
    setAction(check ? 'checking' : 'creating')
    setMissing(false)
    setMismatch(false)
    setError('')
    try {
      const root = '/api/resource-drafts'
      let result
      if (check) {
        const read = resourceDraftRequestReceipt.parse(
          await teamRequest(root + '/requests/' + input.requestId),
        )
        const digest = contentDigest(new TextEncoder().encode(canonicalJson({ create: input })))
        if (read.requestId !== input.requestId || read.digest !== digest)
          throw Error('resource_draft_receipt_mismatch')
        result = read.receipt
      } else result = resourceDraftReceipt.parse(await teamRequest(root, 'POST', input))
      if (
        result.revision !== 1 ||
        result.status !== 'draft' ||
        result.teamId ||
        result.preparationId
      )
        throw Error('resource_draft_receipt_mismatch')
      if (mounted.current && storage.remember(null)) open(input.teamId, result.id)
    } catch (cause) {
      if (!mounted.current) return
      if (
        check &&
        cause instanceof TeamRequestError &&
        cause.status === 404 &&
        cause.message === 'resource_draft_request_missing'
      ) {
        setMissing(true)
        setError(t('resourceDraft.requestMissing'))
      } else if (
        (cause as Error).message === 'resource_draft_receipt_mismatch' ||
        (cause as Error).message === 'resource_draft_request_changed'
      ) {
        setMismatch(true)
        setError(t('error.browserRecoveryStorage'))
      } else if (
        !check &&
        cause instanceof TeamRequestError &&
        [400, 403, 404, 409, 413, 422].includes(cause.status)
      ) {
        change({ ...form, requestId: null })
        setError(cause.message)
      } else if (check) setError((cause as Error).message)
    } finally {
      locked.current = false
      if (mounted.current) setAction(null)
    }
  }
  const message = storage.storageError ? t(storage.storageError) : error
  if (damaged || form.requestId)
    return (
      <article className={cards.draftCard} aria-label={t('resourceDraft.findOriginal')}>
        <button
          className={cards.item}
          type="button"
          aria-label={t('resourceDraft.findOriginal')}
          disabled={busy || damaged}
          onClick={() => void submit(true)}
        >
          <span className={cards.tile} aria-hidden="true">
            <FilePenLine size={16} />
          </span>
          <span className={cards.copy}>
            <strong title={form.title}>{form.title || t('resourceDraft.findOriginal')}</strong>
            <span className={cards.go}>
              {t('resourceDraft.findOriginal')} <ArrowUpRight size={14} aria-hidden="true" />
            </span>
          </span>
        </button>
        <p className={cards.recoveryNote} role="status">
          {t(
            damaged
              ? 'error.browserRecoveryStorage'
              : action === 'creating'
                ? 'business.builder.saving'
                : 'business.records.unknown',
          )}
        </p>
        {(missing || damaged || mismatch) && (
          <div className={cards.actions}>
            {missing && (
              <button type="button" disabled={busy} onClick={() => void submit(false)}>
                {t('common.retry')}
              </button>
            )}
            {(damaged || mismatch) && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (storage.remember(null)) {
                    setUnsaved(undefined)
                    setMismatch(false)
                    setMissing(false)
                    setError('')
                  }
                }}
              >
                {t('recovery.discard')}
              </button>
            )}
          </div>
        )}
        {message && <p role="alert">{message}</p>}
      </article>
    )
  return (
    <form
      className={fields.editor + ' ' + cards.newDraft}
      onSubmit={(event) => {
        event.preventDefault()
        void submit(false)
      }}
    >
      <label>
        {t('resourceDraft.name')}
        <input
          value={form.title}
          maxLength={240}
          onChange={(e) => change({ ...form, title: e.target.value })}
        />
      </label>
      {!team && (
        <label>
          {t('resourceDraft.target')}
          <select
            value={form.teamId ?? ''}
            onChange={(e) => change({ ...form, teamId: e.target.value || null })}
          >
            <option value="">{t('resourceDraft.newTeam')}</option>
            {form.teamId &&
              !teams.data?.teams.some((row) => row.id === form.teamId && !row.isExample) && (
                <option value={form.teamId} disabled>
                  {t('project.overview.selectedBusiness')}
                </option>
              )}
            {teams.data?.teams
              .filter((row) => !row.isExample)
              .map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                </option>
              ))}
          </select>
        </label>
      )}
      {teams.error && <RequestStatus error={teams.error} />}
      <button type="submit" disabled={busy || !form.title.trim()}>
        {t('resourceDraft.create')}
      </button>
      {message && <p role="alert">{message}</p>}
    </form>
  )
}
