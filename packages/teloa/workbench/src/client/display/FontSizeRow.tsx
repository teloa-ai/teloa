import {
  IconChevronDownOutlineRegular,
  IconChevronUpOutlineRegular,
} from '../conversation/primitives/icons/index.tsx'
import { displayFontSizes, type DisplayFontRole, type DisplayPreferences } from '@teloa/protocol'
import type { ThemeKey } from './theme-locales.ts'
import css from './FontSizeRow.module.css'
type FontSizeProps = {
  t: (key: ThemeKey) => string
  preferences: DisplayPreferences
  role: DisplayFontRole
  setFontSize: (size: number) => void
  expander?: FontSizeRowExpander | undefined
}

/** Controlled disclosure state for the button that expands more font settings. */
export interface FontSizeRowExpander {
  /** Whether the controlled region is shown. */
  open: boolean
  /** Id of the controlled region. */
  controls: string
  /** Toggle the region. */
  onToggle: () => void
}

/**
 * Render the font-size row.
 * @param props - composed slot props.
 * @returns the row element tree.
 */
export function FontSizeRow({ t, role, setFontSize, preferences, expander }: FontSizeProps) {
  const fontSize = preferences[role].size
  const { min, max } = displayFontSizes[role]
  return (
    <div className={css.row}>
      <div className={css.rowText}>
        <div className={css.title}>{t(`fontSize.${role}.title`)}</div>
        <div className={css.desc}>{t(`fontSize.${role}.description`)}</div>
      </div>
      <div className={css.control}>
        <div className={css.stepper}>
          <span className={css.value}>{fontSize}</span>
          <span className={css.arrows}>
            <button
              type="button"
              className={css.arrow}
              aria-label={t(`fontSize.${role}.increase`)}
              disabled={fontSize >= max}
              onClick={() => {
                setFontSize(fontSize + 1)
              }}
            >
              <IconChevronUpOutlineRegular size={9} />
            </button>
            <button
              type="button"
              className={css.arrow}
              aria-label={t(`fontSize.${role}.decrease`)}
              disabled={fontSize <= min}
              onClick={() => {
                setFontSize(fontSize - 1)
              }}
            >
              <IconChevronDownOutlineRegular size={9} />
            </button>
          </span>
        </div>
        <span className={css.unit}>{t('fontSize.unit')}</span>
        {expander !== undefined && (
          <button
            type="button"
            className={css.expander}
            aria-label={t('fontSize.more')}
            title={t('fontSize.more')}
            aria-expanded={expander.open}
            aria-controls={expander.controls}
            onClick={expander.onToggle}
          >
            <IconChevronDownOutlineRegular size={12} />
          </button>
        )}
      </div>
    </div>
  )
}
