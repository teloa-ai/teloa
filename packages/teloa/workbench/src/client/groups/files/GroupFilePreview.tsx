import { useEffect, useRef, useState } from 'react'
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
  const request = useRef<AbortController | null>(null)
  const key = JSON.stringify([path, file.digest, file.bytes, file.mediaType, revision])
  useEffect(() => {
    const current = new AbortController()
    request.current = current
    void readFile(path, file, current.signal)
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
  async function download() {
    const current = request.current
    if (!current) throw Error('group_file_unavailable')
    const data = await readFile(path, file, current.signal)
    current.signal.throwIfAborted()
    const url = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }))
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = file.name
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 0)
  }
  const loaded = value?.key === key ? value : undefined,
    snapshot = loaded?.snapshot
  return (
    <ContextDrawer title={t('collaboration.view.materials')} close={close}>
      <div className={css.root}>
        {loaded?.error ? (
          <p role="alert">{t('group.history.unavailable')}</p>
        ) : snapshot ? (
          <DocumentPreview
            identity={key}
            label={file.name}
            metadata={t('collaboration.attachment.section')}
            text={snapshot.text}
            previewKind={snapshot.kind}
            imageBlob={snapshot.kind === 'image' ? snapshot.blob : null}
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
