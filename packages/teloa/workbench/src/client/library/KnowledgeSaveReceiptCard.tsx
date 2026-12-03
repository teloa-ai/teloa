import { ChecksumDetails } from '../display/ChecksumDetails.tsx'
import type { FixedMaterialRef } from '@teloa/protocol'
import { CheckCircle2, FolderOpen } from 'lucide-react'
import { useI18n } from '../i18n/provider.tsx'
import css from './KnowledgeSaveReceiptCard.module.css'

export function KnowledgeSaveReceiptCard({
  edition,
}: {
  edition: FixedMaterialRef & { title: string }
}) {
  const { t } = useI18n()
  const target = new URLSearchParams({ id: edition.documentId, version: String(edition.version) })
  return (
    <section className={css.card} aria-label={t('material.message.receipt')}>
      <header>
        <CheckCircle2 size={16} aria-hidden="true" />
        <strong>{t('knowledgeReceipt.heading.active')}</strong>
      </header>
      <h4>{edition.title}</h4>
      <dl>
        <dt>{t('material.version')}</dt>
        <dd>v{edition.version}</dd>
      </dl>
      <ChecksumDetails digest={edition.digest} />
      <div className={css.actions}>
        <a href={'#materials?' + target}>
          <FolderOpen size={14} aria-hidden="true" />
          {t('material.message.openMaterial')}
        </a>
      </div>
    </section>
  )
}
