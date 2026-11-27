import { z } from 'zod'

export const displayLanguages = [
  'zh-CN',
  'zh-Hant',
  'en',
  'ja',
  'ko',
  'vi',
  'es',
  'fr',
  'de',
  'pt',
  'zh-TW',
  'zh-HK',
] as const
export const displayFontSizes = {
  text: { min: 10, max: 22, default: 14 },
  code: { min: 10, max: 16, default: 11 },
  terminal: { min: 10, max: 20, default: 13 },
} as const
export type DisplayFontRole = keyof typeof displayFontSizes
const genericFonts = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'cursive',
  'fantasy',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
  'emoji',
  'math',
  'fangsong',
  '-apple-system',
  'blinkmacsystemfont',
])

/** CSS family names, including quoted multi-word names, follow the original preference input. */
export function normalizeDisplayFont(value: string) {
  return value
    .split(',')
    .map((part) =>
      part
        // eslint-disable-next-line no-control-regex -- Font names cannot contain ASCII control characters or CSS quoting delimiters.
        .replace(/["'\\<>\u0000-\u001f\u007f]/gu, '')
        .replace(/\s+/gu, ' ')
        .trim(),
    )
    .filter(Boolean)
    .map((name) => (genericFonts.has(name.toLowerCase()) ? name : '"' + name + '"'))
    .join(', ')
}
const family = z.string().max(800).transform(normalizeDisplayFont).pipe(z.string().max(800))
const font = (role: DisplayFontRole) =>
  z.strictObject({
    size: z.int().min(displayFontSizes[role].min).max(displayFontSizes[role].max),
    family,
  })
export const displayPreferences = z.strictObject({
  theme: z.enum(['system', 'light', 'dark']),
  language: z.enum(displayLanguages).nullable(),
  developerTools: z.boolean(),
  text: font('text'),
  code: font('code'),
  terminal: font('terminal'),
})
export type DisplayPreferences = z.infer<typeof displayPreferences>
export const defaultDisplayPreferences: DisplayPreferences = {
  theme: 'system',
  language: null,
  developerTools: true,
  text: { size: displayFontSizes.text.default, family: '' },
  code: { size: displayFontSizes.code.default, family: '' },
  terminal: { size: displayFontSizes.terminal.default, family: '' },
}
export interface WorkbenchDisplay {
  revision: number
  preferences: DisplayPreferences
}
export const editWorkbenchDisplay = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  preferences: displayPreferences.extend({ developerTools: z.boolean().optional() }),
})
