import { useEffect, useRef, useState } from 'react'
import { Database } from 'lucide-react'
import type {
  AccountDescriptor,
  BusinessSourceProgress,
  BusinessSourceStatus,
  BusinessSourceSummary,
  TeamDetail,
  TeamReadiness,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessNavigate } from './route.ts'
import { teamRequest } from '../teams-client.ts'
import { RequestStatus, useBusinessRead } from './read.tsx'
import css from './BusinessPage.module.css'
import form from './BusinessRecordPage.module.css'
import dashboard from './BusinessDashboardPage.module.css'

const timestamp = { dateStyle: 'short', timeStyle: 'short' } as const
const skippedReason = {
  team_archived: 'teamWork.archived',
  workspace_paused: 'work.trigger.paused',
  schedule_changed: 'work.cadence.changed',
} as const

function SourceSchedule({
  path,
  schedule,
  archived,
  workspacePaused,
  refresh,
}: {
  path: string
  schedule: BusinessSourceProgress['schedule']
  archived: boolean
  workspacePaused: boolean
  refresh: () => void
}) {
  const { t, number } = useI18n()
  const [seconds, setSeconds] = useState(String(schedule?.everySeconds ?? 900))
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const enabled = schedule?.enabled ?? false
  let cadenceLabel: Parameters<typeof t>[0] = enabled
    ? 'business.dashboards.sync.rule.running'
    : 'business.dashboards.sync.rule.paused'
  if (schedule && schedule.revision !== schedule.appliedRevision)
    cadenceLabel = 'business.dashboards.sync.applying'
  if (enabled && workspacePaused) cadenceLabel = 'business.dashboards.sync.rule.scopePaused'
  if (enabled && archived) cadenceLabel = 'business.dashboards.sync.rule.teamArchived'
  async function save(active: boolean, interval: number) {
    setBusy(true)
    setError('')
    try {
      await teamRequest(path + '/schedule', 'PUT', {
        enabled: active,
        everySeconds: interval,
        expectedRevision: schedule?.revision ?? 0,
      })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      refresh()
    }
  }
  return (
    <section className={dashboard.sync} aria-label={t('business.dashboards.sync.sourceCadence')}>
      <strong>{t('business.dashboards.sync.sourceCadence')}</strong>
      <form
        className={dashboard.syncRule}
        onSubmit={(e) => {
          e.preventDefault()
          void save(true, Number(seconds))
        }}
      >
        <label className={form.field}>
          {t('business.dashboards.sync.intervalSeconds')}
          <input
            type="number"
            min={1}
            max={2147483647}
            required
            value={seconds}
            onChange={(e) => setSeconds(e.target.value)}
          />
        </label>
        <button
          type="submit"
          disabled={busy || (enabled && Number(seconds) === schedule?.everySeconds)}
        >
          {t(
            enabled
              ? 'business.dashboards.sync.saveInterval'
              : 'business.dashboards.sync.rule.enable',
          )}
        </button>
        {enabled && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void save(false, schedule!.everySeconds)}
          >
            {t('business.dashboards.sync.rule.pause')}
          </button>
        )}
      </form>
      <span role="status">
        {t(cadenceLabel)}
        {enabled &&
          ' · ' +
            t('business.dashboards.sync.rule.every', { seconds: number(schedule!.everySeconds) })}
      </span>
      {error && (
        <p role="alert">
          {t('business.dashboards.sync.rule.updateUnknown')} · {error}
        </p>
      )}
    </section>
  )
}

function SourceProgress({
  path,
  definitionTitle,
  revision,
  refresh,
  archived,
}: {
  path: string
  definitionTitle: string | undefined
  revision: number
  refresh: () => void
  archived: boolean
}) {
  const { t, locale, dateTime } = useI18n(),
    zh = locale.startsWith('zh')
  const [poll, setPoll] = useState(0)
  const state = useBusinessRead<BusinessSourceProgress>(path + '/progress', revision + poll, true)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const waiting = state.data?.latestJob?.state === 'waiting'
  const schedule = state.data?.schedule
  const watching = waiting || schedule?.enabled || schedule?.revision !== schedule?.appliedRevision
  useEffect(() => {
    if (!watching) return
    const timer = setTimeout(() => setPoll((i) => i + 1), 1500)
    return () => clearTimeout(timer)
  }, [watching, poll])
  async function sync() {
    setBusy(true)
    setError('')
    try {
      const page = await teamRequest<{ hasMore: boolean }>(path + '/sync', 'POST')
      setHasMore(page.hasMore)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
      refresh()
    }
  }
  if (!state.data)
    return (
      <>
        <RequestStatus error={state.error} />
        {state.error && (
          <button type="button" onClick={() => setPoll((n) => n + 1)}>
            {t('business.ledger.retry')}
          </button>
        )}
      </>
    )
  const { rule, batches, lastTick } = state.data
  const reasonKey =
    lastTick?.reason && Object.hasOwn(skippedReason, lastTick.reason)
      ? skippedReason[lastTick.reason as keyof typeof skippedReason]
      : null
  return (
    <section className={css.sheet} aria-label={rule.name}>
      <header>
        <h3>{rule.name}</h3>
        {!rule.isExample && (
          <button type="button" disabled={busy || waiting || archived} onClick={() => void sync()}>
            {hasMore || state.data.latestJob?.receipt?.hasMore
              ? zh
                ? '继续同步'
                : 'Continue sync'
              : t('business.dashboards.sync.run')}
          </button>
        )}
      </header>
      {rule.isExample ? (
        <p>{t('example.fiction')}</p>
      ) : (
        <SourceSchedule
          key={schedule?.revision ?? 0}
          path={path}
          schedule={schedule ?? null}
          archived={archived}
          workspacePaused={state.data.workspacePaused}
          refresh={refresh}
        />
      )}
      {lastTick?.reason && (
        <p>
          {t('business.dashboards.sync.previousTrigger')} ·{' '}
          <time dateTime={lastTick.createdAt}>{dateTime(lastTick.createdAt, timestamp)}</time> ·{' '}
          {reasonKey ? t(reasonKey) : lastTick.reason}
        </p>
      )}
      {waiting && (
        <p role="status">
          {zh
            ? '等待已配对的团队 Node 完成本次读取'
            : 'Waiting for the paired team Node to finish this read'}
        </p>
      )}
      <dl className={css.facts}>
        {definitionTitle && (
          <>
            <dt>{t('business.share.sources')}</dt>
            <dd>{definitionTitle}</dd>
          </>
        )}
        <dt>{zh ? '接入生效' : 'Effective from'}</dt>
        <dd>{dateTime(rule.effectiveAt, timestamp)}</dd>
        <dt>{t('business.source.lastSuccessfulSync')}</dt>
        <dd>
          {rule.lastSuccess ? (
            <time dateTime={rule.lastSuccess}>{dateTime(rule.lastSuccess, timestamp)}</time>
          ) : (
            '—'
          )}
        </dd>
        <dt>{zh ? '已提交游标' : 'Committed cursor'}</dt>
        <dd>{rule.cursor ?? '—'}</dd>
      </dl>
      {(error || rule.lastError) && <p role="alert">{error || rule.lastError}</p>}
      {batches.map((batch) => (
        <div className={css.receipt} key={batch.id}>
          <header>{dateTime(batch.observedAt, timestamp)}</header>
          <p>
            {batch.coverage
              ? dateTime(batch.coverage.from, timestamp) +
                ' – ' +
                dateTime(batch.coverage.to, timestamp)
              : zh
                ? '覆盖范围未知'
                : 'Coverage unknown'}
          </p>
          {batch.gaps.map((gap, i) => (
            <p key={i}>
              {zh ? '缺口' : 'Gap'} · {gap.reason}
              {gap.period && (
                <>
                  {' '}
                  · {dateTime(gap.period.from, timestamp)} – {dateTime(gap.period.to, timestamp)}
                </>
              )}
            </p>
          ))}
        </div>
      ))}
    </section>
  )
}
export function BusinessSources({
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
  const navigate = useBusinessNavigate()
  const { t, locale, number, dateTime } = useI18n(),
    zh = locale.startsWith('zh')
  const prefix = '/api/teams/' + team.id
  const sources = useBusinessRead<{ sources: BusinessSourceSummary[] }>(
    prefix + '/sources',
    revision,
  )
  const accounts = useBusinessRead<{
    accounts: (AccountDescriptor & { id: string; active: boolean })[]
  }>(prefix + '/accounts', revision)
  const ready = useBusinessRead<TeamReadiness>(prefix + '/readiness', revision)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const pending = useRef<{ key: string; id: string } | null>(null)
  if (!sources.data) return <RequestStatus error={sources.error} />
  const rows = sources.data.sources,
    selected = rows.find((r) => r.id === route.get('source') && r.ruleId === route.get('rule')),
    defs = team.resources.filter((r) => r.resource.kind === 'data-source')
  function selectSource(row?: BusinessSourceStatus) {
    navigate(route, {
      team: team.id,
      section: 'sources',
      source: row?.id ?? null,
      rule: row?.ruleId ?? null,
    })
  }
  return (
    <div>
      <section
        className={[css.page, css.sourceSummary].join(' ')}
        aria-label={t('business.source.aria')}
      >
        <header>
          <div>
            <Database size={16} />
            <div>
              <h3>{t('business.source.title')}</h3>
              <p>{t('business.source.description')}</p>
            </div>
          </div>
          <span>{t('business.source.count', { count: number(rows.length) })}</span>
        </header>
        <div className={css.sourceSummaryRows}>
          {rows.map((r) => (
            <button
              key={r.ruleId}
              type="button"
              aria-pressed={r.ruleId === selected?.ruleId}
              onClick={() => selectSource(selected?.ruleId === r.ruleId ? undefined : r)}
            >
              <span>
                <strong>{r.name}</strong>
                <small>
                  {t('business.source.objects', {
                    count: number(r.currentRecordCount),
                    types: r.recordTypeTitle,
                  })}
                </small>
              </span>
              <span>
                <small>{t('business.source.latest')}</small>
                <strong>
                  {r.lastReceivedAt ? (
                    <time dateTime={r.lastReceivedAt}>
                      {dateTime(r.lastReceivedAt, {
                        month: '2-digit',
                        day: '2-digit',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </time>
                  ) : (
                    t('business.source.noReceipts')
                  )}
                </strong>
              </span>
            </button>
          ))}
        </div>
        {!rows.length && <p>{t('business.ledger.source.notConnected')}</p>}
      </section>
      {!selected && (route.has('source') || route.has('rule')) && (
        <p role="status">{t('business.dashboards.sync.sourceUnavailable')}</p>
      )}
      {selected && (
        <SourceProgress
          archived={!!team.archivedAt}
          definitionTitle={defs.find((d) => d.id === selected.definitionId)?.resource.title}
          key={selected.ruleId}
          path={prefix + '/sources/' + selected.id + '/rules/' + selected.ruleId}
          revision={revision}
          refresh={refresh}
        />
      )}
      {!team.isExample && defs.length > 0 && (
        <details className={form.editor}>
          <summary>{t('business.ledger.source.connect')}</summary>
          {!accounts.data || !ready.data ? (
            <RequestStatus error={accounts.error ?? ready.error} />
          ) : (
            <form
              className={form.formGrid}
              onSubmit={async (event) => {
                event.preventDefault()
                const formElement = event.currentTarget,
                  values = new FormData(formElement),
                  node = values.get('node'),
                  openedAt = location.hash
                const binding = {
                  name: String(values.get('name')),
                  definitionId: String(values.get('definition')),
                  connectionId: String(values.get('connection')),
                  collectorId: String(values.get('collector')),
                  target: node ? { kind: 'node', nodeId: node } : { kind: 'platform' },
                }
                const key = JSON.stringify(binding)
                if (!pending.current || pending.current.key !== key)
                  pending.current = { key, id: crypto.randomUUID() }
                setBusy(true)
                setError('')
                try {
                  const row = await teamRequest<BusinessSourceStatus>(prefix + '/sources', 'POST', {
                    ...binding,
                    requestId: pending.current.id,
                  })
                  pending.current = null
                  if (formElement.isConnected && openedAt === location.hash) selectSource(row)
                  formElement.reset()
                  refresh()
                } catch (e) {
                  setError((e as Error).message)
                } finally {
                  setBusy(false)
                }
              }}
            >
              <label className={form.field}>
                {zh ? '来源实例名称' : 'Source name'}
                <input name="name" required maxLength={240} />
              </label>
              <label className={form.field}>
                {zh ? '来源定义' : 'Source definition'}
                <select name="definition" required>
                  {defs.map((r) => (
                    <option value={r.id} key={r.id}>
                      {r.resource.title}
                    </option>
                  ))}
                </select>
              </label>
              {(['connection', 'collector'] as const).map((kind) => (
                <label className={form.field} key={kind}>
                  {kind === 'connection'
                    ? zh
                      ? '应用连接'
                      : 'Connection'
                    : zh
                      ? '只读采集身份'
                      : 'Read-only account'}
                  <select
                    name={kind}
                    aria-label={
                      kind === 'connection'
                        ? zh
                          ? '应用连接'
                          : 'Connection'
                        : zh
                          ? '只读采集身份'
                          : 'Read-only account'
                    }
                    required
                    defaultValue=""
                  >
                    <option value="" />
                    {accounts
                      .data!.accounts.filter((r) => r.kind === kind && r.active)
                      .map((r) => (
                        <option value={r.id} key={r.id}>
                          {r.name}
                        </option>
                      ))}
                  </select>
                </label>
              ))}
              <label className={form.field}>
                {zh ? '采集位置' : 'Collection target'}
                <select name="node">
                  <option value="">{zh ? '平台' : 'Platform'}</option>
                  {ready.data.nodeId && (
                    <option value={ready.data.nodeId}>{team.name} · Teloa Node</option>
                  )}
                </select>
              </label>
              <button type="submit" className={form.primary} disabled={busy}>
                {zh ? '添加来源' : 'Add source'}
              </button>
              {error && <p role="alert">{error}</p>}
            </form>
          )}
        </details>
      )}
    </div>
  )
}
