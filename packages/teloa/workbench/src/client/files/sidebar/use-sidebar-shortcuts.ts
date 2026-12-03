import { useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { useKeyboard } from '../../shortcuts/use-shortcuts.ts'
import type { SidebarToolAvailability } from './registry.ts'
import { workbenchSidebarTools } from './tools.ts'

export function useSidebarShortcuts(
  availability: SidebarToolAvailability,
  resolve: (id: string) => undefined | (() => void),
) {
  const keyboard = useKeyboard()
  const plugins = useSyncExternalStore(
    workbenchSidebarTools.subscribe,
    workbenchSidebarTools.getSnapshot,
  )
  const latest = useRef({ availability, resolve })
  latest.current = { availability, resolve }
  useLayoutEffect(() => {
    if (!keyboard) return
    const dispose = plugins.flatMap(({ id, guide }) => {
      if (!guide?.shortcut) return []
      return keyboard.target(guide.shortcut, () =>
        guide.disabled?.(latest.current.availability) ? undefined : latest.current.resolve(id),
      )
    })
    return () => {
      for (const remove of dispose) remove()
    }
  }, [keyboard, plugins])
}
