import { useState, useSyncExternalStore } from 'react'
import { LayoutGrid, Pin, PinOff } from 'lucide-react'
import type { SidebarTool, SidebarGuideHost } from './registry.ts'
import { useI18n } from '../../i18n/provider.tsx'
import { useKeyboard } from '../../shortcuts/use-shortcuts.ts'
import { Menu } from '../../conversation/primitives/Menu.tsx'
import { CompassGlyph } from './GuideTitle.tsx'
import css from './GuideBody.module.css'
const empty = Object.freeze([])
const noKeys = () => empty
const noSubscribe = () => () => {}

export function GuideBody({
  tools,
  host,
  unpinned,
  pin,
  choose,
}: {
  tools: readonly SidebarTool[]
  host: SidebarGuideHost
  unpinned: readonly string[]
  pin: (id: string, pinned: boolean) => void
  choose: (tool: SidebarTool, shell?: string) => void
}) {
  const { t } = useI18n(),
    [menu, setMenu] = useState(false)
  const catalog = useKeyboard()?.registry.catalog
  const keys = useSyncExternalStore(
    catalog?.subscribe ?? noSubscribe,
    catalog?.getSnapshot ?? noKeys,
  )
  const entries = tools.filter((tool) => tool.guide)
  const visible = entries.filter((tool) => tool.guide?.fixed || !unpinned.includes(tool.id))
  return (
    <div className={css.scroller}>
      <div className={css.guide} data-sidebar-right-guide>
        <span className={css.hero} aria-hidden>
          <CompassGlyph size={56} />
        </span>
        {visible.map((tool) => {
          const { guide, icon: Icon } = tool
          const shortcut = keys.find((item) => item.id === guide!.shortcut)
          const open = (shell?: string) => choose(tool, shell)
          const button = (
            <button
              type="button"
              className={css.entry}
              data-sidebar-right-guide-entry={tool.id}
              disabled={guide?.disabled?.(host)}
              aria-label={t(tool.title)}
              aria-keyshortcuts={shortcut?.aria}
              onClick={() => open()}
            >
              <span className={css.entryIcon}>
                <Icon size={visible.length <= 4 ? 24 : 22} aria-hidden />
              </span>
              <span className={css.entryText}>
                <span className={css.entryTitle}>{t(tool.title)}</span>
                {visible.length <= 4 && (
                  <span className={css.entryDescription}>{t(guide!.description)}</span>
                )}
              </span>
              {!!shortcut?.keys.length && (
                <span className={css.keys} aria-hidden>
                  {shortcut.keys.map((key) => (
                    <kbd key={key}>{key}</kbd>
                  ))}
                </span>
              )}
            </button>
          )
          const Entry = guide?.Entry
          return (
            <div className={css.entryCell} key={tool.id}>
              {Entry ? <Entry host={host} button={button} open={open} /> : button}
            </div>
          )
        })}
        {entries.some((tool) => !tool.guide?.fixed) && (
          <Menu
            portal
            autoFocus
            className={css.moreAnchor}
            listClassName={css.moreMenu}
            open={menu}
            onClose={() => setMenu(false)}
            anchor={
              <button
                type="button"
                className={css.entry}
                aria-expanded={menu}
                aria-haspopup="menu"
                onClick={() => setMenu(!menu)}
              >
                <span className={css.entryIcon}>
                  <LayoutGrid size={21} aria-hidden />
                </span>
                <span className={css.entryTitle}>{t('sidebarTools.more')}</span>
              </button>
            }
            items={entries
              .filter((tool) => !tool.guide?.fixed)
              .map((tool) => {
                const pinned = !unpinned.includes(tool.id)
                return {
                  id: tool.id,
                  label: t(tool.title),
                  icon: <tool.icon size={16} />,
                  submenu: [
                    {
                      id: 'open:' + tool.id,
                      label: t(tool.title),
                      disabled: tool.guide?.disabled?.(host) ?? false,
                    },
                    {
                      id: 'pin:' + tool.id,
                      label: t(pinned ? 'sidebarTools.unpin' : 'sidebarTools.pin'),
                      icon: pinned ? <PinOff size={15} /> : <Pin size={15} />,
                    },
                  ],
                }
              })}
            onSelect={(id) => {
              const split = id.indexOf(':'),
                action = id.slice(0, split),
                tool = entries.find((item) => item.id === id.slice(split + 1))
              if (!tool) return
              if (action === 'pin') pin(tool.id, unpinned.includes(tool.id))
              else if (action === 'open') choose(tool)
              setMenu(false)
            }}
          />
        )}
      </div>
    </div>
  )
}
