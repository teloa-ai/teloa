/** Search passage addresses count Unicode code points, with an exclusive end. */
export const materialExcerptLimit = 192
export type MaterialExcerptRange = { start: number; end: number }
export type MaterialExcerpt = MaterialExcerptRange & {
  documentId: string
  version: number
  digest: string
  title: string
  text: string
  firstLine: number
  lastLine: number
}

export function readMaterialExcerptRange(value: string | null): MaterialExcerptRange | null {
  const match = /^(0|[1-9]\d{0,5})-([1-9]\d{0,5})$/.exec(value ?? '')
  if (!match) return null
  const start = Number(match[1]),
    end = Number(match[2])
  return end <= 512000 && end > start && end - start <= materialExcerptLimit ? { start, end } : null
}

export type DialogueMaterialSource = MaterialExcerptRange & {
  id: string
  messageId: string
  documentId: string
  version: number
  title: string
  digest: string
}
export type DialogueCitation = Pick<
  DialogueMaterialSource,
  'id' | 'messageId' | 'documentId' | 'version' | 'digest' | 'title'
> & { createdAt: string }

export interface DialogueMaterialSourcePage {
  conversationId: string
  items: DialogueMaterialSource[]
  next: string | null
}
export interface DialogueMaterialExcerptPage {
  conversationId: string
  messageId: string
  sourceId: string
  items: MaterialExcerpt[]
  next: string | null
}
