import { useId, useState } from 'react'
import type { DisplayFontRole, DisplayPreferences } from '@teloa/protocol'
import type { ThemeKey } from './theme-locales.ts'
import { FontFamilyRow } from './FontFamilyRow.tsx'
import { FontSizeRow, type FontSizeRowExpander } from './FontSizeRow.tsx'
import css from './FontSettingsGroup.module.css'
type FontSettingsProps = {
  t: (key: ThemeKey) => string
  preferences: DisplayPreferences
  setFontSize: (role: DisplayFontRole, size: number) => void
  setFontFamily: (role: DisplayFontRole, value: string) => void
}

/**
 * Render the text font-size row and its expandable font settings.
 * @param props - composed slot props.
 * @returns the text size row and, when expanded, the font rows.
 */
export function FontSettingsGroup({ setFontFamily, setFontSize, ...shared }: FontSettingsProps) {
  const [open, setOpen] = useState(false)
  const regionId = useId()
  const family = (role: DisplayFontRole) => (
    <FontFamilyRow
      {...shared}
      role={role}
      setFontFamily={(value) => {
        setFontFamily(role, value)
      }}
    />
  )
  const size = (role: DisplayFontRole, expander?: FontSizeRowExpander) => (
    <FontSizeRow
      {...shared}
      role={role}
      expander={expander}
      setFontSize={(px) => {
        setFontSize(role, px)
      }}
    />
  )
  return (
    <div className={css.group}>
      {size('text', {
        open,
        controls: regionId,
        onToggle: () => {
          setOpen((value) => !value)
        },
      })}
      {open && (
        <div id={regionId}>
          {family('text')}
          {family('code')}
          {size('code')}
          {family('terminal')}
          {size('terminal')}
        </div>
      )}
    </div>
  )
}
