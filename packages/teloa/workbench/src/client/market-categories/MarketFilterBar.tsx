import type { ReactNode } from 'react'
import clsx from 'clsx'
import type {
  MarketCategoryConfiguration,
  MarketCategoryDefinition,
  MarketTaxonomyDimension,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { categoryLabel, type CategoryFilter, type ClassifiedRow } from './classification.ts'
import css from '../MarketUnifiedList.module.css'

function FilterRow({
  label,
  aria,
  sub,
  children,
}: {
  label: string
  aria: string
  sub?: boolean
  children: ReactNode
}) {
  return (
    <div className={clsx(css.filterRow, sub && css.filterRowSub)} role="group" aria-label={aria}>
      <span className={css.filterLabel} aria-hidden="true">
        {label}
      </span>
      <div className={css.chips}>{children}</div>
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
  function buttons(
    dimension: MarketTaxonomyDimension,
    options: MarketCategoryDefinition[],
    rootRow = false,
  ) {
    const selected = dimension === 'functions' ? fn : industry
    return options.flatMap((r) => {
      const active = selected === r.key || !!(rootRow && selected?.startsWith(r.key + '/'))
      const total = counts[dimension].get(r.key) ?? 0
      if (!total && !active) return []
      return [
        <button
          type="button"
          key={r.key}
          aria-pressed={active}
          onClick={() =>
            choose(dimension === 'functions' ? { industry, fn: r.key } : { industry: r.key, fn })
          }
        >
          {categoryLabel(dimension, r, locale)}
          <span>{number(total)}</span>
        </button>,
      ]
    })
  }
  const sectors = buttons('industries', roots, true),
    purposes = buttons(
      'functions',
      configuration.functions.filter((r) => r.enabled),
    )
  const sub = buttons('industries', children)
  return (
    <div className={css.filterBar}>
      {!!sectors.length && (
        <FilterRow
          label={t('market.catalog.official.taxonomyIndustryLabel')}
          aria={t('market.catalog.official.taxonomyIndustryAria')}
        >
          <button
            type="button"
            aria-pressed={industry === null}
            onClick={() => choose({ industry: null, fn })}
          >
            {t('market.catalog.official.taxonomyAll')}
          </button>
          {sectors}
        </FilterRow>
      )}
      {parent && !!sub.length && (
        <FilterRow
          label={categoryLabel('industries', parent, locale)}
          aria={categoryLabel('industries', parent, locale)}
          sub
        >
          <button
            type="button"
            aria-pressed={industry === parent.key}
            onClick={() => choose({ industry: parent.key, fn })}
          >
            {t('market.catalog.official.taxonomyAll')}
          </button>
          {sub}
        </FilterRow>
      )}
      {!!purposes.length && (
        <FilterRow
          label={t('market.catalog.official.taxonomyFunctionLabel')}
          aria={t('market.catalog.official.taxonomyFunctionAria')}
        >
          <button
            type="button"
            aria-pressed={fn === null}
            onClick={() => choose({ industry, fn: null })}
          >
            {t('market.catalog.official.taxonomyAll')}
          </button>
          {purposes}
        </FilterRow>
      )}
    </div>
  )
}
