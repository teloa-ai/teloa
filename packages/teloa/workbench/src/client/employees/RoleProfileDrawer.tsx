import type { ReactNode } from 'react'
import { ContextDrawer } from '../ContextDrawer.tsx'
import css from '../TeamPage.module.css'

export function RoleProfileDrawer({
  title,
  close,
  children,
}: {
  title: string
  close: () => void
  children: ReactNode
}) {
  return (
    <ContextDrawer titleHidden title={title} close={close} className={css.profileDrawer ?? ''}>
      <div className={css.employeeDrawer}>{children}</div>
    </ContextDrawer>
  )
}
