import { BadgeCheck } from 'lucide-react'
import type { TeamPreview } from '@teloa/protocol'
import { ChecksumDetails } from '../display/ChecksumDetails.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { MarketEntryArt } from '../MarketEntryArt.tsx'
import css from './TeamPackageDetail.module.css'

export function TeamPackageHeader({
  pack,
  description,
}: {
  pack: TeamPreview
  description?: string | undefined
}) {
  const { t } = useI18n()
  const review =
    pack.review === 'bundled'
      ? 'matchesBundled'
      : pack.review === 'reviewed'
        ? 'matchesReviewed'
        : 'unreviewed'
  return (
    <header className={css.header}>
      <MarketEntryArt kind="teams" catalogId={pack.key} />
      <div className={css.identity}>
        <div className={css.titleRow}>
          <h1>{pack.title}</h1>
          {!pack.unavailablePlugins?.length && (
            <span className={css.compatible}>
              <BadgeCheck size={14} aria-hidden="true" />
              {t('market.compatibility.adapted')}
            </span>
          )}
        </div>
        {description && <p>{description}</p>}
        <div className={css.provenance}>
          <span>
            {pack.source} · v{pack.version}
          </span>
          <span>
            {t(
              pack.origin === 'file'
                ? 'market.preparation.localFile'
                : 'market.preparation.officialCatalog',
            )}{' '}
            · {t(`market.preparation.${review}`)}
          </span>
          <ChecksumDetails digest={pack.digest} />
        </div>
      </div>
    </header>
  )
}
