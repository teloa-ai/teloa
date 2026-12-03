import { lazy, Suspense, useEffect, useState } from 'react'
import { Check, ChevronDown, Cpu, Database, Gauge, Layers, CircleGauge } from 'lucide-react'
import type { ContextPanel, ContextSummary, ConversationModels } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { teamRequest } from '../../teams-client.ts'
import { useBusinessRead } from '../../business/read.tsx'
import { Modal } from '../primitives/Modal.tsx'
import css from './ComposerInspection.module.css'

const ContextPlugin = lazy(() => import('./ContextPlugin.tsx'))
type Sheet = 'context' | 'model'
function ContextBody({ conversation, cut }: { conversation: string; cut: number }) {
  const { t } = useI18n()
  const [revision, refresh] = useState(0)
  const read = useBusinessRead<{ data: ContextPanel | null }>(
    '/conversations/' + conversation + '/context-inspection?view=panel',
    revision + cut,
    true,
  )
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
        <ContextPlugin snapshot={read.data.data} conversation={conversation} />
      </Suspense>
    </div>
  )
}

function ModelOptions({ conversation, changed }: { conversation: string; changed: () => void }) {
  const { t } = useI18n(),
    [revision, refresh] = useState(0),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false)
  const path = '/conversations/' + conversation + '/model'
  const { data, error } = useBusinessRead<ConversationModels>(path, revision)
  async function select(id: string | null) {
    if (!data || busy) return
    setBusy(true)
    setFailed(false)
    try {
      await teamRequest(path, 'PUT', { accountId: id, expectedRevision: data.revision })
      changed()
    } catch {
      setFailed(true)
      refresh((n) => n + 1)
    } finally {
      setBusy(false)
    }
  }
  const defaultModel = data?.choices.find((row) => row.id === data.defaultId)
  return (
    <div className={css.options}>
      {(error || failed) && <p role="alert">{t('composer.modelUnavailable')}</p>}
      {data ? (
        <>
          <button
            type="button"
            disabled={busy || data.archived}
            aria-pressed={data.accountId === null}
            onClick={() => void select(null)}
          >
            <span>
              {t('composer.default')}
              {defaultModel && <small>{defaultModel.model}</small>}
            </span>
            {data.accountId === null && <Check size={16} />}
          </button>
          {data.choices
            .filter((option) => option.active || option.id === data.accountId)
            .map((option) => (
              <button
                type="button"
                key={option.id}
                disabled={busy || data.archived || !option.active}
                aria-pressed={option.id === data.accountId}
                onClick={() => void select(option.id)}
              >
                <span>
                  {option.name}
                  {option.name !== option.model && <small>{option.model}</small>}
                </span>
                {option.id === data.accountId && <Check size={16} />}
              </button>
            ))}
          <a href="#settings?section=model-providers" onClick={changed}>
            {t('firstWork.addModel')}
          </a>
        </>
      ) : error ? (
        <button type="button" onClick={() => refresh((n) => n + 1)}>
          {t('common.retry')}
        </button>
      ) : (
        <p role="status">{t('navigation.reading')}</p>
      )}
    </div>
  )
}

/** The full snapshot exists only inside the opened, conversation-keyed panel. */
export function useComposerInspection(
  conversation: string | undefined,
  revision: number,
  turnRevision: number,
  scope: string,
) {
  const { t, number, percent } = useI18n()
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
  useEffect(() => {
    const update = window.setTimeout(() => setCut((n) => n + 1), 400)
    return () => window.clearTimeout(update)
  }, [key, turnRevision])
  const metrics = useBusinessRead<{ data: ContextSummary | null }>(
    path && path + '/context-inspection?view=summary',
    cut,
    true,
  )
  const data = metrics.data?.data
  const choice = model.data?.choices.find(
    (v) => v.id === (model.data?.accountId ?? model.data?.defaultId),
  )
  const close = () => setSheet(null)
  const title = t('composer.context') + ' · dsh-context'
  const modelControl = conversation && (
    <button
      type="button"
      className={css.modelTrigger}
      aria-label={t('composer.model')}
      title={choice?.model ? t('composer.model') + ' · ' + choice.model : t('composer.model')}
      aria-haspopup="dialog"
      onClick={() => open('model')}
    >
      <Cpu size={14} />
      <span>{choice?.model || t('composer.model')}</span>
      <ChevronDown size={12} />
    </button>
  )
  const footer = conversation && (
    <button
      type="button"
      className={css.stats}
      title={title}
      aria-label={title}
      aria-haspopup="dialog"
      onClick={() => open('context')}
    >
      {data && data.turns !== null && data.steps !== null && (
        <span>
          <Gauge />
          {t('composer.counts', { turns: number(data.turns), steps: number(data.steps) })}
          {data.speed !== null &&
            ' · ' + number(data.speed, { maximumFractionDigits: 0 }) + ' tok/s'}
        </span>
      )}
      {data && data.tokens !== null && (
        <span>
          <Database />
          {number(data.tokens, { notation: 'compact', maximumFractionDigits: 1 })} tok
          {data.cacheHit !== null &&
            ' · ' +
              t('composer.cacheHit', {
                rate: percent(data.cacheHit, {
                  maximumFractionDigits:
                    data.cacheHit < 1
                      ? Math.max(1, Math.min(10, Math.ceil(-Math.log10(1 - data.cacheHit))))
                      : 1,
                }),
              })}
        </span>
      )}
      <span>
        {data && data.used !== null && data.capacity ? (
          <>
            <CircleGauge />
            {percent(data.used / data.capacity, { maximumFractionDigits: 0 })}
          </>
        ) : (
          <>
            <Layers />
            {t('composer.context')}
          </>
        )}
      </span>
    </button>
  )
  const dialog = active && conversation && (
    <Modal
      key={key + active}
      open
      title={active === 'context' ? title : t('composer.model')}
      closeLabel={t('market.common.close')}
      className={active === 'context' ? css.panel! : css.modelPanel!}
      contentClassName={css.content!}
      onClose={close}
    >
      {active === 'context' ? (
        <ContextBody conversation={conversation} cut={cut} />
      ) : (
        <ModelOptions
          conversation={conversation}
          changed={() => {
            refresh((n) => n + 1)
            close()
          }}
        />
      )}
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
