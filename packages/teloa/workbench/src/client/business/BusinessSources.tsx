import { useEffect, useRef, useState } from 'react'
import { Database } from 'lucide-react'
import type {
  AccountDescriptor,
  BusinessSourceProgress,
  BusinessSourceStatus,
  TeamDetail,
  TeamReadiness,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { RequestStatus, useBusinessRead } from './read.tsx'
import css from './BusinessPage.module.css'
import form from './BusinessRecordPage.module.css'

function SourceProgress({
  path,
  revision,
  refresh,
}: {
  path: string
  revision: number
  refresh: () => void
}) {
  const { t, locale, dateTime } = useI18n(),
    zh = locale.startsWith('zh')
  const [poll, setPoll] = useState(0)
  const state = useBusinessRead<BusinessSourceProgress>(path + '/progress', revision + poll)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const [hasMore, setHasMore] = useState(false)
  const waiting = state.data?.latestJob?.state === 'waiting'
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setPoll((i) => i + 1), 1500)
    return () => clearTimeout(timer)
  }, [waiting, poll])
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
  if (!state.data) return <RequestStatus error={state.error} />
  const { rule, batches } = state.data
  return (
    <section className={css.sheet} aria-label={rule.name}>
      <header>
        <h3>{rule.name}</h3>
        <button type="button" disabled={busy || waiting} onClick={() => void sync()}>
          {hasMore || state.data.latestJob?.receipt?.hasMore
            ? zh
              ? '继续同步'
              : 'Continue sync'
            : t('business.dashboards.sync.run')}
        </button>
      </header>
      {waiting && (
        <p role="status">
          {zh
            ? '等待已配对的团队 Node 完成本次读取'
            : 'Waiting for the paired team Node to finish this read'}
        </p>
      )}
      <dl className={css.facts}>
        <dt>{zh ? '接入生效' : 'Effective from'}</dt>
        <dd>{dateTime(new Date(rule.effectiveAt))}</dd>
        <dt>{zh ? '已提交游标' : 'Committed cursor'}</dt>
        <dd>{rule.cursor ?? '—'}</dd>
      </dl>
      {(error || rule.lastError) && <p role="alert">{error || rule.lastError}</p>}
      {batches.map((batch) => (
        <div className={css.receipt} key={batch.id}>
          <header>{dateTime(new Date(batch.observedAt))}</header>
          <p>
            {batch.coverage
              ? dateTime(new Date(batch.coverage.from)) +
                ' – ' +
                dateTime(new Date(batch.coverage.to))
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
                  · {dateTime(new Date(gap.period.from))} – {dateTime(new Date(gap.period.to))}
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
  revision,
  refresh,
}: {
  team: TeamDetail
  revision: number
  refresh: () => void
}) {
  const { t, locale, number, dateTime } = useI18n(),
    zh = locale.startsWith('zh')
  const prefix = '/api/teams/' + team.id
  const sources = useBusinessRead<{ sources: BusinessSourceStatus[] }>(
    prefix + '/sources',
    revision,
  )
  const accounts = useBusinessRead<{
    accounts: (AccountDescriptor & { id: string; active: boolean })[]
  }>(prefix + '/accounts', revision)
  const ready = useBusinessRead<TeamReadiness>(prefix + '/readiness', revision)
  const [selection, setSelection] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const pending = useRef<{ key: string; id: string } | null>(null)
  if (!sources.data) return <RequestStatus error={sources.error} />
  const rows = sources.data.sources,
    selected = rows.find((r) => r.ruleId === selection),
    defs = team.resources.filter((r) => r.resource.kind === 'data-source')
  return (
    <div>
      <section className={css.sourceSummary} aria-label={t('business.source.aria')}>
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
            <button key={r.ruleId} type="button" onClick={() => setSelection(r.ruleId)}>
              <span>
                <strong>{r.name}</strong>
                <small>{defs.find((d) => d.id === r.definitionId)?.resource.title}</small>
              </span>
              <span>
                <small>{t('business.source.latest')}</small>
                <strong>
                  {r.lastSuccess
                    ? dateTime(new Date(r.lastSuccess))
                    : t('business.dashboards.neverUpdated')}
                </strong>
              </span>
            </button>
          ))}
        </div>
        {!rows.length && <p>{t('business.ledger.source.notConnected')}</p>}
      </section>
      {selected && (
        <SourceProgress
          key={selected.ruleId}
          path={prefix + '/sources/' + selected.id + '/rules/' + selected.ruleId}
          revision={revision}
          refresh={refresh}
        />
      )}
      {defs.length > 0 && (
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
                  node = values.get('node')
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
                  setSelection(row.ruleId)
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
