import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import { useI18n } from '../i18n/provider.tsx'
import { WorkbenchKeyboard, type KeyboardLabels, type WorkbenchCommand } from './keyboard.ts'
import { shortcutLabels } from './labels.ts'
import type { ShortcutRuntime } from './protocol.ts'

export const KeyboardContext = createContext<WorkbenchKeyboard | null>(null)
const recording: (active: boolean) => Promise<void> = async () => {
  /* The web editor owns physical input in its focused recorder. */
}

function useKeyboardLabels(): KeyboardLabels {
  const { locale, t } = useI18n()
  return useMemo(() => {
    const shortcut = shortcutLabels(locale)
    return {
      shortcut,
      command: (id) => {
        switch (id) {
          case 'shortcuts.open':
            return shortcut('open')
          case 'settings.open':
            return t('shell.settings')
          case 'session.rename':
            return t('workDirectory.rename.title')
          case 'session.archive':
            return t('workDirectory.archive.title')
          case 'session.search':
            return t('workDirectory.search.aria')
          case 'session.new':
            return t('navigation.newConversation')
          case 'sidebar.left.toggle':
            return shortcut('toggle-navigation')
          case 'sidebar.right.toggle':
            return shortcut('toggle-files')
          case 'workspace.files':
            return t('workingFile.panel')
          case 'page.refresh':
            return shortcut('refresh-page')
          case 'pane.split':
            return t('workingFile.split')
          case 'pane.fullscreen.toggle':
            return shortcut('toggle-fullscreen')
          case 'page.close':
            return shortcut('close-page')
          case 'browser.new':
            return t('sidebarTools.browser')
          case 'terminal.new':
            return t('pty.new')
          case 'input.send':
            return t('collaboration.composer.send')
          case 'input.newline':
            return shortcut('new-line')
          case 'input.suggestion':
            return shortcut('accept-suggestion')
          case 'response.stop':
            return shortcut('stop-response')
          case 'approval.allow':
            return shortcut('allow-once')
          case 'approval.reject':
            return shortcut('reject')
        }
      },
    }
  }, [locale, t])
}

export function useWorkbenchKeyboard(session: string | undefined, root: RefObject<HTMLElement>) {
  const labels = useKeyboardLabels(),
    current = useRef(labels)
  current.current = labels
  const keyboard = useMemo(
    () => (session ? new WorkbenchKeyboard(navigator, current.current) : null),
    [session],
  )
  useEffect(() => {
    if (keyboard && root.current)
      return keyboard.attach(root.current.ownerDocument.defaultView!, root.current)
  }, [keyboard, root])
  useEffect(() => {
    keyboard?.localize(labels)
  }, [keyboard, labels])
  return keyboard
}
export function useKeyboardTarget(
  keyboard: WorkbenchKeyboard | null,
  id: WorkbenchCommand,
  target: () => undefined | (() => void),
) {
  const latest = useRef(target)
  latest.current = target
  useLayoutEffect(() => keyboard?.target(id, () => latest.current()), [keyboard, id])
}
export function useReferenceProps(keyboard: WorkbenchKeyboard) {
  const { shortcut: t } = useKeyboardLabels()
  const state = useSyncExternalStore(keyboard.reference.subscribe, keyboard.reference.getSnapshot)
  const { catalog, config, fixedCatalog } = keyboard.registry
  return {
    state,
    actions: keyboard.actions,
    runtime: 'web' as ShortcutRuntime,
    platform: keyboard.platform,
    t,
    catalog: useSyncExternalStore(catalog.subscribe, catalog.getSnapshot),
    config: useSyncExternalStore(config.subscribe, config.getSnapshot),
    fixedCatalog: useSyncExternalStore(fixedCatalog.subscribe, fixedCatalog.getSnapshot),
    edit: keyboard.edit,
    recording,
    describeBinding: keyboard.describeBinding,
  }
}
export type ReferenceProps = ReturnType<typeof useReferenceProps>
export function useKeyboard() {
  return useContext(KeyboardContext)
}
