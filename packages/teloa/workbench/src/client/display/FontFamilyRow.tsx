import { Input } from '../conversation/primitives/Input.tsx'
import {
  normalizeDisplayFont,
  type DisplayFontRole,
  type DisplayPreferences,
} from '@teloa/protocol'
import type { ThemeKey } from './theme-locales.ts'
import rowCss from './FontSizeRow.module.css'
import css from './FontFamilyRow.module.css'
type FamilyProps = {
  t: (key: ThemeKey) => string
  preferences: DisplayPreferences
  role: DisplayFontRole
  setFontFamily: (value: string) => void
}

/**
 * Render one font-family row.
 * @param props - composed slot props.
 * @returns the row element tree.
 */
export function FontFamilyRow({ t, role, setFontFamily, preferences }: FamilyProps) {
  const value = preferences[role].family
  const title = t(`fontFamily.${role}.title`)
  const commit = (input: HTMLInputElement): void => {
    input.value = normalizeDisplayFont(input.value)
    setFontFamily(input.value)
  }
  return (
    <div className={rowCss.row}>
      <div className={rowCss.rowText}>
        <div className={rowCss.title}>{title}</div>
        <div className={rowCss.desc}>{t(`fontFamily.${role}.description`)}</div>
      </div>
      <Input
        key={value}
        className={css.field as string}
        defaultValue={value}
        placeholder={t('fontFamily.placeholder')}
        aria-label={title}
        spellCheck={false}
        autoComplete="off"
        onBlur={(event) => {
          commit(event.currentTarget)
        }}
        maxLength={200}
        onKeyDown={(event) => {
          // oxlint-disable-next-line typescript/no-deprecated -- Some IMEs report composition only through keyCode 229.
          if (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229) return
          if (event.key === 'Enter') event.currentTarget.blur()
        }}
      />
    </div>
  )
}
