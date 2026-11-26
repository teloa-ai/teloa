import { Toast } from './primitives/Toast.tsx'
import { IconWarningOutlineRegular } from './primitives/icons/index.tsx'
import { WorkbenchPortal } from './primitives/workbench-portal.ts'

export function PromptRejectionToast({
  text,
  anchor,
  onDone,
}: {
  text: string
  anchor: HTMLElement | null
  onDone: () => void
}) {
  return (
    <WorkbenchPortal.Provider
      value={anchor?.closest<HTMLElement>('[data-guest-workbench]') ?? null}
    >
      <Toast text={text} icon={<IconWarningOutlineRegular />} anchor={anchor} onDone={onDone} />
    </WorkbenchPortal.Provider>
  )
}
