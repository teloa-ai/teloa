import type { ReactNode } from 'react'
import { Clock3, Folder, Waypoints } from 'lucide-react'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { EvidenceList, type EvidenceEntry } from '../artifacts/EvidenceList.tsx'
import { useI18n } from '../i18n/provider.tsx'
import css from './AttentionDecisionCard.module.css'

/** The original attention card, populated by the source that owns this decision. */
export function AttentionDecisionCard({
  id,
  sourceName,
  scopeName,
  occurred,
  request,
  basis,
  next,
  evidence,
  children,
}: {
  id: string
  sourceName: string
  scopeName: string
  occurred: string
  request?: { title: string; targets: string[] } | undefined
  basis?: string | null | undefined
  next?: string | null | undefined
  evidence?: EvidenceEntry[] | undefined
  children: ReactNode
}) {
  const { t } = useI18n()
  return (
    <div className={css.card} id={id}>
      {request && (
        <section className={css.request} aria-label={t('attention.request.title')}>
          <h3>{request.title}</h3>
          {request.targets.length > 0 && (
            <div>
              <span>{t('attention.request.targets')}</span>
              <ul>
                {request.targets.map((target) => (
                  <li key={target}>{target}</li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}
      <dl className={css.rows}>
        <div>
          <dt>{t('attention.row.source')}</dt>
          <dd>
            <span className={css.badges}>
              <span className={css.metadata}>
                <Waypoints size={13} aria-hidden />
                {sourceName}
              </span>
              <span className={css.metadata}>
                <Folder size={13} aria-hidden />
                {scopeName}
              </span>
              <span className={css.metadata}>
                <Clock3 size={13} aria-hidden />
                {occurred}
              </span>
            </span>
          </dd>
        </div>
        {basis && (
          <div>
            <dt>{t('attention.row.basis')}</dt>
            <dd>
              <MarkdownPreview markdown={basis} images={false} />
            </dd>
          </div>
        )}
        {next && (
          <div>
            <dt>{t('attention.row.next')}</dt>
            <dd>{next}</dd>
          </div>
        )}
      </dl>
      {evidence?.length ? <EvidenceList entries={evidence} compact /> : null}
      {children}
    </div>
  )
}
