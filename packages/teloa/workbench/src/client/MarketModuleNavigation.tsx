import { useI18n } from './i18n/provider.js'
export const marketNavigation = [
  'teams',
  'employees',
  'apps',
  'skill',
  'knowledge',
  'data-source',
  'work-template',
  'plan',
  'object-type',
  'business-view',
  'business-action',
  'dashboard',
  'plugin',
  'model',
  'all',
] as const
export type MarketBrowseKind = (typeof marketNavigation)[number]
import css from './MarketModuleDirectory.module.css'

const names = {
  teams: ['AI 团队', 'AI teams'],
  employees: ['员工', 'Employees'],
  apps: ['应用', 'Applications'],
  skill: ['技能', 'Skills'],
  knowledge: ['知识', 'Knowledge'],
  'data-source': ['数据源', 'Data sources'],
  'work-template': ['任务模板', 'Task templates'],
  plan: ['自动化', 'Automations'],
  'object-type': ['对象类型', 'Object types'],
  'business-view': ['业务视图', 'Business views'],
  'business-action': ['业务动作', 'Business actions'],
  dashboard: ['业务页面／看板', 'Pages / dashboards'],
  plugin: ['平台扩展', 'Platform extensions'],
  model: ['模型', 'Models'],
  all: ['全部', 'All'],
} as const
export function marketModuleLabel(kind: keyof typeof names, locale: string) {
  return names[kind][locale.startsWith('zh') ? 0 : 1]
}
export function MarketModuleNavigation({
  kind,
  select,
}: {
  kind: MarketBrowseKind
  select: (kind: MarketBrowseKind) => void
}) {
  const { locale, t } = useI18n(),
    current = kind
  return (
    <nav className={css.navigation} aria-label={t('market.category.aria')}>
      <div className={css.desktop}>
        {marketNavigation.map((value) => (
          <button
            type="button"
            key={value}
            aria-current={current === value ? 'page' : undefined}
            onClick={() => select(value)}
          >
            {marketModuleLabel(value, locale)}
          </button>
        ))}
      </div>
      <label className={css.mobile}>
        {locale.startsWith('zh') ? '资源类型' : 'Resource type'}
        <select
          value={marketNavigation.some((value) => value === current) ? current : ''}
          onChange={(event) => select(event.target.value as MarketBrowseKind)}
        >
          {!marketNavigation.some((value) => value === current) && (
            <option value="" disabled>
              {locale.startsWith('zh') ? '选择类型' : 'Select a type'}
            </option>
          )}
          {marketNavigation.map((value) => (
            <option key={value} value={value}>
              {marketModuleLabel(value, locale)}
            </option>
          ))}
        </select>
      </label>
    </nav>
  )
}
