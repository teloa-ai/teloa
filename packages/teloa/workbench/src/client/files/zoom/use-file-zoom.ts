import { useCallback, useLayoutEffect, useState, type MutableRefObject } from 'react'
import { useI18n } from '../../i18n/provider.tsx'
import type { FileDisplay } from '../WorkingFilePreview.tsx'
import { FIT_WIDTH, type ZoomLabels, type ZoomPreference } from './types.ts'

/** Each open file retains its zoom and vertical position across viewer mounts. */
export function useFileZoom(
  view: FileDisplay,
  changeDisplay: (patch: Partial<FileDisplay>) => void,
  scroll: MutableRefObject<number>,
  ready: boolean,
) {
  const { t } = useI18n()
  const [scrollport, setScrollport] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    if (!scrollport || !ready) return
    scrollport.scrollTop = scroll.current
    const remember = () => {
      scroll.current = scrollport.scrollTop
    }
    scrollport.addEventListener('scroll', remember, { passive: true })
    return () => scrollport.removeEventListener('scroll', remember)
  }, [scrollport, scroll, ready])
  const labels: ZoomLabels = {
    controls: t('documentZoom.zoomControls'),
    menu: t('documentZoom.zoomMenu'),
    out: t('documentZoom.zoomOut'),
    into: t('documentZoom.zoomIn'),
    fitWidth: t('documentZoom.zoomFitWidth'),
    value: (percent) => t('documentZoom.zoomValue', { percent }),
  }
  const onPreference = useCallback(
    (zoom: ZoomPreference) => changeDisplay({ zoom }),
    [changeDisplay],
  )
  return { preference: view.zoom ?? FIT_WIDTH, labels, scrollportRef: setScrollport, onPreference }
}
