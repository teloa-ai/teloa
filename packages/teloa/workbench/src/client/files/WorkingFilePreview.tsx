import { useEffect, useMemo, useState } from 'react'
import { Download, RefreshCw } from 'lucide-react'
import { useI18n } from '../i18n/provider.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { content } from '../artifacts/asset-format.ts'
import { fileUrl, readPreview } from './file-reader.ts'
import { QuoteRegion } from '../side-chats/selection.tsx'
import css from './FilePanels.module.css'

export interface FileTab {
  environment: string
  name: string
  path: string
  title: string
}
export function WorkingFilePreview({ file }: { file: FileTab }) {
  const { t } = useI18n(),
    [revision, setRevision] = useState(0),
    [raw, setRaw] = useState(false)
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof readPreview>>>(),
    [error, setError] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    setLoaded(undefined)
    setError('')
    void readPreview(file.environment, file.path, abort.signal)
      .then((v) => {
        if (!abort.signal.aborted) setLoaded(v)
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message)
      })
    return () => abort.abort()
  }, [file.environment, file.path, revision])
  const result = useMemo(
    () => loaded && content({ title: file.title }, loaded.bytes, !loaded.complete),
    [loaded, file.title],
  )
  const [media, setMedia] = useState('')
  useEffect(() => {
    if (!loaded?.complete || !result || !['image', 'video', 'audio'].includes(result.kind)) {
      setMedia('')
      return
    }
    const url = URL.createObjectURL(new Blob([new Uint8Array(loaded.bytes)], { type: result.mime }))
    setMedia(url)
    return () => URL.revokeObjectURL(url)
  }, [loaded, result?.kind, result?.mime])
  const markdown = /\.(?:md|markdown)$/iu.test(file.title)
  return (
    <section className={css.preview} data-file-preview={file.path}>
      <header className={css.fileHeader}>
        <p title={file.path}>
          {file.name} · {file.path}
        </p>
        <button
          type="button"
          aria-label={t('workingFile.reload')}
          onClick={() => setRevision((n) => n + 1)}
        >
          <RefreshCw size={15} />
        </button>
        {loaded && (
          <a
            href={fileUrl(file.environment, file.path, {
              version: loaded.info.version,
              download: '1',
            })}
            download={file.title}
            aria-label={t('artifactFiles.download')}
          >
            <Download size={16} />
          </a>
        )}
      </header>
      {error ? (
        <p role="alert">
          {t(
            error === 'working_file_changed'
              ? 'workingFile.changed'
              : error === 'file_view_integrity'
                ? 'workingFile.integrity'
                : 'workingFile.unavailable',
          )}
        </p>
      ) : !loaded ? (
        <p role="status">{t('workingFile.loading')}</p>
      ) : (
        <>
          {!loaded.complete && <p>{t('workingFile.partial', { bytes: loaded.bytes.length })}</p>}
          {result?.kind === 'text' ? (
            <>
              {markdown && (
                <nav aria-label={t('workingFile.view')}>
                  <button aria-pressed={!raw} onClick={() => setRaw(false)}>
                    {t('artifact.panel.text.045')}
                  </button>
                  <button aria-pressed={raw} onClick={() => setRaw(true)}>
                    {t('overview.artifact.sourceText')}
                  </button>
                </nav>
              )}
              <QuoteRegion
                origin={{
                  kind: 'file',
                  environmentId: file.environment,
                  path: loaded.info.path,
                  version: loaded.info.version,
                }}
                text={result.text ?? ''}
              >
                {markdown && !raw ? (
                  <article>
                    <MarkdownPreview markdown={result.text ?? ''} images={false} />
                  </article>
                ) : (
                  <pre>{result.text}</pre>
                )}
              </QuoteRegion>
            </>
          ) : media && result?.kind === 'image' ? (
            <img src={media} alt={file.title} />
          ) : media && result?.kind === 'audio' ? (
            <audio controls src={media} />
          ) : media && result?.kind === 'video' ? (
            <video controls src={media} />
          ) : (
            <p>{t('overview.artifact.downloadOnly')}</p>
          )}
        </>
      )}
    </section>
  )
}
