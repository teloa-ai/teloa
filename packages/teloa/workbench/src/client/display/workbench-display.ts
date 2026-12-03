import { useState, useEffect, useLayoutEffect, type CSSProperties } from 'react'
import type { DisplayPreferences, WorkbenchDisplay } from '@teloa/protocol'
import { prototypeThemes } from '../../brand/prototype-theme.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { useOwnerSetting } from '../profile/use-owner-profile.ts'
import './base.css'
import './controls.css'
import './gradient-shadow-text.css'
import './shiki.css'

export const displayPath = '/api/settings/display'
export const useWorkbenchDisplay = (owner: DirectoryOwner | undefined) =>
  useOwnerSetting<WorkbenchDisplay>(owner, displayPath, 'displayChanged')

export function useWorkbenchColorScheme(theme: DisplayPreferences['theme']) {
  const [systemScheme, setColorScheme] = useState<'light' | 'dark'>(() =>
    globalThis.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
  )
  // 无本人设置的访客视图沿用系统外观；系统设置改变后同步令牌，不在左栏另设主题开关。
  useEffect(() => {
    const preference = globalThis.matchMedia?.('(prefers-color-scheme: dark)')
    if (!preference) return
    const sync = () => setColorScheme(preference.matches ? 'dark' : 'light')
    sync()
    preference.addEventListener('change', sync)
    return () => preference.removeEventListener('change', sync)
  }, [])
  const scheme = theme === 'system' ? systemScheme : theme
  useLayoutEffect(() => {
    const color = document.createElement('meta')
    color.name = 'theme-color'
    color.content = prototypeThemes[scheme]['--teloa-design-bg']!
    document.head.append(color)
    const dark = document.body.getAttribute('data-ds-dark-theme')
    document.body.toggleAttribute('data-ds-dark-theme', scheme === 'dark')
    return () => {
      color.remove()
      if (dark === null) document.body.removeAttribute('data-ds-dark-theme')
      else document.body.setAttribute('data-ds-dark-theme', dark)
    }
  }, [scheme])
  return scheme
}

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
  // The original Teloa theme maps the embedded controls' public tokens to its own palette.
  const aliases: Record<string, string> = {}
  for (const [token, color] of Object.entries({
    'bg-base': 'bg',
    'bg-layer-1': 'surface',
    'bg-layer-2': 'subtle',
    'bg-layer-3': 'hover',
    'bg-overlay': 'surface',
    'bg-module-platform': 'sidebar',
    'bg-multi-select': 'accent-bg',
    'bg-mask-1': 'overlay',
    'bg-mask-2': 'overlay',
    'label-primary': 'text',
    'label-primary-bluish': 'text',
    'label-primary-dimmed': 'text',
    'label-secondary': 'muted',
    'label-tertiary': 'muted',
    'label-caption': 'muted',
    'label-dimmed': 'muted',
    'label-primary-inverted': 'surface',
    'border-l1': 'border',
    'border-l2': 'border',
    'border-l3': 'border',
    'border-l4': 'border',
    'brand-primary': 'primary',
    'brand-text': 'accent',
    'brand-primary-invert': 'on-primary',
    'interactive-bg-hover': 'hover',
    'interactive-bg-active': 'hover',
    'interactive-bg-hover-accent': 'accent-bg',
    'button-info-fill': 'primary',
    'button-info-hover': 'primary',
  }))
    aliases['--dsw-alias-' + token] = palette['--teloa-design-' + color]!
  return {
    ...palette,
    ...aliases,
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
