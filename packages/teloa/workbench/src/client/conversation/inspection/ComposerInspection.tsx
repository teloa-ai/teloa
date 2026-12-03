import { useNativeSessionRead } from './use-native-session-read.ts'
import { ComposerMetrics } from './ComposerMetrics.tsx'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { ConversationModels } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { ConversationModelPicker } from './ConversationModelPicker.tsx'
import { useBusinessRead } from '../../business/read.tsx'
import { Modal } from '../primitives/Modal.tsx'
import css from './ComposerInspection.module.css'

const ContextPlugin = lazy(() => import('./ContextPlugin.tsx'))
type Sheet = 'context' | 'model'
function ContextBody({
  conversation,
  cut,
  actionHost,
}: {
  conversation: string
  cut: number
  actionHost: HTMLElement | null
}) {
  const { t } = useI18n()
  const [revision, refresh] = useState(0)
  const read = useNativeSessionRead(conversation, 'panel', revision + cut)
  if (read.error)
    return (
      <div className={css.notice} role="status">
        <p>
          {t(
            read.error === 'context_too_large'
              ? 'composer.contextTooLarge'
              : read.error === 'context_unsupported'
                ? 'place.upgrade'
                : 'composer.contextUnavailable',
          )}
        </p>
        <button onClick={() => refresh((n) => n + 1)}>{t('common.retry')}</button>
      </div>
    )
  if (!read.data || !read.data.data)
    return (
      <p className={css.notice} role="status">
        {t(read.data ? 'composer.contextEmpty' : 'navigation.reading')}
      </p>
    )
  return (
    <div className={css.viewer}>
      <Suspense fallback={<p>{t('navigation.reading')}</p>}>
        <ContextPlugin
          snapshot={read.data.data}
          conversation={conversation}
          actionHost={actionHost}
        />
      </Suspense>
    </div>
  )
}

/** The full snapshot exists only inside the opened, conversation-keyed panel. */
export function useComposerInspection(
  conversation: string | undefined,
  revision: number,
  turnRevision: string | undefined,
  scope: string,
) {
  const { t } = useI18n()
  const [actionHost, setActionHost] = useState<HTMLDivElement | null>(null)
  const [stamp, refresh] = useState(0)
  const [sheet, setSheet] = useState<{ key: string; kind: Sheet } | null>(null)
  const path = conversation ? '/conversations/' + conversation : null
  const key = scope + '/' + conversation
  const open = (kind: Sheet) => {
    if (conversation) setSheet({ key, kind })
  }
  const active = sheet?.key === key ? sheet.kind : null
  const model = useBusinessRead<ConversationModels>(path && path + '/model', stamp + revision, true)
  const [cut, setCut] = useState(0)
  const observed = useRef({ key, turnRevision })
  useEffect(() => {
    if (
      observed.current.key !== key ||
      observed.current.turnRevision === undefined ||
      turnRevision === undefined
    ) {
      observed.current = { key, turnRevision }
      return
    }
    if (observed.current.turnRevision === turnRevision) return
    const update = window.setTimeout(() => {
      observed.current = { key, turnRevision }
      setCut((n) => n + 1)
    }, 400)
    return () => window.clearTimeout(update)
  }, [key, turnRevision])
  const history = turnRevision === undefined ? undefined : conversation
  const metrics = useNativeSessionRead(history, 'metrics', cut)
  const data = metrics.data?.data
  const close = () => setSheet(null)
  const modelControl = conversation && (
    <ConversationModelPicker
      key={key}
      conversation={conversation}
      directory={model}
      opened={active === 'model'}
      open={() => open('model')}
      close={close}
      refresh={() => refresh((n) => n + 1)}
    />
  )
  const footer = history && (
    <ComposerMetrics
      key={key}
      data={data}
      openPlugin={() => open('context')}
      status={t(
        metrics.error
          ? metrics.error === 'context_unsupported'
            ? 'place.upgrade'
            : 'composer.contextUnavailable'
          : metrics.data
            ? data
              ? 'insights.unknown'
              : 'insights.empty'
            : 'navigation.reading',
      )}
    />
  )
  const dialog = active === 'context' && conversation && (
    <Modal
      key={key + active}
      open
      title={t('insights.contextBrowser')}
      closeLabel={t('market.common.close')}
      headerAction={<div className={css.headerActions} ref={setActionHost} />}
      className={css.panel!}
      contentClassName={css.content!}
      onClose={close}
    >
      <ContextBody conversation={conversation} cut={cut} actionHost={actionHost} />
    </Modal>
  )
  return {
    modelControl,
    footer,
    dialog,
    openModel: conversation ? () => open('model') : undefined,
    openContext: conversation ? () => open('context') : undefined,
  }
}
