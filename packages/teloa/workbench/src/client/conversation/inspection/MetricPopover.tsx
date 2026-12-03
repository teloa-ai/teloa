import { useContext, useId, type ReactNode } from 'react'
import { WorkbenchPortal } from '../primitives/workbench-portal.ts'
import { createPortal } from 'react-dom'
import { MEASURE_STYLE, useStatDialog } from './stat-dialog.ts'
import css from './ComposerInspection.module.css'
import dialog from './stat-dialog.module.css'

export function Metric({
  label,
  titleValue,
  reading,
  icon,
  children,
}: {
  label: string
  titleValue?: string
  reading: string
  icon: ReactNode
  children: ReactNode
}) {
  const id = useId(),
    { open, setOpen, rootRef, panelRef, pos } = useStatDialog()
  const portal = useContext(WorkbenchPortal) ?? document.body
  return (
    <span ref={rootRef}>
      <button
        type="button"
        className={css.metric}
        aria-label={label}
        title={label}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {icon}
        {reading}
      </button>
      {open &&
        createPortal(
          <div
            id={id}
            role="dialog"
            aria-label={label}
            ref={panelRef}
            className={dialog.panel}
            style={pos ?? MEASURE_STYLE}
          >
            <div className={dialog.title}>
              <strong>{label}</strong>
              <span>{titleValue}</span>
            </div>
            <div className={dialog.titleRule} />
            {children}
          </div>,
          portal,
        )}
    </span>
  )
}
export function Reading({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt>{label}</dt>
      <dd>{value}</dd>
    </>
  )
}
