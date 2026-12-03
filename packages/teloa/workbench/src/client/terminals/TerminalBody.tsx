import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Folder, MessageCircleQuestion } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import type { TerminalView } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { Tooltip } from '../conversation/primitives/Tooltip.tsx'
import { folderName } from '../files/PathLabel.tsx'
import { SideSelection } from '../side-chats/selection.tsx'
import { observeTerminalCursor } from './terminal-cursor.ts'
import { TerminalTheme } from './terminal-theme.ts'
import { connectScreen, type TerminalState } from './terminal-connection.ts'
import '@xterm/xterm/css/xterm.css'
import css from './terminal.module.css'

/** The retained DSH sidebar screen and cursor use a paired Teloa stream for input and rendered-byte receipts. */
export default function TerminalBody({ tab, name }: { tab: TerminalView; name: string }) {
  const { t } = useI18n(),
    source = useContext(SideSelection),
    element = useRef<HTMLDivElement>(null),
    screen = useRef<Terminal>(),
    takeControl = useRef<() => void>()
  const [attempt, retry] = useState(0),
    [status, setStatus] = useState<TerminalState>('connecting'),
    [omitted, markOmitted] = useState(false)
  useLayoutEffect(() => {
    const node = element.current!
    setStatus('connecting')
    markOmitted(false)
    const term = new Terminal({
      cols: tab.cols,
      rows: tab.rows,
      minimumContrastRatio: 4.5,
      cursorBlink: true,
      fontSize: 13,
      fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
      scrollback: 200,
      screenReaderMode: true,
      allowProposedApi: true,
      disableStdin: true,
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(node)
    screen.current = term
    const theme = new TerminalTheme(term)
    const colors = () => {
      const style = getComputedStyle(node)
      theme.update(style.backgroundColor, style.color)
      const size = Number.parseInt(style.getPropertyValue('--dsh-terminal-font-size'), 10) || 13
      const family =
        style.getPropertyValue('--dsh-font-family-terminal').trim() ||
        'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace'
      if (term.options.fontSize !== size) term.options.fontSize = size
      if (term.options.fontFamily !== family) term.options.fontFamily = family
    }
    colors()
    const cursor = observeTerminalCursor(term, node, () => theme.cursor)
    function measure() {
      if (!node.clientWidth || !node.clientHeight) return
      const dims = fit.proposeDimensions()
      if (dims && dims.cols >= 2 && dims.rows >= 1)
        connection.resize(Math.min(240, dims.cols), Math.min(100, dims.rows))
    }
    const connection = connectScreen(
      tab,
      term,
      (state) => {
        setStatus(state)
        if (state === 'connected') term.focus()
      },
      measure,
      () => markOmitted(true),
    )
    takeControl.current = connection.takeControl
    const resize = new ResizeObserver(measure)
    resize.observe(node)
    const style = new MutationObserver(() => {
      colors()
      measure()
    })
    style.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class', 'style', 'data-theme'],
    })
    const frame = node.closest('[data-guest-workbench]')
    if (frame) style.observe(frame, { attributes: true, attributeFilter: ['style', 'data-theme'] })
    return () => {
      connection.dispose()
      takeControl.current = undefined
      style.disconnect()
      resize.disconnect()
      cursor.dispose()
      theme.dispose()
      term.dispose()
      screen.current = undefined
    }
  }, [tab.id, attempt])
  useEffect(() => {
    screen.current?.textarea?.setAttribute('aria-label', t('pty.input'))
  }, [t, tab.id, attempt])
  const folder = folderName(tab.directory)
  const locationDetails = [
    t('place.environment') + ' · ' + name,
    t('pty.startDirectory') + ' · ' + tab.directory,
  ].join('\n')
  return (
    <section className={css.root} data-sidebar-terminal={tab.id} data-terminal-state={status}>
      <div className={css.toolbar} data-terminal-toolbar>
        <Tooltip label={locationDetails} side="bottom" portal openOnClick delayMs={350}>
          <button
            type="button"
            className={css.location}
            aria-label={t('pty.startDirectory') + ' · ' + folder}
          >
            <Folder size={14} aria-hidden="true" />
            <span dir="auto">{folder}</span>
          </button>
        </Tooltip>
        {source && (
          <button
            type="button"
            className={css.ask}
            disabled={status !== 'connected' && status !== 'readonly'}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => {
              const term = screen.current
              if (!term) return
              const selection = term.getSelection().replace(/\r\n/g, '\n'),
                buffer = term.buffer.active
              const lines: string[] = []
              for (let i = buffer.viewportY; i < buffer.viewportY + term.rows; i++) {
                const line = buffer.getLine(i)
                if (line) {
                  if (lines.length && !line.isWrapped) lines.push('\n')
                  lines.push(line.translateToString(!buffer.getLine(i + 1)?.isWrapped))
                }
              }
              const text = selection || lines.join('').trimEnd()
              if (text.trim())
                source.pick({
                  origin: {
                    kind: 'terminal',
                    terminalId: tab.id,
                    environmentId: tab.environmentId,
                  },
                  text,
                  start: 0,
                  end: selection.length,
                })
            }}
          >
            <MessageCircleQuestion size={14} aria-hidden="true" />
            {t('side.ask')}
          </button>
        )}
      </div>
      {status !== 'connected' && (
        <div className={css.status} role="status">
          {t(statusCopy[status])}
          {status === 'readonly' && (
            <button type="button" onClick={() => takeControl.current?.()}>
              {t('pty.control')}
            </button>
          )}
          {['disconnected', 'unavailable', 'gap', 'busy'].includes(status) && (
            <button type="button" onClick={() => retry((n) => n + 1)}>
              {t('pty.reconnect')}
            </button>
          )}
        </div>
      )}
      {omitted && (
        <div role="status" className={css.status}>
          {t('pty.gap')}
        </div>
      )}
      <div className={css.screen} ref={element} />
    </section>
  )
}
const statusCopy = {
  connecting: 'pty.connecting',
  readonly: 'pty.readonly',
  disconnected: 'pty.disconnected',
  missing: 'pty.missing',
  access: 'place.revoked',
  gap: 'pty.gap',
  exited: 'pty.exited',
  busy: 'pty.busy',
  unavailable: 'pty.unavailable',
} as const
