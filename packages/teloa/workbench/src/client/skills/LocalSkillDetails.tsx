import { useEffect, useState } from 'react'
import { Download } from 'lucide-react'
import type { LocalSkillDetail, LocalSkillFile } from '@teloa/protocol'
import { verifiedBytes } from '../artifacts/verified-bytes.ts'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { ToolbarIconButton } from './ToolbarIconButton.tsx'
import { LocalSkillAdoption, type SkillAdoptionTarget } from './LocalSkillAdoption.tsx'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { followMarketLink } from '../market-categories/directory-navigation.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { SkillEditionUsage } from './SkillEditionUsage.tsx'
import css from '../MarketPage.module.css'

function SourceFile({ file, path }: { file: LocalSkillFile; path: string }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [preview, setPreview] = useState<{
    text?: string
    error?: string
    bytes?: Uint8Array<ArrayBuffer>
  }>()
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    void fetch(path, { signal: controller.signal, cache: 'no-store' })
      .then((res) => verifiedBytes(res, file.bytes, file.digest))
      .then(
        (bytes) => {
          if (controller.signal.aborted) return
          let text: string | undefined
          try {
            const value = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
            if (!value.includes('\0')) text = value
          } catch {
            /* Binary files keep their original bytes. */
          }
          setPreview(text === undefined ? { bytes } : { bytes, text })
        },
        (error: Error) => {
          if (!controller.signal.aborted) setPreview({ error: error.message })
        },
      )
    return () => controller.abort()
  }, [open, path, file.bytes, file.digest])
  function download() {
    if (!preview?.bytes) return
    const url = URL.createObjectURL(new Blob([preview.bytes])),
      link = document.createElement('a')
    link.href = url
    link.download = file.path.split('/').at(-1)!
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return (
    <li>
      <details
        onToggle={(e) => {
          const showing = e.currentTarget.open
          setOpen(showing)
          if (!showing) setPreview(undefined)
        }}
      >
        <summary>
          {file.path} · {file.bytes} B
        </summary>
        {open &&
          (preview?.bytes ? (
            <>
              {preview.text === undefined ? (
                <p>{t('market.skill.binary')}</p>
              ) : (
                <pre>{preview.text}</pre>
              )}
              <ToolbarIconButton
                label={t('market.skill.downloadFile')}
                icon={Download}
                onClick={download}
              />
            </>
          ) : (
            <RequestStatus error={preview?.error} />
          ))}
      </details>
    </li>
  )
}
export function LocalSkillDetails({
  id,
  back,
  goBack,
  teams,
  owner,
}: {
  id: string
  back: string
  goBack: () => void
  teams: SkillAdoptionTarget[]
  owner: DirectoryOwner
}) {
  const { t } = useI18n()
  const path = '/api/skill-library/' + encodeURIComponent(id)
  const { data, error } = useBusinessRead<LocalSkillDetail>(path)
  return (
    <ContextDrawer
      title={data?.metadata.title ?? t('market.skill.import.title')}
      close={goBack}
      className={css.detailDrawer ?? ''}
    >
      <article className={css.detail}>
        <a href={back} onClick={(event) => followMarketLink(event, goBack)}>
          {t('market.skill.libraryBack')}
        </a>
        {data ? (
          <>
            <header className={css.solutionHero}>
              <p>
                {data.metadata.id} ·{' '}
                {t('market.skill.import.localVersion', { version: data.metadata.version })}
              </p>
              {data.metadata.categories.length > 0 && <p>{data.metadata.categories.join(' · ')}</p>}
              <small>SHA-256 {data.digest}</small>
            </header>
            <section className={css.sheet}>
              <pre>{data.text}</pre>
              <details>
                <summary>
                  {t('market.skill.files')} · {data.fileCount}
                </summary>
                <ul>
                  {data.files.map((file, index) => (
                    <SourceFile
                      key={data.id + ':' + file.path}
                      file={file}
                      path={path + '/files/' + index}
                    />
                  ))}
                </ul>
              </details>
            </section>
            <SkillEditionUsage key={data.id} edition={data.id} owner={owner} />
            <LocalSkillAdoption
              skill={data}
              teams={teams}
              scope={owner.sessionId + ':' + owner.workspace.id}
            />
          </>
        ) : (
          <RequestStatus error={error} />
        )}
      </article>
    </ContextDrawer>
  )
}
