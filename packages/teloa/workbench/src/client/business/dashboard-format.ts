import type { BusinessTimeBucket, DashboardDisplay } from '@teloa/protocol'
import type { I18nValue } from '../i18n/provider.tsx'

export function dashboardDisplayLabel(display: DashboardDisplay) {
  return display === 'bar' || display === 'pie' || display === 'line'
    ? 'market.industry.business.chart.' + display
    : 'presentation.' + display
}

export function groupLabel(
  value: string | boolean | number,
  bucket: BusinessTimeBucket | undefined,
  format: I18nValue,
) {
  if (bucket)
    return format.dateTime(String(value), {
      timeZone: 'UTC',
      year: 'numeric',
      month: bucket === 'hour' ? 'short' : 'long',
      ...(bucket !== 'month' ? { day: 'numeric' as const } : {}),
      ...(bucket === 'hour' ? { hour: '2-digit' as const, hourCycle: 'h23' as const } : {}),
    })
  if (typeof value === 'boolean') return format.t('business.dashboards.boolean.' + value)
  if (typeof value === 'number') return format.number(value, { maximumSignificantDigits: 21 })
  return value || '""'
}
