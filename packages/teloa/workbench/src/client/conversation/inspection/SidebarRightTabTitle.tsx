import { useSyncExternalStore } from 'react'

export function SidebarRightTabTitle({
  initialTitle,
  readTitle,
  subscribe,
}: {
  initialTitle: string
  readTitle: () => string | undefined
  subscribe: (listener: () => void) => () => void
}) {
  const label = useSyncExternalStore(subscribe, readTitle, readTitle)
  return <span>{label ?? initialTitle}</span>
}
