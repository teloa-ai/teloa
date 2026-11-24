import { useState } from 'react'
import type { EmployeeUpgradePreview, EmployeeUpgradeChoices } from './employee-preview.ts'
import { useI18n } from '../i18n/provider.tsx'
import { EmployeeTemplateDifferences } from './EmployeeTemplateDifferences.tsx'
import css from '../library/KnowledgeDocument.module.css'
import layout from './EmployeeUpgradeReview.module.css'

type Props = {
  preview: EmployeeUpgradePreview
  busy: boolean
  confirm: (choices: EmployeeUpgradeChoices) => void
  cancel: () => void
}

/** An isolated review surface. Community imports provide no in-place update action. */
export function IndustryEmployeeUpgradeReview(props: Props) {
  return <EmployeeReview key={props.preview.digest} {...props} />
}
function EmployeeReview({ preview, busy, confirm, cancel }: Props) {
  const { locale, t } = useI18n(),
    c = (zh: string, en: string) => (locale.startsWith('zh') ? zh : en)
  const [choices, setChoices] = useState<EmployeeUpgradeChoices>({})
  const conflicts = new Set(
    preview.items
      .filter((item) => item.change.fields.some((field) => field.change === 'conflict'))
      .map((item) => item.itemInstanceId),
  )
  const title = c('核对员工模板变更', 'Review employee template changes')
  return (
    <section className={`${css.resetConfirmation} ${layout.review}`} aria-label={title}>
      <h4>{title}</h4>
      <ul>
        {preview.items.map(({ itemInstanceId, change }) => (
          <li key={itemInstanceId}>
            <strong>{change.name}</strong>
            {change.mayPause && (
              <span>
                {c(
                  '采用部分变更后，员工需重新核对就绪并启用。',
                  'Some changes require reviewing readiness and enabling the employee again.',
                )}
              </span>
            )}
            <EmployeeTemplateDifferences fields={change.fields} />
            {conflicts.has(itemInstanceId) && (
              <label>
                {c('冲突字段处理', 'Resolve conflicting fields')}
                <select
                  aria-label={c(
                    `处理 ${change.name} 的冲突字段`,
                    `Resolve conflicting fields for ${change.name}`,
                  )}
                  disabled={busy}
                  value={choices[itemInstanceId] ?? ''}
                  onChange={(event) => {
                    const choice = event.target.value
                    setChoices((old) => {
                      const next = { ...old }
                      if (choice === 'keep-local' || choice === 'use-template')
                        next[itemInstanceId] = choice
                      else delete next[itemInstanceId]
                      return next
                    })
                  }}
                >
                  <option value="">{t('market.industry.update.choose')}</option>
                  <option value="keep-local">
                    {c('保留冲突字段的本地值', 'Keep local values for conflicts')}
                  </option>
                  <option value="use-template">
                    {c('采用冲突字段的模板值', 'Use template values for conflicts')}
                  </option>
                </select>
              </label>
            )}
          </li>
        ))}
      </ul>
      <div className={css.documentActions}>
        <button type="button" disabled={busy} onClick={cancel}>
          {t('knowledge.manager.cancel')}
        </button>
        <button
          type="button"
          className={css.save}
          disabled={busy || Object.keys(choices).length !== conflicts.size}
          onClick={() => confirm(choices)}
        >
          {c('确认员工模板变更', 'Confirm employee template changes')}
        </button>
      </div>
    </section>
  )
}
