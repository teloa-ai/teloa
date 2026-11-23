import clsx from 'clsx'
import {
  IconDarkOutlineMedium,
  IconFollowsystemOutlineMedium,
  IconLightOutlineMedium,
} from '../conversation/primitives/icons/index.tsx'
import type { DisplayPreferences } from '@teloa/protocol'
import type { ThemeKey } from './theme-locales.ts'
import css from './AppearanceRow.module.css'
type ThemePreference = DisplayPreferences['theme']
type AppearanceProps = {
  t: (key: ThemeKey) => string
  preference: ThemePreference
  setTheme: (value: ThemePreference) => void
}

/** Cube order and icons (figma 501:30015-30017: Light, Dark, System). */
const CUBES: readonly {
  id: ThemePreference
  labelKey: ThemeKey
  Icon: typeof IconLightOutlineMedium
}[] = [
  { id: 'light', labelKey: 'appearance.light', Icon: IconLightOutlineMedium },
  { id: 'dark', labelKey: 'appearance.dark', Icon: IconDarkOutlineMedium },
  { id: 'system', labelKey: 'appearance.system', Icon: IconFollowsystemOutlineMedium },
]

/**
 * Render the Appearance row.
 * @param props - composed slot props.
 * @returns the row element tree.
 */
export function AppearanceRow({ t, setTheme, preference }: AppearanceProps) {
  return (
    <div className={css.group}>
      <div className={css.title}>{t('appearance.title')}</div>
      <div className={css.cubeRow}>
        {CUBES.map(({ id, labelKey, Icon }) => (
          <button
            key={id}
            type="button"
            className={clsx(css.themeCube, preference === id && css.selected)}
            aria-pressed={preference === id}
            onClick={() => {
              setTheme(id)
            }}
          >
            <Icon />
            {t(labelKey)}
          </button>
        ))}
      </div>
    </div>
  )
}
