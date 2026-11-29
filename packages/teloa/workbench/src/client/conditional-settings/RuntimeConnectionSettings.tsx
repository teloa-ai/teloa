import { ChevronRight } from 'lucide-react'
import { useI18n } from '../i18n/provider.tsx'
import css from '../SettingsShell.module.css'

export function RuntimeConnectionSettings() {
  const { t } = useI18n()
  return (
    <section className={css.runtimeSurface} aria-label={t('teamCapability.runtime.manage')}>
      <h2 className={css.pageTitle}>{t('teamCapability.runtime.manage')}</h2>
      <p className={css.sectionPurpose}>{t('settings.runtime.purpose')}</p>
      <details className={css.webPolicy}>
        <summary>
          <ChevronRight size={14} aria-hidden />
          {t('webAccess.settings.title')}
        </summary>
        <div>
          <p role="status">{t('webAccess.settings.unavailable')}</p>
        </div>
      </details>
    </section>
  )
}
