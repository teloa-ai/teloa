import { useId, useState } from 'react'
import { unlimitedResources, type ResourcePolicy } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import css from './WorkBudgetFields.module.css'

const resources = [
  ['maxTokens', 'planWork.tokens', 1, 4096],
  ['maxConcurrent', 'planWork.concurrent', 1, 1],
  ['maxElapsedMs', 'planWork.elapsed', 60000, 1],
  ['money', 'quota.money', 1000000, 1],
] as const
type Field = (typeof resources)[number][0]
export function ResourceBudgetFields({
  value,
  automatic,
  onChange,
}: {
  value: ResourcePolicy
  automatic: boolean
  onChange: (next: ResourcePolicy) => void
}) {
  const { t } = useI18n(),
    id = useId()
  const [drafts, setDrafts] = useState<Partial<Record<Field, number>>>({}),
    [unit, setUnit] = useState(value.money?.currency ?? 'USD')
  function change(
    key: Field,
    raw: number | null,
    ceiling = false,
    currency = value.money?.currency ?? unit,
  ) {
    const next = ceiling ? { ...(value.automatic ?? unlimitedResources) } : { ...value }
    if (key === 'money') next.money = raw === null ? null : { currency, micros: raw }
    else next[key] = raw
    if (ceiling) onChange({ ...value, automatic: next })
    else {
      if (
        value.automatic &&
        (raw === null ||
          (key === 'money' && value.automatic.money && value.automatic.money.currency !== currency))
      )
        onChange({ ...next, automatic: { ...value.automatic, [key]: null } })
      else onChange(next)
    }
  }
  return (
    <>
      {resources.map(([key, label, scale, initial]) => {
        const title = t(label),
          input = id + key,
          current = key === 'money' ? (value.money?.micros ?? null) : value[key]
        const ceiling = key === 'money' ? value.automatic?.money?.micros : value.automatic?.[key]
        const restored = drafts[key] ?? initial * scale
        return (
          <div className={css.field} key={key}>
            <div className={css.heading}>
              <span>{title}</span>
              <select
                aria-label={t('planWork.budget.limitMode', { resource: title })}
                value={current === null ? 'unlimited' : 'finite'}
                onChange={(e) => {
                  if (current !== null && Number.isFinite(current))
                    setDrafts({ ...drafts, [key]: current })
                  change(key, e.target.value === 'unlimited' ? null : restored)
                }}
              >
                <option value="finite">{t('planWork.budget.finite')}</option>
                <option value="unlimited">{t('planWork.budget.unlimited')}</option>
              </select>
            </div>
            {current === null ? (
              <p className={css.unlimited}>{t('planWork.budget.unlimitedResource')}</p>
            ) : (
              <div className={css.value}>
                {key === 'money' && (
                  <label>
                    {t('quota.currency')}
                    <input
                      required
                      pattern="[A-Z]{3}"
                      maxLength={3}
                      value={value.money!.currency}
                      onChange={(e) => {
                        const v = e.target.value.toUpperCase()
                        setUnit(v)
                        change(key, current, false, v)
                      }}
                    />
                  </label>
                )}
                <label htmlFor={input}>{title}</label>
                <input
                  id={input}
                  type="number"
                  required
                  min={0}
                  step={scale === 1 ? 1 : 'any'}
                  max={key === 'maxConcurrent' ? 32 : 1e12 / scale}
                  value={Number.isFinite(current) ? current / scale : ''}
                  onChange={(e) => change(key, Math.round(e.currentTarget.valueAsNumber * scale))}
                />
                {automatic && (
                  <label>
                    {t('quota.autoResource', { resource: title })}
                    <input
                      type="number"
                      min={current / scale}
                      max={key === 'maxConcurrent' ? 32 : 1e12 / scale}
                      step={scale === 1 ? 1 : 'any'}
                      value={ceiling === null || ceiling === undefined ? '' : ceiling / scale}
                      onChange={(e) =>
                        change(
                          key,
                          e.currentTarget.value === ''
                            ? null
                            : Math.round(e.currentTarget.valueAsNumber * scale),
                          true,
                        )
                      }
                    />
                  </label>
                )}
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}
