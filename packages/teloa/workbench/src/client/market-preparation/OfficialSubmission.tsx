import { Send } from 'lucide-react'
import { useI18n } from '../i18n/provider.tsx'
import css from '../resource-drafts/TemplateShareDrawer.module.css'

/** The official directory reviews author-submitted pull requests. This link carries no package data. */
export function OfficialSubmission() {
  const { t } = useI18n()
  return (
    <details className={css.disclosure}>
      <summary>
        <Send size={16} aria-hidden />
        {t('templateShare.submit')}
      </summary>
      <div className={css.detailContent}>
        <p>{t('resourceDraft.officialSubmission')}</p>
        <a
          href="https://github.com/teloa-ai/marketplace/blob/main/CONTRIBUTING.md"
          target="_blank"
          rel="noopener noreferrer"
        >
          {t('resourceDraft.openSubmissionGuide')}
        </a>
      </div>
    </details>
  )
}
