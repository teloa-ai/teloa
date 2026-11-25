import { useRef, useState } from 'react'
import { Pencil, Plus } from 'lucide-react'
import {
  localRecordWrite,
  type BusinessFact,
  type LocalRecordWrite,
  type LocalRecordReceipt,
  type TeamDetail,
} from '@teloa/protocol'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useI18n } from '../i18n/provider.tsx'
import {
  draftFields,
  enteredFields,
  LocalRecordFields,
  type RecordDraft,
  type RecordType,
} from './LocalRecordFields.tsx'
import css from './BusinessRecordPage.module.css'

type Props = {
  session: string
  team: TeamDetail
  typeId: string
  definitionVersionId: string
  definition: RecordType
  record?: BusinessFact
  editionScope?: string
  canStart: boolean
  saved: (receipt: LocalRecordReceipt) => void
}

export function LocalRecordEditor({
  session,
  team: detail,
  typeId,
  definitionVersionId,
  definition,
  record,
  editionScope,
  canStart,
  saved,
}: Props) {
  const { t } = useI18n()
  const team = detail.id
  const key =
    'teloa:pending-local-record:' +
    session +
    ':' +
    team +
    '/' +
    typeId +
    '/' +
    (record ? record.recordId + '/' + (editionScope ?? 'current') : 'new')
  const { pending, remember, storageError } = usePendingCommand(key, localRecordWrite)
  const stored = pending && pending !== 'damaged' ? pending : null
  const wrongTarget =
    stored &&
    (record
      ? stored.target.kind !== 'revise' || stored.target.recordId !== record.recordId
      : stored.target.kind !== 'create')
  const original = wrongTarget ? null : stored
  const [draft, setDraft] = useState<RecordDraft | null>(() =>
    original ? draftFields(definition, original.fields) : null,
  )
  const [baseline, setBaseline] = useState(
    original?.target.kind === 'revise'
      ? original.target.expectedVersionId
      : record?.recordVersionId,
  )
  const [editingType, setEditingType] = useState(
    original?.definitionVersionId ?? definitionVersionId,
  )
  const [error, setError] = useState('')
  const [latest, setLatest] = useState<BusinessFact>()
  const [busy, setBusy] = useState(false)
  const sending = useRef(false)
  const form = useRef<HTMLFormElement>(null)
  const root = '/api/teams/' + team
  const title = t(record ? 'business.records.edit' : 'business.records.new')

  function start() {
    setDraft(draftFields(definition, record?.fields ?? {}))
    setBaseline(record?.recordVersionId)
    setEditingType(definitionVersionId)
    setLatest(undefined)
    setError('')
    requestAnimationFrame(() =>
      form.current?.querySelector<HTMLElement>('input,textarea,select')?.focus(),
    )
  }
  async function save() {
    if (sending.current || !draft || pending === 'damaged' || wrongTarget) return
    let command = original
    if (!command) {
      let target: LocalRecordWrite['target'] = { kind: 'create' }
      if (record) {
        if (!baseline) {
          setError(t('business.records.reopenSchema'))
          return
        }
        target = { kind: 'revise', recordId: record.recordId, expectedVersionId: baseline }
      }
      const checked = localRecordWrite.safeParse({
        requestId: crypto.randomUUID(),
        definitionVersionId: editingType,
        target,
        fields: enteredFields(definition, draft, record?.fields),
      })
      if (
        !checked.success ||
        definition.definition.fields.some(
          (field) => field.required && !Object.hasOwn(checked.data.fields, field.key),
        )
      ) {
        setError(t('business.records.invalid'))
        return
      }
      command = checked.data
      if (!remember(command)) return
    }
    sending.current = true
    setBusy(true)
    setError('')
    try {
      const receipt = await teamRequest<LocalRecordReceipt>(
        root + '/record-types/' + typeId + '/local-records',
        'POST',
        command,
      )
      if (!remember(null)) return
      setDraft(null)
      saved(receipt)
    } catch (e) {
      if (
        e instanceof TeamRequestError &&
        e.status >= 400 &&
        e.status < 500 &&
        ![408, 429].includes(e.status)
      ) {
        remember(null)
        setError(e.message)
      } else setError(t('business.records.unknown'))
    } finally {
      sending.current = false
      setBusy(false)
    }
  }
  async function compare() {
    if (!record) return
    try {
      const data = await teamRequest<{ current: BusinessFact }>(
        root + '/records/' + record.recordId,
      )
      setLatest(data.current)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  if (pending === 'damaged' || wrongTarget)
    return (
      <div role="alert">
        <p>{t('recovery.nextStep')}</p>
        <button type="button" onClick={() => remember(null)}>
          {t('recovery.discard')}
        </button>
      </div>
    )
  if (!draft)
    return canStart ? (
      <button type="button" onClick={start}>
        {record ? <Pencil size={14} /> : <Plus size={14} />} {title}
      </button>
    ) : null
  const conflict = error === 'record_version_changed'
  const schemaChanged = editingType !== definitionVersionId || error === 'record_definition_changed'
  return (
    <form
      ref={form}
      className={css.editor}
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault()
        void save()
      }}
    >
      <h3>{title}</h3>
      <fieldset disabled={busy || !!original || conflict || schemaChanged}>
        <LocalRecordFields
          team={detail}
          definition={definition}
          draft={draft}
          change={(k, v) => setDraft({ ...draft, [k]: v })}
        />
      </fieldset>
      {storageError && <p role="alert">{t(storageError)}</p>}
      {(error || schemaChanged) && (
        <p role="alert">
          {conflict
            ? t('business.records.conflict')
            : schemaChanged
              ? t('business.records.schemaChanged')
              : error}
        </p>
      )}
      {original && !error && <p role="status">{t('business.records.unknown')}</p>}
      {latest && (
        <section className={css.comparison}>
          <h4>{t('business.records.latest', { version: latest.version })}</h4>
          <dl className={css.facts}>
            {definition.definition.fields.map((f) => (
              <div key={f.key}>
                <dt>{f.title}</dt>
                <dd>
                  {Array.isArray(latest.fields[f.key])
                    ? (latest.fields[f.key] as string[]).join(', ')
                    : String(latest.fields[f.key] ?? '—')}
                </dd>
              </div>
            ))}
          </dl>
          <button
            type="button"
            onClick={() => {
              setBaseline(latest.recordVersionId)
              setLatest(undefined)
              setError('')
            }}
          >
            {t('business.records.continue')}
          </button>
        </section>
      )}
      <footer className={css.actions}>
        {!original && (
          <button type="button" disabled={busy} onClick={() => setDraft(null)}>
            {t('business.records.cancel')}
          </button>
        )}
        {conflict ? (
          <button type="button" onClick={() => void compare()}>
            {t('business.records.compare')}
          </button>
        ) : (
          <button
            type="submit"
            className={css.primary}
            disabled={busy || (schemaChanged && !original)}
          >
            {t(
              busy
                ? 'business.records.saving'
                : original
                  ? 'business.records.retrySave'
                  : 'business.records.save',
            )}
          </button>
        )}
      </footer>
    </form>
  )
}
