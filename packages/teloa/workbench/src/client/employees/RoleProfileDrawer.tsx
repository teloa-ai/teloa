import type { ReactNode } from 'react'
import { ContextDrawer } from '../ContextDrawer.tsx'
import css from '../TeamPage.module.css'

export function RoleProfileDrawer({
  title,
  close,
  children,
  headerActions,
  embedded = false,
}: {
  title: string
  close: () => void
  headerActions?: ReactNode
  embedded?: boolean
  children: ReactNode
}) {
  if (embedded)
    return (
      <section className={css.teamPage + ' ' + css.embeddedTeam} aria-label={title}>
        <div className={css.profileActions}>{headerActions}</div>
        {children}
      </section>
    )
  return (
    <ContextDrawer
      titleHidden
      headerActions={headerActions}
      title={title}
      close={close}
      className={css.profileDrawer ?? ''}
    >
      <div className={css.employeeDrawer}>{children}</div>
    </ContextDrawer>
  )
}
