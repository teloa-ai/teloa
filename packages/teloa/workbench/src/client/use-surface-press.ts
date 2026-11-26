import { useRef, type PointerEvent } from 'react'

export type BeginSurfacePress = (event: PointerEvent<HTMLElement>, open: () => void) => void

/** Route only the original mouse press while a permissions refresh can remove its control. */
export function useSurfacePress<T extends HTMLElement = HTMLElement>(scope: string) {
  const ref = useRef<T>(null)
  const held = useRef<{ pointer: number; scope: string; bounds: DOMRect; open: () => void }>()
  function clear() {
    held.current = undefined
  }
  const begin: BeginSurfacePress = (event, open) => {
    if (!ref.current || event.pointerType !== 'mouse' || event.button !== 0 || !event.isPrimary)
      return
    held.current = {
      pointer: event.pointerId,
      scope,
      bounds: event.currentTarget.getBoundingClientRect(),
      open,
    }
    ref.current.setPointerCapture(event.pointerId)
  }
  function inside(event: PointerEvent<HTMLElement>, bounds: DOMRect) {
    return (
      event.clientX >= bounds.left &&
      event.clientX <= bounds.right &&
      event.clientY >= bounds.top &&
      event.clientY <= bounds.bottom
    )
  }
  function cancel(event: PointerEvent<HTMLElement>) {
    if (held.current?.pointer === event.pointerId) clear()
  }
  return {
    begin,
    clear,
    surface: {
      ref,
      onPointerMove(event: PointerEvent<HTMLElement>) {
        const action = held.current
        if (
          action?.pointer === event.pointerId &&
          (!inside(event, action.bounds) || action.scope !== scope)
        )
          clear()
      },
      onPointerUp(event: PointerEvent<HTMLElement>) {
        const action = held.current
        if (action?.pointer !== event.pointerId) return
        clear()
        if (action.scope === scope && inside(event, action.bounds)) action.open()
      },
      onPointerCancel: cancel,
      onLostPointerCapture: cancel,
    },
  }
}
