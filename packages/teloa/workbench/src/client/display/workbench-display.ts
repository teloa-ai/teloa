import type { CSSProperties } from 'react'
import type { DisplayPreferences, WorkbenchDisplay } from '@teloa/protocol'
import { prototypeThemes } from '../../brand/prototype-theme.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { useOwnerSetting } from '../profile/use-owner-profile.ts'
import './base.css'
import './gradient-shadow-text.css'

export const displayPath = '/api/settings/display'
export const useWorkbenchDisplay = (owner: DirectoryOwner | undefined) =>
  useOwnerSetting<WorkbenchDisplay>(owner, displayPath, 'displayChanged')

export function workbenchStyle(
  scheme: 'light' | 'dark',
  values: DisplayPreferences,
): CSSProperties {
  const palette = prototypeThemes[scheme]
  const textFamily = values.text.family
    ? values.text.family + ', ' + palette['--teloa-design-font']
    : palette['--teloa-design-font']
  const codeFamily = values.code.family
    ? values.code.family + ', ' + palette['--teloa-design-mono']
    : palette['--teloa-design-mono']
  return {
    ...palette,
    colorScheme: scheme,
    '--teloa-design-font': textFamily,
    '--teloa-design-mono': codeFamily,
    '--dsw-font-family': textFamily,
    '--ds-font-family-code': codeFamily,
    '--dsh-content-font-size': values.text.size + 'px',
    '--dsh-code-font-size': values.code.size + 'px',
    '--dsh-terminal-font-size': values.terminal.size + 'px',
    '--dsh-font-family-terminal':
      values.terminal.family || 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace',
  } as CSSProperties
}
