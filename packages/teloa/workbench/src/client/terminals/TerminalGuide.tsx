import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import type { EnvironmentChoice } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { Menu } from '../conversation/primitives/Menu.tsx'
import type { GuideEntryProps } from '../files/sidebar/registry.ts'
import css from '../files/sidebar/GuideBody.module.css'

export function preferredTerminalShell(target: EnvironmentChoice | undefined) {
  const shells = target?.profile?.shells ?? []
  try {
    const saved = localStorage.getItem('teloa:terminal-shell:' + target?.id)
    if (saved && shells.includes(saved)) return saved
  } catch {
    /* Profiles without storage use the Node's first shell. */
  }
  return shells[0]
}
export function TerminalGuide({ host, button, open }: GuideEntryProps) {
  const { t } = useI18n(),
    [menu, setMenu] = useState(false)
  const target = host.environment,
    shells = target?.profile?.shells ?? []
  return (
    <>
      {button}
      {shells.length > 1 && (
        <Menu
          portal
          autoFocus
          open={menu}
          onClose={() => setMenu(false)}
          className={css.shellMenu}
          selectedId={preferredTerminalShell(target)}
          align="end"
          anchor={
            <button
              type="button"
              className={css.shell}
              disabled={!host.terminalReady}
              title={t('pty.shell')}
              aria-label={t('pty.shell')}
              aria-haspopup="menu"
              aria-expanded={menu}
              onClick={() => setMenu(!menu)}
            >
              <ChevronDown size={14} />
            </button>
          }
          items={shells.map((shell) => ({
            id: shell,
            label: shell.split(/[/\\]/).at(-1) || shell,
          }))}
          onSelect={(shell) => {
            if (!shells.includes(shell)) return
            try {
              localStorage.setItem('teloa:terminal-shell:' + target?.id, shell)
            } catch {
              /* Launch remains available. */
            }
            setMenu(false)
            open(shell)
          }}
        />
      )}
    </>
  )
}
