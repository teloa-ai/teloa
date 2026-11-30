/** Main-document keyboard adapter with terminal-specific input ordering. */
import { foregroundModal, modalSelector } from '../conversation/primitives/useModalLayer.ts'
import { observeComposition } from '../conversation/primitives/keyboard-composition.ts'
import type { ShortcutContext, ShortcutFixedInput } from './types.ts'
import type { ShortcutRegistry } from './registry.ts'
import type { ShortcutPlatform } from './protocol.ts'

/**
 * Detect the visiting device independently of the server.
 * @param navigator - browser device identification.
 * @returns browser keyboard platform for default resolution.
 */
export function visitingPlatform(navigator: Navigator): ShortcutPlatform {
  return /darwin|mac|iphone|ipad/iu.test(navigator.platform)
    ? 'macos'
    : /win/iu.test(navigator.platform)
      ? 'windows'
      : 'linux'
}

/**
 * Install document composition tracking, modal-cache invalidation, and shortcut dispatch.
 * @param window - input window owned by the client plugin.
 * @param shortcuts - command registry for this window.
 * @param fixed - optional fixed-sequence consumer after local controls.
 * @param native - native input owns configurable bindings; DOM delivery only feeds fixed actions.
 * @returns disposer releasing every listener, the modal observer, and cached nodes.
 */
export function installKeyboard(
  window: Window,
  shortcuts: Pick<ShortcutRegistry, 'dispatch' | 'runtime' | 'platform'>,
  fixed?: (input: ShortcutFixedInput) => void,
  native = false,
): () => void {
  const document = window.document
  const composition = observeComposition(document)
  let pending = false
  let pendingTimer: number | undefined
  const reset = (): void => {
    fixed?.({ type: 'reset' })
  }
  let deadKey = false
  const terminalEvents = new WeakSet<KeyboardEvent>()
  let dialogs: NodeListOf<HTMLElement> | undefined
  const blur = (): void => {
    deadKey = false
    reset()
  }
  const containsModal = (node: Node): boolean =>
    node instanceof Element &&
    (node.matches(modalSelector) || node.querySelector(modalSelector) !== null)
  const changedModals = (records: MutationRecord[]): void => {
    if (records.length > 0) dialogs = undefined
    if (
      records.some((record) =>
        record.type === 'attributes'
          ? record.oldValue === 'dialog' ||
            record.oldValue === 'true' ||
            containsModal(record.target)
          : [...record.addedNodes, ...record.removedNodes].some(containsModal),
      )
    )
      reset()
  }
  const observer = new MutationObserver(changedModals)
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['role', 'aria-modal'],
    attributeOldValue: true,
  })
  const capture = (event: KeyboardEvent): void => {
    if (pending) reset()
    window.clearTimeout(pendingTimer)
    changedModals(observer.takeRecords())
    pending = true
    // Native event listeners can yield a microtask checkpoint before bubbling.
    pendingTimer = window.setTimeout(() => {
      pending = false
      pendingTimer = undefined
      reset()
    }, 0)
    const target = event.target
    if (!native && target instanceof Element && target.closest('.xterm')) {
      // xterm can translate a bound key to PTY input before that key bubbles.
      terminalEvents.add(event)
      dispatchKey(event, true)
    }
  }
  const dispatchKey = (event: KeyboardEvent, beforeTerminal = false): void => {
    window.clearTimeout(pendingTimer)
    pendingTimer = undefined
    pending = false
    const target = event.composedPath().find((value) => value instanceof Element)
    const element = target instanceof Element ? target : document.activeElement
    const region = element?.closest('.xterm')
      ? 'terminal'
      : element?.closest('input, textarea, select, [contenteditable="true"], [contenteditable=""]')
        ? 'editable'
        : 'page'
    // Local handlers can change modals before MutationObserver delivers its records.
    changedModals(observer.takeRecords())
    dialogs ??= document.querySelectorAll<HTMLElement>(modalSelector)
    const top = foregroundModal(dialogs)
    const context: ShortcutContext = {
      region,
      modal: top === undefined ? null : (top.dataset.shortcutModal ?? 'other'),
      target: element,
    }
    const guarded = composition.guards(event) || deadKey || event.getModifierState('AltGraph')
    const isDead = event.key === 'Dead'
    // macOS can report Option+Command+N as Dead outside input-method composition.
    const commandDeadKey =
      isDead &&
      shortcuts.runtime === 'web' &&
      shortcuts.platform === 'macos' &&
      event.code === 'KeyN' &&
      event.metaKey &&
      event.altKey &&
      !event.ctrlKey &&
      !event.shiftKey
    deadKey = isDead
    const gesture = {
      code: event.code,
      control: event.ctrlKey,
      alt: event.altKey,
      shift: event.shiftKey,
      meta: event.metaKey,
      repeat: event.repeat,
      composing: guarded || isDead,
      defaultPrevented: event.defaultPrevented,
    }
    const consume = (): void => {
      event.preventDefault()
      if (beforeTerminal) event.stopPropagation()
      if (commandDeadKey) deadKey = false
    }
    fixed?.({ type: 'keydown', gesture, context, consume })
    if (native) return
    shortcuts.dispatch(
      {
        ...gesture,
        composing: guarded || (isDead && !commandDeadKey),
        defaultPrevented: event.defaultPrevented,
      },
      context,
      consume,
    )
  }
  const keydown = (event: KeyboardEvent): void => {
    if (!terminalEvents.has(event)) dispatchKey(event)
  }
  document.addEventListener('compositionstart', reset, true)
  document.addEventListener('compositionend', reset, true)
  document.addEventListener('focusin', reset, true)
  document.addEventListener('pointerdown', reset, true)
  window.addEventListener('keydown', capture, true)
  window.addEventListener('keydown', keydown)
  window.addEventListener('blur', blur)
  return () => {
    pending = false
    window.clearTimeout(pendingTimer)
    observer.disconnect()
    dialogs = undefined
    composition.dispose()
    document.removeEventListener('compositionstart', reset, true)
    document.removeEventListener('compositionend', reset, true)
    document.removeEventListener('focusin', reset, true)
    document.removeEventListener('pointerdown', reset, true)
    window.removeEventListener('keydown', capture, true)
    window.removeEventListener('keydown', keydown)
    window.removeEventListener('blur', blur)
  }
}
