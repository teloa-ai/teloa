import { useId, useState } from 'react'
import { unlimitedResources, type AssignmentBudget } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { ResourceBudgetFields } from './ResourceBudgetFields.tsx'
import css from './WorkBudgetFields.module.css'

/** Keep the finite input when switching to unlimited, as in the original work form. */
export function WorkBudgetFields({
  value,
  onChange,
  legend,
  automatic = true,
}: {
  value: AssignmentBudget
  onChange: (value: AssignmentBudget) => void
  legend: string
  automatic?: boolean
}) {
  const { t } = useI18n(),
    id = useId()
  const [finite, setFinite] = useState(value.rounds ?? 4)
  const change = (rounds: number | null) => {
    if (rounds !== null && Number.isFinite(rounds)) setFinite(rounds)
    onChange({ ...value, rounds, autoCeiling: rounds === null ? null : value.autoCeiling })
  }
  return (
    <fieldset className={css.fields}>
      <legend>{legend}</legend>
      <div className={css.field}>
        <div className={css.heading}>
          <span>{t('planWork.rounds')}</span>
          <select
            aria-label={t('planWork.budget.limitMode', { resource: t('planWork.rounds') })}
            value={value.rounds === null ? 'unlimited' : 'finite'}
            onChange={(e) => change(e.target.value === 'unlimited' ? null : finite)}
          >
            <option value="finite">{t('planWork.budget.finite')}</option>
            <option value="unlimited">{t('planWork.budget.unlimited')}</option>
          </select>
        </div>
        {value.rounds === null ? (
          <p className={css.unlimited}>{t('planWork.budget.unlimitedResource')}</p>
        ) : (
          <div className={css.value}>
            <label htmlFor={id}>{t('planWork.rounds')}</label>
            <input
              id={id}
              type="number"
              min={0}
              max={100000000}
              step={1}
              required
              value={Number.isFinite(value.rounds) ? value.rounds : ''}
              onChange={(e) => change(e.currentTarget.valueAsNumber)}
            />
          </div>
        )}
      </div>
      {automatic && value.rounds !== null && (
        <div className={css.field}>
          <label htmlFor={id + '-ceiling'}>{t('quota.autoRounds')}</label>
          <input
            id={id + '-ceiling'}
            type="number"
            min={Number.isFinite(value.rounds) ? value.rounds : 0}
            max={100000000}
            step={1}
            value={value.autoCeiling ?? ''}
            onChange={(e) =>
              onChange({
                ...value,
                autoCeiling: e.currentTarget.value === '' ? null : e.currentTarget.valueAsNumber,
              })
            }
          />
        </div>
      )}
      <ResourceBudgetFields
        value={value.resources ?? unlimitedResources}
        automatic={automatic}
        onChange={(resources) => onChange({ ...value, resources })}
      />
    </fieldset>
  )
}
