import {
  MONTHS,
  DAYS_OF_WEEK,
  type CalendarSpecDescription,
  type Range,
  type ScheduleSpecDescription,
} from '@temporalio/client'

function contains<T extends string | number>(
  ranges: Range<T>[],
  value: number,
  names?: readonly string[],
) {
  return ranges.some((r) => {
    const start = typeof r.start === 'number' ? r.start : names!.indexOf(r.start)
    const end = typeof r.end === 'number' ? r.end : names!.indexOf(r.end)
    return value >= start && value <= end && (value - start) % Math.max(r.step, 1) === 0
  })
}
function matches(calendar: CalendarSpecDescription, wall: Date) {
  return (
    contains(calendar.second, wall.getUTCSeconds()) &&
    contains(calendar.minute, wall.getUTCMinutes()) &&
    contains(calendar.hour, wall.getUTCHours()) &&
    contains(calendar.dayOfMonth, wall.getUTCDate()) &&
    contains(calendar.month, wall.getUTCMonth(), MONTHS) &&
    contains(calendar.dayOfWeek, wall.getUTCDay(), DAYS_OF_WEEK) &&
    (!calendar.year.length || contains(calendar.year, wall.getUTCFullYear()))
  )
}
/** These UTC coordinates represent local clock labels in the missing interval. Interval schedules measure elapsed time and have no missing labels. */
export function missedCalendarSlots(
  spec: ScheduleSpecDescription,
  startsAt: number,
  endsAt: number,
) {
  const calendars = spec.calendars ?? []
  if (!calendars.length) return null
  let count = 0,
    last = 0
  for (let at = startsAt; at < endsAt; at += 1000) {
    const wall = new Date(at)
    if (calendars.some((c) => matches(c, wall)) && !spec.skip?.some((c) => matches(c, wall))) {
      count++
      last = at
    }
  }
  return count ? { count, lastSlot: new Date(last).toISOString().slice(0, 19) } : null
}
