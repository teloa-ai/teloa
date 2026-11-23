import { useState } from 'react'
import type { EnvironmentChoice } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { TerminalIcon } from './TerminalIcon.tsx'

/** The launch button uses the last selected installed shell on this environment. Selecting a shell opens its tab. */
export function TerminalGuide({
  target,
  disabled,
  launch,
}: {
  target: EnvironmentChoice | undefined
  disabled: boolean
  launch: (shell?: string) => void
}) {
  const { t } = useI18n(),
    shells = target?.profile?.shells ?? [],
    key = 'teloa:terminal-shell:' + target?.id
  const [saved, select] = useState(() => {
    try {
      return localStorage.getItem(key) ?? ''
    } catch {
      return ''
    }
  })
  const shell = shells.includes(saved) ? saved : shells[0]
  return (
    <>
      <button
        type="button"
        disabled={disabled}
        title={t('pty.new')}
        aria-label={t('pty.new')}
        onClick={() => launch(shell)}
      >
        <TerminalIcon />
      </button>
      {shells.length > 1 && (
        <select
          aria-label={t('pty.shell')}
          title={t('pty.shell')}
          disabled={disabled}
          value={shell}
          onChange={(e) => {
            const value = e.target.value
            select(value)
            try {
              localStorage.setItem(key, value)
            } catch {
              /* Keep the preference for this page. */
            }
            launch(value)
          }}
        >
          {shells.map((path) => (
            <option key={path} value={path}>
              {path.split(/[/\\]/).at(-1)}
            </option>
          ))}
        </select>
      )}
    </>
  )
}
