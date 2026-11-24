import type { EmployeeTemplateField, EmployeeFieldDifference } from './employee-preview.ts'
import { useI18n } from '../i18n/provider.tsx'
import css from './EmployeeUpgradeReview.module.css'

export function EmployeeTemplateDifferences({ fields }: { fields: EmployeeFieldDifference[] }) {
  const { locale } = useI18n(),
    c = (zh: string, en: string) => (locale.startsWith('zh') ? zh : en)
  const labels: Record<EmployeeTemplateField, string> = {
    name: c('姓名', 'Name'),
    avatarKey: c('头像', 'Avatar'),
    duty: c('工作职责', 'Duty'),
    dataScope: c('资料范围', 'Data scope'),
    executionScope: c('执行范围', 'Execution scope'),
    responsibility: c('职责规则', 'Responsibilities'),
    runtimeConfig: c('运行配置', 'Runtime configuration'),
  }
  return (
    <>
      {fields.map((field) => (
        <dl className={css.templateDifference} key={field.field}>
          <dt>
            {labels[field.field]} ·{' '}
            {field.change === 'conflict'
              ? c('需要选择', 'Choice required')
              : field.change === 'keep-local'
                ? c('保留当前定制', 'Keep customization')
                : c('随模板更新', 'Update from template')}
          </dt>
          <dd>
            <small>{c('当前配置', 'Current')}</small>
            <span>{field.current || '—'}</span>
          </dd>
          <dd>
            <small>{c('所选模板', 'Selected template')}</small>
            <span>{field.candidate || '—'}</span>
          </dd>
        </dl>
      ))}
    </>
  )
}
