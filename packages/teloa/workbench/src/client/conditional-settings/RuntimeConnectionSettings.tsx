import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { useI18n } from '../i18n/provider.tsx'
import { useRouteQuery } from '../route-query.ts'
import css from '../SettingsShell.module.css'

export function RuntimeConnectionSettings({ children }: { children: ReactNode }) {
  const { t } = useI18n()
  const detail = useRouteQuery('settings').has('extension')
  return (
    <section className={css.runtimeSurface} aria-label={t('teamCapability.runtime.manage')}>
      <h2 className={css.pageTitle}>{t('teamCapability.runtime.manage')}</h2>
      {!detail && (
        <>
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
        </>
      )}
      <div className={css.nativeSurface}>{children}</div>
    </section>
  )
}
