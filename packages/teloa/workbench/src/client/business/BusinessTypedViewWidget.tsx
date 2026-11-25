import type { BusinessTimeBucket, BusinessViewGroups, DashboardDisplay } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { groupLabel } from './dashboard-format.ts'
import css from './BusinessTypedViewWidget.module.css'
import dashboardCss from './BusinessDashboardPage.module.css'

function nextBucket(start: number, bucket: BusinessTimeBucket) {
  if (bucket === 'hour') return start + 3_600_000
  if (bucket === 'day') return start + 86_400_000
  if (bucket === 'week') return start + 7 * 86_400_000
  const date = new Date(start)
  return date.setUTCMonth(date.getUTCMonth() + 1)
}

/** Retain the original line and isolated point rendering. Leave a break across absent dates. */
function Trend({ groups }: { groups: BusinessViewGroups }) {
  if (!groups.bucket || !groups.rows.length) return null
  const times = groups.rows.map((row) => Date.parse(String(row.value)))
  const first = times[0]!,
    span = times.at(-1)! - first
  const maximum = Math.max(1, ...groups.rows.map((row) => row.count))
  const segments: { x: number; y: number }[][] = []
  for (const [index, row] of groups.rows.entries()) {
    const time = times[index]!
    if (!index || nextBucket(times[index - 1]!, groups.bucket) !== time) segments.push([])
    segments
      .at(-1)!
      .push({ x: span ? ((time - first) / span) * 100 : 50, y: 39 - (row.count / maximum) * 38 })
  }
  return (
    <svg
      viewBox="0 0 100 40"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={css.lines}
      data-typed-trend
    >
      {segments.map((points, index) =>
        points.length === 1 ? (
          <circle key={index} cx={points[0]!.x} cy={points[0]!.y} r="1" />
        ) : (
          <polyline
            key={index}
            fill="none"
            points={points.map(({ x, y }) => x + ',' + y).join(' ')}
          />
        ),
      )}
    </svg>
  )
}

export function BusinessTypedViewWidget({
  groups,
  display,
  title,
  field,
  link,
  empty,
}: {
  groups: BusinessViewGroups
  display: DashboardDisplay
  title: string
  field: string
  link: (key: string) => string
  empty: boolean
}) {
  const format = useI18n(),
    { t, number } = format
  const rows = groups.rows.map((row) => ({
    ...row,
    label: groupLabel(row.value, groups.bucket, format),
  }))
  const maximum = Math.max(1, ...rows.map((row) => row.count))
  const total = rows.reduce((sum, row) => sum + row.count, 0)
  let offset = 0
  const missingLabel = t('business.dashboards.groups.missing', { field })
  return (
    <div className={css.body} data-typed-view={display}>
      {groups.membership && <p className={dashboardCss.note}>{t('business.typed.membership')}</p>}
      {display !== 'table' && rows.length > 0 && (
        <section className={css.plot}>
          <h4>{t('presentation.count')}</h4>
          {display === 'bar' && (
            <ol className={css.barRows} aria-hidden="true" data-typed-bars>
              {rows.map((row) => (
                <li key={row.key}>
                  <span>{row.label}</span>
                  <span className={css.barTrack}>
                    <i style={{ width: (row.count / maximum) * 100 + '%' }} />
                  </span>
                  <span>{number(row.count)}</span>
                </li>
              ))}
            </ol>
          )}
          {display === 'line' && <Trend groups={groups} />}
          {display === 'pie' && (
            <>
              <svg viewBox="0 0 36 36" aria-hidden="true" className={css.pie}>
                {rows.map((row, index) => {
                  const share = (row.count / total) * 100,
                    start = offset
                  offset += share
                  return (
                    <circle
                      key={row.key}
                      data-series={index % 4}
                      cx="18"
                      cy="18"
                      r="15.9155"
                      fill="none"
                      strokeWidth="4"
                      strokeDasharray={share + ' ' + (100 - share)}
                      strokeDashoffset={25 - start}
                    />
                  )
                })}
              </svg>
              <p className={dashboardCss.note}>
                {t(
                  groups.total > rows.length || groups.missing
                    ? 'business.dashboards.groups.pie'
                    : 'business.typed.pie',
                )}
              </p>
            </>
          )}
        </section>
      )}
      {(rows.length > 0 || groups.missing > 0) && (
        <div className={css.tableWrap}>
          <table className={css.table} aria-label={title}>
            <thead>
              <tr>
                <th scope="col">{field}</th>
                <th scope="col">{t('presentation.count')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={row.key} data-group-key={row.key}>
                  <th scope="row">
                    {display === 'pie' && (
                      <i className={css.swatch} data-series={index % 4} aria-hidden="true" />
                    )}
                    {row.label}
                  </th>
                  <td>
                    <a
                      className={dashboardCss.drill}
                      href={link(row.key)}
                      aria-label={row.label + ' · ' + number(row.count)}
                    >
                      {number(row.count)}
                    </a>
                  </td>
                </tr>
              ))}
              {groups.missing > 0 && (
                <tr data-group-key="missing">
                  <th scope="row">{missingLabel}</th>
                  <td>
                    <a
                      className={dashboardCss.drill}
                      href={link('missing')}
                      aria-label={missingLabel + ' · ' + number(groups.missing)}
                    >
                      {number(groups.missing)}
                    </a>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}
      {groups.total > rows.length && (
        <p className={dashboardCss.note}>
          {t('business.ledger.rowsShown', { total: groups.total, count: rows.length })}
        </p>
      )}
      {empty && <p className={dashboardCss.note}>{t('business.ledger.empty.objects')}</p>}
    </div>
  )
}
