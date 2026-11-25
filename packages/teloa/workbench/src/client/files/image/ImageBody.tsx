/** Read an image at its intrinsic size or fit it to the current file panel. */
import { useEffect, useState, type CSSProperties, type MutableRefObject } from 'react'
import { useI18n } from '../../i18n/provider.tsx'
import { LoadingIndicator } from '../LoadingIndicator.tsx'
import type { FileDisplay } from '../WorkingFilePreview.tsx'
import { ZoomViewport, zoomSurfaceClass } from '../zoom/ZoomViewport.tsx'
import { useFileZoom } from '../zoom/use-file-zoom.ts'
import css from './ImageBody.module.css'

interface ImageView {
  name: string
  view: FileDisplay
  changeDisplay: (patch: Partial<FileDisplay>) => void
  scroll: MutableRefObject<number>
}

export function ImageBody({
  data,
  mediaType,
  ...view
}: ImageView & { data: Uint8Array<ArrayBuffer>; mediaType: string }) {
  const { t } = useI18n()
  const [source, setSource] = useState<{
    data: Uint8Array<ArrayBuffer>
    mediaType: string
    url?: string
    signal: AbortSignal
  }>()
  useEffect(() => {
    const lifetime = new AbortController()
    let url: string | undefined
    try {
      url = URL.createObjectURL(new Blob([data], { type: mediaType }))
      setSource({ data, mediaType, url, signal: lifetime.signal })
    } catch {
      setSource({ data, mediaType, signal: lifetime.signal })
    }
    return () => {
      lifetime.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [data, mediaType])
  if (source?.data !== data || source.mediaType !== mediaType)
    return <LoadingIndicator label={t('workingImage.loading')} />
  if (!source.url)
    return (
      <p className={css.status} role="alert">
        {t('workingImage.failed')}
      </p>
    )
  return <LoadedImage key={source.url} {...view} url={source.url} signal={source.signal} />
}

/** Bitmap and SVG bytes share the browser's static image renderer. */
function LoadedImage({
  url,
  name,
  view,
  changeDisplay,
  scroll,
  signal,
}: ImageView & { url: string; signal: AbortSignal }) {
  const { t } = useI18n()
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading')
  const [width, setWidth] = useState<number>()
  const zoom = useFileZoom(view, changeDisplay, scroll, state === 'ready')
  return (
    <ZoomViewport {...zoom} intrinsicWidth={width} horizontalInset={24} signal={signal}>
      <div className={css.frame} data-image-preview>
        {state === 'loading' && <LoadingIndicator label={t('workingImage.loading')} />}
        {state === 'failed' && (
          <p className={css.status} role="alert">
            {t('workingImage.failed')}
          </p>
        )}
        <div
          className={`${css.surface} ${zoomSurfaceClass}`}
          data-document-zoom-surface
          style={{ '--document-zoom-width': `${width ?? 0}px` } as CSSProperties}
          hidden={state !== 'ready'}
        >
          <img
            className={css.image}
            src={url}
            alt={t('workingImage.preview', { name })}
            decoding="async"
            draggable={false}
            referrerPolicy="no-referrer"
            onLoad={(event) => {
              setWidth(event.currentTarget.naturalWidth)
              setState('ready')
            }}
            onError={() => setState('failed')}
          />
        </div>
      </div>
    </ZoomViewport>
  )
}
