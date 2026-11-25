// Render the original plain-text quotation without loading links or images.
export function groupReplyExcerpt(text: string): string {
  return text
    .replace(/^```[^\n]*$/gm, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/gm, '')
    .replace(/\*\*([^*]+)\*\*|__([^_]+)__/g, (_match, bold, under) => bold ?? under)
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 180)
}
