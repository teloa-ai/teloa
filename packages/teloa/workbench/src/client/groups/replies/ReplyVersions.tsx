import { useState } from 'react'
import type { GroupReplyEdition } from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import css from './ReplyWorkspace.module.css'

export function ReplyVersions({ item, revision }: { item: string; revision: number }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [pages, setPages] = useState<string[]>([])
  const before = pages.at(-1)
  const editions = useBusinessRead<{ editions: GroupReplyEdition[]; next: string | null }>(
    open ? item + '/editions' + (before ? '?before=' + before : '') : null,
    revision,
    true,
  )
  return (
    <section className={css.detail}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {t('reply.versions')}
      </button>
      {open &&
        (editions.data ? (
          <>
            <ol>
              {editions.data.editions.map((edition) => (
                <li key={edition.revision}>
                  <details>
                    <summary>v{edition.revision}</summary>
                    <blockquote>{edition.body}</blockquote>
                    {edition.reason && <p>{edition.reason}</p>}
                  </details>
                </li>
              ))}
            </ol>
            {editions.data.next && (
              <button type="button" onClick={() => setPages([...pages, editions.data!.next!])}>
                {t('plan.directory.more')}
              </button>
            )}
            {pages.length > 0 && (
              <button type="button" onClick={() => setPages(pages.slice(0, -1))}>
                {t('group.messages.newer')}
              </button>
            )}
          </>
        ) : (
          <RequestStatus error={editions.error} />
        ))}
    </section>
  )
}
