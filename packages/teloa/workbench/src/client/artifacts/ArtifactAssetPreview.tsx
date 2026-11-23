import { useEffect, useRef, useState } from 'react'
import { Download } from 'lucide-react'
import { hash } from 'fast-sha256'
import type { BusinessEvidence } from '@teloa/protocol'
import { scopePath } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { artifactAssetName, content } from './asset-format.ts'
import { artifactAssetCopy } from './artifact-asset-copy.ts'
import css from './ArtifactAssetPreview.module.css'

type Props = { file: BusinessEvidence; employee: string | null }
const previewLimit = 8 * 1024 * 1024
export const evidenceDownloadPath = ({ file, employee }: Props) =>
  scopePath(
    file.shared
      ? '/api/handoffs/' +
          file.shared.handoffId +
          '/editions/' +
          file.shared.editionId +
          '/files/' +
          file.id
      : '/api/teams/' + file.teamId + '/evidence/' + file.id + '/content',
    employee,
  )

async function readPreview(path: string, bytes: number, digest: string, signal: AbortSignal) {
  const response = await fetch(path, { signal, credentials: 'same-origin', cache: 'no-store' })
  if (!response.ok || !response.body) throw Error('attachment_unavailable')
  const reader = response.body.getReader()
  const buffer = new Uint8Array(bytes)
  let offset = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (offset + value.length > bytes) {
        await reader.cancel()
        throw Error('attachment_size_changed')
      }
      buffer.set(value, offset)
      offset += value.length
    }
  } finally {
    reader.releaseLock()
  }
  const actual = Array.from(hash(buffer), (n) => n.toString(16).padStart(2, '0')).join('')
  if (offset !== bytes || actual !== digest) throw Error('attachment_digest_changed')
  return buffer
}

export function ArtifactAssetDownload(props: Props) {
  const { locale } = useI18n()
  return (
    <a
      className={css.download}
      download={artifactAssetName(props.file)}
      href={evidenceDownloadPath(props)}
    >
      <Download size={16} aria-hidden="true" />
      {artifactAssetCopy(locale).download}
    </a>
  )
}

export function ArtifactAssetPreview({ file, employee }: Props) {
  return <StoredAssetPreview file={file} path={evidenceDownloadPath({ file, employee })} />
}

export function StoredAssetPreview({
  file,
  path,
}: {
  file: Pick<BusinessEvidence, 'id' | 'title' | 'bytes' | 'digest'>
  path: string
}) {
  const { locale, t } = useI18n()
  const copy = artifactAssetCopy(locale)
  const { bytes, digest, title } = file
  const identity = JSON.stringify([path, digest, bytes, title])
  const [loaded, setLoaded] = useState<{
    identity: string
    error?: 'unavailable' | 'integrity-error'
    url?: string
    preview?: ReturnType<typeof content>
  }>()
  const [failed, setFailed] = useState<string>()
  const media = useRef<HTMLVideoElement | HTMLAudioElement | null>(null)
  useEffect(() => {
    if (bytes > previewLimit) return
    const controller = new AbortController()
    let objectUrl: string | undefined
    void readPreview(path, bytes, digest, controller.signal)
      .then((buffer) => {
        if (controller.signal.aborted) return
        const preview = content({ title }, buffer)
        objectUrl = URL.createObjectURL(new Blob([buffer], { type: preview.mime }))
        setLoaded({ identity, url: objectUrl, preview })
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted)
          setLoaded({
            identity,
            error: ['attachment_digest_changed', 'attachment_size_changed'].includes(error.message)
              ? 'integrity-error'
              : 'unavailable',
          })
      })
    return () => {
      controller.abort()
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [path, digest, bytes, title, identity])
  const current = loaded?.identity === identity ? loaded : undefined
  useEffect(() => {
    const player = media.current
    return () => player?.pause()
  }, [current?.url])
  const name = artifactAssetName(file)
  if (bytes > previewLimit)
    return (
      <p className={css.notice} role="status">
        {copy.unavailable}
      </p>
    )
  if (current?.error)
    return (
      <p className={css.notice} role="status" data-asset-state={current.error}>
        {current.error === 'integrity-error' ? copy.invalid : t('artifact.panel.text.002')}
      </p>
    )
  if (!current?.preview || !current.url)
    return (
      <p className={css.notice} role="status" data-asset-state="loading">
        {copy.loading}
      </p>
    )
  const { kind, text } = current.preview
  const type = name.includes('.') ? name.split('.').at(-1)!.toUpperCase() : 'BINARY'
  const size =
    bytes < 1024
      ? bytes + ' B'
      : new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(
          bytes / (bytes < 1024 ** 2 ? 1024 : 1024 ** 2),
        ) + (bytes < 1024 ** 2 ? ' KiB' : ' MiB')
  const url = current.url
  return (
    <div className={css.preview} data-asset-kind={kind} data-evidence-id={file.id}>
      {failed === url ? (
        <div className={css.fallback} role="status">
          <p>{copy.unavailable}</p>
          <p>{copy.meta(type, size)}</p>
        </div>
      ) : kind === 'image' ? (
        <img
          className={css.image}
          src={url}
          alt={copy.image(name)}
          decoding="async"
          onError={() => setFailed(url)}
        />
      ) : kind === 'video' ? (
        <video
          ref={(element) => {
            media.current = element
          }}
          className={css.video}
          src={url}
          controls
          preload="metadata"
          onError={() => setFailed(url)}
        />
      ) : kind === 'audio' ? (
        <audio
          ref={(element) => {
            media.current = element
          }}
          className={css.audio}
          src={url}
          controls
          preload="metadata"
          onError={() => setFailed(url)}
        />
      ) : kind === 'text' ? (
        <>
          <pre className={css.source} aria-label={copy.text}>
            {text}
          </pre>
          {bytes === 0 && <p className={css.notice}>{copy.empty}</p>}
        </>
      ) : (
        <div className={css.fallback} role="status">
          <p>{copy.meta(type, size)}</p>
          <p>{copy.unsupported}</p>
        </div>
      )}
    </div>
  )
}
