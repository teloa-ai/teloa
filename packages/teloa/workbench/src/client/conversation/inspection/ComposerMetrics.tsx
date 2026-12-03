import { CircleGauge, Database, Gauge, Layers } from 'lucide-react'
import type { ContextMetrics } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { compactTokens } from './token-format.ts'
import { Metric, Reading } from './MetricPopover.tsx'
import css from './ComposerInspection.module.css'
import dialog from './stat-dialog.module.css'
import meter from './ContextMeter.module.css'

export function ComposerMetrics({
  data,
  status,
  openPlugin,
}: {
  data: ContextMetrics | null | undefined
  status: string
  openPlugin: () => void
}) {
  const { t, number, percent } = useI18n()
  const timing = data?.timing,
    usage = data?.usage,
    breakdown = data?.breakdown
  const exact = (n: number) => number(n) + ' tok'
  const duration = (ms: number) =>
    ms < 1000
      ? number(ms, { maximumFractionDigits: 0 }) + ' ms'
      : number(ms / 1000, { maximumFractionDigits: 2 }) + ' s'
  const counts =
    data && data.turns !== null && data.steps !== null
      ? t('composer.counts', { turns: number(data.turns), steps: number(data.steps) })
      : undefined
  const speed =
    data?.speed != null ? number(data.speed, { maximumFractionDigits: 0 }) + ' tok/s' : undefined
  const total = data?.tokens != null ? compactTokens(data.tokens, number) + ' tok' : undefined
  const hit =
    data?.cacheHit != null
      ? percent(data.cacheHit, {
          maximumFractionDigits:
            data.cacheHit < 1
              ? Math.max(1, Math.min(10, Math.ceil(-Math.log10(1 - data.cacheHit))))
              : 0,
        })
      : undefined
  const ratio = data?.capacity && data.used !== null ? Math.min(1, data.used / data.capacity) : null
  const occupancy = ratio === null ? undefined : percent(ratio, { maximumFractionDigits: 0 })
  const parts = breakdown
    ? [
        { label: t('insights.system'), count: breakdown.systemTokens, color: meter.colorSystem },
        { label: t('insights.definitions'), count: breakdown.toolsTokens, color: meter.colorTools },
        {
          label: t('insights.messages'),
          count: breakdown.messageTokens,
          color: meter.colorMessages,
        },
      ]
    : []
  const sum = parts.reduce((n, part) => n + part.count, 0)
  const empty = (
    <p className={css.missing} role="status">
      {status}
    </p>
  )
  return (
    <div className={css.stats}>
      <Metric
        label={t('insights.session')}
        titleValue={counts ?? ''}
        icon={<Gauge />}
        reading={[counts, speed].filter(Boolean).join(' · ') || t('insights.session')}
      >
        {timing || speed ? (
          <dl className={dialog.details}>
            {timing && <Reading label={t('insights.model')} value={duration(timing.modelMs)} />}
            {!!timing?.toolMs && (
              <Reading label={t('insights.tools')} value={duration(timing.toolMs)} />
            )}
            {timing?.firstTokenMs != null && (
              <Reading label={t('insights.ttft')} value={duration(timing.firstTokenMs)} />
            )}
            {speed && <Reading label={t('insights.speed')} value={speed} />}
          </dl>
        ) : (
          empty
        )}
      </Metric>
      <Metric
        label={t('insights.tokens')}
        titleValue={data?.tokens != null ? exact(data.tokens) : ''}
        icon={<Database />}
        reading={
          [total, hit && t('composer.cacheHit', { rate: hit })].filter(Boolean).join(' · ') ||
          t('insights.tokens')
        }
      >
        {usage || hit ? (
          <dl className={dialog.details}>
            {hit && <Reading label={t('insights.cache')} value={hit} />}
            {usage && (
              <>
                <Reading label={t('insights.input')} value={exact(usage.uncachedInputTokens)} />
                <Reading label={t('insights.read')} value={exact(usage.cacheReadTokens)} />
                {usage.cacheWriteTokens > 0 && (
                  <Reading label={t('insights.write')} value={exact(usage.cacheWriteTokens)} />
                )}
                <Reading label={t('insights.output')} value={exact(usage.outputTokens)} />
              </>
            )}
          </dl>
        ) : (
          empty
        )}
      </Metric>
      <Metric
        label={t('composer.context')}
        titleValue={
          data?.used != null && data.capacity
            ? '~' + compactTokens(data.used, number) + ' / ' + compactTokens(data.capacity, number)
            : ''
        }
        icon={<CircleGauge />}
        reading={occupancy ?? t('composer.context')}
      >
        {occupancy && (
          <>
            <div className={css.contextUsed}>
              {t('insights.used')} {occupancy}
            </div>
            <div className={meter.bar}>
              {ratio === 0 ? null : sum > 0 ? (
                parts
                  .filter((p) => p.count > 0)
                  .map((p) => (
                    <span
                      className={p.color + ' ' + meter.segment}
                      key={p.label}
                      style={{ width: (100 * ratio! * p.count) / sum + '%' }}
                    />
                  ))
              ) : (
                <span className={meter.segment} style={{ width: 100 * ratio! + '%' }} />
              )}
            </div>
          </>
        )}
        {breakdown ? (
          <dl className={meter.rows}>
            {parts.map((p) => (
              <div key={p.label} className={meter.row}>
                <dt>
                  <span aria-hidden className={meter.swatch + ' ' + p.color} />
                  {p.label}
                </dt>
                <dd>~{compactTokens(p.count, number)}</dd>
              </div>
            ))}
          </dl>
        ) : (
          !occupancy && empty
        )}
      </Metric>
      <button
        className={css.metric}
        type="button"
        onClick={openPlugin}
        title={t('insights.openContext')}
        aria-haspopup="dialog"
        aria-label={t('insights.openContext')}
      >
        <Layers aria-hidden="true" />
      </button>
    </div>
  )
}
