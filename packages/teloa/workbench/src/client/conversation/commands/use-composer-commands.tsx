import { Fragment, useContext, useId, useLayoutEffect, useRef, useState } from 'react'
import type { GroupParticipant } from '@teloa/protocol'
import clsx from 'clsx'
import { MessagesSquare } from 'lucide-react'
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
  IconUserOutlineRegular,
} from '../primitives/icons/index.tsx'
import { rankByName } from '../primitives/rank-by-name.ts'
import { attachNativeComposerMenuViewport } from './native-menu-viewport.ts'
import viewport from './NativeComposerMenuViewport.module.css'
import menu from './MenuView.module.css'
import input from '../InputBar.module.css'

interface CommandInput {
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
  const mention = mentionEmployees && /(?:^|\s)@([^\s@]{0,80})$/u.exec(text)
  const listEmployees = !launcher && !!mention
  const query = launcher ? '' : (mention?.[1] ?? typed?.[1] ?? '')
  const candidates = [
    {
      name: 'file',
      label: t('market.forms.upload'),
      icon: IconPaperclipOutlineRegular,
      run: openFile,
      description: '',
    },
    ...(openFeedback && editor
      ? [
          {
            name: 'feedback',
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
            menuOnly: true,
            label: t('side.history'),
            icon: MessagesSquare,
            run: () => side.openList(editor),
            description: '',
          },
        ]
      : []),
    ...(openModel
      ? [
          {
            name: 'model',
            label: t('composer.model'),
            icon: IconDatabaseOutlineRegular,
            run: openModel,
            description: '',
          },
        ]
      : []),
    ...(openContext
      ? [
          {
            name: 'context',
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
            label: t('material.message.save'),
            icon: IconFolderOpenOutlineRegular,
            run: openMaterialCommand,
            description: '',
          },
        ]
      : []),
  ]
  const employees = listEmployees
    ? (mentionEmployees ?? []).map((employee) => ({
        name: employee.id,
        label: employee.name + ' · ' + employee.teamName,
        description: '',
        icon: IconUserOutlineRegular,
        run: () => {
          const at = text.lastIndexOf('@')
          const matches = mentionEmployees!.filter((person) => person.name === employee.name)
          const label =
            matches.length === 1 ? employee.name : employee.name + '（' + employee.teamName + '）'
          change(text.slice(0, at) + '@' + label + ' ')
        },
      }))
    : []
  const rows = rankByName(listEmployees ? employees : candidates, query).slice(
    0,
    listEmployees ? 12 : undefined,
  )
  const open =
    !!editor &&
    enabled &&
    rows.length > 0 &&
    (launcher || (focused && (!!typed || listEmployees) && text !== dismissed))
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
    if (!row || !open) return
    dismiss()
    if (typed && !launcher) change('')
    row.run()
  }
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
          setActive(
            rows[(index + (event.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length]!.name,
          )
          break
        case 'Escape':
          dismiss()
          break
        case 'Tab':
          if (event.shiftKey) dismiss()
          else choose(index)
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
    list: open ? { id, active: optionId(index) } : undefined,
    overlay: (
      <div ref={anchor} className={input.overlayAnchor} data-composer-overlay>
        {open && (
          <MenuSurface className={menu.menu} data-trigger-menu="">
            <div
              className={menu.viewport}
              role="listbox"
              id={id}
              aria-label={t('composerCommands.candidates')}
              aria-activedescendant={optionId(index)}
            >
              <div className={menu.sectionTitle} role="presentation">
                {t(
                  listEmployees
                    ? 'employeeForward.mention'
                    : query
                      ? 'composerCommands.commands'
                      : 'composerCommands.add',
                )}
              </div>
              {rows.map((row, position) => (
                <Fragment key={row.name}>
                  {!listEmployees &&
                    !query &&
                    (row.name === 'model' || (!openModel && row.name === 'context')) && (
                      <div className={menu.sectionTitle} role="presentation">
                        {t('composerCommands.commands')}
                      </div>
                    )}
                  <button
                    id={optionId(position)}
                    type="button"
                    role="option"
                    tabIndex={-1}
                    aria-selected={position === index}
                    className={clsx(menu.item, position === index && menu.active)}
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
                    {!listEmployees &&
                      !('menuOnly' in row) &&
                      row.label.toLowerCase() !== row.name && (
                        <span className={menu.itemAlias}>{row.name}</span>
                      )}
                    {row.description && (
                      <span className={menu.itemDescription}>{row.description}</span>
                    )}
                  </button>
                </Fragment>
              ))}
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
