import { useReferenceProps } from './use-shortcuts.ts'
import { ShortcutReference, ShortcutsRow } from './Reference.tsx'
import { WorkbenchPortal } from '../conversation/primitives/workbench-portal.ts'
import type { WorkbenchKeyboard } from './keyboard.ts'

export function KeyboardSettings({ keyboard }: { keyboard: WorkbenchKeyboard }) {
  return <ShortcutsRow {...useReferenceProps(keyboard)} />
}
export function KeyboardReference({
  keyboard,
  root,
}: {
  keyboard: WorkbenchKeyboard
  root: HTMLElement | null
}) {
  const props = useReferenceProps(keyboard)
  return (
    <WorkbenchPortal.Provider value={root}>
      <ShortcutReference {...props} />
    </WorkbenchPortal.Provider>
  )
}
