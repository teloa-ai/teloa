import type {
  BusinessMeasureValue,
  BusinessTimeBucket,
  BusinessViewGroups,
  BusinessViewPage,
  DashboardDisplay,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { groupLabel, measureText, plotValues } from './dashboard-format.ts'
import css from './BusinessTypedViewWidget.module.css'
import dashboardCss from './BusinessDashboardPage.module.css'

function nextBucket(start: number, bucket: BusinessTimeBucket) {
  if (bucket === 'hour') return start + 3_600_000
  if (bucket === 'day') return start + 86_400_000
  if (bucket === 'week') return start + 7 * 86_400_000
  const date = new Date(start)
  return date.setUTCMonth(date.getUTCMonth() + 1)
}

type Row = BusinessViewGroups['rows'][number] & { label: string }

/** Keep both missing measurement values and gaps between dated buckets out of the line. */
function Trend({
  rows,
  bucket,
  heights,
}: {
  rows: Row[]
  bucket: BusinessTimeBucket
  heights: (number | null)[]
}) {
  const times = rows.map((row) => Date.parse(String(row.value)))
  const first = times[0]!,
    span = times.at(-1)! - first
  const segments: { x: number; y: number }[][] = []
  for (const [index, height] of heights.entries()) {
    if (height === null) continue
    const time = times[index]!
    if (!index || heights[index - 1] === null || nextBucket(times[index - 1]!, bucket) !== time)
      segments.push([])
    segments.at(-1)!.push({ x: span ? ((time - first) / span) * 100 : 50, y: 39 - height * 0.38 })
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

function Plot({
  display,
  id,
  label,
  rows,
  readings,
  groups,
}: {
  display: DashboardDisplay
  id: string
  label: string
  rows: Row[]
  readings: (string | null)[]
  groups: BusinessViewGroups
}) {
  const { locale, t } = useI18n()
  // For a pie the denominator consists only of the positive displayed values.
  const values = plotValues(
    display === 'pie' ? readings.map((v) => (v?.startsWith('-') ? null : v)) : readings,
  )
  const low = Math.min(0, ...values.map((v) => v ?? 0)),
    high = Math.max(0, ...values.map((v) => v ?? 0))
  const at = (v: number) => ((v - low) / (high - low || 1)) * 100
  const zero = at(0),
    heights = values.map((v) => (v === null ? null : at(v)))
  const total = values.reduce<number>((sum, v) => sum + (v ?? 0), 0)
  let offset = 0
  return (
    <section className={css.plot} data-typed-series={id}>
      <h4>{label}</h4>
      {display === 'bar' && (
        <ol className={css.barRows} aria-hidden="true" data-typed-bars>
          {rows.map((row, index) => {
            const height = heights[index]
            return (
              <li key={row.key}>
                <span>{row.label}</span>
                <span className={css.barTrack}>
                  {height != null && (
                    <i
                      style={{
                        marginLeft: Math.min(zero, height) + '%',
                        width: Math.abs(height - zero) + '%',
                      }}
                    />
                  )}
                </span>
                <span>{measureText(readings[index]!, locale)}</span>
              </li>
            )
          })}
        </ol>
      )}
      {display === 'line' && groups.bucket && (
        <Trend rows={rows} bucket={groups.bucket} heights={heights} />
      )}
      {display === 'pie' && (
        <>
          {total > 0 && (
            <svg viewBox="0 0 36 36" aria-hidden="true" className={css.pie}>
              {rows.map((row, index) => {
                const portion = values[index]
                if (!portion || portion < 0) return null
                const share = (portion / total) * 100,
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
          )}
          <p className={dashboardCss.note}>
            {t('business.typed.pie')}
            {(groups.total > rows.length || groups.missing > 0) &&
              ' ' + t('business.dashboards.groups.pie')}
          </p>
        </>
      )}
    </section>
  )
}

export function BusinessTypedViewWidget({
  groups,
  measures,
  display,
  title,
  field,
  link,
  empty,
}: {
  groups: BusinessViewGroups
  measures: BusinessViewPage['measures']
  display: DashboardDisplay
  title: string
  field: string
  link: (key: string) => string
  empty: boolean
}) {
  const format = useI18n(),
    { t, number, locale } = format
  const rows = groups.rows.map((row) => ({
    ...row,
    label: groupLabel(row.value, groups.bucket, format),
  }))
  const counts = t('presentation.count')
  const missingLabel = t('business.dashboards.groups.missing', { field })
  function tableRow(
    key: string,
    label: string,
    count: number,
    values?: BusinessMeasureValue[],
    index?: number,
  ) {
    const drill = (
      <a className={dashboardCss.drill} href={link(key)} aria-label={label + ' · ' + number(count)}>
        {measures ? label : number(count)}
      </a>
    )
    return (
      <tr key={key} data-group-key={key}>
        <th scope="row">
          {display === 'pie' && index !== undefined && (
            <i className={css.swatch} data-series={index % 4} aria-hidden="true" />
          )}
          {measures ? drill : label}
        </th>
        {measures ? (
          measures.map((m, i) => {
            const sample = values?.[i]
            return (
              <td key={m.id} data-measure={m.id}>
                <span>{measureText(sample?.value ?? null, locale)}</span>
                {sample && m.aggregation !== 'count' && (
                  <small className={css.samples}>
                    {t('business.dashboards.measure.samples', { count: number(sample.samples) })}
                  </small>
                )}
              </td>
            )
          })
        ) : (
          <td>{drill}</td>
        )}
      </tr>
    )
  }
  return (
    <div className={css.body} data-typed-view={display}>
      {groups.membership && <p className={dashboardCss.note}>{t('business.typed.membership')}</p>}
      {display !== 'table' &&
        rows.length > 0 &&
        (measures ? (
          measures.map((m, index) => (
            <Plot
              key={m.id}
              groups={groups}
              display={display}
              id={m.id}
              label={m.label}
              rows={rows}
              readings={rows.map((row) => row.values?.[index]?.value ?? null)}
            />
          ))
        ) : (
          <Plot
            groups={groups}
            display={display}
            id="count"
            label={counts}
            rows={rows}
            readings={rows.map((row) => String(row.count))}
          />
        ))}
      {(rows.length > 0 || groups.missing > 0) && (
        <div className={css.tableWrap}>
          <table className={css.table} aria-label={title}>
            <thead>
              <tr>
                <th scope="col">{field}</th>
                {measures ? (
                  measures.map((m) => (
                    <th key={m.id} scope="col">
                      {m.label}
                    </th>
                  ))
                ) : (
                  <th scope="col">{counts}</th>
                )}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => tableRow(r.key, r.label, r.count, r.values, i))}
              {groups.missing > 0 &&
                tableRow('missing', missingLabel, groups.missing, groups.missingValues)}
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
