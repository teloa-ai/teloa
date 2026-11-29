// Exercise the browser's real copy command without replacing the operator's clipboard.
export function observeCopySelection(page) {
  return page.evaluate(() => {
    globalThis.document.addEventListener(
      'copy',
      (event) => {
        event.preventDefault()
        const field = globalThis.document.activeElement
        if (field instanceof globalThis.HTMLTextAreaElement)
          globalThis.copiedSelection = field.value.slice(field.selectionStart, field.selectionEnd)
      },
      { once: true },
    )
  })
}
