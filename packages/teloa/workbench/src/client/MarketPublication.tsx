import { publicationText, type MarketListing, type MarketPackageContents } from '@teloa/protocol'
export { publicationText } from '@teloa/protocol'
import { useI18n } from './i18n/provider.tsx'
import clsx from 'clsx'
import { ArrowLeft, MessageSquare } from 'lucide-react'
import { Fragment, useState } from 'react'
import { useBusinessRead } from './business/read.tsx'
import { useMousePress } from './use-mouse-press.ts'
import { usePrepareAssistantDraft } from './conversation/use-prepare-assistant-draft.ts'
import { teamRequest } from './teams-client.ts'
import {
  composeFromManifest,
  compositionCountText,
} from './market-preparation/publication-composition.ts'
import { PublicationContents } from './market-preparation/PublicationContents.tsx'
import { MarketTeamCard } from './MarketDirectoryLayout.tsx'
import { ContextDrawer } from './ContextDrawer.tsx'
import { ToolbarIconButton } from './skills/ToolbarIconButton.tsx'
import catalog from './market-reviews/MarketCatalogSection.module.css'
import css from './MarketPage.module.css'
import rows from './MarketUnifiedList.module.css'
import { PublicationReviews } from './market-reviews/PublicationReviews.tsx'
import type { MarketReviewAccess } from './market-reviews/port.ts'

interface PublicationList {
  entries: MarketListing[]
  target: (entry: MarketListing) => string
  select: (detail: string) => void
}
export function MarketPublicationCards({ entries, target, select }: PublicationList) {
  const { t, locale } = useI18n()
  return entries.map((entry) => (
    <MarketTeamCard
      key={entry.id + '@' + entry.version}
      id={entry.id}
      target={target(entry)}
      title={publicationText(entry.title, locale)}
      description={publicationText(entry.summary, locale)}
      credit={
        t('market.catalog.solution.version') +
        ' ' +
        entry.version +
        ' · ' +
        t(
          entry.compatibility === 'adapted'
            ? 'market.compatibility.adapted'
            : 'market.compatibility.browse',
        )
      }
      action={t(
        entry.compatibility === 'adapted' ? 'market.primary.add' : 'market.catalog.official.view',
      )}
      open={() => select(target(entry))}
    />
  ))
}
export function MarketPublicationRows({ entries: visible, target, select }: PublicationList) {
  const { t, locale } = useI18n()
  if (!visible.length) return null
  return (
    <ul className={rows.rows}>
      {visible.map((entry) => (
        <li
          className={rows.row}
          key={entry.id + '@' + entry.version}
          data-teloa-catalog-entry={entry.id}
        >
          <button
            type="button"
            className={rows.rowButton}
            data-market-target={target(entry)}
            onClick={() => select(target(entry))}
          >
            <span className={rows.rowMain}>
              <span className={rows.rowTop}>
                <strong className={rows.rowTitle}>{publicationText(entry.title, locale)}</strong>
              </span>
              <span className={rows.rowSummary}>{publicationText(entry.summary, locale)}</span>
              <span className={rows.rowFacts}>
                {t('market.catalog.solution.version')} {entry.version} ·{' '}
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
  scope,
  back,
  add,
  reviews,
}: {
  entry: MarketListing
  scope: string
  back: () => void
  add: () => void
  reviews?: MarketReviewAccess
}) {
  const { t, locale, number } = useI18n()
  const title = publicationText(entry.title, locale)
  const showContents = entry.kind === 'solution' || entry.kind === 'dashboard'
  const [revision, reload] = useState(0)
  const detailsPress = useMousePress()
  const contentsPath = showContents
    ? '/api/catalog/publications/' +
      encodeURIComponent(entry.id) +
      '/versions/' +
      encodeURIComponent(entry.version) +
      '/contents?' +
      new URLSearchParams({ digest: entry.digest })
    : null
  const read = useBusinessRead<{ contents: MarketPackageContents | null }>(contentsPath, revision)
  const contents = read.data?.contents
  const draft = usePrepareAssistantDraft(scope)
  function ask() {
    if (!contents || !contentsPath) return
    const verify = async (signal: AbortSignal) => {
      const live = await teamRequest<{ contents: MarketPackageContents | null }>(
        contentsPath,
        'GET',
        undefined,
        signal,
      ).then(
        (result) => result.contents,
        () => null,
      )
      if (
        !live ||
        live.id !== entry.id ||
        live.version !== entry.version ||
        live.digest !== entry.digest ||
        live.manifestDigest !== contents.manifestDigest ||
        live.treeDigest !== contents.treeDigest
      ) {
        throw new Error(t('market.catalog.solution.unavailable'))
      }
    }
    void draft.prepare(
      [
        t('market.solution.askFitDraft', { name: title }),
        entry.id + '@' + entry.version + ' · SHA-256 ' + entry.digest,
        publicationText(entry.summary, locale),
        t('market.solution.youGet') +
          '\n' +
          composeFromManifest(contents)
            .map((row) => compositionCountText(row, t, number))
            .join(' · '),
      ].join('\n\n'),
      verify,
    )
  }
  const groups = [
    ['now', 'market.catalog.official.capabilitiesNow'],
    ['needs', 'market.catalog.official.capabilitiesNeeds'],
    ['permissions', 'market.catalog.official.capabilitiesPermissions'],
  ] as const
  return (
    <ContextDrawer title={title} titleHidden close={back} className={catalog.detailDrawer ?? ''}>
      <section className={catalog.section}>
        <article className={clsx(css.detail, css.industryDetail)}>
          <ToolbarIconButton
            className={catalog.backLink}
            label={t('market.back')}
            icon={ArrowLeft}
            onClick={back}
          />
          <header className={css.solutionHero}>
            <h1 data-catalog-detail-title>{title}</h1>
            <p>{publicationText(entry.summary, locale)}</p>
            <p>
              {t(
                entry.compatibility === 'adapted'
                  ? 'market.compatibility.adapted'
                  : 'market.compatibility.browse',
              )}
            </p>
            <button
              type="button"
              className={css.primaryAction}
              disabled={entry.compatibility !== 'adapted'}
              onClick={add}
            >
              {t('market.primary.add')}
            </button>
            {entry.kind === 'solution' && (
              <button type="button" disabled={!contents || draft.busy} onClick={ask}>
                <MessageSquare size={13} aria-hidden="true" />
                {t('market.solution.askFit')}
              </button>
            )}
          </header>
          {draft.problem && <p role="alert">{draft.problem}</p>}
          {draft.conflict && (
            <div role="status">
              <p>{t('companion.quick.kept')}</p>
              <button type="button" disabled={draft.busy} onClick={draft.append}>
                {t('mcp.setup.append')}
              </button>
              <button type="button" onClick={draft.cancel}>
                {t('market.common.cancel')}
              </button>
            </div>
          )}
          {showContents && !read.data && !read.error && (
            <p role="status">{t('market.catalog.solution.loading')}</p>
          )}
          {showContents && (read.error || read.data?.contents === null) && (
            <p role={read.error ? 'alert' : 'status'}>
              {t('market.catalog.solution.unavailable')}
              {read.error && (
                <button type="button" onClick={() => reload((n) => n + 1)}>
                  {t('market.catalog.official.retry')}
                </button>
              )}
            </p>
          )}
          {contents && <PublicationContents contents={contents} />}
          <details className={css.provenance}>
            <summary {...detailsPress}>{t('market.catalog.official.sourceDetails')}</summary>
            <dl>
              <dt>{t('market.catalog.solution.version')}</dt>
              <dd>
                {entry.id}@{entry.version}
              </dd>
              {entry.license && (
                <>
                  <dt>{t('market.catalog.license')}</dt>
                  <dd>{entry.license}</dd>
                </>
              )}
              {groups.map(([id, label]) => {
                const values = entry.capabilities?.[id]
                return values?.length ? (
                  <Fragment key={id}>
                    <dt>{t(label)}</dt>
                    <dd>
                      <ul>
                        {values.map((value, index) => (
                          <li key={index}>{publicationText(value, locale)}</li>
                        ))}
                      </ul>
                    </dd>
                  </Fragment>
                ) : null
              })}
              <dt>{t('market.compatibility.review')}</dt>
              <dd>
                {[entry.review.status, entry.review.reviewer, entry.review.reviewedAt]
                  .filter(Boolean)
                  .join(' · ')}
              </dd>
              <dt>SHA-256</dt>
              <dd className={catalog.mono}>{entry.digest}</dd>
            </dl>
          </details>
          <PublicationReviews entryId={entry.id} access={reviews} />
        </article>
      </section>
    </ContextDrawer>
  )
}
