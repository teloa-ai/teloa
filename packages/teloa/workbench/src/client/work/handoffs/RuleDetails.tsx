import type { TeamHandoffRule } from '@teloa/protocol'
import { ArrowRight } from 'lucide-react'
import { useI18n } from '../../i18n/provider.tsx'
import css from './TeamCollaboration.module.css'

export const roleRef = (r: TeamHandoffRule['sender']) => r.source + '/' + r.key + '@' + r.version
export function RuleDetails({ rule }: { rule: TeamHandoffRule }) {
  const { t } = useI18n()
  return (
    <div>
      <p>{rule.description}</p>
      {rule.criteria && (
        <p>
          {t('project.staffing.criteria')} · {rule.criteria}
        </p>
      )}
      <div className={css.handoff}>
        <strong>{rule.sender.key}</strong>
        <ArrowRight size={16} />
        <strong>{rule.target.employee.key}</strong>
        <span>
          {rule.target.team.source}/{rule.target.team.key} · {roleRef(rule.target.employee)}
        </span>
      </div>
      <dl>
        <dt>{t('rule.when')}</dt>
        <dd>
          {[
            rule.when.taskTemplate?.key,
            rule.when.recordType?.key,
            ...rule.when.conditions.map(
              (c) => c.field + ' ' + t('rule.op.' + c.operator) + ' ' + JSON.stringify(c.value),
            ),
          ]
            .filter(Boolean)
            .join(' · ') || t('rule.allTasks')}
        </dd>
        <dt>{t('workHandoff.fields')}</dt>
        <dd>{rule.sharing.fields.join(', ') || '—'}</dd>
        <dt>{t('delivery.versions')}</dt>
        <dd>{t('rule.report.' + rule.sharing.report)}</dd>
        <dt>{t('workHandoff.files')}</dt>
        <dd>{rule.sharing.evidence ? t('rule.selectedFiles') : '—'}</dd>
        <dt>{t('delivery.reviewer')}</dt>
        <dd>{t(rule.reviewer === 'sender' ? 'rule.sender' : 'workHandoff.recipient')}</dd>
      </dl>
    </div>
  )
}
export function PackageRulePreview({ rules }: { rules?: TeamHandoffRule[] | undefined }) {
  const { t } = useI18n()
  return !rules?.length ? null : (
    <section>
      <h3>{t('rule.title')}</h3>
      {rules.map((rule) => (
        <details key={rule.key}>
          <summary>{rule.title}</summary>
          <RuleDetails rule={rule} />
        </details>
      ))}
    </section>
  )
}
