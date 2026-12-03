import { useLayoutEffect, useRef, type CSSProperties } from 'react'
import { ArrowLeft, ArrowUpRight, BarChart3, RefreshCw } from 'lucide-react'
import {
  businessDashboardPage,
  type BusinessDashboardPage,
  type BusinessTimeRange,
  type BusinessViewPage,
  type TeamDetail,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, scopePath, useBusinessRead } from './read.tsx'
import { businessLink, useBusinessNavigate } from './route.ts'
import { valueText } from './record-value.ts'
import { BusinessTypedViewWidget } from './BusinessTypedViewWidget.tsx'
import { BusinessMeasure } from './BusinessMeasure.tsx'
import { BusinessDashboardShareButton } from './BusinessDashboardShare.tsx'
import base from './BusinessPage.module.css'
import css from './BusinessDashboardPage.module.css'
import taskCss from '../work/TaskPage.module.css'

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
      {view.timeWindow && (
        <>
          {' · '}
          {t('business.dashboards.range.period', {
            from: dateTime(new Date(view.timeWindow.from), {
              dateStyle: 'short',
              timeStyle: 'short',
            }),
            to: dateTime(new Date(view.timeWindow.to), { dateStyle: 'short', timeStyle: 'short' }),
          })}
          {view.timeWindow.missingTimes > 0 && (
            <span data-missing-times>
              {' · '}
              {t('business.dashboards.range.missing', { count: view.timeWindow.missingTimes })}
            </span>
          )}
        </>
      )}
    </small>
  )
}
function RangeSelector({
  value,
  choose,
}: {
  value: NonNullable<BusinessDashboardPage['timeRange']>
  choose: (next: BusinessTimeRange, focus?: 'radio' | 'select') => void
}) {
  const { t } = useI18n()
  const label = t('business.dashboards.range.label')
  return (
    <div className={css.range}>
      <span className={css.rangeGroup} role="radiogroup" aria-label={label}>
        {value.options.map((option, index) => (
          <button
            type="button"
            role="radio"
            aria-checked={option === value.selected}
            tabIndex={option === value.selected ? 0 : -1}
            key={option}
            onClick={(event) => choose(option, event.detail === 0 ? 'radio' : undefined)}
            onKeyDown={(event) => {
              const step = ['ArrowLeft', 'ArrowUp'].includes(event.key)
                ? -1
                : ['ArrowRight', 'ArrowDown'].includes(event.key)
                  ? 1
                  : 0
              if (!step) return
              event.preventDefault()
              choose(
                value.options[(index + step + value.options.length) % value.options.length]!,
                'radio',
              )
            }}
          >
            {t('business.dashboards.range.' + option)}
          </button>
        ))}
      </span>
      <select
        className={css.rangeSelect}
        aria-label={label}
        value={value.selected}
        onChange={(e) => {
          const option = value.options.find((o) => o === e.target.value)
          if (option) choose(option, 'select')
        }}
      >
        {value.options.map((option) => (
          <option key={option} value={option}>
            {t('business.dashboards.range.' + option)}
          </option>
        ))}
      </select>
    </div>
  )
}
export function BusinessDashboard({
  team,
  scope,
  route,
  revision,
  refresh,
}: {
  team: TeamDetail
  scope: string
  route: URLSearchParams
  revision: number
  refresh: () => void
}) {
  const navigate = useBusinessNavigate()
  const { t, number } = useI18n()
  const id = route.get('board'),
    items = team.resources.filter((r) => r.resource.kind === 'dashboard')
  const path = id
    ? scopePath('/api/teams/' + team.id + '/dashboards/' + id, route.get('employee'), {
        range: route.get('range'),
        rangeAt: route.get('rangeAt'),
        through: route.get('through'),
      })
    : null
  const query = useBusinessRead<BusinessDashboardPage>(path, revision, false, businessDashboardPage)
  const boardElement = useRef<HTMLElement>(null)
  const restore = useRef<{ board: string; range: BusinessTimeRange; control: 'radio' | 'select' }>()
  useLayoutEffect(() => {
    const focus = restore.current
    if (!focus) return
    if (focus.board !== id || query.error) {
      restore.current = undefined
      return
    }
    if (query.data?.timeRange?.selected !== focus.range) return
    restore.current = undefined
    if (document.activeElement === document.body)
      boardElement.current
        ?.querySelector<HTMLElement>(
          focus.control === 'radio' ? '[role="radio"][aria-checked="true"]' : 'select',
        )
        ?.focus({ preventScroll: true })
  }, [id, query.data, query.error])
  if (!id)
    return (
      <section className={css.surface} aria-label={t('business.section.dashboards')}>
        <header className={css.header}>
          <h2>{t('business.section.dashboards')}</h2>
        </header>
        {items.length ? (
          <div className={css.cards}>
            {items.map((r) => {
              const widgets =
                r.settings?.kind === 'dashboard'
                  ? r.settings.cards
                  : r.resource.kind === 'dashboard'
                    ? r.resource.definition.cards
                    : []
              return (
                <button
                  type="button"
                  className={css.card}
                  data-dashboard-card={r.id}
                  key={r.id}
                  onClick={() =>
                    navigate(route, {
                      team: team.id,
                      board: r.id,
                      range: null,
                      rangeAt: null,
                      through: null,
                    })
                  }
                >
                  <span className={css.cardTitle}>
                    <BarChart3 size={18} aria-hidden="true" />
                    <strong>{r.resource.title}</strong>
                    <ArrowUpRight size={15} aria-hidden="true" />
                  </span>
                  <small>{r.resource.description}</small>
                  {widgets.length > 0 && (
                    <span className={css.cardWidgets}>
                      {widgets.slice(0, 3).map((widget, i) => (
                        <span key={i}>{widget.title}</span>
                      ))}
                    </span>
                  )}
                  <small>
                    {t('business.dashboards.widgets', { count: number(widgets.length) })}
                  </small>
                </button>
              )
            })}
          </div>
        ) : (
          <div className={base.empty}>
            <BarChart3 size={18} />
            <h2>{t('business.dashboards.empty.title')}</h2>
          </div>
        )}
      </section>
    )
  const backButton = (
    <button
      type="button"
      onClick={() => navigate(route, { board: null, range: null, rangeAt: null, through: null })}
    >
      <ArrowLeft size={14} />
      {t('business.dashboards.back')}
    </button>
  )
  const failure = query.data && query.data.id !== id ? 'unreadable' : query.failure
  if (failure)
    return (
      <section className={css.surface}>
        <div className={taskCss.error} role="alert">
          <span>
            {t(
              failure === 'unavailable'
                ? 'business.dashboards.error.forbidden'
                : failure === 'unreadable'
                  ? 'business.dashboards.error.corrupt'
                  : 'business.dashboards.readFailed',
            )}
          </span>
          <span className={css.actions}>
            {backButton}
            <button type="button" onClick={refresh}>
              {t('business.ledger.retry')}
            </button>
          </span>
        </div>
      </section>
    )
  if (!query.data) return <RequestStatus />
  const page = query.data
  return (
    <section
      ref={boardElement}
      className={css.surface}
      aria-label={page.title}
      data-dashboard={page.id}
    >
      <header className={css.header}>
        <h2>{page.title}</h2>
        <div className={css.actions}>
          {page.timeRange && (
            <RangeSelector
              value={page.timeRange}
              choose={(range, control) => {
                if (range === page.timeRange?.selected) return
                restore.current = control ? { board: id, range, control } : undefined
                navigate(route, { range, rangeAt: null, through: null })
              }}
            />
          )}
          {backButton}
          <BusinessDashboardShareButton
            key={team.id + ':' + page.id + ':' + route.get('employee')}
            page={page}
            path={path!}
            team={team.id}
            name={team.name}
            employee={route.get('employee')}
            scope={scope}
            renderPreview={(board) => <DashboardGrid page={board} team={team.id} route={route} />}
          />
          <button
            type="button"
            aria-label={t('business.dashboards.refresh')}
            onClick={() => {
              if (route.has('rangeAt') || route.has('through'))
                navigate(route, { rangeAt: null, through: null })
              else refresh()
            }}
          >
            <RefreshCw size={14} />
          </button>
        </div>
      </header>
      <DashboardGrid page={page} route={route} team={team.id} />
    </section>
  )
}

function DashboardGrid({
  page,
  route,
  team,
}: {
  page: BusinessDashboardPage
  route: URLSearchParams
  team: string
}) {
  const navigate = useBusinessNavigate()
  const { t, number } = useI18n()
  return (
    <div className={css.grid}>
      {page.cards.map((card, i) => {
        const snapshot = {
          team,
          view: card.view.viewId,
          through: page.through,
          viewRevision: String(card.view.viewRevision),
          typeRevision: String(card.view.typeRevision),
          before: null,
          group: null,
          range: page.timeRange?.selected ?? null,
          rangeAt: page.timeRange?.at ?? null,
        }
        const open = () => navigate(route, snapshot)
        const cellText = (row: BusinessViewPage['rows'][number], column: string) => {
          const value = row.fields[column]
          if (!Object.hasOwn(card.view.referenceColumns ?? {}, column)) return valueText(value)
          const count = Array.isArray(value) ? value.length : value ? 1 : 0
          return count ? t('business.records.reference.selected') + ' · ' + number(count) : '—'
        }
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
              <button type="button" data-drilldown-open onClick={open}>
                {t('business.dashboards.drilldown.open')}
                <ArrowUpRight size={13} aria-hidden />
              </button>
            </div>
            {card.timeBound === false && (
              <p className={css.note} data-range-unbound>
                {t('business.dashboards.range.unbound')}
              </p>
            )}
            <div className={css.widgetBody}>
              {card.view.groups ? (
                <BusinessTypedViewWidget
                  groups={card.view.groups}
                  measures={card.view.measures}
                  display={card.display}
                  field={card.view.columnTitles[card.view.groups.field] ?? card.view.groups.field}
                  title={card.title}
                  link={(group) => businessLink(route, { ...snapshot, group })}
                  empty={card.view.count === 0}
                />
              ) : card.display === 'number' && card.view.measures?.[0] ? (
                <BusinessMeasure
                  measure={card.view.measures[0]}
                  href={businessLink(route, snapshot)}
                />
              ) : card.display === 'count' ? (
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
                            ? cellText(row, card.view.columns[0]!)
                            : (row.externalId ?? row.recordId)}
                        </a>
                      </span>
                      {card.view.columns.length > 1 && (
                        <small>
                          {card.view.columns
                            .slice(1)
                            .map((key) => cellText(row, key))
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
                                {cellText(r, key)}
                              </a>
                            ) : (
                              cellText(r, key)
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
  )
}
