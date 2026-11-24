import { useRef, type PointerEvent } from 'react'

/** Keep a stationary click on the control the user pressed while surrounding content loads. */
export function useMousePress() {
  const point = useRef<{ x: number; y: number } | null>(null)
  return {
    onPointerDown(event: PointerEvent<HTMLElement>) {
      if (event.pointerType !== 'mouse' || !event.isPrimary || event.button !== 0) return
      point.current = { x: event.clientX, y: event.clientY }
      event.currentTarget.setPointerCapture(event.pointerId)
    },
    onPointerMove(event: PointerEvent<HTMLElement>) {
      const target = event.currentTarget,
        start = point.current
      if (!start || !target.hasPointerCapture(event.pointerId)) return
      if (event.clientX === start.x && event.clientY === start.y) return
      if (!target.contains(target.ownerDocument.elementFromPoint(event.clientX, event.clientY))) {
        target.releasePointerCapture(event.pointerId)
      }
    },
    onLostPointerCapture() {
      point.current = null
    },
  }
}
