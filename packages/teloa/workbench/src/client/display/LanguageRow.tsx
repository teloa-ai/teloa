import { useState } from 'react'
import { IconChevronDownOutlineRegular } from '../conversation/primitives/icons/index.tsx'
import { Menu } from '../conversation/primitives/Menu.tsx'
import css from './LanguageRow.module.css'
type LanguageProps = {
  title: string
  active: string
  options: readonly { id: string; label: string }[]
  setLocale: (value: string) => void
}

/**
 * Render the Language row.
 * @param props - composed slot props.
 * @returns the row element tree.
 */
export function LanguageRow({ title, setLocale, active, options }: LanguageProps) {
  const [open, setOpen] = useState(false)
  const activeLabel = options.find((o) => o.id === active)?.label ?? active

  return (
    <div className={css.row}>
      <div className={css.rowText}>
        <div className={css.title}>{title}</div>
      </div>
      <Menu
        open={open}
        onClose={() => {
          setOpen(false)
        }}
        items={options.map((o) => ({ id: o.id, label: o.label }))}
        selectedId={active}
        onSelect={(id) => {
          setLocale(id)
          setOpen(false)
        }}
        align="end"
        portal
        anchor={
          <button
            type="button"
            className={css.selector}
            aria-label={title}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => {
              setOpen((v) => !v)
            }}
          >
            {activeLabel}
            <IconChevronDownOutlineRegular className={css.chevron} />
          </button>
        }
      />
    </div>
  )
}
