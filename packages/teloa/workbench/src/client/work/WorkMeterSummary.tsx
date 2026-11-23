import type { WorkMeter } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
export function WorkMeterSummary({ meter }: { meter: WorkMeter }) {
  const { t, locale } = useI18n()
  const amounts = (rows: WorkMeter['estimated']) =>
    rows
      .map(({ currency, micros }) =>
        new Intl.NumberFormat(locale, {
          style: 'currency',
          currency,
          maximumFractionDigits: 6,
        }).format(micros / 1_000_000),
      )
      .join(' · ')
  return (
    <dl>
      <dt>{t('quota.measured')}</dt>
      <dd>
        {meter.inputTokens} + {meter.outputTokens} token
      </dd>
      <dt>{t('quota.unknownUsage')}</dt>
      <dd>{meter.unknownTokens}</dd>
      <dt>{t('quota.elapsedUsed')}</dt>
      <dd>
        {new Intl.NumberFormat(locale, { maximumFractionDigits: 3 }).format(
          meter.elapsedMs24h / 60000,
        )}
      </dd>
      {meter.billed.length > 0 && (
        <>
          <dt>{t('quota.billed')}</dt>
          <dd>{amounts(meter.billed)}</dd>
        </>
      )}
      {meter.estimated.length > 0 && (
        <>
          <dt>{t('quota.estimated')}</dt>
          <dd>{amounts(meter.estimated)}</dd>
        </>
      )}
      <dt>{t('quota.unknownCost')}</dt>
      <dd>{meter.unknownCost}</dd>
    </dl>
  )
}
