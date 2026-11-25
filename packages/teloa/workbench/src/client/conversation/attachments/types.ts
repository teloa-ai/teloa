import type { ConversationKey } from '../input-locales.ts'
import type { ImageLightboxLabels } from '../primitives/ImageLightbox.tsx'
export type Translate = (
  key: ConversationKey,
  args?: Readonly<Record<string, string | number>>,
) => string
export type ComposerImageAttachment = { kind: 'image'; id: string; file: File; previewUrl: string }
export type ComposerAttachment = ComposerImageAttachment | { kind: 'file'; id: string; file: File }
export interface ComposerAttachmentsProps {
  conversation: string
  attachments: readonly ComposerAttachment[]
  canAcceptDrop: boolean
  onAddFiles: (files: readonly File[], directories?: ReadonlySet<File>) => void
  onRemoveAttachment: (id: string) => void
  uploads: Record<
    string,
    { status: 'ready' | 'error' } | { status: 'uploading'; loaded: number; total: number }
  >
  onRetryFile: (id: string) => void
  dropLimits?: { count: number; size: string }
  t: Translate
}
export interface ImageAttachmentRef {
  attachmentId: string
  name?: string
  bytes: number
  digest: string
  mediaType: string
}
export interface MessageImageLabels {
  image: string
  open: string
  openNamed: (label: string) => string
  loading: string
  loadFailed: string
  lightbox: ImageLightboxLabels
}
