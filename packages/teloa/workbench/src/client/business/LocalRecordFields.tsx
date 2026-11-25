import { useId } from 'react'
import type { BusinessFields, TeamDetail, TeamResource } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RecordChoiceInput } from './RecordChoiceInput.tsx'
import { RecordReferenceInput, targetRecordType } from './RecordReferenceField.tsx'
import css from './BusinessRecordPage.module.css'

export type RecordType = Extract<TeamResource, { kind: 'record-type' }>
export type RecordDraft = Record<string, string | string[]>

function localDateTime(value: string) {
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return ''
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 23)
}
export function draftFields(definition: RecordType, fields: BusinessFields): RecordDraft {
  return Object.fromEntries(
    definition.definition.fields.map((field) => {
      const value = Object.hasOwn(fields, field.key) ? fields[field.key] : undefined
      if (Array.isArray(value)) return [field.key, value]
      const text = value == null ? '' : String(value)
      return [field.key, field.type === 'datetime' ? localDateTime(text) : text]
    }),
  )
}
export function enteredFields(
  definition: RecordType,
  draft: RecordDraft,
  initial: BusinessFields = {},
): BusinessFields {
  const result: BusinessFields = {}
  for (const field of definition.definition.fields) {
    const raw = draft[field.key]
    if (Array.isArray(raw)) {
      if (raw.length) result[field.key] = raw
      continue
    }
    if (raw == null || raw === '') continue
    switch (field.type) {
      case 'number':
        result[field.key] = Number(raw)
        break
      case 'boolean':
        result[field.key] = raw === 'true'
        break
      case 'datetime': {
        const previous = initial[field.key]
        const date = new Date(raw)
        result[field.key] =
          typeof previous === 'string' && localDateTime(previous) === raw
            ? previous
            : Number.isFinite(date.getTime())
              ? date.toISOString()
              : raw
        break
      }
      default:
        result[field.key] = raw
    }
  }
  return result
}

/** Keep the original record editor's labels, order, keyboard controls and field grid. */
export function LocalRecordFields({
  team,
  definition,
  draft,
  change,
}: {
  team: TeamDetail
  definition: RecordType
  draft: RecordDraft
  change: (key: string, value: string | string[]) => void
}) {
  const { t } = useI18n()
  const form = useId()
  return (
    <div className={css.formGrid}>
      {definition.definition.fields.map((field) => {
        const id = form + '-' + field.key
        const value = draft[field.key]
        const text = typeof value === 'string' ? value : ''
        const rows = Array.isArray(value) ? value : []
        const props = { id, required: field.required, name: field.key }
        return (
          <div key={field.key} className={css.field}>
            <label htmlFor={field.type === 'multi-enum' ? undefined : id}>
              {field.title}
              {field.required && <span aria-hidden="true"> *</span>}
            </label>
            {'referenceType' in field ? (
              <RecordReferenceInput
                {...props}
                team={team.id}
                target={targetRecordType(team, definition, field.referenceType)}
                value={value}
                multiple={field.type === 'multi-reference'}
                change={(selection) => change(field.key, selection)}
              />
            ) : 'values' in field ? (
              <RecordChoiceInput
                {...props}
                label={field.title}
                options={field.values}
                value={value}
                multiple={field.type === 'multi-enum'}
                change={(selection) => change(field.key, selection)}
              />
            ) : field.type === 'boolean' ? (
              <select {...props} value={text} onChange={(e) => change(field.key, e.target.value)}>
                <option value="">{t('business.records.choose')}</option>
                <option value="true">{t('business.records.yes')}</option>
                <option value="false">{t('business.records.no')}</option>
              </select>
            ) : field.type === 'list' ? (
              <div role="group" aria-label={field.title}>
                {rows.map((item, index) => (
                  <div key={index} className={css.actions}>
                    <textarea
                      id={index === 0 ? id : id + '-' + index}
                      aria-label={field.title + ' ' + (index + 1)}
                      rows={1}
                      maxLength={1024}
                      value={item}
                      onChange={(e) =>
                        change(
                          field.key,
                          rows.map((v, i) => (i === index ? e.target.value : v)),
                        )
                      }
                    />
                    <button
                      type="button"
                      onClick={() =>
                        change(
                          field.key,
                          rows.filter((_, i) => i !== index),
                        )
                      }
                    >
                      {t('homeResource.remove')}
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  id={rows.length ? undefined : id}
                  disabled={rows.length >= 256}
                  onClick={() => change(field.key, [...rows, ''])}
                >
                  {t('homeResource.add')}
                </button>
              </div>
            ) : field.type === 'datetime' ? (
              <input
                {...props}
                type="datetime-local"
                step="0.001"
                value={text}
                onChange={(e) => change(field.key, e.target.value)}
              />
            ) : field.type === 'number' ? (
              <input
                {...props}
                type="number"
                step="any"
                value={text}
                onChange={(e) => change(field.key, e.target.value)}
              />
            ) : /[\r\n]/.test(text) ? (
              <textarea
                {...props}
                rows={2}
                maxLength={32768}
                value={text}
                onChange={(e) => change(field.key, e.target.value)}
              />
            ) : (
              <input
                {...props}
                type="text"
                maxLength={32768}
                value={text}
                onChange={(e) => change(field.key, e.target.value)}
              />
            )}
          </div>
        )
      })}
    </div>
  )
}
