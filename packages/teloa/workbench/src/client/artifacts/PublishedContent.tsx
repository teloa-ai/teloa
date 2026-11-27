import type { PublicationContent } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import type { BeginSurfacePress } from '../use-surface-press.ts'
import { StoredAssetPreview } from './ArtifactAssetPreview.tsx'
import { MarkdownPreview } from './knowledge-markdown.tsx'
import css from './ArtifactPublicationPanel.module.css'

export function PublishedContent({
  content,
  file,
  setFile,
  filePath,
  beginFilePress,
}: {
  content: PublicationContent
  file: string
  setFile: (id: string) => void
  filePath: (id: string) => string
  beginFilePress?: BeginSurfacePress
}) {
  const { t } = useI18n()
  const selected = content.files.find((entry) => entry.id === file)
  return (
    <section className={css.content}>
      {content.body && <MarkdownPreview markdown={content.body} images={false} />}
      {!!Object.keys(content.fields).length && (
        <dl>
          {Object.entries(content.fields).map(([key, v]) => (
            <div key={key}>
              <dt>{key}</dt>
              <dd>{typeof v === 'string' ? v : JSON.stringify(v)}</dd>
            </div>
          ))}
        </dl>
      )}
      {!!content.files.length && (
        <ul aria-label={t('artifact.publication.files')}>
          {content.files.map((f) => (
            <li key={f.id}>
              <button
                type="button"
                aria-pressed={file === f.id}
                onPointerDown={(event) => beginFilePress?.(event, () => setFile(f.id))}
                onClick={() => setFile(f.id)}
              >
                {f.title}
              </button>{' '}
              <a href={filePath(f.id)} download={f.title}>
                {t('artifact.asset.original')}
              </a>
              <span>
                {f.bytes} B · SHA-256 {f.digest}
              </span>
            </li>
          ))}
        </ul>
      )}
      {selected && (
        <StoredAssetPreview key={selected.id} file={selected} path={filePath(selected.id)} />
      )}
    </section>
  )
}
