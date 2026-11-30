import { useLayoutEffect, useState, type RefObject } from 'react'
import { ListTree } from 'lucide-react'
import { useI18n } from '../../i18n/provider.tsx'
import css from './OverviewEntry.module.css'

/** Preserve the original 400 px conversation beside a desktop overview of at least 300 px. */
export function useOverviewRoom(
  columns: RefObject<HTMLDivElement>,
  panelOpen: boolean,
  conversation?: string,
) {
  const [room, setRoom] = useState(false)
  useLayoutEffect(() => {
    const root = columns.current
    if (!root) return
    const directory = root.querySelector<HTMLElement>('[data-conversation-directory]')
    const panel = root.querySelector<HTMLElement>('[data-environment-files]')
    const measure = () => {
      const available = root.clientWidth - (directory?.getBoundingClientRect().width ?? 0)
      const track = root.querySelector<HTMLElement>('[data-file-panel-track]')
      const dockedWidth =
        track?.clientWidth ||
        root.querySelector<HTMLElement>('[data-environment-files]')?.clientWidth
      const width = dockedWidth ?? Math.min(600, Math.max(300, window.innerWidth * 0.32))
      setRoom(window.innerWidth >= 768 && available - Math.max(300, width) >= 400)
    }
    const observer = new ResizeObserver(measure)
    observer.observe(root)
    if (directory) observer.observe(directory)
    if (panel) observer.observe(panel)
    // The right pane is lazy-loaded and can mount after this effect.
    const main = root.querySelector<HTMLElement>('[data-conversation-main]')
    if (main) observer.observe(main)
    measure()
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [columns, panelOpen, conversation])
  return room
}
export function OverviewEntry({
  room,
  active,
  open,
}: {
  room: boolean
  active: boolean
  open: () => void
}) {
  const { t } = useI18n()
  return (
    <button
      type="button"
      className={css.entry}
      aria-label={t('overview.title')}
      title={t(room ? 'overview.title' : 'overview.moreRoom')}
      aria-expanded={active}
      disabled={!room}
      onClick={open}
    >
      <ListTree size={16} />
    </button>
  )
}
