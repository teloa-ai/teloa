import { useEffect, useRef, useState } from 'react'
import {
  conversationMentionLabels,
  type ConversationCopyReceipt,
  type ConversationPlace,
  type VisibleMessage,
} from '@teloa/protocol'
import { Download, FolderOpen, History, ShieldCheck } from 'lucide-react'
import { useI18n } from '../../i18n/provider.tsx'
import { environmentLabel } from '../../environments/environment-label.ts'
import { teamRequest } from '../../teams-client.ts'
import { Modal } from '../primitives/Modal.tsx'
import { Button } from '../primitives/Button.tsx'
import type { PlaceRequest } from '../use-place-request.ts'
import { saveDraft } from '../drafts.ts'
import { downloadTranscript } from './transcript-export.ts'
import css from './PrivateCommandDialog.module.css'

export type PrivateSheet = 'permission' | 'rewind' | 'export'
export function PrivateCommandDialog({
  kind,
  conversation,
  ownerScope,
  place,
  request,
  busy,
  messages,
  close,
  openConversation,
}: {
  kind: PrivateSheet
  conversation: string
  ownerScope: string
  place: ConversationPlace
  request: PlaceRequest
  busy: boolean
  messages: VisibleMessage[]
  close: () => void
  openConversation: (id: string) => void
}) {
  const { t, locale } = useI18n()
  const [pending, setPending] = useState(false),
    [error, setError] = useState(false),
    [selected, select] = useState<string>()
  const env = place.environments.find((e) => e.id === place.environmentId)
  const [native, setNative] = useState(!!env?.composerCommands)
  const life = useRef(new AbortController()),
    running = useRef(false)
  const requests = useRef(new Map<string, string>())
  useEffect(() => {
    const alive = new AbortController()
    life.current = alive
    return () => alive.abort()
  }, [])
  const turns = messages.filter((m) => m.role === 'user').reverse()
  async function act() {
    if (running.current) return
    running.current = true
    setError(false)
    setPending(true)
    const signal = life.current.signal
    try {
      if (kind === 'export') await downloadTranscript(conversation, native, signal)
      else if (kind === 'rewind') {
        const turn = turns.find((m) => m.id === selected)
        if (!turn) return
        let key = requests.current.get(turn.id)
        if (!key) {
          key = crypto.randomUUID()
          requests.current.set(turn.id, key)
        }
        const copy = await teamRequest<ConversationCopyReceipt>(
          '/api/work/conversations/' + conversation + '/copies',
          'POST',
          { requestId: key, beforeMessageId: turn.id },
          signal,
        )
        signal.throwIfAborted()
        saveDraft(ownerScope, copy.conversationId, 'full', turn.body)
        close()
        openConversation(copy.conversationId)
        return
      }
      if (!signal.aborted) close()
    } catch {
      if (!signal.aborted) setError(true)
    } finally {
      running.current = false
      if (!signal.aborted) setPending(false)
    }
  }
  const Icon = kind === 'permission' ? ShieldCheck : kind === 'export' ? Download : History
  return (
    <Modal
      open
      title={t(`trigger.${kind}`)}
      closeLabel={t('market.common.close')}
      onClose={close}
      footer={
        kind !== 'permission' && (
          <Button
            variant="primary"
            disabled={pending || (kind === 'rewind' && !selected)}
            onClick={() => void act()}
          >
            {t(kind === 'rewind' ? 'trigger.fork' : 'trigger.download')}
          </Button>
        )
      }
    >
      <div className={css.body}>
        <p className={css.intro}>
          <Icon size={18} />
          {t(
            kind === 'permission'
              ? 'trigger.rights'
              : kind === 'rewind'
                ? 'trigger.rewindHelp'
                : 'trigger.exportHelp',
          )}
        </p>
        {kind === 'permission' && (
          <>
            <label className={css.field}>
              {t('place.environment')}
              <select
                disabled={busy || request.pending || !place.environments.length}
                value={place.environmentId ?? ''}
                onChange={(e) =>
                  void request.save(place.revision, {
                    kind: 'environment',
                    environmentId: e.target.value,
                  })
                }
              >
                {place.environments.map((item) => (
                  <option value={item.id} key={item.id} disabled={!item.available}>
                    {environmentLabel(t, item, place.environments)}
                    {!item.online ? ' · ' + t('place.offline') : ''}
                  </option>
                ))}
              </select>
            </label>
            {env?.available && (
              <p className={css.path}>
                <FolderOpen size={15} />
                {place.directory ?? env.profile?.directory}
              </p>
            )}
            {!env?.available && <p role="status">{t('place.noTarget')}</p>}
            {request.error && <p role="alert">{t('place.unavailable')}</p>}
          </>
        )}
        {kind === 'export' && (
          <label className={css.check}>
            <input
              type="checkbox"
              disabled={!env?.composerCommands || pending}
              checked={native}
              onChange={(e) => setNative(e.target.checked)}
            />
            {t('trigger.nativeLog')}
          </label>
        )}
        {kind === 'rewind' && (
          <div className={css.turns}>
            {turns.map((m) => (
              <label key={m.id} className={css.turn}>
                <input
                  type="radio"
                  name="rewind-turn"
                  checked={m.id === selected}
                  onChange={() => select(m.id)}
                />
                <span>{conversationMentionLabels(m.body) || t('trigger.file')}</span>
                <time>
                  {new Intl.DateTimeFormat(locale, {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  }).format(new Date(m.createdAt))}
                </time>
              </label>
            ))}
            {!turns.length && <p>{t('trigger.noTurns')}</p>}
          </div>
        )}
        {error && <p role="alert">{t('trigger.failed')}</p>}
      </div>
    </Modal>
  )
}
