import { closeTopModal } from '../conversation/primitives/useModalLayer.ts'
import { fixedCommands } from './fixed.ts'
import { installKeyboard, visitingPlatform } from './dom.ts'
import { ShortcutRegistry } from './registry.ts'
import { createSnapshotStore } from './snapshot.ts'
import { webShortcutStorage } from './storage.ts'
import {
  initialShortcutConfig,
  normalizeBinding,
  bindingIssue,
  overlappingBindings,
  presentBinding,
  type ShortcutBinding,
  type ShortcutCommandId,
  type ShortcutEdit,
  type ShortcutRevision,
  type ShortcutSaveResult,
} from './protocol.ts'
import type { ShortcutCommand, ShortcutFixedCommand, ShortcutFixedInput } from './types.ts'
import type { ShortcutTranslate } from './labels.ts'

const common = ['primary', 'alt'] as const
const actions = [
  ['shortcuts.open', 'Slash', ['primary'], ['shortcuts', 'keyboard shortcuts']],
  ['session.new', 'KeyN', common, ['new session', 'new chat']],
  ['session.rename', 'KeyG', common, ['rename session']],
  ['session.archive', 'KeyA', common, ['archive session']],
  ['session.search', 'KeyK', common, ['search conversations', 'search sessions']],
  ['sidebar.left.toggle', 'KeyB', common, ['sidebar', 'toggle left sidebar']],
  ['settings.open', 'Comma', common, ['settings', 'preferences']],
  ['sidebar.right.toggle', 'KeyB', ['primary', 'shift'], ['right sidebar', 'toggle right panel']],
  ['workspace.files', 'KeyP', common, ['workspace files', 'files']],
  ['pane.split', 'Backslash', ['primary'], ['split', 'panel']],
  ['pane.fullscreen.toggle', 'Enter', common, ['fullscreen', 'panel']],
  ['page.refresh', 'KeyR', common, ['refresh', 'page', 'file tree']],
  ['page.close', 'KeyW', common, ['close', 'page', 'close tab']],
  ['browser.new', 'KeyT', common, ['browser', 'new browser tab']],
  ['terminal.new', 'Backquote', ['control'], ['new terminal', 'shell']],
] as const
export type WorkbenchCommand = (typeof actions)[number][0]
type ResolveTarget = () => (() => void) | undefined
export type KeyboardLabels = {
  shortcut: ShortcutTranslate
  command: (id: WorkbenchCommand | FixedInput) => string
}

const fixed = [
  ['input.send', 'Enter', 'Enter', 'input'],
  ['input.newline', 'Enter', 'Shift+Enter', 'input'],
  ['input.suggestion', 'Tab', 'Tab', 'input'],
  ['response.stop', 'Escape', 'Esc', 'input'],
  ['approval.allow', 'Enter', 'Enter', 'approval'],
  ['approval.reject', 'Escape', 'Esc', 'approval'],
] as const
type FixedInput = (typeof fixed)[number][0]
type ReferenceState = { open: boolean; query: string; focusRequest: number }

export class WorkbenchKeyboard {
  private readonly fixedInput = new Set<(input: ShortcutFixedInput) => void>()
  observeFixedInput(listener: (input: ShortcutFixedInput) => void) {
    this.fixedInput.add(listener)
    return () => {
      this.fixedInput.delete(listener)
    }
  }
  readonly platform
  readonly registry
  readonly reference = createSnapshotStore<ReferenceState>({
    open: false,
    query: '',
    focusRequest: 0,
  })
  readonly actions = {
    open: () =>
      this.reference.set({
        ...this.reference.getSnapshot(),
        open: true,
        focusRequest: this.reference.getSnapshot().focusRequest + 1,
      }),
    close: () => this.reference.set({ open: false, query: '', focusRequest: 0 }),
    search: (query: string) => this.reference.set({ ...this.reference.getSnapshot(), query }),
  }
  private storage?: ReturnType<typeof webShortcutStorage> | undefined
  private targets = new Map<WorkbenchCommand, ResolveTarget>()
  private labels: KeyboardLabels

  constructor(device: Navigator, labels: KeyboardLabels) {
    this.platform = visitingPlatform(device)
    this.labels = labels
    this.registry = new ShortcutRegistry('web', this.platform, initialShortcutConfig())
  }
  localize(labels: KeyboardLabels) {
    this.labels = labels
    this.registry.refreshLabels()
  }
  target(id: WorkbenchCommand, resolve: ResolveTarget) {
    this.targets.set(id, resolve)
    return () => {
      if (this.targets.get(id) === resolve) this.targets.delete(id)
    }
  }
  attach(window: Window, root: HTMLElement) {
    this.registry.configure(initialShortcutConfig())
    const remove: (() => void)[] = []
    for (const row of actions) {
      const [id, code, modifiers, aliases] = row
      const binding: ShortcutBinding = { code, modifiers }
      const defaults: ShortcutCommand['defaults'] = {
        'web:windows': binding,
        ...(id === 'page.refresh' ? {} : { 'web:macos': binding }),
        ...(id === 'shortcuts.open' ? { 'web:linux': binding } : {}),
      }
      remove.push(
        this.registry.register({
          id: id as ShortcutCommandId,
          label: () => this.labels.command(id),
          aliases,
          defaults,
          regions:
            id === 'sidebar.left.toggle' ? ['page', 'editable'] : ['page', 'editable', 'terminal'],
          modals:
            id === 'shortcuts.open'
              ? ['settings', 'shortcuts']
              : id === 'settings.open'
                ? ['settings']
                : id === 'page.close'
                  ? ['settings', 'shortcuts', 'other']
                  : [],
          resolve: ({ modal, target }) => {
            if (id === 'page.close' && modal !== null)
              return { status: 'handled', run: () => closeTopModal(root.ownerDocument) }
            if (target && target !== root.ownerDocument.body && !root.contains(target))
              return { status: 'pass' }
            if (id === 'shortcuts.open')
              return {
                status: 'handled',
                run:
                  modal === 'shortcuts'
                    ? () => closeTopModal(root.ownerDocument)
                    : this.actions.open,
              }
            const run = this.targets.get(id)?.()
            return run ? { status: 'handled', run } : { status: 'blocked', reason: 'unavailable' }
          },
        }),
      )
    }
    for (const row of fixedCommands((key, params) => this.labels.shortcut(key, params)))
      remove.push(this.registry.registerFixed(row))
    for (const [id, code, label, group] of fixed) {
      const command: ShortcutFixedCommand = {
        id: id as ShortcutCommandId,
        group,
        label: () => this.labels.command(id),
        keys: id === 'response.stop' ? [label, label] : [label],
        bindings: [{ code, modifiers: id === 'input.newline' ? ['shift'] : [] }],
      }
      remove.push(this.registry.registerFixed(command))
    }
    const accept = (snapshot: ReturnType<typeof initialShortcutConfig>) => {
      if (
        this.storage === storage &&
        snapshot.sequence >= this.registry.config.getSnapshot().sequence
      )
        this.registry.configure(snapshot)
    }
    const storage = webShortcutStorage(window, this.platform, accept)
    this.storage = storage
    void storage.get(this.registry.definitions()).then(accept, () => {
      if (this.storage === storage)
        this.registry.configure({
          ...this.registry.config.getSnapshot(),
          status: 'unreadable',
          error: 'read',
        })
    })
    const stop = installKeyboard(window, this.registry, (input) => {
      for (const listener of this.fixedInput) listener(input)
    })
    return () => {
      stop()
      storage.dispose()
      this.storage = undefined
      for (const dispose of remove.reverse()) dispose()
    }
  }
  describeBinding = (binding: ShortcutBinding | null) => {
    const value = binding === null ? null : normalizeBinding(binding, this.platform)
    return {
      binding: value,
      keys: presentBinding(value, this.platform).keys,
      issue: value === null ? null : bindingIssue(value, 'web', this.platform),
      conflicts:
        value === null
          ? []
          : [
              ...this.registry.catalog
                .getSnapshot()
                .filter((r) => r.binding && overlappingBindings(r.binding, value))
                .map((r) => r.id),
              ...this.registry.fixedCatalog
                .getSnapshot()
                .filter((r) => r.bindings.some((b) => overlappingBindings(b, value)))
                .map((r) => r.id),
            ],
    }
  }
  edit = async (change: ShortcutEdit, revision: ShortcutRevision): Promise<ShortcutSaveResult> => {
    const storage = this.storage
    if (!storage) return { status: 'not-ready', snapshot: this.registry.config.getSnapshot() }
    try {
      const result = await storage.edit(change, revision)
      if (
        this.storage === storage &&
        result.snapshot.sequence >= this.registry.config.getSnapshot().sequence
      )
        this.registry.configure(result.snapshot)
      return result
    } catch {
      return { status: 'write-failed', snapshot: this.registry.config.getSnapshot() }
    }
  }
}
