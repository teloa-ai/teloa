import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from 'react'
import { createPortal } from 'react-dom'
import { composerPopoverPosition } from './composer-popover-position.ts'
import css from './ComposerPopover.module.css'

export function ComposerPopover({
  anchor,
  id,
  label,
  children,
  close,
  width = 360,
  role = 'dialog',
  portalRoot,
  focusKey = 'root',
  cascade = false,
}: {
  anchor: RefObject<HTMLButtonElement>
  id: string
  label: string
  children: ReactNode
  close: () => void
  width?: number
  role?: 'dialog' | 'listbox' | 'menu'
  portalRoot?: Element | null
  focusKey?: string
  cascade?: boolean
}) {
  const panel = useRef<HTMLDivElement>(null),
    closeRef = useRef(close)
  closeRef.current = close
  const [position, setPosition] = useState<ReturnType<typeof composerPopoverPosition>>()
  useLayoutEffect(() => {
    const node = panel.current,
      trigger = anchor.current
    if (!node || !trigger) return
    const place = () =>
      setPosition(
        composerPopoverPosition(
          trigger.getBoundingClientRect(),
          width,
          node.scrollHeight,
          window.innerWidth,
          window.innerHeight,
        ),
      )
    place()
    const observer = new ResizeObserver(place)
    observer.observe(node)
    observer.observe(trigger)
    window.addEventListener('resize', place)
    document.addEventListener('scroll', place, true)
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !node.contains(event.target) &&
        !trigger.contains(event.target)
      )
        closeRef.current()
    }
    document.addEventListener('pointerdown', outside)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
      document.removeEventListener('scroll', place, true)
      document.removeEventListener('pointerdown', outside)
    }
  }, [anchor, width])
  const placed = position !== undefined
  useLayoutEffect(() => {
    if (!placed) return
    const node = panel.current
    const target =
      node?.querySelector<HTMLElement>('input:not(:disabled)') ??
      node?.querySelector<HTMLElement>(
        '[aria-selected="true"], [role="menuitemradio"][aria-checked="true"]',
      ) ??
      node?.querySelector<HTMLElement>('button:not(:disabled)')
    // While the choices are loading, the panel itself must receive Escape and arrow keys.
    const focusTarget = target ?? node
    focusTarget?.focus({ preventScroll: true })
  }, [focusKey, placed])
  return createPortal(
    <div
      ref={panel}
      id={id}
      className={`${css.panel}${cascade ? ' ' + css.cascade : ''}`}
      role={role}
      tabIndex={-1}
      aria-label={label}
      style={
        position
          ? ({
              ...position,
              '--composer-menu-height': `${Math.max(0, position.maxHeight - 14)}px`,
              visibility: 'visible',
            } as CSSProperties)
          : { width, visibility: 'hidden' }
      }
      onBlur={(event) => {
        if (
          event.relatedTarget instanceof Node &&
          !event.currentTarget.contains(event.relatedTarget) &&
          !anchor.current?.contains(event.relatedTarget)
        )
          closeRef.current()
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          event.stopPropagation()
          closeRef.current()
          anchor.current?.focus({ preventScroll: true })
        }
        if (
          (role !== 'listbox' && role !== 'menu') ||
          !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)
        )
          return
        const options = Array.from(
          event.currentTarget.querySelectorAll<HTMLButtonElement>(
            role === 'menu'
              ? '[role="menuitem"]:not(:disabled),[role="menuitemradio"]:not(:disabled),[role="switch"]:not(:disabled)'
              : '[role="option"]:not(:disabled)',
          ),
        )
        if (!options.length) return
        event.preventDefault()
        const current = options.indexOf(document.activeElement as HTMLButtonElement)
        const next =
          event.key === 'Home'
            ? 0
            : event.key === 'End'
              ? options.length - 1
              : (current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
        options[next]?.focus()
      }}
    >
      {children}
    </div>,
    portalRoot ?? document.body,
  )
}
