import { useSyncExternalStore } from 'react'

type TitleSource = {
  initialTitle: string
  readTitle: () => string | undefined
  subscribe: (listener: () => void) => () => void
}

export function SidebarRightTabTitle(
  props: TitleSource | { initialTitle: string; title: string | undefined },
) {
  if ('title' in props) return <span>{props.title ?? props.initialTitle}</span>
  return <SubscribedTitle {...props} />
}

function SubscribedTitle({ initialTitle, readTitle, subscribe }: TitleSource) {
  const title = useSyncExternalStore(subscribe, readTitle, readTitle)
  return <span>{title ?? initialTitle}</span>
}
