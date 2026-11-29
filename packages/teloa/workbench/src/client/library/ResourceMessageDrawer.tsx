import { useMemo, useState } from 'react'
import type { MaterialMessageOrigin, OriginalMaterialMessage } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useSurfacePress } from '../use-surface-press.ts'
import { groupLink } from '../groups/route.ts'
import { contentDigest } from '../content-digest.ts'
import css from './ResourceMessageDrawer.module.css'

export function ResourceMessageDrawer({
  documentId,
  origin,
  revision,
}: {
  documentId: string
  origin: MaterialMessageOrigin
  revision: number
}) {
  const { t, dateTime } = useI18n()
  const [open, show] = useState(false)
  const [retry, reload] = useState(0)
  const read = useBusinessRead<OriginalMaterialMessage>(
    open ? '/api/material-library/' + documentId + '/original-message' : null,
    revision + retry,
    'error',
  )
  const message = read.data
  const bodyDigest = useMemo(
    () => message && contentDigest(new TextEncoder().encode(message.body)),
    [message],
  )
  const verified =
    message &&
    message.kind === origin.kind &&
    message.parentId === origin.parentId &&
    message.messageId === origin.messageId &&
    message.digest === origin.digest &&
    origin.end <= message.body.length &&
    bodyDigest === origin.digest
  const href =
    origin.kind === 'group'
      ? groupLink(origin.parentId, origin.messageId)
      : '#conversation=' + origin.parentId + '&message=' + origin.messageId
  const press = useSurfacePress<HTMLDivElement>(documentId + ':' + origin.digest + ':' + href)
  return (
    <>
      <button type="button" onClick={() => show(true)}>
        {t('material.message.original')}
      </button>
      {open && (
        <ContextDrawer title={t('material.message.heading')} close={() => show(false)} padded>
          <div
            {...press.surface}
            className={css.root}
            onPointerUp={(event) => {
              if (read.error || (message && !verified)) press.clear()
              press.surface.onPointerUp(event)
            }}
          >
            {verified ? (
              <>
                <time dateTime={message.createdAt}>{dateTime(message.createdAt)}</time>
                <pre className={css.message}>
                  {message.body.slice(0, origin.start)}
                  <mark>{message.body.slice(origin.start, origin.end)}</mark>
                  {message.body.slice(origin.end)}
                </pre>
                <a
                  href={href}
                  onPointerDown={(event) => {
                    if (!event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey)
                      press.begin(event, () => {
                        location.hash = href
                      })
                  }}
                >
                  {t('material.message.openSource')}
                </a>
              </>
            ) : (
              <>
                <RequestStatus
                  error={read.error || (message ? t('material.message.changed') : undefined)}
                />
                {(read.error || message) && (
                  <button type="button" onClick={() => reload((n) => n + 1)}>
                    {t('common.retry')}
                  </button>
                )}
              </>
            )}
          </div>
        </ContextDrawer>
      )}
    </>
  )
}
