import { useState } from 'react'
import type { HandoffProposalPreview, DecideEmployeeHandoff } from '@teloa/protocol'
import { useBusinessRead, RequestStatus } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { useWorkbenchWrite } from '../../use-workbench-write.ts'
import css from '../TaskPage.module.css'

export function HandoffDecision({
  id,
  revision,
  refresh,
}: {
  id: string
  revision: number
  refresh: () => void
}) {
  const { t } = useI18n(),
    [employee, setEmployee] = useState(''),
    [reason, setReason] = useState('')
  const root = '/api/handoff-proposals/' + id,
    read = useBusinessRead<HandoffProposalPreview>(root, revision)
  const write = useWorkbenchWrite(id, 'handoff'),
    item = read.data
  if (!item) return <RequestStatus error={read.error} />
  const busy = write.busy || item.status !== 'pending' || !reason.trim()
  async function decide(decision: DecideEmployeeHandoff['decision']) {
    if (await write.send(root + '/decision', { decision, reason })) refresh()
  }
  const material = item.material
  const explanation =
    item.reason === 'sharing_exceeds_rule' || item.reason === 'different_source_version'
      ? 'handoffDecision.sharing'
      : item.reason === 'rule_changed'
        ? 'handoffDecision.changed'
        : item.reason === 'outside_rule'
          ? 'handoffDecision.outside'
          : 'handoffDecision.unavailable'
  return (
    <section className={css.form} aria-label={t('handoffDecision.title')}>
      <p>{t(explanation)}</p>
      <dl>
        <dt>{t('workHandoff.recipient')}</dt>
        <dd>{item.brief.recipient}</dd>
        <dt>{t('approvalCard.goal')}</dt>
        <dd>{item.brief.goal}</dd>
        <dt>{t('project.staffing.criteria')}</dt>
        <dd>{item.brief.criteria}</dd>
        <dt>{t('delivery.reviewer')}</dt>
        <dd>{t(item.reviewer === 'sender' ? 'rule.sender' : 'workHandoff.recipient')}</dd>
      </dl>
      {item.unavailable ? (
        <p role="alert">{t('handoffDecision.accessChanged')}</p>
      ) : (
        material && (
          <dl>
            <dt>{t('workHandoff.fields')}</dt>
            <dd>
              {material.version && (
                <span>
                  {t('workHandoff.sourceVersion')} {material.version}
                </span>
              )}
              {Object.entries(material.fields).map(([key, value]) => (
                <p key={key}>
                  <strong>{key}</strong> ·{' '}
                  {typeof value === 'string' ? value : JSON.stringify(value)}
                </p>
              ))}
              {!Object.keys(material.fields).length && '—'}
            </dd>
            {material.report && (
              <>
                <dt>{t('delivery.versions')}</dt>
                <dd>
                  {material.report.title} · {material.report.version}
                  {material.report.body && <pre>{material.report.body}</pre>}
                </dd>
              </>
            )}
            <dt>{t('workHandoff.files')}</dt>
            <dd>
              {material.files.map((f) => (
                <p key={f.id}>
                  {f.title} · <code>{f.digest}</code>
                </p>
              ))}
              {!material.files.length && '—'}
            </dd>
          </dl>
        )
      )}
      <label>
        {t('workHandoff.recipient')}
        <select
          aria-label={t('workHandoff.recipient')}
          value={employee}
          onChange={(e) => setEmployee(e.target.value)}
        >
          <option value="">—</option>
          {item.recipients.map((p) => (
            <option key={p.id} value={p.id}>
              {p.teamName} · {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('security.decisionReason')}
        <textarea
          aria-label={t('security.decisionReason')}
          value={reason}
          maxLength={2000}
          onChange={(e) => setReason(e.target.value)}
        />
      </label>
      <div className={css.buttons}>
        <button
          type="button"
          disabled={busy || item.unavailable || !item.recipients.some((e) => e.id === employee)}
          onClick={() => void decide({ kind: 'assign', employeeId: employee })}
        >
          {t('handoffDecision.allow')}
        </button>
        <button type="button" disabled={busy} onClick={() => void decide({ kind: 'decline' })}>
          {t('handoffDecision.decline')}
        </button>
        <button type="button" disabled={busy} onClick={() => void decide({ kind: 'take-over' })}>
          {t('delivery.take')}
        </button>
      </div>
      {write.error && <p role="alert">{write.error}</p>}
    </section>
  )
}
