import { useEffect, useRef, useState } from 'react'
import type {
  GroupMessage,
  GroupReplyAnswer,
  GroupReplyDraft as Draft,
  GroupReplyWorkspace,
} from '@teloa/protocol'
import { ContextDrawer } from '../../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { useReplyBuffer } from './use-reply-buffer.ts'
import { useWorkbenchWrite } from '../../use-workbench-write.ts'
import css from './ReplyComposer.module.css'
import ws from './ReplyWorkspace.module.css'
import { ReplyReview } from './ReplyReview.tsx'
import { ReplyVersions } from './ReplyVersions.tsx'

type Summary = Pick<Draft, 'id' | 'state' | 'revision'>
export function GroupReplyDraft({
  group,
  name,
  source,
  scope,
  revision,
  close,
  view,
}: {
  group: string
  name: string
  source: GroupMessage
  scope: string
  revision: number
  close: () => void
  view: (id: string, position: string) => void
}) {
  const { t } = useI18n(),
    root = '/api/groups/' + encodeURIComponent(group),
    list = root + '/messages/' + encodeURIComponent(source.id) + '/reply-drafts'
  const [refresh, setRefresh] = useState(0),
    reload = () => setRefresh((n) => n + 1)
  const readRevision = revision + refresh
  const [before, setBefore] = useState<string[]>([])
  const directory = useBusinessRead<{ drafts: Summary[]; next: string | null }>(
    list + (before.length ? '?before=' + before.at(-1) : ''),
    readRevision,
    true,
  )
  const [selection, select] = useState<string | null>(),
    [local, setLocal, temporary] = useReplyBuffer(scope, group + ':' + source.id)
  const id =
    selection === undefined
      ? local && local.id === null
        ? null
        : (directory.data?.drafts[0]?.id ?? null)
      : selection
  const item = id ? root + '/reply-drafts/' + encodeURIComponent(id) : null
  const current = useBusinessRead<GroupReplyWorkspace>(item, readRevision, true),
    draft = current.data?.draft,
    answer = current.data?.answer
  const [saved, setSaved] = useState<Summary & { body: string }>()
  const reloadingSaved =
    saved && saved.id === id && !current.error && (draft?.revision ?? 0) < saved.revision
  const [instruction, setInstruction] = useState('')
  const write = useWorkbenchWrite(scope, 'group-reply-draft'),
    lock = useRef(false),
    [acting, setActing] = useState(false)
  const busy = acting || write.busy || !!reloadingSaved
  const buffer = local?.id === id ? local : null,
    text = buffer?.body ?? (reloadingSaved ? saved.body : draft?.body) ?? '',
    dirty = text.trim() !== (draft?.body ?? '')
  const base = buffer?.base ?? draft?.revision ?? 1,
    changed = !!draft && base !== draft.revision
  const sealed = draft?.state === 'sent'
  const waiting = !!answer && ['accepted', 'running', 'queued', 'waiting'].includes(answer.state)
  const checked = 'revision' in current && current.revision === readRevision
  useEffect(() => {
    // Wait for the preceding read before starting the next one. A slow reply may already be final.
    if (!waiting || !checked) return
    const timer = setTimeout(() => setRefresh((n) => n + 1), 650)
    return () => clearTimeout(timer)
  }, [id, waiting, checked, readRevision])
  async function act(fn: () => Promise<void>) {
    if (lock.current) return
    lock.current = true
    setActing(true)
    try {
      await fn()
    } finally {
      lock.current = false
      setActing(false)
      reload()
    }
  }
  function discardBuffer() {
    setLocal(null)
  }
  function revise(value: string) {
    setLocal({ id: id ?? null, base, body: value })
  }
  function pick(next: string | null) {
    select(next)
    setInstruction('')
    write.clearError()
  }
  async function save() {
    if (!item) {
      const result = await write.send<Summary>(list, { body: text.trim() })
      if (result) {
        setSaved({ ...result, body: text.trim() })
        discardBuffer()
        pick(result.id)
      }
      return
    }
    const result = await write.send<Summary>(item + '/changes', {
      expectedRevision: base,
      change: { kind: 'edit', body: text.trim() },
    })
    if (result) {
      setSaved({ ...result, body: text.trim() })
      discardBuffer()
    }
  }
  async function ask(previous?: GroupReplyAnswer) {
    const existing = draft ?? (await write.send<Summary>(list, {}))
    if (!existing) return
    if (!id) pick(existing.id)
    const result = await write.send<GroupReplyAnswer>(
      root + '/reply-drafts/' + existing.id + '/questions',
      {
        expectedRevision: previous?.basis ?? existing.revision,
        instruction: previous?.instruction ?? (instruction.trim() || t('reply.defaultAsk')),
      },
      'POST',
      previous?.requestId,
    )
    if (result) setInstruction('')
  }
  async function returnDraft(reason: string) {
    if (!draft || !item) return
    const result = await write.send<Summary>(item + '/changes', {
      expectedRevision: draft.revision,
      change: { kind: 'return', reason },
    })
    if (result) setSaved({ ...result, body: draft.body })
  }
  async function publish() {
    if (!draft || !item || changed || dirty) return
    const result = await write.send<Summary>(item + '/changes', {
      expectedRevision: draft.revision,
      change: { kind: 'send', bodyDigest: draft.bodyDigest },
    })
    if (result) {
      setSaved({ ...result, body: draft.body })
      discardBuffer()
    }
  }
  const unknown = !!write.error && (!write.status || write.status >= 500)
  const blocked = busy || (!!id && !draft)
  return (
    <ContextDrawer title={t('reply.title')} close={close} padded>
      <div className={css.composer}>
        <p className={css.source}>{name}</p>
        <details>
          <summary>{t('reply.source')}</summary>
          <blockquote>{source.body}</blockquote>
        </details>
        {!directory.data && <RequestStatus error={directory.error} />}
        {item && !draft && <RequestStatus error={current.error} />}
        {(directory.data?.drafts.length ?? 0) > 1 && (
          <label>
            {t('reply.title')}
            <select value={id ?? ''} onChange={(e) => pick(e.target.value || null)}>
              <option value="">{t('reply.new')}</option>
              {directory.data?.drafts.map((r, i) => (
                <option key={r.id} value={r.id}>
                  {r.state === 'sent' ? t('reply.sent') : t('reply.title')} · v{r.revision} ·{' '}
                  {i + 1}
                </option>
              ))}
            </select>
          </label>
        )}
        {directory.data?.next && (
          <button type="button" onClick={() => setBefore([...before, directory.data!.next!])}>
            {t('plan.directory.more')}
          </button>
        )}
        {before.length > 0 && (
          <button type="button" onClick={() => setBefore(before.slice(0, -1))}>
            {t('group.messages.newer')}
          </button>
        )}
        {temporary && <p role="alert">{t('reply.storageFailed')}</p>}
        {write.error && !sealed && (
          <p role="alert">
            {t(
              write.error === 'node_offline' || write.error === 'environment_unavailable'
                ? 'reply.offline'
                : write.error === 'reply_revision_changed' ||
                    write.error === 'reply_confirmation_changed' ||
                    write.error === 'reply_already_sent'
                  ? 'reply.changed'
                  : unknown
                    ? 'reply.unknown'
                    : 'reply.unavailable',
            )}
            {unknown && (
              <button type="button" onClick={reload}>
                {t('common.retry')}
              </button>
            )}
            {!id && directory.data?.drafts[0] && (
              <button
                type="button"
                onClick={() => {
                  const other = directory.data!.drafts[0]!
                  pick(other.id)
                  setLocal({ id: other.id, base: 0, body: text })
                }}
              >
                {t('conversationManagement.useLatest')}
              </button>
            )}
          </p>
        )}
        {sealed && draft ? (
          <>
            <p role="status">
              {t('reply.sent')} · v{draft.revision}
            </p>
            <blockquote>{draft.body}</blockquote>
            {draft.sentMessageId && draft.sentPosition && (
              <button type="button" onClick={() => view(draft.sentMessageId!, draft.sentPosition!)}>
                {t('reply.viewPosted')}
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                discardBuffer()
                pick(null)
              }}
            >
              {t('reply.new')}
            </button>
          </>
        ) : (
          <>
            <label>
              {t('reply.instruction')}
              <textarea
                rows={2}
                disabled={busy}
                maxLength={2000}
                value={instruction}
                onChange={(e) => setInstruction(e.target.value)}
              />
            </label>
            <button
              type="button"
              disabled={blocked || dirty || waiting || !!changed || !directory.data}
              onClick={() =>
                void act(() => ask(answer?.state === 'not-started' ? answer : undefined))
              }
            >
              {t('reply.ask')}
            </button>
            {waiting && <p role="status">{t('reply.working')}</p>}
            {answer?.body && (
              <div className={ws.detail}>
                <h4>{t('reply.proposal', { v: answer.basis })}</h4>
                <blockquote>{answer.body}</blockquote>
                <button
                  type="button"
                  disabled={blocked || dirty || changed || draft?.revision !== answer.basis}
                  onClick={() => revise(answer.body!)}
                >
                  {t('reply.use')}
                </button>
              </div>
            )}
            {answer &&
              ['failed', 'cancelled', 'needs-review', 'not-started'].includes(answer.state) && (
                <p role="status">{t('reply.unavailable')}</p>
              )}
            {draft?.reason && (
              <p>
                {t('reply.reason')} · {draft.reason}
              </p>
            )}
            <label>
              {t('reply.body')}
              <textarea
                rows={10}
                disabled={busy}
                maxLength={8000}
                value={text}
                onChange={(e) => revise(e.target.value)}
              />
            </label>
            {text.length > 8000 && <small>{text.length} / 8000</small>}
            {changed && draft && (
              <div className={ws.recovery} role="status">
                <p>{t('reply.changed')}</p>
                <blockquote>{draft.body}</blockquote>
                <button
                  type="button"
                  disabled={blocked}
                  onClick={() => {
                    setLocal({ id: draft.id, body: text, base: draft.revision })
                    write.clearError()
                  }}
                >
                  {t('conversationManagement.useLatest')}
                </button>
              </div>
            )}
            <footer>
              <button type="button" onClick={close}>
                {t('reply.close')}
              </button>
              <button
                type="button"
                className={css.primary}
                disabled={
                  blocked ||
                  !text.trim() ||
                  text.trim().length > 8000 ||
                  (changed && !unknown) ||
                  (!dirty && !unknown && draft?.state !== 'returned')
                }
                onClick={() => void act(save)}
              >
                {t('reply.save')}
              </button>
            </footer>
            {draft && (
              <ReplyReview
                key={[draft.id, draft.revision, draft.bodyDigest, dirty, name].join(':')}
                draft={draft}
                disabled={blocked || dirty || changed}
                onReturn={(reason) => void act(() => returnDraft(reason))}
                onSend={() => void act(publish)}
              />
            )}
          </>
        )}
        {draft && item && (
          <ReplyVersions key={draft.id} item={item} revision={refresh + revision} />
        )}
      </div>
    </ContextDrawer>
  )
}
