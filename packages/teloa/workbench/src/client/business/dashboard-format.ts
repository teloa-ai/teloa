import type { BusinessTimeBucket, DashboardDisplay } from '@teloa/protocol'
import type { I18nValue } from '../i18n/provider.tsx'

export function dashboardDisplayLabel(display: DashboardDisplay) {
  if (display === 'number') return 'market.industry.business.chart.number'
  return display === 'bar' || display === 'pie' || display === 'line'
    ? 'market.industry.business.chart.' + display
    : 'presentation.' + display
}

/** Keep the database decimal intact, including negative fractions and very large totals. */
export function measureText(value: string | null, locale: string) {
  if (value === null) return '—'
  const [integer, fraction] = value.split('.')
  const format = new Intl.NumberFormat(locale)
  const whole = format.format(integer === '-0' ? -0 : BigInt(integer!))
  if (!fraction) return whole
  const separator = format.formatToParts(1.1).find((part) => part.type === 'decimal')!.value
  return whole + separator + fraction.replace(/\d/g, (digit) => format.format(Number(digit)))
}

/** Scale only the plot. Exact readings in the table retain their decimal representation. */
export function plotValues(values: (string | null)[]) {
  const scale = Math.max(0, ...values.map((v) => v?.split('.')[1]?.length ?? 0))
  const units = values.map((value) => {
    if (value === null) return null
    const [whole, fraction = ''] = value.split('.')
    return BigInt(whole + fraction.padEnd(scale, '0'))
  })
  const maximum = units.reduce<bigint>((max, value) => {
    const absolute = value === null ? 0n : value < 0n ? -value : value
    return absolute > max ? absolute : max
  }, 0n)
  return units.map((v) =>
    v === null ? null : maximum === 0n ? 0 : Number((v * 1_000_000_000n) / maximum) / 1_000_000_000,
  )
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
