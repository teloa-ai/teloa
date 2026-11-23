import { publicationText, type MarketListing } from '@teloa/protocol'
export { publicationText } from '@teloa/protocol'
import { useI18n } from './i18n/provider.tsx'
import clsx from 'clsx'
import { MarketTeamCard } from './MarketDirectoryLayout.tsx'
import type { MarketBrowseKind } from './MarketModuleNavigation.tsx'
import css from './MarketPage.module.css'
import rows from './MarketUnifiedList.module.css'
import { PublicationReviews } from './market-reviews/PublicationReviews.tsx'
import type { MarketReviewAccess } from './market-reviews/port.ts'

const categories: Record<string, MarketBrowseKind> = {
  solution: 'teams',
  role: 'employees',
  connector: 'apps',
  skill: 'skill',
  dashboard: 'dashboard',
  model: 'model',
}
export function MarketPublicationRows({
  entries,
  kind,
  search,
  select,
}: {
  entries: MarketListing[]
  kind: MarketBrowseKind
  search: string
  select: (entry: MarketListing) => void
}) {
  const { t, locale } = useI18n()
  const visible = entries.filter(
    (e) =>
      (kind === 'all' || kind === categories[e.kind]) &&
      [e.id, e.version, publicationText(e.title, locale), publicationText(e.summary, locale)]
        .join(' ')
        .toLocaleLowerCase()
        .includes(search.trim().toLocaleLowerCase()),
  )
  if (!visible.length) return null
  if (kind === 'teams')
    return (
      <ul className={clsx(rows.grid, rows.cards)}>
        {visible.map((entry) => (
          <MarketTeamCard
            key={entry.id + '@' + entry.version}
            id={entry.id}
            title={publicationText(entry.title, locale)}
            description={publicationText(entry.summary, locale)}
            credit={
              entry.id +
              ' · ' +
              entry.version +
              ' · ' +
              t(
                entry.compatibility === 'adapted'
                  ? 'market.compatibility.adapted'
                  : 'market.compatibility.browse',
              )
            }
            action={t(
              entry.compatibility === 'adapted'
                ? 'market.primary.add'
                : 'market.catalog.official.view',
            )}
            open={() => select(entry)}
          />
        ))}
      </ul>
    )
  return (
    <ul className={rows.rows}>
      {visible.map((entry) => (
        <li
          className={rows.row}
          key={entry.id + '@' + entry.version}
          data-teloa-catalog-entry={entry.id}
        >
          <button type="button" className={rows.rowButton} onClick={() => select(entry)}>
            <span className={rows.rowMain}>
              <span className={rows.rowTop}>
                <strong className={rows.rowTitle}>{publicationText(entry.title, locale)}</strong>
              </span>
              <span className={rows.rowSummary}>{publicationText(entry.summary, locale)}</span>
              <span className={rows.rowFacts}>
                {entry.id} · {entry.version} ·{' '}
                {t(
                  entry.compatibility === 'adapted'
                    ? 'market.compatibility.adapted'
                    : 'market.compatibility.browse',
                )}
              </span>
            </span>
          </button>
        </li>
      ))}
    </ul>
  )
}
export function MarketPublicationDetail({
  entry,
  back,
  add,
  reviews,
}: {
  entry: MarketListing
  back: () => void
  add: () => void
  reviews?: MarketReviewAccess
}) {
  const { t, locale } = useI18n()
  return (
    <>
      <button type="button" onClick={back}>
        {t('market.back')}
      </button>
      <header className={css.solutionHero}>
        <h1>{publicationText(entry.title, locale)}</h1>
        <p>{publicationText(entry.summary, locale)}</p>
        <p>
          {entry.id} · {entry.version}
        </p>
        <p>
          {t('market.compatibility.review')} ·{' '}
          {[entry.review.status, entry.review.reviewer, entry.review.reviewedAt]
            .filter(Boolean)
            .join(' · ')}
        </p>
        <p>
          {t(
            entry.compatibility === 'adapted'
              ? 'market.compatibility.adapted'
              : 'market.compatibility.browse',
          )}
        </p>
        <button type="button" disabled={entry.compatibility !== 'adapted'} onClick={add}>
          {t('market.primary.add')}
        </button>
      </header>
      <PublicationReviews entryId={entry.id} access={reviews} />
    </>
  )
}
