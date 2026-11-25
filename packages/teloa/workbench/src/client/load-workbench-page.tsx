import { lazy, type ComponentType } from 'react'
import { useI18n } from './i18n/provider.tsx'
import css from './GuestWorkbench.module.css'

function PageUnavailable() {
  const { t } = useI18n()
  return (
    <section className={css.notice} role="alert">
      <p>{t('workbench.pageUnavailable')}</p>
      <button type="button" onClick={() => window.location.reload()}>
        {t('common.retry')}
      </button>
    </section>
  )
}

export function loadWorkbenchPage<Props extends object>(
  load: () => Promise<{ default: ComponentType<Props> }>,
) {
  return lazy(async () => {
    try {
      return await load()
    } catch (error) {
      // Browsers cache a failed module fetch for this document. Reloading fetches the current manifest.
      if (
        error instanceof Error &&
        /error loading dynamically imported module|failed to fetch dynamically imported module|importing a module script failed|unable to preload css for/i.test(
          error.message,
        )
      )
        return { default: PageUnavailable }
      throw error
    }
  })
}
