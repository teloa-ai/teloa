import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import {
  recordReferenceType,
  resourceKey,
  type BusinessRecordReference,
  type BusinessViewPage,
  type BusinessViewRow,
  type TeamDetail,
  type TeamResource,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useSurfacePress } from '../use-surface-press.ts'
import { scopePath, useBusinessRead } from './read.tsx'
import { businessLink, useBusinessFollow } from './route.ts'
import css from './BusinessRecordPage.module.css'

type Type = Extract<TeamResource, { kind: 'record-type' }>
export function targetRecordType(team: TeamDetail, type: Type, name: string) {
  const ref = recordReferenceType(type, name)
  return ref && team.resources.find((item) => resourceKey(item.resource) === resourceKey(ref))
}

function selectedIds(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((id): id is string => typeof id === 'string')
  return typeof value === 'string' && value ? [value] : []
}
function useReferences(
  team: string,
  type: string | undefined,
  ids: string[],
  employee: string | null,
  revision: number,
) {
  const query = new URLSearchParams()
  if (employee) query.set('asEmployee', employee)
  for (const id of ids) query.append('fact', id)
  return useBusinessRead<{ items: BusinessRecordReference[] }>(
    type && ids.length
      ? '/api/teams/' + team + '/record-types/' + type + '/references?' + query
      : null,
    revision,
  )
}

export function RecordReferenceLinks({
  team,
  type,
  value,
  employee,
  revision,
}: {
  team: string
  type: string | undefined
  value: unknown
  employee: string | null
  revision: number
}) {
  const { t } = useI18n()
  const follow = useBusinessFollow()
  const ids = selectedIds(value),
    [retry, refresh] = useState(0)
  const press = useSurfacePress(JSON.stringify([location.hash, team, employee, type, ids]))
  const { data, error } = useReferences(team, type, ids, employee, revision + retry)
  if (!type) return <span>{t('business.records.reference.noPage')}</span>
  if (!ids.length) return null
  const byId = new Map(data?.items.map((r) => [r.id, r]))
  return (
    <span {...press.surface} className={css.referenceValues}>
      {error ? (
        <span role="alert">
          {t('business.records.reference.failed')}{' '}
          <button type="button" onClick={() => refresh((n) => n + 1)}>
            {t('business.records.retry')}
          </button>
        </span>
      ) : !data ? (
        <span role="status">{t('business.records.reference.loading')}</span>
      ) : (
        ids.map((id) => {
          const record = byId.get(id)
          return record ? (
            <a
              key={id}
              className={css.referenceLink}
              onPointerDown={(event) => {
                if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return
                const hash = event.currentTarget.hash
                press.begin(event, () => {
                  follow(hash)
                })
              }}
              href={businessLink(new URLSearchParams(), {
                section: 'data',
                team,
                employee,
                type,
                record: record.recordId,
                version: record.recordVersionId,
                fact: record.id,
              })}
            >
              {record.title} · {t('business.records.version', { version: record.version })}
            </a>
          ) : (
            <span key={id}>{t('business.records.reference.unavailable')}</span>
          )
        })
      )}
    </span>
  )
}

export function LedgerReferenceCell(props: Parameters<typeof RecordReferenceLinks>[0]) {
  const { t, number } = useI18n()
  const [open, setOpen] = useState(false)
  const count = selectedIds(props.value).length
  if (!count) return <>—</>
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        {t('business.records.reference.selected')} · {number(count)}
      </summary>
      {open && <RecordReferenceLinks {...props} />}
    </details>
  )
}

export function RecordReferenceInput({
  team,
  target,
  value,
  multiple,
  required,
  id,
  name,
  change,
}: {
  team: string
  target: ReturnType<typeof targetRecordType>
  value: unknown
  multiple: boolean
  required: boolean
  id: string
  name: string
  change: (v: string | string[]) => void
}) {
  const { t } = useI18n()
  const ids = selectedIds(value),
    [revision, refresh] = useState(0)
  const [requiredError, setRequiredError] = useState(false)
  const [more, setMore] = useState<{ rows: BusinessViewRow[]; through: string; before: string }>()
  const type = target?.id
  const page = useBusinessRead<BusinessViewPage>(
    type
      ? scopePath('/api/teams/' + team + '/record-types/' + type, null, {
          limit: '20',
          through: more?.through ?? null,
          before: more?.before ?? null,
        })
      : null,
    revision,
  )
  const selected = useReferences(team, type, ids, null, revision)
  const pins = new Map(selected.data?.items.map((r) => [r.id, r]))
  const selectedRecords = new Set(selected.data?.items.map((r) => r.recordId))
  const options = [...(more?.rows ?? []), ...(page.data?.rows ?? [])].filter(
    (r) => !selectedRecords.has(r.recordId),
  )
  const titleField =
    target?.resource.kind === 'record-type' &&
    target.resource.definition.fields.find((f) => f.type === 'text')?.key
  function reload() {
    setMore(undefined)
    refresh((n) => n + 1)
  }
  function update(next: string | string[]) {
    const missing = required && multiple && !next.length
    setRequiredError(missing)
    if (!missing) change(next)
  }
  if (!type) return <span role="status">{t('business.records.reference.noPage')}</span>
  return (
    <div className={css.referenceField}>
      <select
        id={id}
        name={name}
        value={multiple ? '' : (ids[0] ?? '')}
        required={required && (!multiple || !ids.length)}
        aria-busy={!page.data && !page.error}
        disabled={multiple && ids.length >= 32}
        onChange={(e) => {
          const id = e.target.value
          if (!multiple) update(id)
          else if (id && !ids.includes(id)) update([...ids, id])
        }}
      >
        <option value="">{t('business.records.choose')}</option>
        {!multiple && ids[0] && (
          <option value={ids[0]}>
            {pins.get(ids[0])?.title ??
              t(
                selected.data || selected.error
                  ? 'business.records.reference.unavailable'
                  : 'business.records.reference.loading',
              )}
          </option>
        )}
        {options
          .filter((r) => !ids.includes(r.factId))
          .map((r) => {
            const title = titleField && r.fields[titleField]
            return (
              <option key={r.factId} value={r.factId}>
                {typeof title === 'string' && title ? title : (r.externalId ?? r.recordId)}
              </option>
            )
          })}
      </select>
      {multiple && (
        <>
          <ul
            className={css.referenceSelections}
            aria-label={t('business.records.reference.selected')}
          >
            {ids.map((id) => {
              const title =
                pins.get(id)?.title ??
                t(
                  selected.data || selected.error
                    ? 'business.records.reference.unavailable'
                    : 'business.records.reference.loading',
                )
              return (
                <li key={id}>
                  <span>{title}</span>
                  <button
                    type="button"
                    aria-label={t('business.records.reference.remove', { title })}
                    onClick={() => update(ids.filter((other) => other !== id))}
                  >
                    {t('business.records.reference.removeAction')}
                  </button>
                </li>
              )
            })}
          </ul>
          <small>{t('business.records.reference.multiHint')}</small>
        </>
      )}
      {(page.error || selected.error) && (
        <small role="alert">{t('business.records.reference.failed')}</small>
      )}
      {requiredError && <small role="alert">{t('business.records.reference.required')}</small>}
      {page.data && !more?.rows.length && !page.data.rows.length && (
        <small>{t('business.records.reference.none')}</small>
      )}
      <div className={css.actions}>
        {!!ids.length && (
          <button type="button" onClick={() => update(multiple ? [] : '')}>
            {t('business.records.reference.clear')}
          </button>
        )}
        <button type="button" aria-label={t('business.records.refresh')} onClick={reload}>
          <RefreshCw size={14} />
        </button>
        {page.data?.nextBefore && (
          <button
            type="button"
            onClick={() => {
              const current = page.data
              if (current?.nextBefore)
                setMore({
                  before: current.nextBefore,
                  through: current.through,
                  rows: [...(more?.rows ?? []), ...current.rows],
                })
            }}
          >
            {t('business.records.more')}
          </button>
        )}
      </div>
    </div>
  )
}
