import { useRef, useState, type FormEvent } from 'react'
import type {
  ApprovalDelegation,
  ApprovalDelegationDetail,
  BackgroundRecord,
  CreateApprovalDelegation,
} from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../../business/read.tsx'
import { teamRequest } from '../../teams-client.ts'
import css from '../../work/TaskPage.module.css'

function Rule({ rule, refresh }: { rule: ApprovalDelegation; refresh: () => void }) {
  const { t, dateTime } = useI18n(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const active = !rule.revokedAt && Date.parse(rule.expiresAt) > Date.now()
  async function revoke() {
    setBusy(true)
    setError('')
    try {
      await teamRequest('/api/approval-delegations/' + rule.id, 'DELETE')
      refresh()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <article className={css.block}>
      <strong>
        {rule.employee} · {rule.action} {rule.actionVersion}
      </strong>
      <p>
        {rule.application} {rule.applicationVersion} · {rule.basis}
      </p>
      <p>
        {rule.connection} · {rule.account} · {rule.environmentId}
      </p>
      <p>
        {t(rule.scope === 'record' ? 'delegate.record' : 'delegate.source')} · {rule.objectName}{' '}
        <small>{rule.objectId}</small>
      </p>
      <p>
        {t('delegate.criteria')} · {rule.criteria}
      </p>
      <p>
        {t('delegate.expires')} · {dateTime(rule.expiresAt)}
        {rule.revokedAt ? ' · ' + t('roleGrant.revoked') : ''}
      </p>
      {active && (
        <button type="button" disabled={busy} onClick={() => void revoke()}>
          {t('roleGrant.revoke')}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </article>
  )
}
const reviewLabel = {
  queued: 'delegate.reviewing',
  reviewing: 'delegate.reviewing',
  approved: 'delegate.approved',
  rejected: 'delegate.rejected',
  referred: 'delegate.referred',
  superseded: 'delegate.ownerDecided',
} as const
const reasonLabels = {
  delegation_inactive: 'delegate.inactive',
  private_assistant_unavailable: 'delegate.unavailable',
  review_unavailable: 'delegate.unavailable',
  inconclusive_answer: 'delegate.uncertain',
  background_paused: 'delegate.paused',
} as const
export function DelegatedApproval({
  record,
  revision = 0,
}: {
  record: BackgroundRecord
  revision?: number
}) {
  const { t, dateTime } = useI18n(),
    [local, setLocal] = useState(0),
    [scope, setScope] = useState<'record' | 'source'>('record')
  const [criteria, setCriteria] = useState(''),
    [until, setUntil] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const pending = useRef<CreateApprovalDelegation | null>(null)
  const path = '/api/approvals/' + record.approvalId + '/delegation',
    { data, error: readError } = useBusinessRead<ApprovalDelegationDetail>(
      path,
      revision + local,
      true,
    )
  if (!data) return <RequestStatus error={readError} />
  const refresh = () => setLocal((v) => v + 1)
  async function submit(event: FormEvent) {
    event.preventDefault()
    const expiresAt = new Date(until).toISOString(),
      prior = pending.current
    const input =
      prior &&
      prior.scope === scope &&
      prior.criteria === criteria.trim() &&
      prior.expiresAt === expiresAt
        ? prior
        : {
            requestId: crypto.randomUUID(),
            digest: record.digest,
            scope,
            criteria: criteria.trim(),
            expiresAt,
          }
    pending.current = input
    setBusy(true)
    setError('')
    try {
      await teamRequest(path, 'POST', input)
      pending.current = null
      refresh()
    } catch (e) {
      setError((e as Error).message)
      refresh()
    } finally {
      setBusy(false)
    }
  }
  if (!data.eligible && !data.review && !data.rule && !data.decisions.length)
    return <p>{t('delegate.ownerOnly')}</p>
  const reason = data.review?.reason
  const explanation =
    reason && Object.hasOwn(reasonLabels, reason)
      ? t(reasonLabels[reason as keyof typeof reasonLabels])
      : reason
  return (
    <section className={css.block}>
      {data.review && (
        <p role="status">
          {t(reviewLabel[data.review.state])}
          {explanation && reason !== 'owner_decided' ? ' · ' + explanation : ''}
        </p>
      )}
      {data.rule && (
        <details>
          <summary>{t('delegate.title')}</summary>
          <Rule rule={data.rule} refresh={refresh} />
        </details>
      )}
      {data.decisions.length > 0 && (
        <details>
          <summary>{t('delegate.history')}</summary>
          <ol>
            {data.decisions.map((d) => (
              <li key={d.id}>
                {dateTime(d.at)} ·{' '}
                {t(
                  d.by === 'owner'
                    ? 'delegate.ownerDecided'
                    : d.decision === 'approved'
                      ? 'delegate.approved'
                      : 'delegate.rejected',
                )}
                {d.by === 'owner'
                  ? ' · ' +
                    t(
                      d.decision === 'revoked'
                        ? 'roleGrant.revoked'
                        : d.decision === 'approved'
                          ? 'approvalCard.status.approved'
                          : 'approvalCard.status.rejected',
                    )
                  : ''}
                {d.note && <p>{d.note}</p>}
              </li>
            ))}
          </ol>
        </details>
      )}
      {data.eligible && !data.rule && (
        <details>
          <summary>{t('delegate.enable')}</summary>
          <form className={css.form} onSubmit={(e) => void submit(e)}>
            <p>
              {record.source?.requestedBy.name} · {record.source?.application}{' '}
              {data.versions?.application} · {record.tool.action} {data.versions?.action}
            </p>
            <p>
              {record.source?.connection} · {record.source?.account} · {record.environmentId}
            </p>
            <p>{data.basis}</p>
            <label>
              {t('delegate.scope')}
              <select value={scope} onChange={(e) => setScope(e.target.value as typeof scope)}>
                <option value="record">{t('delegate.record')}</option>
                <option value="source">{t('delegate.source')}</option>
              </select>
            </label>
            <p>
              {scope === 'record' ? data.recordName : data.sourceName}{' '}
              <small>{scope === 'record' ? record.source?.recordId : data.sourceId}</small>
            </p>
            <label>
              {t('delegate.criteria')}
              <textarea
                required
                maxLength={2000}
                value={criteria}
                onChange={(e) => setCriteria(e.target.value)}
              />
            </label>
            <label>
              {t('delegate.expires')}
              <input
                required
                type="datetime-local"
                value={until}
                onChange={(e) => setUntil(e.target.value)}
              />
            </label>
            <button
              type="submit"
              disabled={busy || !criteria.trim() || !(Date.parse(until) > Date.now())}
            >
              {t('delegate.enable')}
            </button>
          </form>
        </details>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
export function ApprovalDelegationSettings() {
  const { t } = useI18n(),
    [revision, setRevision] = useState(0),
    { data, error } = useBusinessRead<{ rules: ApprovalDelegation[] }>(
      '/api/approval-delegations',
      revision,
      true,
    )
  return (
    <section className={css.block}>
      <h2>{t('delegate.title')}</h2>
      {data ? (
        data.rules.length ? (
          data.rules.map((rule) => (
            <Rule key={rule.id} rule={rule} refresh={() => setRevision((n) => n + 1)} />
          ))
        ) : (
          <p>{t('delegate.empty')}</p>
        )
      ) : (
        <RequestStatus error={error} />
      )}
    </section>
  )
}
