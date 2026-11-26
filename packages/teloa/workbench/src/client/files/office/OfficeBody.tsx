import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { FileTypeIcon, classifyFileType } from '../../conversation/primitives/FileTypeIcon.tsx'
import { Button } from '../../conversation/primitives/Button.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { readPreview } from '../file-reader.ts'
import { LoadingIndicator } from '../LoadingIndicator.tsx'
import { PdfBody } from '../pdf/PdfBody.tsx'
import type { FileDisplay, FileTab } from '../WorkingFilePreview.tsx'
import { FontNotice } from './FontNotice.tsx'
import css from './OfficeBody.module.css'

async function readOffice(
  environment: string,
  path: string,
  source: string,
  signal: AbortSignal,
  exactPath?: true,
) {
  const representation = {
    officePdfSource: source,
    ...(exactPath ? { exactPath: '1' as const } : {}),
  }
  const pdf = await readPreview(environment, path, signal, representation)
  if (!pdf.complete) throw Error('office_preview_too_large')
  const count = pdf.info.missingFontCount ?? 0
  let fonts: string[] = []
  if (count > 0) {
    const list = await readPreview(environment, path, signal, {
      ...representation,
      officeFontsFor: pdf.info.version,
    })
    if (!list.complete) throw Error('office_preview_too_large')
    const names: unknown = JSON.parse(new TextDecoder().decode(list.bytes))
    if (
      !Array.isArray(names) ||
      names.length !== count ||
      !names.every((name) => typeof name === 'string')
    )
      throw Error('file_view_integrity')
    fonts = names
  }
  return { data: pdf.bytes, fonts }
}

function failureMessage(code: string) {
  switch (code) {
    case 'file_view_integrity':
      return 'workingFile.integrity'
    case 'working_file_changed':
      return 'workingFile.changed'
    case 'office_preview_invalid':
      return 'workingOffice.invalid'
    case 'office_preview_too_large':
      return 'workingOffice.tooLarge'
    case 'office_preview_failed':
      return 'workingOffice.failed'
    case 'office_preview_timeout':
    case 'file_read_timed_out':
      return 'workingOffice.timeout'
    case 'file_read_busy':
      return 'workingOffice.busy'
    default:
      return 'workingOffice.unavailable'
  }
}

/** Port of the Office renderer slot. Its selected file, original download and PDF are distinct revisions. */
export function OfficeBody({
  file,
  sourceVersion,
  changeDisplay,
  toolbar,
  reload,
}: {
  file: FileTab
  sourceVersion: string
  changeDisplay: (patch: Partial<FileDisplay>) => void
  toolbar: HTMLElement | null
  reload: () => void
}) {
  const { t } = useI18n()
  const [result, setResult] = useState<Awaited<ReturnType<typeof readOffice>>>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    setResult(undefined)
    setError('')
    void readOffice(file.environment, file.path, sourceVersion, controller.signal, file.exactPath)
      .then((next) => {
        if (!controller.signal.aborted) setResult(next)
      })
      .catch((cause: Error) => {
        if (!controller.signal.aborted) setError(cause.message)
      })
    return () => controller.abort()
  }, [file.environment, file.path, file.exactPath, sourceVersion])
  if (error)
    return (
      <div className={css.empty} data-textpreview-failed={error}>
        <FileTypeIcon kind={classifyFileType(file.title)} size={36} />
        <p className={css.emptyLine} role="alert">
          {t(failureMessage(error))}
        </p>
        <Button size="sm" onClick={reload}>
          {t('workingPdf.retry')}
        </Button>
      </div>
    )
  if (!result) return <LoadingIndicator label={t('workingOffice.loading')} />
  return (
    <div className={css.body} data-office-preview>
      {toolbar &&
        result.fonts.length > 0 &&
        createPortal(<FontNotice fonts={result.fonts} />, toolbar)}
      <PdfBody
        data={result.data}
        view={file.display}
        changeDisplay={changeDisplay}
        scroll={file.scroll}
      />
    </div>
  )
}
