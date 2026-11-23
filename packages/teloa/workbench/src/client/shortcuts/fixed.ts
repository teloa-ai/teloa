import type { ShortcutCommandId } from './binding.ts'
import type { ShortcutTranslate } from './labels.ts'
/** Menu reservations contributed by the product's shortcut reference integration. */
import type { ShortcutFixedCommand } from './types.ts'

/**
 * Describe shared menu actions for display and conflict checking.
 * @param t - shortcut dictionary.
 * @returns read-only actions and each physical combination they occupy.
 */
export function fixedCommands(t: ShortcutTranslate): readonly ShortcutFixedCommand[] {
  const rows = [
    {
      id: 'move',
      keys: ['↑', '↓'],
      bindings: [
        { code: 'ArrowUp', modifiers: [] },
        { code: 'ArrowDown', modifiers: [] },
      ],
      group: 'menus',
    },
    { id: 'select', keys: ['Enter'], bindings: [{ code: 'Enter', modifiers: [] }], group: 'menus' },
    { id: 'dismiss', keys: ['Esc'], bindings: [{ code: 'Escape', modifiers: [] }], group: 'menus' },
  ] as const
  return rows.map((row) => ({
    ...row,
    id: `fixed.${row.id}` as ShortcutCommandId,
    label: () => t(row.id),
  }))
}
