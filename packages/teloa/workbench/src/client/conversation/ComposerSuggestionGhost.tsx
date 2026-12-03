import { useLayoutEffect } from 'react'
import { $getRoot, COMMAND_PRIORITY_HIGH, KEY_ESCAPE_COMMAND, KEY_TAB_COMMAND } from 'lexical'
import type { LexicalEditor } from 'lexical'
import { routeSuggestionKey } from './composer-suggestion-keys.ts'
import { useI18n } from '../i18n/provider.tsx'
import css from './InputBar.module.css'

export function ComposerSuggestionGhost({
  editor,
  anchor,
  text,
  onDismiss,
}: {
  editor: LexicalEditor
  anchor: string
  text: string
  onDismiss: (anchor: string) => void
}) {
  const { t } = useI18n()
  useLayoutEffect(() => {
    function handleKey(event: KeyboardEvent) {
      if (event.defaultPrevented || $getRoot().getTextContent() !== '') return false
      const outcome = routeSuggestionKey({
        key: event.key,
        visible: true,
        composing: editor.isComposing() || event.isComposing || event.keyCode === 229,
        modifier: event.shiftKey || event.altKey || event.metaKey || event.ctrlKey,
      })
      if (outcome === 'pass') return false
      event.preventDefault()
      if (outcome === 'accept') $getRoot().selectEnd().insertRawText(text)
      else onDismiss(anchor)
      return true
    }
    const tab = editor.registerCommand(KEY_TAB_COMMAND, handleKey, COMMAND_PRIORITY_HIGH)
    const escape = editor.registerCommand(KEY_ESCAPE_COMMAND, handleKey, COMMAND_PRIORITY_HIGH)
    return () => {
      tab()
      escape()
    }
  }, [editor, anchor, text, onDismiss])
  return (
    <div
      className={css.placeholder}
      data-composer-suggestion
      role="status"
      aria-label={t('composerSuggestion.aria', { text: text.replace(/[。！？.!?]+$/u, '') })}
    >
      <span>{text}</span>
    </div>
  )
}
