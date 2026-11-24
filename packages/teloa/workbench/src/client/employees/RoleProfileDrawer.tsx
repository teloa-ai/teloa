import type { ReactNode } from 'react'
import { ContextDrawer } from '../ContextDrawer.tsx'
import css from '../TeamPage.module.css'

export function RoleProfileDrawer({
  title,
  close,
  children,
  headerActions,
}: {
  title: string
  close: () => void
  headerActions?: ReactNode
  children: ReactNode
}) {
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
