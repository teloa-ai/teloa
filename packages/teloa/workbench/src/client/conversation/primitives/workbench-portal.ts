import { createContext } from 'react'

/** Keeps floating controls under the workbench's active theme and language. */
export const WorkbenchPortal = createContext<HTMLElement | null>(null)
