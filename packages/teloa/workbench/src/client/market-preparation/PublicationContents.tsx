import { publicationText, type MarketPackageContents } from '@teloa/protocol'
import { Check } from 'lucide-react'
import { useI18n } from '../i18n/provider.tsx'
import { StaffAvatar } from '../StaffAvatar.tsx'
import {
  COMPOSITION_ROWS,
  composeFromManifest,
  compositionCountText,
  compositionMethodNote,
} from './publication-composition.ts'
import css from '../MarketPage.module.css'

export function PublicationContents({ contents }: { contents: MarketPackageContents }) {
  const { t, locale, number } = useI18n()
  const rows = composeFromManifest(contents)
  if (!rows.length) return null
  return (
    <>
      <h2>{t('market.solution.youGet')}</h2>
      <div className={css.youGet} data-market-contents={contents.manifestDigest}>
        {rows.map((row) => {
          const meta = COMPOSITION_ROWS.find((group) => group.id === row.id)!
          const resources = contents.resources.filter(
            (resource) =>
              meta.kinds.includes(resource.kind) &&
              (row.id !== 'board' || resource.kind !== 'business-view') &&
              (row.id !== 'method' || resource.kind === 'work-template'),
          )
          const title = (r: MarketPackageContents['resources'][number]) =>
            r.translations ? publicationText(r.translations, locale) || r.title : r.title
          const note =
            row.id === 'method'
              ? compositionMethodNote(row.detail, t, number)
              : row.id === 'extension'
                ? t('composition.extension.note')
                : ''
          return (
            <div key={row.id} data-market-composition={row.id}>
              <h3>
                {t(meta.label)}
                <em className={css.solutionGroupQuestion}>{t(meta.question)}</em>
                <span className={css.solutionGroupCount}>
                  {compositionCountText(row, t, number)}
                </span>
              </h3>
              {row.id === 'staff' ? (
                <div className={css.memberCards}>
                  {resources.map((r) => (
                    <span key={r.id}>
                      <StaffAvatar
                        initial={[...title(r)][0] ?? ''}
                        seed={contents.packageId + ':' + r.id}
                        size="md"
                      />
                      <strong>{title(r)}</strong>
                    </span>
                  ))}
                </div>
              ) : (
                <ul>
                  {resources.map((r) => (
                    <li key={r.id}>
                      <Check size={13} aria-hidden="true" />
                      <span>{title(r)}</span>
                      {row.id === 'source' && (
                        <small className={css.solutionResourceType}>
                          {t(
                            r.kind === 'data-source' || r.readOnly
                              ? 'composition.mode.read'
                              : 'composition.mode.write',
                          )}
                          {r.kind === 'execution-tool' && ' · ' + t('composition.mode.approval')}
                        </small>
                      )}
                    </li>
                  ))}
                </ul>
              )}
              {note && <p className={css.solutionGroupNote}>{note}</p>}
            </div>
          )
        })}
      </div>
    </>
  )
}
