import { hash } from 'fast-sha256'

// JSON escapes can hide the format marker. Let the parser decide for those objects.
export function mayContainDefinition(text: string) {
  return text.includes('{') && (text.includes('teloa.team/v1') || text.includes('\\'))
}

/** The offsets refer to the original confirmed message, before Markdown rendering. */
export function definitionExcerpts(text: string) {
  const found: { title: string; start: number; end: number; digest: string }[] = []
  if (!mayContainDefinition(text)) return found
  const candidates = [
    { text: text.trim(), start: text.indexOf(text.trim()) },
    ...Array.from(
      text.matchAll(/^`{3,}(?:json)?[^\S\n]*\r?\n([\s\S]*?)^`{3,}[^\S\n]*$/gim),
      (m) => {
        const body = m[1]!.trim()
        return { text: body, start: m.index! + m[0].indexOf('\n') + 1 + m[1]!.indexOf(body) }
      },
    ),
  ]
  for (const value of candidates) {
    if (!value.text.startsWith('{') || !value.text.endsWith('}')) continue
    try {
      const data = JSON.parse(value.text)
      if (
        data.format !== 'teloa.team/v1' ||
        typeof data.title !== 'string' ||
        !Array.isArray(data.resources)
      )
        continue
      const bytes = new TextEncoder().encode(value.text)
      if (bytes.length > 900000) continue
      found.push({
        title: data.title as string,
        start: value.start,
        end: value.start + value.text.length,
        digest: Array.from(hash(bytes), (n) => n.toString(16).padStart(2, '0')).join(''),
      })
    } catch {
      /* Other fenced blocks can contain code or prose. */
    }
  }
  return found
}
