import { useLayoutEffect, useRef, useState } from 'react'
import { groupFileIsImage, type SharedGroupFile } from '@teloa/protocol'
import { ContextDrawer } from '../../ContextDrawer.tsx'
import { DocumentPreview } from '../../artifacts/DocumentPreview.tsx'
import { verifiedBytes } from '../../artifacts/verified-bytes.ts'
import { scopePath } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import css from './GroupArtifactPreview.module.css'

type Snapshot = {
  blob: Blob
  text: string | null
  kind: 'markdown' | 'text' | 'image' | 'download-only'
}
async function readFile(path: string, file: SharedGroupFile, signal: AbortSignal) {
  const response = await fetch(path, {
    cache: 'no-store',
    redirect: 'error',
    credentials: 'same-origin',
    signal,
  })
  return verifiedBytes(response, file.bytes, file.digest)
}
export function GroupFilePreview({
  root,
  file,
  employee,
  revision,
  close,
}: {
  root: string
  file: SharedGroupFile
  employee: string | null
  revision: number
  close: () => void
}) {
  const { t } = useI18n(),
    path = scopePath(root + '/files/' + file.id + '/content', employee)
  const [value, setValue] = useState<{ key: string; snapshot?: Snapshot; error?: boolean }>()
  const request = useRef<{ signal: AbortSignal; content: ReturnType<typeof readFile> } | null>(null)
  const downloading = useRef(false)
  const identity = JSON.stringify([path, file.digest, file.bytes, file.mediaType])
  const key = identity + ':' + revision
  const loaded = value?.key === key ? value : undefined
  const snapshot = loaded?.snapshot
  useLayoutEffect(() => {
    const current = new AbortController()
    const content = readFile(path, file, current.signal)
    request.current = { signal: current.signal, content }
    void content
      .then((bytes) => {
        const text = ['text/plain', 'text/markdown', 'application/json'].includes(file.mediaType)
          ? new TextDecoder('utf-8', { fatal: true }).decode(bytes)
          : null
        const kind = groupFileIsImage(file.mediaType)
          ? 'image'
          : file.mediaType === 'text/markdown'
            ? 'markdown'
            : text !== null
              ? 'text'
              : 'download-only'
        if (!current.signal.aborted)
          setValue({
            key,
            snapshot: { blob: new Blob([bytes], { type: file.mediaType }), text, kind },
          })
      })
      .catch(() => {
        if (!current.signal.aborted) setValue({ key, error: true })
      })
    return () => {
      current.abort()
      request.current = null
    }
  }, [key, path, file.id, file.digest, file.bytes, file.mediaType])
  async function downloadBytes() {
    let current = request.current
    if (!current) throw Error('group_file_unavailable')
    let content = snapshot ? readFile(path, file, current.signal) : current.content
    for (;;) {
      try {
        const data = await content
        current.signal.throwIfAborted()
        return { data, signal: current.signal }
      } catch (error) {
        const refreshed = request.current
        if (!current.signal.aborted || !refreshed || refreshed === current) throw error
        // A group update already started a fresh permission and digest check for this open file.
        current = refreshed
        content = refreshed.content
      }
    }
  }
  async function download() {
    if (downloading.current) return
    downloading.current = true
    try {
      const { data, signal } = await downloadBytes()
      signal.throwIfAborted()
      const url = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }))
      const anchor = document.createElement('a')
      anchor.href = url
      anchor.download = file.name
      document.body.append(anchor)
      anchor.click()
      anchor.remove()
      setTimeout(() => URL.revokeObjectURL(url), 10000)
    } finally {
      downloading.current = false
    }
  }
  return (
    <ContextDrawer title={t('collaboration.view.materials')} close={close}>
      <div className={css.root}>
        {loaded?.error ? (
          <p role="alert">{t('group.history.unavailable')}</p>
        ) : value?.snapshot ? (
          <DocumentPreview
            identity={identity}
            checking={!snapshot}
            label={snapshot ? file.name : t('collaboration.view.materials')}
            metadata={t('collaboration.attachment.section')}
            text={snapshot?.text ?? null}
            previewKind={snapshot?.kind ?? 'download-only'}
            imageBlob={snapshot?.kind === 'image' ? snapshot.blob : null}
            backLabel={t('group.materials.back')}
            onBack={close}
            onDownload={download}
          />
        ) : (
          <p role="status">{t('collaboration.state.loading')}</p>
        )}
      </div>
    </ContextDrawer>
  )
}
