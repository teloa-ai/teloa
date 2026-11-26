import { useState } from 'react'
import { FileText } from 'lucide-react'
import type { VisibleMessage } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import css from './ProducedFileCards.module.css'

export interface WorkingFileLocation {
  environment: string
  path: string
  title: string
}

export function ReplyWorkingFiles({
  message,
  open,
}: {
  message: VisibleMessage
  open: (file: WorkingFileLocation) => void
}) {
  const { t } = useI18n()
  const [outside, setOutside] = useState(false)
  const source = message.workingFiles
  if (!source?.paths.length || message.role !== 'assistant') return null
  const { environmentId } = source
  const posix = source.directory.startsWith('/')
  const separator = posix ? '/' : '\\'
  const root = source.directory.endsWith(separator)
    ? source.directory
    : source.directory + separator
  function show(path: string, withinProject: boolean) {
    if (
      withinProject &&
      !(posix ? path.startsWith(root) : path.toLowerCase().startsWith(root.toLowerCase()))
    ) {
      setOutside(true)
      return
    }
    setOutside(false)
    open({ environment: environmentId, path, title: path.split(separator).at(-1) || path })
  }
  return (
    <section
      className={css.files}
      aria-label={t('producedFiles.working')}
      data-reply-working-files={message.id}
    >
      <strong>{t('producedFiles.count', { count: source.paths.length })}</strong>
      <div className={css.list}>
        {source.paths.map((path) => (
          <div className={css.card} key={path}>
            <button type="button" onClick={() => show(path, true)} title={path}>
              <FileText size={16} aria-hidden />
              <span>{path}</span>
            </button>
            <button
              type="button"
              aria-label={t('producedFiles.openLocation', { path })}
              onClick={() => show(path, false)}
            >
              {t('producedFiles.openInEnvironment')}
            </button>
          </div>
        ))}
      </div>
      {outside && <p role="alert">{t('producedFiles.outsideProject')}</p>}
    </section>
  )
}
