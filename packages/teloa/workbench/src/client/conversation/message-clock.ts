function pad2(n: number): string {
  return String(n).padStart(2, '0')
}

/**
 * Local calendar-day epoch (ms at local midnight) for an instant.
 * @param ms - Unix epoch ms.
 * @returns Midnight of that local calendar day.
 */
export function startOfLocalDay(ms: number): number {
  const d = new Date(ms)
  d.setHours(0, 0, 0, 0)
  return d.getTime()
}

/**
 * Delay until the next local midnight after `ms` (at least 1ms).
 * @param ms - Unix epoch ms.
 * @returns Milliseconds until the following local midnight.
 */
export function msUntilNextLocalMidnight(ms: number): number {
  const next = new Date(ms)
  next.setHours(24, 0, 0, 0)
  return Math.max(next.getTime() - ms, 1)
}

export function formatMessageClock(time: string, day: number, locale: string): string {
  const value = new Date(time)
  if (!Number.isFinite(value.getTime())) return ''
  const clock = pad2(value.getHours()) + ':' + pad2(value.getMinutes())
  if (startOfLocalDay(value.getTime()) === day) return clock
  const year = value.getFullYear(),
    month = value.getMonth() + 1,
    date = value.getDate()
  const olderYear = year !== new Date(day).getFullYear()
  if (locale.startsWith('zh'))
    return (olderYear ? year + '年' : '') + month + '月' + date + '日 ' + clock
  if (locale === 'en')
    return (olderYear ? year + '-' + month + '-' + date : month + '/' + date) + ' ' + clock
  const localized = new Intl.DateTimeFormat(locale, {
    ...(olderYear ? { year: 'numeric' as const } : {}),
    month: 'short',
    day: 'numeric',
  })
  return localized.format(value) + ' ' + clock
}
