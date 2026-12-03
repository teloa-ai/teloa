import { conversationMentions, recordReferenceParts, type GroupParticipant } from '@teloa/protocol'
import { $createReferenceChipNode, ReferenceChipNode } from './references/chip-node.tsx'
import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  readSuggestionEnabled,
  subscribeSuggestionEnabled,
} from '../display/suggestion-preference.ts'
import {
  createEditor,
  $getRoot,
  $createParagraphNode,
  $createLineBreakNode,
  COMMAND_PRIORITY_HIGH,
  KEY_ENTER_COMMAND,
} from 'lexical'
import { registerPlainText } from '@lexical/plain-text'
import { createEmptyHistoryState, registerHistory } from '@lexical/history'
import clsx from 'clsx'
import { ComposerSuggestionGhost } from './ComposerSuggestionGhost.tsx'
import { useComposerCommands } from './commands/use-composer-commands.tsx'
import { restoreMentionParts } from './commands/editor-reference.ts'
import type { MenuRow, ReferenceScope } from './commands/use-reference-rows.ts'
import { DraftEditor } from './DraftEditor.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { shortcutLabels } from '../shortcuts/labels.ts'
import { useMousePress } from '../use-mouse-press.ts'
import css from './InputBar.module.css'

interface Props {
  referenceScope?: ReferenceScope | undefined
  privateCommands?: MenuRow[] | undefined
  text: string
  enabled: boolean
  hero: boolean
  change: (value: string) => void
  submit: (text: string) => void
  stopAction?:
    { executionId: string; busy: boolean; requested: boolean; invoke: () => void } | undefined
  suggestion?: { anchor: string; text: string } | undefined
  attachments?: React.ReactNode
  onPasteFiles?: (files: File[]) => void
  hasFiles?: boolean
  openModel?: (() => void) | undefined
  openContext?: (() => void) | undefined
  trailing?: React.ReactNode
  footer?: React.ReactNode
  tools?: React.ReactNode
  continuation?: React.ReactNode
  openFile: () => void
  openFeedback?: ((trigger: HTMLElement) => void) | undefined
  openMaterialCommand?: (() => void) | undefined
  mentionEmployees?: readonly GroupParticipant[] | undefined
}
export function Composer(props: Props) {
  const [editor] = useState(() =>
    createEditor({
      namespace: 'teloa-conversation-input',
      nodes: [ReferenceChipNode],
      onError(error) {
        throw error
      },
    }),
  )
  const [target, setTarget] = useState<HTMLElement | null>(null),
    [dismissed, setDismissed] = useState('')
  const primaryPress = useMousePress()
  useEffect(() => editor.registerRootListener((root) => setTarget(root)), [editor])
  const commands = useComposerCommands({
    editor: target,
    lexical: editor,
    scope: props.referenceScope,
    privateCommands: props.privateCommands,
    enabled: props.enabled,
    text: props.text,
    change: props.change,
    openFile: props.openFile,
    openModel: props.openModel,
    openContext: props.openContext,
    openFeedback: props.openFeedback,
    openMaterialCommand: props.openMaterialCommand,
    mentionEmployees: props.mentionEmployees,
  })
  const showSuggestion = useSyncExternalStore(
    subscribeSuggestionEnabled,
    readSuggestionEnabled,
    () => true,
  )
  const suggestion = showSuggestion ? props.suggestion : undefined
  const latest = useRef(props)
  latest.current = props
  const scroll = useRef<HTMLDivElement>(null)
  const currentDraftEmpty = () =>
    !latest.current.text.trim() &&
    editor.getEditorState().read(() => !$getRoot().getTextContent().trim())
  const { locale, t } = useI18n()
  useLayoutEffect(() => {
    const unplain = registerPlainText(editor)
    const undo = registerHistory(editor, createEmptyHistoryState(), 300)
    const observe = editor.registerUpdateListener(
      ({ editorState, tags, dirtyElements, dirtyLeaves }) => {
        if (tags.has('restore-draft') || (!dirtyElements.size && !dirtyLeaves.size)) return
        editorState.read(() => {
          const value = $getRoot().getTextContent()
          if (value !== latest.current.text) latest.current.change(value)
        })
      },
    )
    const enter = editor.registerCommand(
      KEY_ENTER_COMMAND,
      (event) => {
        if (!event) return false
        // The input method owns this Enter. Keep Lexical's plain-text fallback from adding a newline.
        if (event.isComposing || event.keyCode === 229) return true
        if (event.shiftKey || !latest.current.enabled) return false
        event.preventDefault()
        const value = $getRoot().getTextContent()
        if (value.trim() || latest.current.hasFiles) latest.current.submit(value)
        return true
      },
      COMMAND_PRIORITY_HIGH,
    )
    return () => {
      enter()
      observe()
      undo()
      unplain()
    }
  }, [editor])
  useLayoutEffect(() => {
    if (editor.getEditorState().read(() => $getRoot().getTextContent()) === props.text) return
    editor.update(
      () => {
        // A saved newline is one line break. Lexical inserts two between paragraphs.
        const paragraph = $createParagraphNode()
        for (const [index, line] of props.text.split('\n').entries()) {
          if (index) paragraph.append($createLineBreakNode())
          for (const part of recordReferenceParts(line)) {
            if (part.reference)
              paragraph.append(
                $createReferenceChipNode({
                  source: 'teloa-records',
                  ref: part.text,
                  label: '',
                  appearance: 'file',
                  clipboardText: part.text,
                }),
              )
            else
              paragraph.append(...restoreMentionParts(part.text, conversationMentions(part.text)))
          }
        }
        $getRoot().clear().append(paragraph)
      },
      { discrete: true, tag: 'restore-draft' },
    )
  }, [editor, props.text])
  const placeholder = props.hero
    ? t('conversationStatus.composerHero')
    : t('conversationStatus.composerPlaceholder')
  const empty = !props.text.trim() && !props.hasFiles
  const stop = empty || !props.enabled ? props.stopAction : undefined
  return (
    <div className={clsx(css.root, props.hero && css.hero)}>
      <div
        className={css.card}
        data-composer-card
        onPasteCapture={(e) => {
          if (props.enabled && props.onPasteFiles && e.clipboardData.files.length) {
            e.preventDefault()
            e.stopPropagation()
            props.onPasteFiles(Array.from(e.clipboardData.files))
          }
        }}
      >
        {props.attachments}
        {commands.overlay}
        <DraftEditor
          classNames={css}
          editor={editor}
          scrollRef={scroll}
          editable={props.enabled}
          editorDisabled={!props.enabled}
          phase={props.enabled ? 'plain' : 'submitting'}
          placeholderText={placeholder}
          ariaLabel={placeholder}
          workspaceTrigger={false}
          workspacePickerOpen={false}
          commandList={commands.list}
          onWorkspaceKeyDown={() => {}}
          hint={null}
          showPlaceholder={!props.text && !props.hasFiles}
        />
        <div className={css.row}>
          <div className={css.tools}>
            {commands.launcher}
            {props.tools}
          </div>
          <div className={css.trailing}>
            {props.continuation}
            {props.trailing}
            <button
              key={stop?.executionId ?? 'send'}
              type="button"
              className={css.primary}
              aria-label={
                stop ? shortcutLabels(locale)('stop-response') : t('conversationStatus.sendMessage')
              }
              disabled={stop ? stop.requested || stop.busy : !props.enabled || empty}
              {...primaryPress}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => (stop ? stop.invoke() : props.submit(props.text))}
            >
              <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
                {stop ? (
                  <rect x="3" y="3" width="10" height="10" rx="3" fill="currentColor" />
                ) : (
                  <path
                    d="M8.3125 0.980183C8.66767 1.0531 8.97902 1.20418 9.2627 1.43233C9.48724 1.61297 9.73029 1.85793 9.97949 2.10714L14.707 6.83468L13.293 8.24874L9 3.95577V15.0417H7V3.95577L2.70703 8.24874L1.29297 6.83468L6.02051 2.10714C6.26971 1.85793 6.51277 1.61297 6.7373 1.43233C6.97662 1.23986 7.28445 1.04402 7.6875 0.980183C7.8973 0.947006 8.1031 0.95516 8.3125 0.980183Z"
                    fill="currentColor"
                  />
                )}
              </svg>
            </button>
          </div>
        </div>
      </div>
      {props.stopAction?.requested && (
        <span role="status">{t('conversationStatus.interruptRequested')}</span>
      )}
      <ComposerSuggestionGhost
        text={suggestion?.text ?? null}
        target={target}
        visible={
          !!suggestion && dismissed !== suggestion.anchor && props.enabled && !props.text.trim()
        }
        onDismiss={() => setDismissed(suggestion?.anchor ?? '')}
        onAccept={(text) => {
          if (currentDraftEmpty() && suggestion) {
            setDismissed(suggestion.anchor)
            props.change(text)
          }
        }}
      />
      <div className={css.dock} data-composer-dock>
        {props.footer}
      </div>
    </div>
  )
}
