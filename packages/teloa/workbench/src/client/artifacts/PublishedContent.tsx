import type { PublicationContent } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { StoredAssetPreview } from './ArtifactAssetPreview.tsx'
import { artifactAssetCopy } from './artifact-asset-copy.ts'
import { MarkdownPreview } from './knowledge-markdown.tsx'
import css from './ArtifactPublicationPanel.module.css'

export function PublishedContent({
  content,
  file,
  setFile,
  filePath,
}: {
  content: PublicationContent
  file: string
  setFile: (id: string) => void
  filePath: (id: string) => string
}) {
  const { t, locale } = useI18n()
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
              <button type="button" aria-pressed={file === f.id} onClick={() => setFile(f.id)}>
                {f.title}
              </button>{' '}
              <a href={filePath(f.id)} download={f.title}>
                {artifactAssetCopy(locale).download}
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
