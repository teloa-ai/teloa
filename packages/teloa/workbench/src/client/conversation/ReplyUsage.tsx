import { Database } from 'lucide-react'
import type { VisibleMessage } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { Metric, Reading } from './inspection/MetricPopover.tsx'
import { compactTokens } from './inspection/token-format.ts'
import dialog from './inspection/stat-dialog.module.css'

export function ReplyUsage({ usage }: { usage: NonNullable<VisibleMessage['turnUsage']> }) {
  const { t, number, percent } = useI18n()
  const total = usage.input + usage.output
  const exact = (n: number) => number(n) + ' tok'
  return (
    <Metric
      label={t('reply.usage')}
      titleValue={exact(total)}
      reading={t('reply.consumed', { count: compactTokens(total, number) + ' tok' })}
      icon={<Database size={14} />}
    >
      <dl className={dialog.details}>
        <dt>{t('executionTeam.model')}</dt>
        <dd className={dialog.route}>{usage.models.join(', ')}</dd>
        <Reading label={t('reply.totalInput')} value={exact(usage.input)} />
        {(usage.cacheRead !== undefined || usage.cacheWrite !== undefined) && (
          <Reading
            label={t('insights.input')}
            value={exact(usage.input - (usage.cacheRead ?? 0) - (usage.cacheWrite ?? 0))}
          />
        )}
        {usage.cacheRead !== undefined && (
          <>
            <Reading label={t('insights.read')} value={exact(usage.cacheRead)} />
            {usage.input > 0 && (
              <Reading
                label={t('insights.cache')}
                value={percent(usage.cacheRead / usage.input, { maximumFractionDigits: 1 })}
              />
            )}
          </>
        )}
        {usage.cacheWrite !== undefined && (
          <Reading label={t('insights.write')} value={exact(usage.cacheWrite)} />
        )}
        <Reading label={t('insights.output')} value={exact(usage.output)} />
      </dl>
    </Metric>
  )
}
