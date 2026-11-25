import { useId, useState } from 'react'
import {
  dashboardDisplayOptions,
  versionKey,
  type PresentationSettings,
  type TeamResource,
  type RecordPredicate,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { CardPlacement } from './CardPlacement.tsx'
import { dashboardDisplayLabel } from '../business/dashboard-format.ts'
import { RecordChoiceInput } from '../business/RecordChoiceInput.tsx'
import fieldCss from '../resource-drafts/BusinessSetupManualEditor.module.css'

type Field = Extract<TeamResource, { kind: 'record-type' }>['definition']['fields'][number]
const replace = <T,>(items: T[], index: number, value: T) =>
  items.map((item, i) => (i === index ? value : item))
function move<T>(items: T[], i: number, by: number) {
  const result = items.slice()
  const [moved] = result.splice(i, 1)
  result.splice(i + by, 0, moved!)
  return result
}
function Order({
  index,
  count,
  reorder,
}: {
  index: number
  count: number
  reorder: (by: number) => void
}) {
  const { t } = useI18n()
  return (
    <>
      <button type="button" disabled={index === 0} onClick={() => reorder(-1)}>
        {t('presentation.up')}
      </button>
      <button type="button" disabled={index === count - 1} onClick={() => reorder(1)}>
        {t('presentation.down')}
      </button>
    </>
  )
}
function ValueField({
  filter,
  field,
  change,
}: {
  filter: RecordPredicate
  field: Field | undefined
  change: (v: RecordPredicate['value']) => void
}) {
  const { t } = useI18n(),
    [typing, setTyping] = useState<string>(),
    id = useId()
  const variant = field?.type
  const bool = filter.operator === 'exists' || (variant === 'boolean' && filter.operator !== 'in')
  const structured = filter.operator === 'in' || variant === 'list'
  const format = typeof filter.value === 'string' ? filter.value : JSON.stringify(filter.value)
  if (bool)
    return (
      <label>
        {t('presentation.value')}
        <select value={String(filter.value)} onChange={(e) => change(e.target.value === 'true')}>
          <option>true</option>
          <option>false</option>
        </select>
      </label>
    )
  if (field && 'values' in field) {
    const multiple = variant === 'multi-enum' || filter.operator === 'in'
    return (
      <div>
        {multiple ? (
          <span>{t('presentation.value')}</span>
        ) : (
          <label htmlFor={id}>{t('presentation.value')}</label>
        )}
        <RecordChoiceInput
          id={id}
          label={t('presentation.value')}
          options={field.values}
          multiple={multiple}
          value={filter.value}
          change={change}
        />
      </div>
    )
  }
  return (
    <label>
      {t(structured ? 'presentation.listValue' : 'presentation.value')}
      <input
        value={typing ?? format}
        onFocus={() => setTyping(format)}
        onBlur={() => setTyping(undefined)}
        onChange={(e) => {
          const raw = e.target.value
          setTyping(raw)
          if (structured || variant === 'number') {
            try {
              change(JSON.parse(raw) as RecordPredicate['value'])
              return
            } catch {
              /* Keep incomplete input visible for correction. */
            }
          }
          change(raw)
        }}
      />
    </label>
  )
}
function initial(
  field: Field | undefined,
  operator: RecordPredicate['operator'],
): RecordPredicate['value'] {
  if (operator === 'exists') return true
  if (operator === 'in' || field?.type === 'list' || field?.type === 'multi-enum') return []
  if (field?.type === 'enum') return field.values[0]!
  if (field?.type === 'boolean') return true
  if (field?.type === 'number') return 0
  return ''
}
export function PresentationFields({
  resource,
  byVersion,
  value,
  change,
}: {
  resource: TeamResource
  byVersion: Map<string, TeamResource>
  value: PresentationSettings
  change: (v: PresentationSettings) => void
}) {
  const { t } = useI18n()
  if (value.kind === 'record-type')
    return (
      <fieldset>
        <legend>{t('business.manual.fields')}</legend>
        {value.fields.map((f, i) => (
          <fieldset key={f.key}>
            <legend>{f.key}</legend>
            <label>
              {t('business.manual.fieldName')}
              <input
                value={f.title}
                onChange={(e) =>
                  change({
                    ...value,
                    fields: replace(value.fields, i, { ...f, title: e.target.value }),
                  })
                }
              />
            </label>
            <div className={fieldCss.actions}>
              <Order
                index={i}
                count={value.fields.length}
                reorder={(by) => change({ ...value, fields: move(value.fields, i, by) })}
              />
            </div>
          </fieldset>
        ))}
      </fieldset>
    )
  if (value.kind === 'dashboard') {
    const views = resource.dependencies.filter(
      (d) => d.resource.kind === 'business-view' && byVersion.has(versionKey(d.resource)),
    )
    return (
      <fieldset>
        <legend>{t('presentation.card')}</legend>
        {value.cards.map((card, i) => {
          const forView = (alias: string) => {
            const target = views.find((d) => d.name === alias)
            return dashboardDisplayOptions(target && byVersion.get(versionKey(target.resource)))
          }
          const update = (patch: Partial<typeof card>) =>
            change({ ...value, cards: replace(value.cards, i, { ...card, ...patch }) })
          return (
            <fieldset key={i}>
              <legend>
                {t('presentation.card')} {i + 1}
              </legend>
              <label>
                {t('business.manual.pageTitle')}
                <input value={card.title} onChange={(e) => update({ title: e.target.value })} />
              </label>
              <label>
                {t('presentation.cardView')}
                <select
                  value={card.view}
                  onChange={(e) => {
                    const view = e.target.value
                    update({
                      view,
                      display: forView(view).includes(card.display) ? card.display : 'table',
                    })
                  }}
                >
                  {views.map((d) => (
                    <option key={d.name} value={d.name}>
                      {byVersion.get(versionKey(d.resource))!.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('presentation.cardMode')}
                <select
                  value={card.display}
                  onChange={(e) => update({ display: e.target.value as typeof card.display })}
                >
                  {forView(card.view).map((k) => (
                    <option key={k} value={k}>
                      {t(dashboardDisplayLabel(k))}
                    </option>
                  ))}
                </select>
              </label>
              <CardPlacement
                layout={card.layout}
                index={i}
                change={(layout) => update({ layout })}
              />
              <div className={fieldCss.actions}>
                <Order
                  index={i}
                  count={value.cards.length}
                  reorder={(by) => change({ ...value, cards: move(value.cards, i, by) })}
                />
                <button
                  type="button"
                  disabled={value.cards.length === 1}
                  onClick={() => change({ ...value, cards: value.cards.filter((_, j) => i !== j) })}
                >
                  {t('presentation.remove')}
                </button>
              </div>
            </fieldset>
          )
        })}
        <button
          type="button"
          disabled={!views.length || value.cards.length >= 64}
          onClick={() => {
            const first = views[0]!
            change({
              ...value,
              cards: [
                ...value.cards,
                {
                  title: byVersion.get(versionKey(first.resource))!.title,
                  view: first.name,
                  display: 'count',
                },
              ],
            })
          }}
        >
          {t('presentation.addCard')}
        </button>
      </fieldset>
    )
  }
  if (resource.kind !== 'business-view') return null
  const edge = resource.dependencies.find((d) => d.name === resource.definition.recordType)
  const type = edge && byVersion.get(versionKey(edge.resource))
  if (type?.kind !== 'record-type') return <p role="alert">{t('presentation.invalid')}</p>
  const fields = type.definition.fields,
    byKey = new Map(fields.map((f) => [f.key, f]))
  const order = [
    ...value.columns,
    ...fields.map((f) => f.key).filter((k) => !value.columns.includes(k)),
  ]
  return (
    <>
      <fieldset>
        <legend>{t('presentation.columns')}</legend>
        {order.map((key, i) => {
          const included = value.columns.includes(key)
          return (
            <div key={key} className={fieldCss.actions}>
              <label className={fieldCss.check}>
                <input
                  type="checkbox"
                  checked={included}
                  onChange={(e) =>
                    change({
                      ...value,
                      columns: e.target.checked
                        ? [...value.columns, key]
                        : value.columns.filter((k) => k !== key),
                    })
                  }
                />
                {byKey.get(key)?.title ?? key}
              </label>
              {included && (
                <Order
                  index={i}
                  count={value.columns.length}
                  reorder={(by) => change({ ...value, columns: move(value.columns, i, by) })}
                />
              )}
            </div>
          )
        })}
      </fieldset>
      <label>
        {t('presentation.unit')}
        <select
          value={value.distinctBy}
          onChange={(e) =>
            change({ ...value, distinctBy: e.target.value as typeof value.distinctBy })
          }
        >
          {(['record', 'version'] as const).map((k) => (
            <option key={k} value={k}>
              {t('presentation.' + k)}
            </option>
          ))}
        </select>
      </label>
      <fieldset>
        <legend>{t('presentation.filters')}</legend>
        {value.filters.map((f, i) => {
          const update = (next: RecordPredicate) =>
            change({ ...value, filters: replace(value.filters, i, next) })
          const field = byKey.get(f.field)
          return (
            <fieldset key={i}>
              <legend>
                {t('presentation.filters')} {i + 1}
              </legend>
              <label>
                {t('presentation.column')}
                <select
                  value={f.field}
                  onChange={(e) => {
                    const field = byKey.get(e.target.value)
                    const operator =
                      field?.type === 'multi-enum' && f.operator === 'in' ? 'eq' : f.operator
                    update({ field: e.target.value, operator, value: initial(field, operator) })
                  }}
                >
                  {fields.map((o) => (
                    <option key={o.key} value={o.key}>
                      {o.title}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('presentation.match')}
                <select
                  value={f.operator}
                  onChange={(e) => {
                    const operator = e.target.value as typeof f.operator
                    update({ ...f, operator, value: initial(field, operator) })
                  }}
                >
                  {(['eq', 'ne', 'in', 'exists'] as const).map((op) => (
                    <option
                      key={op}
                      value={op}
                      disabled={op === 'in' && field?.type === 'multi-enum'}
                    >
                      {t('presentation.' + op)}
                    </option>
                  ))}
                </select>
              </label>
              <ValueField
                filter={f}
                key={f.field + f.operator}
                field={field}
                change={(v) => update({ ...f, value: v })}
              />
              <button
                type="button"
                onClick={() =>
                  change({ ...value, filters: value.filters.filter((_, j) => j !== i) })
                }
              >
                {t('presentation.remove')}
              </button>
            </fieldset>
          )
        })}
        <button
          type="button"
          disabled={value.filters.length >= 64 || !fields.length}
          onClick={() =>
            change({
              ...value,
              filters: [
                ...value.filters,
                { field: fields[0]!.key, operator: 'eq', value: initial(fields[0], 'eq') },
              ],
            })
          }
        >
          {t('presentation.addFilter')}
        </button>
      </fieldset>
    </>
  )
}
