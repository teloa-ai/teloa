/** Preference updates across browser tabs on the same origin. */
import { withBrowserPreferenceWrite } from '../browser-preference-lock.ts'
import { ShortcutPersistence } from './protocol.ts'
import type {
  ShortcutStorageApi,
  ShortcutConfigSnapshot,
  ShortcutDefinition,
  ShortcutPlatform,
} from './protocol.ts'

/** Browser-profile and origin-local preference key. */
export const SHORTCUT_STORAGE_KEY = 'teloa.keybindings.v1'

/**
 * Connect localStorage and same-origin external updates to the shared transaction coordinator.
 * @param window - owning browser window.
 * @param platform - visiting device platform.
 * @param publish - accepts complete configuration snapshots.
 * @returns adapter and lifecycle disposal.
 */
export function webShortcutStorage(
  window: Window,
  platform: ShortcutPlatform,
  publish: (snapshot: ShortcutConfigSnapshot) => void,
): ShortcutStorageApi & { dispose(): void } {
  const persistence = new ShortcutPersistence(
    {
      read: () => window.localStorage.getItem(SHORTCUT_STORAGE_KEY),
      write: (raw) => {
        window.localStorage.setItem(SHORTCUT_STORAGE_KEY, raw)
      },
    },
    'web',
    platform,
    true,
    publish,
  )
  const changed = (event: StorageEvent): void => {
    if (event.key === null || event.key === SHORTCUT_STORAGE_KEY) void persistence.readCurrent()
  }
  window.addEventListener('storage', changed)
  return {
    get: (definitions: readonly ShortcutDefinition[]) => {
      persistence.setDefinitions(definitions)
      return persistence.readCurrent()
    },
    edit: (edit, revision) =>
      withBrowserPreferenceWrite(window, 'teloa.keybindings', 'teloa-keyboard-writes', () =>
        persistence.edit(edit, revision),
      ),
    dispose: () => {
      window.removeEventListener('storage', changed)
      persistence.dispose()
    },
  }
}
