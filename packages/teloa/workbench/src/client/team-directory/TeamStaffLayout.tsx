import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useI18n } from '../i18n/provider.tsx'
import base from '../work/TaskPage.module.css'
import home from './BusinessHome.module.css'
import css from './TeamStaff.module.css'

export function TeamStaffLayout({
  entry,
  children,
}: {
  entry: string | null
  children: ReactNode
}) {
  const page = useRef<HTMLElement>(null)
  useLayoutEffect(() => {
    const root = page.current
    if (!root) return
    root.scrollTop = 0
    if (entry && !root.querySelector('dialog[open]'))
      root.querySelector('h1')?.focus({ preventScroll: true })
  }, [entry])
  return (
    <section
      ref={page}
      className={[base.page, css.workspace, css.controls].join(' ')}
      data-team-staff
    >
      <div className={home.container + ' ' + css.content}>{children}</div>
    </section>
  )
}

export function TeamStaffContext({ focused, children }: { focused: boolean; children: ReactNode }) {
  const { t } = useI18n()
  if (!focused) return <>{children}</>
  return (
    <details className={css.related}>
      <summary>{t('teamDirectory.rosterAndReadiness')}</summary>
      <div>{children}</div>
    </details>
  )
}
