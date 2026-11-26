import { useState } from 'react'
import { planActivityQuery } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import css from './PlanCatchupPanel.module.css'

export interface PlanActivityPeriod {
  fromAt: string
  throughAt: string
  limit: number
}

export function readPlanActivityPeriod(key: string): PlanActivityPeriod | null {
  const entry = history.state?.teloaPlanActivity
  if (entry?.key !== key) return null
  const parsed = planActivityQuery.safeParse(entry.period)
  if (!parsed.success || !parsed.data.fromAt || !parsed.data.throughAt) return null
  return { fromAt: parsed.data.fromAt, throughAt: parsed.data.throughAt, limit: parsed.data.limit }
}

function localTime(iso?: string) {
  if (!iso) return ''
  const date = new Date(iso)
  return new Date(date.valueOf() - date.getTimezoneOffset() * 60000).toISOString().slice(0, -1)
}

export function PlanActivityRange({
  initial,
  onEdit,
  onApply,
}: {
  initial: PlanActivityPeriod | null
  onEdit: () => void
  onApply: (period: PlanActivityPeriod | null) => void
}) {
  const { t } = useI18n()
  const [from, setFrom] = useState(() => localTime(initial?.fromAt))
  const [through, setThrough] = useState(() => localTime(initial?.throughAt))
  const [limit, setLimit] = useState(String(initial?.limit ?? 20))
  return (
    <details open={!!initial || undefined}>
      <summary>{t('plan.catchup.title')}</summary>
      <p>{t('work.periodTimezone', { zone: Intl.DateTimeFormat().resolvedOptions().timeZone })}</p>
      <form
        onChange={onEdit}
        onSubmit={(event) => {
          event.preventDefault()
          onApply({
            fromAt: new Date(from).toISOString(),
            throughAt: new Date(through).toISOString(),
            limit: Number(limit),
          })
        }}
        onReset={() => {
          setFrom('')
          setThrough('')
          setLimit('20')
          onApply(null)
        }}
      >
        <fieldset className={css.fields}>
          <label>
            {t('plan.catchup.from')}
            <input
              type="datetime-local"
              step="0.001"
              required
              max={through || undefined}
              value={from}
              onChange={(e) => setFrom(e.target.value)}
            />
          </label>
          <label>
            {t('plan.catchup.through')}
            <input
              type="datetime-local"
              step="0.001"
              required
              min={from || undefined}
              value={through}
              onChange={(e) => setThrough(e.target.value)}
            />
          </label>
          <label>
            {t('plan.catchup.limit')}
            <input
              name="limit"
              type="number"
              min={1}
              max={100}
              step={1}
              value={limit}
              onChange={(e) => setLimit(e.target.value)}
              required
            />
          </label>
          <fieldset className={css.fields} disabled>
            <legend>{t('plan.catchup.explanation')}</legend>
            {(['tokens', 'rounds', 'minutes', 'concurrent'] as const).map((key) => (
              <label key={key}>
                {t('plan.catchup.' + key)}
                <input type="number" />
              </label>
            ))}
          </fieldset>
          <button type="submit">{t('plan.catchup.preview')}</button>
          <button type="reset">{t('team.empty.reset')}</button>
        </fieldset>
      </form>
    </details>
  )
}
