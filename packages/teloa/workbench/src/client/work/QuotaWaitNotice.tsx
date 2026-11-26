import type { WorkQuotaWait } from '@teloa/protocol'
import { StateDot } from '../conversation/primitives/StateDot.tsx'
import { useI18n } from '../i18n/provider.tsx'
import css from './QuotaWaitNotice.module.css'

export const quotaScopeLabel = {
  work: 'planWork.budget.account',
  plan: 'quota.plan',
  workspace: 'planWork.budget.owner',
} as const

const measureLabel = {
  rounds: 'planWork.rounds',
  tokens: 'planWork.tokens',
  duration: 'planWork.elapsed',
  concurrency: 'planWork.concurrent',
  cost: 'quota.money',
  price_unknown: 'quota.money',
  usage_unknown: 'planWork.tokens',
} as const

export function QuotaWaitNotice({ turnId, scope, measure }: WorkQuotaWait) {
  const { t } = useI18n()
  const message =
    measure === 'price_unknown'
      ? 'quota.priceMissing'
      : measure === 'usage_unknown'
        ? 'quota.measureMissing'
        : 'quota.limited'
  return (
    <div role="status" data-quota-turn={turnId} className={css.row}>
      <StateDot state="warning" className={css.dot} />
      <div className={css.copy}>
        <strong className={css.title}>{t(quotaScopeLabel[scope])}</strong>
        <span className={css.message}>{t(message, { resource: t(measureLabel[measure]) })}</span>
      </div>
    </div>
  )
}
