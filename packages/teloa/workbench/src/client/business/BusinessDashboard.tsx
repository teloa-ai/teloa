import type { CSSProperties } from 'react'
import { ArrowLeft, ArrowUpRight, BarChart3, RefreshCw } from 'lucide-react'
import type { BusinessDashboardPage, BusinessViewPage, TeamDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, scopePath, useBusinessRead } from './read.tsx'
import { businessLink, navigate } from './route.ts'
import { valueText } from './record-value.ts'
import base from './BusinessPage.module.css'
import css from './BusinessDashboardPage.module.css'

export function Coverage({ view }: { view: BusinessViewPage }) {
  const { locale, dateTime, t } = useI18n()
  const zh = locale.startsWith('zh')
  const labels = {
    unconfigured: zh ? '没有可见的数据来源' : 'No visible sources',
    partial: zh ? '来源历史有缺口' : 'Source history has gaps',
    unknown: zh ? '覆盖范围未知' : 'Coverage unknown',
    local: t('business.records.collection.local'),
    covered: zh ? '已覆盖来源报告的区间' : 'Source-reported ranges covered',
  }
  const times = view.coverage.sources
    .map((s) => s.lastSuccess)
    .filter((time): time is string => !!time)
    .sort()
  return (
    <small className={css.note} data-coverage={view.coverage.state}>
      {view.pendingInputs.length
        ? zh
          ? '等待关联数据'
          : 'Awaiting linked records'
        : labels[view.coverage.state]}
      {times[0] && (
        <>
          {' '}
          · {zh ? '截至' : 'As of'} {dateTime(new Date(times[0]))}
        </>
      )}
    </small>
  )
}
export function BusinessDashboard({
  team,
  route,
  revision,
  refresh,
}: {
  team: TeamDetail
  route: URLSearchParams
  revision: number
  refresh: () => void
}) {
  const { t, number } = useI18n()
  const id = route.get('board'),
    items = team.resources.filter((r) => r.resource.kind === 'dashboard')
  const query = useBusinessRead<BusinessDashboardPage>(
    id ? scopePath('/api/teams/' + team.id + '/dashboards/' + id, route.get('employee')) : null,
    revision,
  )
  if (!id)
    return (
      <section className={css.surface} aria-label={t('business.section.dashboards')}>
        <header className={css.header}>
          <h2>{t('business.section.dashboards')}</h2>
        </header>
        {items.length ? (
          <div className={css.cards}>
            {items.map((r) => (
              <button
                type="button"
                className={css.card}
                data-dashboard-card={r.id}
                key={r.id}
                onClick={() => navigate(route, { team: team.id, board: r.id })}
              >
                <strong>{r.resource.title}</strong>
                <small>{r.resource.description}</small>
                {r.resource.kind === 'dashboard' && (
                  <small>
                    {t('business.dashboards.widgets', {
                      count: number(
                        r.settings?.kind === 'dashboard'
                          ? r.settings.cards.length
                          : r.resource.definition.cards.length,
                      ),
                    })}
                  </small>
                )}
              </button>
            ))}
          </div>
        ) : (
          <div className={base.empty}>
            <BarChart3 size={18} />
            <h2>{t('business.dashboards.empty.title')}</h2>
          </div>
        )}
      </section>
    )
  if (!query.data) return <RequestStatus error={query.error} />
  const page = query.data
  return (
    <section className={css.surface} aria-label={page.title} data-dashboard={page.id}>
      <header className={css.header}>
        <h2>{page.title}</h2>
        <div className={css.actions}>
          <button onClick={() => navigate(route, { board: null })} type="button">
            <ArrowLeft size={14} />
            {t('business.dashboards.back')}
          </button>
          <button type="button" aria-label={t('business.dashboards.refresh')} onClick={refresh}>
            <RefreshCw size={14} />
          </button>
        </div>
      </header>
      <div className={css.grid}>
        {page.cards.map((card, i) => {
          const snapshot = {
            team: team.id,
            view: card.view.viewId,
            through: page.through,
            viewRevision: String(card.view.viewRevision),
            typeRevision: String(card.view.typeRevision),
            before: null,
          }
          const open = () => navigate(route, snapshot)
          const recordLink = (row: BusinessViewPage['rows'][number]) =>
            businessLink(route, {
              ...snapshot,
              record: row.recordId,
              version: row.recordVersionId,
              fact: row.factId,
            })
          const cell = card.layout
          const style = {
            '--widget-column': cell ? cell.x + 1 + ' / span ' + cell.w : 'span 4',
            '--widget-row': cell ? cell.y + 1 + ' / span ' + cell.h : 'span 1',
          } as CSSProperties
          return (
            <article className={css.widget} style={style} data-widget={card.view.viewId} key={i}>
              <div className={css.widgetTitle}>
                <h3>{card.title}</h3>
                <button type="button" onClick={open}>
                  {t('business.dashboards.drilldown.open')}
                  <ArrowUpRight size={13} aria-hidden />
                </button>
              </div>
              <div className={css.widgetBody}>
                {card.display === 'count' ? (
                  <div className={css.metric}>
                    {card.view.count === null ? (
                      <strong data-view-count>—</strong>
                    ) : (
                      <a
                        className={css.metricLink}
                        href={businessLink(route, snapshot)}
                        aria-label={card.title + ' · ' + number(card.view.count)}
                      >
                        <strong data-view-count>{number(card.view.count)}</strong>
                      </a>
                    )}
                  </div>
                ) : !card.view.rows.length ? (
                  card.view.count === 0 ? (
                    <p className={css.note}>{t('business.ledger.empty.objects')}</p>
                  ) : null
                ) : card.display === 'list' ? (
                  <ul className={css.list} aria-label={card.title}>
                    {card.view.rows.map((row) => (
                      <li key={row.factId}>
                        <span>
                          <a className={css.drill} href={recordLink(row)}>
                            {card.view.columns.length
                              ? valueText(row.fields[card.view.columns[0]!])
                              : (row.externalId ?? row.recordId)}
                          </a>
                        </span>
                        {card.view.columns.length > 1 && (
                          <small>
                            {card.view.columns
                              .slice(1)
                              .map((key) => valueText(row.fields[key]))
                              .join(' · ')}
                          </small>
                        )}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <table className={css.table}>
                    <thead>
                      <tr>
                        {card.view.columns.map((key) => (
                          <th key={key} scope="col">
                            {card.view.columnTitles[key] ?? key}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {card.view.rows.map((r) => (
                        <tr key={r.factId}>
                          {card.view.columns.map((key, column) => (
                            <td key={key}>
                              {column === 0 ? (
                                <a className={css.drill} href={recordLink(r)}>
                                  {valueText(r.fields[key])}
                                </a>
                              ) : (
                                valueText(r.fields[key])
                              )}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
              <Coverage view={card.view} />
            </article>
          )
        })}
      </div>
    </section>
  )
}
