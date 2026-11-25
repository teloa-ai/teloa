import { useLayoutEffect, useRef, type RefObject } from 'react'
import { useKeyboard } from '../shortcuts/use-shortcuts.ts'

/** The fixed DSH double-Escape gesture, addressed to one platform execution in one focused region. */
export function useStopShortcut(
  pane: RefObject<HTMLElement>,
  conversation: string | undefined,
  execution: string | undefined,
  stop: (id: string) => void,
) {
  const keyboard = useKeyboard()
  const action = useRef(stop)
  action.current = stop
  useLayoutEffect(() => {
    if (!keyboard || !execution || !conversation) return
    let first: { region: Element; at: number } | undefined
    return keyboard.observeFixedInput((input) => {
      const previous = first
      first = undefined
      if (input.type === 'reset') return
      const { gesture, context } = input
      if (
        gesture.code !== 'Escape' ||
        gesture.repeat ||
        gesture.composing ||
        gesture.defaultPrevented ||
        gesture.control ||
        gesture.alt ||
        gesture.shift ||
        gesture.meta ||
        context.modal !== null ||
        context.region === 'terminal' ||
        !context.target ||
        !pane.current?.contains(context.target)
      )
        return
      const target = context.target
      const occurrence = target.closest<HTMLElement>('[data-conversation-session]')
      const region = target.closest('[data-conversation-region]')
      if (
        occurrence?.dataset.conversationSession !== conversation ||
        !region ||
        !occurrence.contains(region) ||
        target.closest('[data-approval-key],iframe,.xterm,[inert]')
      )
        return
      input.consume()
      const at = performance.now()
      if (previous?.region === region && at - previous.at <= 500) action.current(execution)
      else first = { region, at }
    })
  }, [keyboard, pane, conversation, execution])
}
