import { useI18n } from '../i18n/provider.tsx'
import css from './BusinessRecordPage.module.css'

/** The original record form used a select for one choice and a labelled group for several. */
export function RecordChoiceInput({
  id,
  name,
  label,
  options,
  value,
  multiple,
  required,
  change,
}: {
  id: string
  name?: string
  label: string
  options: string[]
  value: unknown
  multiple: boolean
  required?: boolean
  change: (value: string | string[]) => void
}) {
  const { t } = useI18n()
  if (!multiple)
    return (
      <select
        id={id}
        name={name}
        required={required}
        value={typeof value === 'string' ? value : ''}
        onChange={(e) => change(e.target.value)}
      >
        <option value="">{t('business.records.choose')}</option>
        {options.map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </select>
    )
  const selected = new Set(Array.isArray(value) ? value : [])
  return (
    <div id={id} role="group" aria-label={label} className={css.multiEnum}>
      {options.map((option) => (
        <label key={option}>
          <input
            type="checkbox"
            checked={selected.has(option)}
            onChange={(e) => {
              const checked = e.target.checked
              change(
                options.filter((candidate) =>
                  candidate === option ? checked : selected.has(candidate),
                ),
              )
            }}
          />
          <span>{option}</span>
        </label>
      ))}
    </div>
  )
}
