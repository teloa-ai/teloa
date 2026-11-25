import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MutableRefObject,
  type ReactNode,
} from 'react'
import { Button } from '../../conversation/primitives/Button.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import type { MessageParams } from '../../i18n/messages.ts'
import type { PdfLabel } from '../../i18n/locales/pdf-preview.ts'
import { ZoomViewport } from '../zoom/ZoomViewport.tsx'
import { FIT_WIDTH, type ZoomLabels, type ZoomPreference } from '../zoom/types.ts'
import zoomCss from '../zoom/ZoomViewport.module.css'
import type { FileDisplay } from '../WorkingFilePreview.tsx'
import { renderPdfPage, type PdfDocument } from './document.ts'
import { openPdf } from './runtime.ts'
import { PdfWorkerFailure } from './errors.ts'
import { pdfTextRenderer } from './text.ts'
import css from './PdfBody.module.css'

type PdfTranslate = (key: PdfLabel, params?: MessageParams) => string

type LoadState =
  | {
      readonly kind: 'loaded'
      readonly data: Uint8Array<ArrayBuffer>
      readonly document: PdfDocument
      readonly signal: AbortSignal
    }
  | { readonly kind: 'failed'; readonly data: Uint8Array<ArrayBuffer>; readonly error: unknown }

/** A file tab owns its view settings; the mounted reader owns its worker and canvas. */
export function PdfBody({
  data,
  view,
  changeDisplay,
  scroll,
}: {
  data: Uint8Array<ArrayBuffer>
  view: FileDisplay
  changeDisplay: (patch: Partial<FileDisplay>) => void
  scroll: MutableRefObject<number>
}): ReactNode {
  const { t: translate } = useI18n()
  const t = useCallback<PdfTranslate>(
    (key, params) => translate(`workingPdf.${key}`, params),
    [translate],
  )
  const [load, setLoad] = useState<LoadState>()
  const [attempt, setAttempt] = useState(0)
  const [pageWidth, setPageWidth] = useState<number>()
  const [renderZoom, setRenderZoom] = useState(1)
  const [scrollport, setScrollport] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!scrollport) return
    scrollport.scrollTop = scroll.current
    const remember = () => {
      scroll.current = scrollport.scrollTop
    }
    scrollport.addEventListener('scroll', remember, { passive: true })
    return () => scrollport.removeEventListener('scroll', remember)
  }, [scrollport, scroll])
  const preference = view.pdfZoom ?? FIT_WIDTH
  const labels: ZoomLabels = {
    controls: t('zoomControls'),
    menu: t('zoomMenu'),
    out: t('zoomOut'),
    into: t('zoomIn'),
    fitWidth: t('zoomFitWidth'),
    value: (percent) => t('zoomValue', { percent }),
  }
  const pageVisible = useCallback(
    (page: number) => changeDisplay({ pdfPage: page }),
    [changeDisplay],
  )
  const setPreference = useCallback(
    (pdfZoom: ZoomPreference) => changeDisplay({ pdfZoom }),
    [changeDisplay],
  )

  useEffect(() => {
    const lifetime = new AbortController()
    const reading = lifetime.signal
    setLoad(undefined)
    const session = openPdf(data, reading, (error) => {
      if (!reading.aborted) setLoad({ kind: 'failed', data, error })
    })
    void session.document.then(
      (document) => {
        if (!reading.aborted) setLoad({ kind: 'loaded', data, document, signal: reading })
      },
      (error: unknown) => {
        if (!reading.aborted) setLoad({ kind: 'failed', data, error })
      },
    )
    return () => {
      lifetime.abort()
      void session.dispose()
    }
  }, [data, attempt])
  if (load?.data !== data)
    return (
      <p className={css.status} role="status">
        {t('loading')}
      </p>
    )
  if (load.kind === 'failed') {
    return (
      <div className={css.status} role="alert">
        <span>{failureText(load.error, t)}</span>
        <Button
          size="sm"
          onClick={() => {
            setAttempt((value) => value + 1)
          }}
        >
          {t('retry')}
        </Button>
      </div>
    )
  }
  const pages = (
    <section className={css.body} data-pdf-preview>
      {Array.from({ length: load.document.numPages }, (_, index) => (
        <PdfPage
          key={index}
          document={load.document}
          page={index + 1}
          requested={index === 0 || view.pdfPage === index + 1}
          onVisible={pageVisible}
          signal={load.signal}
          onWidth={index === 0 ? setPageWidth : undefined}
          zoom={renderZoom}
          zoomSurfaceClass={zoomCss.surface!}
          t={t}
        />
      ))}
    </section>
  )
  return (
    <ZoomViewport
      preference={preference}
      intrinsicWidth={pageWidth}
      horizontalInset={24}
      labels={labels}
      signal={load.signal}
      scrollportRef={setScrollport}
      onPreference={setPreference}
      onRenderZoom={setRenderZoom}
    >
      {pages}
    </ZoomViewport>
  )
}

function PdfPage({
  document,
  page,
  requested: initiallyRequested,
  onVisible,
  signal,
  onWidth,
  zoom,
  zoomSurfaceClass,
  t,
}: {
  readonly document: PdfDocument
  readonly t: PdfTranslate
  readonly page: number
  readonly requested: boolean
  readonly onVisible: (page: number) => void
  readonly signal: AbortSignal
  readonly onWidth: ((width: number) => void) | undefined
  readonly zoom: number
  readonly zoomSurfaceClass: string
}): ReactNode {
  const host = useRef<HTMLDivElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const text = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number>()
  const [requested, setRequested] = useState(initiallyRequested)
  const [visible, setVisible] = useState(initiallyRequested)
  const renderedZoom = useRef<number>()
  const pendingRender = useRef(Promise.resolve())
  const textTask = useRef<ReturnType<ReturnType<typeof pdfTextRenderer>>>()
  const [state, setState] = useState<'loading' | 'ready'>('loading')
  const [failure, setFailure] = useState<{ readonly error: unknown }>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    // A zoomed canvas can remain visible after its narrower page wrapper has
    // scrolled out horizontally. Observe the displayed page once it is ready.
    const node =
      state === 'ready' ? (canvas.current as HTMLCanvasElement) : (host.current as HTMLDivElement)
    if (typeof IntersectionObserver === 'undefined') {
      setRequested(true)
      setVisible(true)
      return
    }
    let disposed = false
    const observer = new IntersectionObserver(
      (entries) => {
        if (disposed) return
        const intersects = entries.some((entry) => entry.isIntersecting)
        setVisible(intersects)
        if (!intersects) return
        setRequested(true)
        onVisible(page)
      },
      { rootMargin: '100% 0px' },
    )
    observer.observe(node)
    return () => {
      disposed = true
      observer.disconnect()
    }
  }, [page, onVisible, state])
  useEffect(
    () => () => {
      textTask.current?.cancel()
    },
    [],
  )
  useEffect(() => {
    if (!requested) return
    setFailure(undefined)
    if (renderedZoom.current !== undefined && (!visible || renderedZoom.current === zoom)) return
    const node = canvas.current as HTMLCanvasElement
    const lifetime = new AbortController()
    const renderSignal = AbortSignal.any([lifetime.signal, signal])
    let newText: typeof textTask.current
    // PDF.js shares a page proxy across renders; its cancelled task must finish
    // cleanup before another render starts. The displayed bitmap stays intact.
    pendingRender.current = pendingRender.current
      .then(async () => {
        renderSignal.throwIfAborted()
        const buffer = node.ownerDocument.createElement('canvas')
        try {
          const size = await renderPdfPage(
            document,
            page,
            buffer,
            renderSignal,
            window.devicePixelRatio * zoom,
            textTask.current === undefined
              ? (pdfPage, viewport) => {
                  newText = pdfTextRenderer(text.current as HTMLDivElement)(pdfPage, viewport)
                  return newText
                }
              : undefined,
          )
          renderSignal.throwIfAborted()
          const context = node.getContext('2d')
          if (context === null) throw new Error('PDF canvas has no 2D context')
          node.width = buffer.width
          node.height = buffer.height
          node.style.setProperty('--pdf-page-width', `${size.width}px`)
          node.style.setProperty('--pdf-page-height', `${size.height}px`)
          context.drawImage(buffer, 0, 0)
          textTask.current ??= newText
          newText = undefined
          renderedZoom.current = zoom
          setWidth(size.width)
          onWidth?.(size.width)
          setState('ready')
        } finally {
          buffer.width = buffer.height = 0
          newText?.cancel()
        }
      })
      .catch((error: unknown) => {
        if (!renderSignal.aborted) setFailure({ error })
      })
    return () => {
      lifetime.abort()
      newText?.cancel()
    }
  }, [document, page, requested, visible, zoom, signal, attempt, onWidth])
  return (
    <div ref={host} className={css.page} data-pdf-page={page}>
      {failure === undefined &&
        state !== 'ready' &&
        (requested ? (
          <div className={css.placeholder} role="status" aria-label={t('rendering')} />
        ) : (
          <div className={css.placeholder} />
        ))}
      {failure !== undefined && (
        <div className={css.status} role="alert">
          <span>{failureText(failure.error, t)}</span>
          <Button
            size="sm"
            onClick={() => {
              setAttempt((value) => value + 1)
            }}
          >
            {t('retry')}
          </Button>
        </div>
      )}
      <div
        className={`${css.surface} ${zoomSurfaceClass}`}
        data-document-zoom-surface
        style={{ '--document-zoom-width': `${width ?? 0}px` } as CSSProperties}
        hidden={state !== 'ready'}
      >
        <canvas
          ref={canvas}
          className={css.canvas}
          role="img"
          aria-label={t('pageImage', { page })}
        />
        <div ref={text} className={css.text} data-pdf-text />
      </div>
    </div>
  )
}

function failureText(error: unknown, t: PdfTranslate): string {
  if (error instanceof PdfWorkerFailure) return t('workerFailed')
  if (error instanceof Error && error.name === 'PasswordException') return t('password')
  return t('failed', { message: error instanceof Error ? error.message : String(error) })
}
