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

export const marketKindLabels = {
  teams: 'market.primary.teams',
  employees: 'navigation.v2.colleagues',
  apps: 'market.modules.apps',
  skill: 'composition.row.skill',
  knowledge: 'market.presentation.category.knowledge',
  'data-source': 'business.scope.stat.sources',
  'work-template': 'market.industry.saved.group.tasks',
  plan: 'continuous.v2.title',
  'object-type': 'market.modules.objectTypes',
  'business-view': 'market.modules.views',
  'business-action': 'market.modules.actions',
  dashboard: 'market.modules.dashboards',
  plugin: 'market.modules.extensions',
  model: 'market.presentation.category.model',
  all: 'common.all',
} as const satisfies Record<MarketBrowseKind, string>
export function MarketModuleNavigation({
  kind,
  select,
}: {
  kind: MarketBrowseKind
  select: (kind: MarketBrowseKind) => void
}) {
  const { t } = useI18n()
  return (
    <nav className={css.navigation} aria-label={t('market.category.aria')}>
      <div className={css.desktop}>
        {marketNavigation.map((value) => (
          <button
            type="button"
            key={value}
            aria-current={kind === value ? 'page' : undefined}
            onClick={() => select(value)}
          >
            {t(marketKindLabels[value])}
          </button>
        ))}
      </div>
      <label className={css.mobile}>
        {t('market.catalog.resourceType')}
        <select
          value={marketNavigation.some((value) => value === kind) ? kind : ''}
          onChange={(event) => select(event.target.value as MarketBrowseKind)}
        >
          {!marketNavigation.some((value) => value === kind) && (
            <option value="" disabled>
              {t('market.modules.chooseType')}
            </option>
          )}
          {marketNavigation.map((value) => (
            <option key={value} value={value}>
              {t(marketKindLabels[value])}
            </option>
          ))}
        </select>
      </label>
    </nav>
  )
}
