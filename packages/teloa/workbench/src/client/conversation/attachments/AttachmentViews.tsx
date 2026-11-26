import { useCallback, useEffect, useMemo, useState, type RefObject } from 'react'
import type { VisibleMessage } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { verifiedBytes } from '../../artifacts/verified-bytes.ts'
import { Button } from '../primitives/Button.tsx'
import { IconPaperclipOutlineRegular } from '../primitives/icons/index.tsx'
import { FileTypeIcon } from '../primitives/FileTypeIcon.tsx'
import { zh, en } from '../input-locales.ts'
import { DraftAttachmentReview } from './DraftAttachmentReview.tsx'
import { ComposerAttachments } from './ComposerAttachments.tsx'
import { ImageGallery } from './MessageImage.tsx'
import { messageImageLabels } from './labels.ts'
import type { Translate, ComposerAttachment, ImageAttachmentRef } from './types.ts'
import type { useWorkbenchChat } from '../chat-client.ts'

const isImage = (media: string, bytes: number) =>
  bytes <= 20 * 1024 * 1024 && /^image\/(?:png|jpeg|webp|gif|avif)$/u.test(media)
function useWords(): Translate {
  const { locale } = useI18n()
  return useCallback(
    (key, values) => {
      const text: string = (locale.startsWith('zh') ? zh : en)[key]
      return text.replace(/\{(\w+)\}/gu, (match, key: string) =>
        values?.[key] === undefined ? match : String(values[key]),
      )
    },
    [locale],
  )
}
type Chat = ReturnType<typeof useWorkbenchChat>
export function AttachmentPicker({
  chat,
  input,
}: {
  chat: Chat
  input: RefObject<HTMLInputElement>
}) {
  const { t } = useI18n()
  return (
    <>
      <input
        hidden
        multiple
        type="file"
        data-conversation-file-picker
        ref={input}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? [])
          event.currentTarget.value = ''
          void chat.addFiles(files)
        }}
      />
      <Button
        variant="ghost"
        aria-label={t('collaboration.attachment.add')}
        title={t('collaboration.attachment.add')}
        disabled={chat.sending || !chat.fileDraft.ready}
        onClick={() => input.current?.click()}
      >
        <IconPaperclipOutlineRegular />
      </Button>
    </>
  )
}
export function DraftAttachments({ chat }: { chat: Chat }) {
  const words = useWords(),
    { t } = useI18n()
  const [images, setImages] = useState<Map<File, string>>(new Map())
  useEffect(() => {
    const urls = new Map<File, string>()
    for (const { file } of chat.fileDraft.files)
      if (isImage(file.type, file.size)) urls.set(file, URL.createObjectURL(file))
    setImages(urls)
    return () => {
      for (const url of urls.values()) URL.revokeObjectURL(url)
    }
  }, [chat.fileDraft.files])
  const values: ComposerAttachment[] = chat.fileDraft.files.map(({ id, file }) => {
    const previewUrl = images.get(file)
    return previewUrl ? { id, file, kind: 'image', previewUrl } : { id, file, kind: 'file' }
  })
  return (
    <>
      <DraftAttachmentReview chat={chat} />
      <ComposerAttachments
        conversation={chat.id ?? ''}
        attachments={values}
        canAcceptDrop={!chat.sending && chat.fileDraft.ready}
        onAddFiles={(files, dirs) => {
          void chat.addFiles(files.filter((f) => !dirs?.has(f)))
        }}
        onRemoveAttachment={(id) => {
          if (!chat.sending) void chat.fileDraft.remove(id)
        }}
        uploads={Object.fromEntries(
          values.map((v) => [v.id, chat.fileProgress[v.id] ?? { status: 'ready' }]),
        )}
        onRetryFile={(id) => {
          void chat.retryFile(id)
        }}
        t={words}
      />
      {chat.fileDraft.temporary && values.length > 0 && (
        <span role="status">{t('messageFiles.temporary')}</span>
      )}
    </>
  )
}

type StoredFile = NonNullable<VisibleMessage['attachments']>[number]
export function MessageAttachments({ files }: { files: StoredFile[] }) {
  const words = useWords()
  const images = useMemo(
    () =>
      files
        .filter((f) => isImage(f.mediaType, f.bytes))
        .map((f) => ({
          attachment: {
            attachmentId: f.id,
            mediaType: f.mediaType,
            bytes: f.bytes,
            digest: f.digest,
          },
          label: f.name,
        })),
    [files],
  )
  const load = useCallback(async (file: ImageAttachmentRef, signal: AbortSignal) => {
    const response = await fetch('/api/files/' + file.attachmentId, {
      credentials: 'same-origin',
      cache: 'no-store',
      signal,
    })
    const bytes = await verifiedBytes(response, file.bytes, file.digest)
    signal.throwIfAborted()
    return URL.createObjectURL(new Blob([bytes], { type: file.mediaType }))
  }, [])
  return (
    <div data-message-attachments>
      <ImageGallery images={images} load={load} align="end" labels={messageImageLabels(words)} />
      {files.map((f) => (
        <a key={f.id} href={'/api/files/' + f.id} download={f.name}>
          <FileTypeIcon path={f.name} /> {f.name}
        </a>
      ))}
    </div>
  )
}
