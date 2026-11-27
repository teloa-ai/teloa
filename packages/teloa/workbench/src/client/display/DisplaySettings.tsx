import { useState } from 'react'
import { type DisplayPreferences, type WorkbenchDisplay } from '@teloa/protocol'
import { AppearanceRow } from './AppearanceRow.tsx'
import { FontSettingsGroup } from './FontSettingsGroup.tsx'
import { LanguageRow } from './LanguageRow.tsx'
import { ComposerSuggestionSetting } from './ComposerSuggestionSetting.tsx'
import { DeveloperToolsSettings } from '../conditional-settings/DeveloperToolsSettings.tsx'
import { displayLabel } from './display-labels.ts'
import type { ThemeKey } from './theme-locales.ts'
import { displayPath, type useWorkbenchDisplay } from './workbench-display.ts'
import { useI18n } from '../i18n/provider.tsx'
import { resolveProductLocale, type ProductLocale } from '../i18n/locale.ts'
import { teamRequest } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { RequestStatus } from '../business/read.tsx'
import '../conversation/design-platform.css'
import css from './DisplaySettings.module.css'

const languages = {
  'zh-CN': '简体中文',
  'zh-Hant': '繁體中文',
  'zh-TW': '繁體中文',
  'zh-HK': '繁體中文',
  en: 'English',
  ja: '日本語',
  ko: '한국어',
  vi: 'Tiếng Việt',
  es: 'Español',
  fr: 'Français',
  de: 'Deutsch',
  pt: 'Português',
} satisfies Record<ProductLocale, string>
function languageOptions(active: ProductLocale) {
  const traditional =
    [active, ...Array.from(navigator.languages, resolveProductLocale)].find(
      (id) => id === 'zh-TW' || id === 'zh-HK',
    ) ?? 'zh-Hant'
  return (['en', 'zh-CN', traditional, 'ja', 'ko', 'vi', 'es', 'fr', 'de', 'pt'] as const).map(
    (id) => ({ id, label: languages[id] }),
  )
}
function same<K extends keyof DisplayPreferences>(
  a: DisplayPreferences[K],
  b: DisplayPreferences[K],
) {
  if (typeof a === 'object' && a && typeof b === 'object' && b)
    return a.family === b.family && a.size === b.size
  return a === b
}
export function DisplaySettings({
  display,
  scope,
}: {
  display: ReturnType<typeof useWorkbenchDisplay>
  scope: string
}) {
  const { locale, t } = useI18n(),
    write = useWorkbenchWrite(scope, 'display')
  const [unconfirmed, markUnconfirmed] = useState(false)
  const current = display.data
  if (!current) return <RequestStatus error={display.error} />
  const { preferences } = current,
    themeText = (key: ThemeKey) => displayLabel(locale, key)
  async function save<K extends keyof DisplayPreferences>(key: K, value: DisplayPreferences[K]) {
    if (!current || write.busy || same(current.preferences[key], value)) return
    markUnconfirmed(false)
    const next = { ...current.preferences, [key]: value }
    const response = await write.send<{ revision: number }>(
      displayPath,
      { expectedRevision: current.revision, preferences: next },
      'PUT',
    )
    if (response?.revision === current.revision + 1) {
      display.accept({ revision: response.revision, preferences: next })
      return
    }
    // A disconnected browser can miss the receipt for a committed change.
    const latest = await teamRequest<WorkbenchDisplay>(displayPath).catch(() => undefined)
    if (latest) display.accept(latest)
    markUnconfirmed(!latest || !same(latest.preferences[key], value))
  }
  return (
    <>
      <ComposerSuggestionSetting />
      <fieldset disabled={write.busy} className={css.settings} aria-label={t('settings.general')}>
        <LanguageRow
          title={displayLabel(locale, 'language.title')}
          options={languageOptions(locale)}
          active={locale}
          setLocale={(value) => void save('language', resolveProductLocale(value))}
        />
        <AppearanceRow
          t={themeText}
          preference={preferences.theme}
          setTheme={(theme) => void save('theme', theme)}
        />
        <FontSettingsGroup
          t={themeText}
          preferences={preferences}
          setFontSize={(role, size) => void save(role, { ...preferences[role], size })}
          setFontFamily={(role, family) => void save(role, { ...preferences[role], family })}
        />
        <DeveloperToolsSettings
          description={t('settings.developerTools.diagnosticDescription')}
          preference={{
            id: scope,
            enabled: preferences.developerTools,
            setEnabled: (enabled) => save('developerTools', enabled),
          }}
        />
        {write.busy && <p role="status">{displayLabel(locale, 'save.pending')}</p>}
        {unconfirmed && (
          <p role="alert">
            {displayLabel(locale, 'save.unknown')}{' '}
            <button type="button" onClick={display.refresh}>
              {t('ownerProfile.savedValues')}
            </button>
          </p>
        )}
      </fieldset>
    </>
  )
}
