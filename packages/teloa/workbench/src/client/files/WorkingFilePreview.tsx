import { useEffect, useMemo, useState } from 'react'
import { Download, RefreshCw } from 'lucide-react'
import { Menu } from '../conversation/primitives/Menu.tsx'
import {
  IconNowrapFillRegular,
  IconWrapFillRegular,
} from '../conversation/primitives/icons/index.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { content } from '../artifacts/asset-format.ts'
import { fileUrl, readPreview } from './file-reader.ts'
import { QuoteRegion } from '../side-chats/selection.tsx'
import { CodeBody } from './CodeBody.tsx'
import { languageForPath } from './code-language.ts'
import { PathLabel } from './PathLabel.tsx'
import css from './FilePanels.module.css'

type FileViewer = 'markdown' | 'code' | 'text'
export interface FileDisplay {
  viewer: FileViewer | null
  wrap: boolean
}
export interface FileTab {
  environment: string
  name: string
  path: string
  title: string
  display: FileDisplay
}
export function WorkingFilePreview({
  file,
  changeDisplay,
}: {
  file: FileTab
  changeDisplay: (display: FileDisplay) => void
}) {
  const { t } = useI18n(),
    [revision, setRevision] = useState(0),
    [menuOpen, setMenuOpen] = useState(false)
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
  const language = languageForPath(file.path)
  const viewers: FileViewer[] =
    language === 'markdown' ? ['markdown', 'code', 'text'] : language ? ['code', 'text'] : ['text']
  const viewer = file.display.viewer ?? viewers[0]!
  const label = (value: FileViewer) =>
    value === 'markdown'
      ? 'Markdown'
      : t(value === 'code' ? 'workingFile.code' : 'workingFile.plainText')
  return (
    <section
      className={css.preview}
      data-file-preview={file.path}
      data-file-wrap={file.display.wrap}
    >
      <header className={css.fileHeader}>
        <p className={css.filePath}>
          <span>{file.name} · </span>
          <PathLabel path={file.path} data-textpreview-path />
        </p>
        {result?.kind === 'text' && viewers.length > 1 && (
          <Menu
            open={menuOpen}
            anchor={
              <button
                type="button"
                data-document-viewer-menu
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                aria-label={t('workingFile.view')}
                title={label(viewer)}
                onClick={() => setMenuOpen(!menuOpen)}
              >
                {label(viewer)}
              </button>
            }
            items={viewers.map((id) => ({ id, label: label(id) }))}
            selectedId={viewer}
            onSelect={(id) => {
              const next = viewers.find((value) => value === id)
              if (next) changeDisplay({ ...file.display, viewer: next })
              setMenuOpen(false)
            }}
            onClose={() => setMenuOpen(false)}
            align="end"
            portal
            dense
          />
        )}
        {result?.kind === 'text' && viewer !== 'markdown' && (
          <button
            type="button"
            data-textpreview-tool="wrap"
            aria-label={t('workingFile.wrap')}
            aria-pressed={file.display.wrap}
            title={t(file.display.wrap ? 'workingFile.unwrap' : 'workingFile.wrap')}
            onClick={() => changeDisplay({ ...file.display, wrap: !file.display.wrap })}
          >
            {file.display.wrap ? (
              <IconNowrapFillRegular size={16} />
            ) : (
              <IconWrapFillRegular size={16} />
            )}
          </button>
        )}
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
            <QuoteRegion
              origin={{
                kind: 'file',
                environmentId: file.environment,
                path: loaded.info.path,
                version: loaded.info.version,
              }}
              text={result.text ?? ''}
            >
              {viewer === 'markdown' ? (
                <article>
                  <MarkdownPreview markdown={result.text ?? ''} images={false} />
                </article>
              ) : viewer === 'code' && language ? (
                <CodeBody
                  text={result.text ?? ''}
                  language={language}
                  complete={loaded.complete}
                  wrap={file.display.wrap}
                />
              ) : (
                <pre data-file-plain>{result.text}</pre>
              )}
            </QuoteRegion>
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
