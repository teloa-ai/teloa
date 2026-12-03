import { useId, type ReactNode } from 'react'
import { IconChevronDownOutlineRegular } from '../conversation/primitives/icons/index.tsx'
import css from './PluginInventorySettingsTab.module.css'

export function ComponentGroup({
  title,
  subtitle,
  tools,
  open,
  toggle,
  children,
}: {
  title: string
  subtitle?: string | undefined
  tools?: ReactNode
  open: boolean
  toggle: () => void
  children: ReactNode
}) {
  const id = useId()
  return (
    <section className={css.group}>
      <div className={css.groupTitleRow}>
        <button
          type="button"
          className={css.groupToggle}
          aria-controls={id}
          aria-expanded={open}
          onClick={toggle}
        >
          <IconChevronDownOutlineRegular className={css.chevron} size={12} aria-hidden="true" />
          <span className={css.groupTitle}>{title}</span>
        </button>
        {tools}
      </div>
      {subtitle && <p className={css.groupSub}>{subtitle}</p>}
      <div id={id} hidden={!open}>
        {open && children}
      </div>
    </section>
  )
}
