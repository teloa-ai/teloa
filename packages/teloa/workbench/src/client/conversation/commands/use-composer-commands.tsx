import { Fragment, useContext, useId, useLayoutEffect, useRef, useState } from 'react'
import type { GroupParticipant } from '@teloa/protocol'
import clsx from 'clsx'
import { MessagesSquare, ChevronRight, CornerLeftUp } from 'lucide-react'
import type { LexicalEditor } from 'lexical'
import { useActiveMention } from './editor-reference.ts'
import { useReferenceRows, type MenuRow, type ReferenceScope } from './use-reference-rows.ts'
import { SideSelection } from '../../side-chats/selection.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { MenuSurface } from '../primitives/MenuSurface.tsx'
import { Tooltip } from '../primitives/Tooltip.tsx'
import {
  IconPaperclipOutlineRegular,
  IconFolderOpenOutlineRegular,
  IconDatabaseOutlineRegular,
  IconPaperPlaneOutlineRegular,
  IconPlusOutlineMedium,
} from '../primitives/icons/index.tsx'
import { rankByName } from '../primitives/rank-by-name.ts'
import { attachNativeComposerMenuViewport } from './native-menu-viewport.ts'
import viewport from './NativeComposerMenuViewport.module.css'
import menu from './MenuView.module.css'
import input from '../InputBar.module.css'

interface CommandInput {
  lexical: LexicalEditor
  scope?: ReferenceScope | undefined
  privateCommands?: MenuRow[] | undefined
  editor: HTMLElement | null
  enabled: boolean
  text: string
  change: (text: string) => void
  openModel?: (() => void) | undefined
  openContext?: (() => void) | undefined
  openFile: () => void
  openFeedback?: ((trigger: HTMLElement) => void) | undefined
  openMaterialCommand?: (() => void) | undefined
  mentionEmployees?: readonly GroupParticipant[] | undefined
}

/** The fixed DSH command rows and the original workbench viewport share the resident draft editor. */
export function useComposerCommands({
  editor,
  lexical,
  scope,
  privateCommands,
  enabled,
  text,
  change,
  openFile,
  openModel,
  openContext,
  openFeedback,
  openMaterialCommand,
  mentionEmployees,
}: CommandInput) {
  const { t } = useI18n()
  const side = useContext(SideSelection)
  const anchor = useRef<HTMLDivElement>(null),
    id = useId()
  const [focused, setFocused] = useState(false),
    [launcher, setLauncher] = useState(false)
  const [dismissed, setDismissed] = useState<string | null>(null),
    [active, setActive] = useState('')
  const typed = /^\/([^\s/]*)$/u.exec(text)
  const at = useActiveMention(lexical)
  const mention =
    enabled && focused && !launcher && (scope || mentionEmployees) && text !== dismissed
      ? at
      : undefined
  const references = useReferenceRows(lexical, mention, scope, mentionEmployees)
  const query = launcher ? '' : (typed?.[1] ?? '')
  const add = t('composerCommands.add'),
    commands = t('composerCommands.commands')
  const candidates: MenuRow[] = [
    {
      name: 'file',
      label: t('trigger.file'),
      alias: 'file',
      group: add,
      icon: IconPaperclipOutlineRegular,
      run: openFile,
    },
    ...(privateCommands ?? []).filter((row) => row.group === add),
    ...(openFeedback && editor
      ? [
          {
            name: 'feedback',
            alias: 'feedback',
            group: add,
            label: t('feedback.menu'),
            icon: IconPaperPlaneOutlineRegular,
            run: () => openFeedback(editor),
            description: t('composerCommands.feedbackDescription'),
          },
        ]
      : []),
    ...(launcher && side && editor
      ? [
          {
            name: 'side-history',
            group: add,
            label: t('side.history'),
            icon: MessagesSquare,
            run: () => side.openList(editor),
            description: '',
          },
        ]
      : []),
    ...(privateCommands ?? []).filter(
      (row) => row.group === commands && row.name !== 'export' && row.name !== 'rewind',
    ),
    ...(openModel
      ? [
          {
            name: 'model',
            alias: 'model',
            group: commands,
            label: t('composer.model'),
            icon: IconDatabaseOutlineRegular,
            run: openModel,
            description: '',
          },
        ]
      : []),
    ...(privateCommands ?? []).filter((row) => row.name === 'export' || row.name === 'rewind'),
    ...(openContext
      ? [
          {
            name: 'context',
            alias: 'context',
            group: commands,
            label: t('composer.context'),
            icon: IconDatabaseOutlineRegular,
            run: openContext,
            description: t('insights.openContext'),
          },
        ]
      : []),
    ...(openMaterialCommand
      ? [
          {
            name: 'save-material',
            alias: 'save-material',
            group: commands,
            label: t('material.message.save'),
            icon: IconFolderOpenOutlineRegular,
            run: openMaterialCommand,
            description: '',
          },
        ]
      : []),
  ]
  // The original /保存资料 command is also accepted when the menu label is translated differently.
  const rows = mention
    ? references.rows
    : rankByName(candidates, query === '保存资料' ? 'save-material' : query)
  const open =
    !!editor && enabled && (launcher || (focused && (!!typed || !!mention) && text !== dismissed))
  const index = Math.max(
    0,
    rows.findIndex((row) => row.name === active),
  )
  const optionId = (position: number) => id + '-command-' + position
  function dismiss() {
    setDismissed(text)
    setLauncher(false)
    setActive('')
  }
  function choose(position: number) {
    const row = rows[position]
    if (!row || !open || row.disabled) return
    dismiss()
    if (typed) change('')
    row.run()
  }
  useLayoutEffect(() => {
    if (open && active)
      anchor.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' })
  }, [active, open])
  const dismissLauncher = useRef<() => boolean>(() => false)
  dismissLauncher.current = () => {
    if (!open) return false
    dismiss()
    return true
  }
  useLayoutEffect(() => {
    if (anchor.current && viewport.menu)
      return attachNativeComposerMenuViewport(anchor.current, viewport.menu, () =>
        dismissLauncher.current(),
      )
  }, [])
  useLayoutEffect(() => {
    if (!editor) return
    setFocused(document.activeElement === editor)
    const focus = () => setFocused(true)
    const blur = () => {
      setFocused(false)
      setLauncher(false)
    }
    const edit = () => {
      setDismissed(null)
      setLauncher(false)
      setActive('')
    }
    editor.addEventListener('focus', focus)
    editor.addEventListener('blur', blur)
    editor.addEventListener('input', edit)
    return () => {
      editor.removeEventListener('focus', focus)
      editor.removeEventListener('blur', blur)
      editor.removeEventListener('input', edit)
    }
  }, [editor])
  useLayoutEffect(() => {
    if (!open || !editor) return
    const outside = (event: PointerEvent) => {
      if (
        event.target instanceof Node &&
        !anchor.current?.closest('[data-composer-card]')?.contains(event.target)
      )
        dismiss()
    }
    const keydown = (event: KeyboardEvent) => {
      if (
        event.isComposing ||
        event.keyCode === 229 ||
        event.ctrlKey ||
        event.metaKey ||
        event.altKey
      )
        return
      switch (event.key) {
        case 'ArrowDown':
        case 'ArrowUp':
          if (!rows.length) break
          setActive(
            rows[(index + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]!.name,
          )
          break
        case 'Escape':
          dismiss()
          break
        case 'Tab':
          if (event.shiftKey) {
            dismiss()
            return
          }
          if (rows[index]?.drill) {
            rows[index]!.drill!()
            setActive('')
          } else if (rows.length) choose(index)
          else {
            dismiss()
            return
          }
          break
        case 'Enter':
          if (event.shiftKey) return
          choose(index)
          break
        default:
          return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
    }
    editor.addEventListener('keydown', keydown, true)
    document.addEventListener('pointerdown', outside, true)
    return () => {
      editor.removeEventListener('keydown', keydown, true)
      document.removeEventListener('pointerdown', outside, true)
    }
  })
  return {
    list: open ? { id, active: rows.length ? optionId(index) : undefined } : undefined,
    overlay: (
      <div ref={anchor} className={input.overlayAnchor} data-composer-overlay>
        {open && (
          <MenuSurface className={menu.menu} data-trigger-menu="">
            <div
              className={menu.viewport}
              role="listbox"
              id={id}
              aria-label={t('composerCommands.candidates')}
              aria-activedescendant={rows.length ? optionId(index) : undefined}
            >
              {mention && references.dir && (
                <button
                  type="button"
                  className={menu.breadcrumb}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    references.up()
                    setActive('')
                  }}
                  aria-label={t('place.parent')}
                >
                  <CornerLeftUp size={13} />
                  {references.dir}
                </button>
              )}
              {rows.map((row, position) => (
                <Fragment key={row.name}>
                  {rows[position - 1]?.group !== row.group && (
                    <div className={menu.sectionTitle} role="presentation">
                      {row.group}
                    </div>
                  )}
                  <div className={menu.row}>
                    <button
                      id={optionId(position)}
                      type="button"
                      role="option"
                      tabIndex={-1}
                      aria-selected={position === index}
                      className={clsx(
                        menu.item,
                        mention && menu.reference,
                        position === index && menu.active,
                      )}
                      disabled={row.disabled}
                      onMouseDown={(event) => {
                        if (event.button === 0) event.preventDefault()
                      }}
                      onClick={() => choose(position)}
                      onMouseMove={() => setActive(row.name)}
                    >
                      <span className={menu.itemIcon} aria-hidden>
                        <row.icon size={14} />
                      </span>
                      <span className={menu.itemName}>{row.label}</span>
                      {row.alias && row.label.toLowerCase() !== row.alias && (
                        <span className={menu.itemAlias}>{row.alias}</span>
                      )}
                      {row.description && (
                        <span className={menu.itemDescription}>{row.description}</span>
                      )}
                    </button>
                    {row.drill && (
                      <button
                        type="button"
                        tabIndex={-1}
                        className={menu.drill}
                        aria-label={t('trigger.enterFolder', { name: row.label })}
                        onMouseDown={(e) => e.preventDefault()}
                        onClick={() => {
                          row.drill?.()
                          setActive('')
                        }}
                      >
                        <kbd>Tab</kbd>
                        <ChevronRight size={14} />
                      </button>
                    )}
                  </div>
                </Fragment>
              ))}
              {mention && references.error && (
                <div className={menu.status} role="status">
                  {references.error}
                </div>
              )}
              {!rows.length && (
                <div className={menu.status} role="status">
                  {mention ? references.empty : t('trigger.noResults')}
                </div>
              )}
            </div>
          </MenuSurface>
        )}
      </div>
    ),
    launcher: (
      <Tooltip label={t('composerCommands.open')} side="top" delayMs={500}>
        <button
          type="button"
          className={input.add}
          aria-label={t('composerCommands.open')}
          aria-haspopup="listbox"
          aria-expanded={open}
          aria-controls={open ? id : undefined}
          disabled={!enabled}
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            if (open) dismiss()
            else {
              editor?.focus()
              setActive('')
              setLauncher(true)
            }
          }}
        >
          <IconPlusOutlineMedium size={14} />
        </button>
      </Tooltip>
    ),
  }
}
