import clsx from 'clsx'
import type {
  MarketCategoryConfiguration,
  MarketCategoryDefinition,
  MarketTaxonomyDimension,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { categoryLabel, type CategoryFilter, type ClassifiedRow } from './classification.ts'
import css from '../MarketUnifiedList.module.css'

interface FilterOption {
  key: string
  label: string
  count?: string
}
function FilterRow({
  label,
  aria,
  sub,
  options,
  selected,
  choose,
}: {
  label: string
  aria: string
  sub?: boolean
  options: FilterOption[]
  selected: string
  choose: (key: string) => void
}) {
  if (options.length <= 1) return null
  return (
    <div className={clsx(css.filterRow, sub && css.filterRowSub)} role="group" aria-label={aria}>
      <span className={css.filterLabel} aria-hidden="true">
        {label}
      </span>
      <div className={css.chips}>
        {options.map(({ key, label, count }) => (
          <button
            key={key}
            type="button"
            aria-pressed={selected === key}
            onClick={() => choose(key)}
          >
            {label}
            {count !== undefined && <span>{count}</span>}
          </button>
        ))}
      </div>
      <select
        className={css.filterSelect}
        aria-label={aria}
        value={selected}
        onChange={(e) => choose(e.target.value)}
      >
        {options.map(({ key, label, count }) => (
          <option key={key} value={key}>
            {count === undefined ? label : label + ' · ' + count}
          </option>
        ))}
      </select>
    </div>
  )
}
export function MarketFilterBar({
  configuration,
  rows,
  filter,
  choose,
}: {
  configuration: MarketCategoryConfiguration
  rows: ClassifiedRow[]
  filter: CategoryFilter
  choose: (filter: CategoryFilter) => void
}) {
  const { t, locale, number } = useI18n()
  const { industry, fn } = filter
  const counts = { industries: new Map<string, number>(), functions: new Map<string, number>() }
  function count(words: string[], totals: Map<string, number>) {
    for (const key of words) totals.set(key, (totals.get(key) ?? 0) + 1)
  }
  for (const row of rows) {
    if (!fn || row.functions.includes(fn)) count(row.industries, counts.industries)
    if (!industry || row.industries.includes(industry)) count(row.functions, counts.functions)
  }
  const industries = configuration.industries.filter((r) => r.enabled)
  const known = new Set(industries.map((r) => r.key))
  const roots = industries.filter((r) => !r.key.includes('/') || !known.has(r.key.split('/')[0]!))
  const root = industry?.split('/')[0],
    parent = industries.find((r) => r.key === root)
  const children = parent ? industries.filter((r) => r.key.startsWith(parent.key + '/')) : []
  function options(
    dimension: MarketTaxonomyDimension,
    items: MarketCategoryDefinition[],
    selected: string | null,
    all = '',
  ): FilterOption[] {
    return [
      { key: all, label: t('market.catalog.official.taxonomyAll') },
      ...items.flatMap((item) => {
        const total = counts[dimension].get(item.key) ?? 0
        return total || item.key === selected
          ? [{ key: item.key, label: categoryLabel(dimension, item, locale), count: number(total) }]
          : []
      }),
    ]
  }
  const selectedRoot = parent?.key ?? industry ?? ''
  return (
    <div className={css.filterBar}>
      <FilterRow
        label={t('market.catalog.official.taxonomyIndustryLabel')}
        aria={t('market.catalog.official.taxonomyIndustryAria')}
        options={options('industries', roots, selectedRoot)}
        selected={selectedRoot}
        choose={(key) => choose({ industry: key || null, fn })}
      />
      {parent && (
        <FilterRow
          sub
          label={categoryLabel('industries', parent, locale)}
          aria={categoryLabel('industries', parent, locale)}
          options={options('industries', children, industry, parent.key)}
          selected={industry ?? parent.key}
          choose={(key) => choose({ industry: key, fn })}
        />
      )}
      <FilterRow
        label={t('market.catalog.official.taxonomyFunctionLabel')}
        aria={t('market.catalog.official.taxonomyFunctionAria')}
        options={options(
          'functions',
          configuration.functions.filter((r) => r.enabled),
          fn,
        )}
        selected={fn ?? ''}
        choose={(key) => choose({ industry, fn: key || null })}
      />
    </div>
  )
}
