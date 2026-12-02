import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useState,
  type MutableRefObject,
} from 'react'
import { Download, RefreshCw } from 'lucide-react'
import { Menu } from '../conversation/primitives/Menu.tsx'
import {
  IconNowrapFillRegular,
  IconWrapFillRegular,
} from '../conversation/primitives/icons/index.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { content } from '../artifacts/asset-format.ts'
import { filePart, fileUrl, readPreview } from './file-reader.ts'
import { QuoteRegion } from '../side-chats/selection.tsx'
import { CodeBody } from './CodeBody.tsx'
import { languageForPath } from './code-language.ts'
import { excelFormat } from './excel/format.ts'
import { imageMediaType } from './image/media-type.ts'
import { DesktopOpenAction } from './open-in-app/DesktopOpenAction.tsx'
import { PathLabel } from './PathLabel.tsx'
import css from './FilePanels.module.css'

import type { ZoomPreference } from './zoom/types.ts'

const PdfBody = lazy(async () => ({ default: (await import('./pdf/PdfBody.tsx')).PdfBody }))
const ExcelBody = lazy(async () => ({ default: (await import('./excel/ExcelBody.tsx')).ExcelBody }))

const ImageBody = lazy(async () => ({ default: (await import('./image/ImageBody.tsx')).ImageBody }))
const OfficeBody = lazy(async () => ({
  default: (await import('./office/OfficeBody.tsx')).OfficeBody,
}))
const HtmlBody = lazy(async () => ({ default: (await import('./html/HtmlBody.tsx')).HtmlBody }))

type FileViewer = 'html' | 'image' | 'spreadsheet' | 'markdown' | 'code' | 'text'
export interface FileDisplay {
  viewer: FileViewer | null
  wrap: boolean
  pdfPage?: number
  zoom?: ZoomPreference
}
export interface FileTab {
  environment: string
  name: string
  path: string
  title: string
  exactPath?: true
  readRevision: number
  display: FileDisplay
  scroll: MutableRefObject<number>
}
export function WorkingFilePreview({
  file,
  desktopSession,
  onDisplayChange,
}: {
  file: FileTab
  desktopSession?: string | undefined
  onDisplayChange: (environment: string, path: string, display: Partial<FileDisplay>) => void
}) {
  const { environment, path } = file
  const changeDisplay = useCallback(
    (display: Partial<FileDisplay>) => onDisplayChange(environment, path, display),
    [environment, path, onDisplayChange],
  )
  const { t } = useI18n(),
    [revision, setRevision] = useState(0),
    [menuOpen, setMenuOpen] = useState(false)
  const office = /\.(?:docx?|pptx?)$/i.test(file.title)
  const [header, setHeader] = useState<HTMLElement | null>(null)
  const [loaded, setLoaded] = useState<Awaited<ReturnType<typeof readPreview>>>(),
    [error, setError] = useState('')
  useEffect(() => {
    const abort = new AbortController()
    const representation = file.exactPath ? { exactPath: '1' as const } : {}
    setLoaded(undefined)
    setError('')
    // A document conversion reads the selected version on its Node; the browser only needs the original revision for download.
    const read = office
      ? filePart(file.environment, file.path, 0, null, abort.signal, representation, 1).then(
          (first) => ({
            ...first,
            complete: first.info.bytes === first.info.length,
          }),
        )
      : readPreview(file.environment, file.path, abort.signal, representation)
    void read
      .then((v) => {
        if (!abort.signal.aborted) setLoaded(v)
      })
      .catch((e) => {
        if (!abort.signal.aborted) setError(e.message)
      })
    return () => abort.abort()
  }, [file.environment, file.path, file.exactPath, revision, office])
  const result = useMemo(
    () => loaded && content({ title: file.title }, loaded.bytes, !loaded.complete),
    [loaded, file.title],
  )
  const [media, setMedia] = useState('')
  useEffect(() => {
    if (!loaded?.complete || !result || !['video', 'audio'].includes(result.kind)) {
      setMedia('')
      return
    }
    const url = URL.createObjectURL(new Blob([new Uint8Array(loaded.bytes)], { type: result.mime }))
    setMedia(url)
    return () => URL.revokeObjectURL(url)
  }, [loaded, result?.kind, result?.mime])
  const pdf =
    loaded &&
    (file.title.toLowerCase().endsWith('.pdf') ||
      String.fromCharCode(...loaded.bytes.subarray(0, 5)) === '%PDF-')
  const language = languageForPath(file.path)
  const spreadsheet = excelFormat(file.title)
  const imageType =
    imageMediaType(file.title) ?? (result?.kind === 'image' ? result.mime : undefined)
  let documentViewer: FileViewer | undefined
  if (spreadsheet) documentViewer = 'spreadsheet'
  else if (imageType) documentViewer = 'image'
  else if (/\.html?$/i.test(file.title)) documentViewer = 'html'
  const textViewers: FileViewer[] =
    language === 'markdown' ? ['markdown', 'code', 'text'] : language ? ['code', 'text'] : ['text']
  const offersText = result?.kind === 'text' && (!imageType || imageType === 'image/svg+xml')
  const viewers: FileViewer[] = documentViewer
    ? [documentViewer, ...(offersText ? textViewers : [])]
    : textViewers
  const viewer =
    file.display.viewer && viewers.includes(file.display.viewer) ? file.display.viewer : viewers[0]!
  const label = (value: FileViewer) => {
    switch (value) {
      case 'html':
        return 'HTML'
      case 'image':
        return t('workingImage.title')
      case 'spreadsheet':
        return t('workingExcel.title')
      case 'markdown':
        return 'Markdown'
      case 'code':
        return t('workingFile.code')
      case 'text':
        return t('workingFile.plainText')
    }
  }
  return (
    <section
      className={css.preview}
      data-file-preview={file.path}
      data-pdf-file={pdf || undefined}
      data-image-file={(!pdf && viewer === 'image') || undefined}
      data-office-file={office || undefined}
      data-html-file={(!pdf && viewer === 'html') || undefined}
      data-spreadsheet-file={(!pdf && viewer === 'spreadsheet') || undefined}
      data-file-wrap={file.display.wrap}
    >
      <header className={css.fileHeader} ref={setHeader}>
        <p className={css.filePath}>
          <span>{file.name} · </span>
          <PathLabel path={file.path} data-textpreview-path />
        </p>
        {!office && !pdf && result?.kind === 'text' && viewers.length > 1 && (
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
              if (next) changeDisplay({ viewer: next })
              setMenuOpen(false)
            }}
            onClose={() => setMenuOpen(false)}
            align="end"
            portal
            dense
          />
        )}
        {!office && !pdf && result?.kind === 'text' && (viewer === 'code' || viewer === 'text') && (
          <button
            type="button"
            data-textpreview-tool="wrap"
            aria-label={t('workingFile.wrap')}
            aria-pressed={file.display.wrap}
            title={t(file.display.wrap ? 'workingFile.unwrap' : 'workingFile.wrap')}
            onClick={() => changeDisplay({ wrap: !file.display.wrap })}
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
          data-file-preview-reload
          aria-label={t('workingFile.reload')}
          onClick={() => setRevision((n) => n + 1)}
        >
          <RefreshCw size={15} />
        </button>
        {desktopSession && (
          <DesktopOpenAction
            environment={environment}
            session={desktopSession}
            path={path}
            kind="file"
          />
        )}
        {loaded && (
          <a
            href={fileUrl(file.environment, file.path, {
              version: loaded.info.version,
              download: '1',
              ...(file.exactPath ? { exactPath: '1' } : {}),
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
          {!office && !loaded.complete && (
            <p>{t('workingFile.partial', { bytes: loaded.bytes.length })}</p>
          )}
          {office ? (
            <div className={css.documentBody}>
              <Suspense fallback={<p role="status">{t('workingOffice.loading')}</p>}>
                <OfficeBody
                  key={loaded.info.version}
                  file={file}
                  sourceVersion={loaded.info.version}
                  toolbar={header}
                  changeDisplay={changeDisplay}
                  reload={() => setRevision((n) => n + 1)}
                />
              </Suspense>
            </div>
          ) : pdf ? (
            loaded.complete ? (
              <div className={css.documentBody}>
                <Suspense fallback={<p role="status">{t('workingPdf.loading')}</p>}>
                  <PdfBody
                    data={loaded.bytes}
                    view={file.display}
                    changeDisplay={changeDisplay}
                    scroll={file.scroll}
                  />
                </Suspense>
              </div>
            ) : (
              <p>{t('workingPdf.unsupported')}</p>
            )
          ) : viewer === 'html' ? (
            loaded.complete ? (
              <div className={css.documentBody}>
                <Suspense fallback={<p role="status">{t('workingFile.loading')}</p>}>
                  <HtmlBody data={loaded.bytes} />
                </Suspense>
              </div>
            ) : (
              <p>{t('workingHtml.unsupported')}</p>
            )
          ) : viewer === 'image' && imageType ? (
            loaded.complete ? (
              <div className={css.documentBody}>
                <Suspense fallback={<p role="status">{t('workingImage.loading')}</p>}>
                  <ImageBody
                    data={loaded.bytes}
                    mediaType={imageType}
                    name={file.title}
                    view={file.display}
                    changeDisplay={changeDisplay}
                    scroll={file.scroll}
                  />
                </Suspense>
              </div>
            ) : (
              <p>{t('workingImage.unsupported')}</p>
            )
          ) : viewer === 'spreadsheet' && spreadsheet ? (
            loaded.complete ? (
              <div className={css.documentBody}>
                <Suspense fallback={<p role="status">{t('workingExcel.loading')}</p>}>
                  <ExcelBody data={loaded.bytes} format={spreadsheet} />
                </Suspense>
              </div>
            ) : (
              <p>{t('workingExcel.tooLarge')}</p>
            )
          ) : result?.kind === 'text' ? (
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
          ) : media && result?.kind === 'audio' ? (
            <audio controls src={media} />
          ) : media && result?.kind === 'video' ? (
            <video controls src={media} />
          ) : (
            <>
              <p>{t('overview.artifact.downloadOnly')}</p>
              {desktopSession && (
                <DesktopOpenAction
                  environment={environment}
                  session={desktopSession}
                  path={path}
                  kind="file"
                  prominent
                />
              )}
            </>
          )}
        </>
      )}
    </section>
  )
}
