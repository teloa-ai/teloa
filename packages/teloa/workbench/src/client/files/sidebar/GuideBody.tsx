import { useSyncExternalStore } from 'react'
import type { SidebarTool, SidebarGuideHost } from './registry.ts'
import { useI18n } from '../../i18n/provider.tsx'
import { useKeyboard } from '../../shortcuts/use-shortcuts.ts'
import { CompassGlyph } from './GuideTitle.tsx'
import css from './GuideBody.module.css'
const empty = Object.freeze([])
const noKeys = () => empty
const noSubscribe = () => () => {}

export function GuideBody({
  tools,
  host,
  choose,
}: {
  tools: readonly SidebarTool[]
  host: SidebarGuideHost
  choose: (tool: SidebarTool, shell?: string) => void
}) {
  const { t } = useI18n()
  const catalog = useKeyboard()?.registry.catalog
  const keys = useSyncExternalStore(
    catalog?.subscribe ?? noSubscribe,
    catalog?.getSnapshot ?? noKeys,
  )
  const entries = tools.filter((tool) => tool.guide)
  return (
    <div className={css.scroller}>
      <div className={css.guide} data-sidebar-right-guide>
        <span className={css.hero} aria-hidden>
          <CompassGlyph size={56} />
        </span>
        {entries.map((tool) => {
          const { icon: Icon } = tool
          const guide = tool.guide!
          const shortcut = keys.find((item) => item.id === guide.shortcut)
          const open = (shell?: string) => choose(tool, shell)
          const button = (
            <button
              type="button"
              className={css.entry}
              data-sidebar-right-guide-entry={tool.id}
              disabled={guide.disabled?.(host)}
              aria-label={t(tool.title)}
              aria-keyshortcuts={shortcut?.aria}
              onClick={() => open()}
            >
              <span className={css.entryIcon}>
                <Icon size={entries.length <= 4 ? 24 : 22} aria-hidden />
              </span>
              <span className={css.entryText}>
                <span className={css.entryTitle}>{t(tool.title)}</span>
                {entries.length <= 4 && (
                  <span className={css.entryDescription}>{t(guide.description)}</span>
                )}
              </span>
              {guide.showShortcutHint !== false && !!shortcut?.keys.length && (
                <span className={css.keys} aria-hidden>
                  {shortcut.keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </span>
              )}
            </button>
          )
          const Entry = guide.Entry
          return (
            <div className={css.entryCell} key={tool.id}>
              {Entry ? <Entry host={host} button={button} open={open} /> : button}
            </div>
          )
        })}
      </div>
    </div>
  )
}
