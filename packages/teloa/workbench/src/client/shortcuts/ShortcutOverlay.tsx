import { lazy, Suspense, useRef, useSyncExternalStore, type RefObject } from 'react'
import type { WorkbenchKeyboard } from './keyboard.ts'
const Reference = lazy(() =>
  import('./ShortcutControls.tsx').then((m) => ({ default: m.KeyboardReference })),
)

export function ShortcutOverlay({
  keyboard,
  frame,
}: {
  keyboard: WorkbenchKeyboard
  frame: RefObject<HTMLElement>
}) {
  const state = useSyncExternalStore(keyboard.reference.subscribe, keyboard.reference.getSnapshot)
  const shown = useRef(false)
  if (state.open) shown.current = true
  return shown.current ? (
    <Suspense fallback={null}>
      <Reference keyboard={keyboard} root={frame.current} />
    </Suspense>
  ) : null
}
