// Host clipboard write shared by Web UI copy controls. Success feedback stays
// with each control; this helper only reports whether the host accepted a write.

/**
 * Write text to the host clipboard, preferring the async Clipboard API and
 * falling back to `execCommand('copy')` on hosts (jsdom, insecure contexts)
 * that omit it.
 * @param text - the exact text to place on the clipboard.
 * @returns true only when the host accepted the write.
 */
export async function writeClipboard(text: string): Promise<boolean> {
  // lib.dom types clipboard non-optional, but insecure contexts omit it —
  // that runtime gap is exactly what this guard detects.
  /* oxlint-disable-next-line typescript/no-unnecessary-condition */
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Denied permissions / iframe policy — do not claim success.
      return false
    }
  }
  // jsdom and older hosts: best-effort execCommand path when present.
  // execCommand('copy') is the only clipboard fallback where the async API
  // is missing; deprecated but deliberately retained.
  /* oxlint-disable typescript/no-deprecated */
  const exec =
    typeof document.execCommand === 'function' ? document.execCommand.bind(document) : undefined
  if (exec === undefined) return false
  const previous = document.activeElement
  // A modal makes the rest of the document inert, including a textarea appended to body.
  const container = previous?.closest('dialog[open]') ?? document.body
  const el = document.createElement('textarea')
  el.value = text
  el.setAttribute('readonly', '')
  el.tabIndex = -1
  el.style.position = 'fixed'
  el.style.left = '-9999px'
  container.appendChild(el)
  try {
    el.focus({ preventScroll: true })
    if (document.activeElement !== el) return false
    el.select()
    return exec('copy')
  } catch {
    return false
  } finally {
    const restoreFocus = document.activeElement === el
    el.remove()
    if (restoreFocus && previous instanceof HTMLElement && previous.isConnected)
      previous.focus({ preventScroll: true })
  }
  /* oxlint-enable typescript/no-deprecated */
}
