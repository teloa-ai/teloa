import { BookmarkPlus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import {
  canonicalJson,
  captureMessageMaterial,
  fixedMaterialRef,
  materialFromMessage,
  materialMessageReceipt,
  type CaptureMessageMaterial,
  type FixedMaterialRef,
  type LibraryDirectory,
  type MaterialMessageOrigin,
  type VisibleMessage,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { usePendingCommand } from '../use-pending-command.ts'
import type { BeginSurfacePress } from '../use-surface-press.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { teamRequest } from '../teams-client.ts'
import { contentDigest } from '../content-digest.ts'
import { libraryDestinations } from './library-destinations.ts'
import { KnowledgeSaveReceiptCard } from './KnowledgeSaveReceiptCard.tsx'
import css from './ResourceMessageDrawer.module.css'

type Props = Pick<MaterialMessageOrigin, 'kind' | 'parentId' | 'messageId'> & {
  session: string
  body: string
}

type MaterialCommand = { messageId: string; title: string; destination: string }

export function useMessageMaterial(kind: Props['kind'], parentId: string | null, session: string) {
  const { t } = useI18n()
  const [selected, select] = useState<Props & { command?: MaterialCommand }>()
  const [chooser, choose] = useState<{
    parentId: string
    messages: VisibleMessage[]
    session: string
  }>()
  useEffect(() => {
    select(undefined)
    choose(undefined)
  }, [kind, parentId, session])
  function open(messageId: string, body: string, command?: MaterialCommand) {
    if (!parentId) return
    choose(undefined)
    select({ kind, parentId, messageId, session, body, ...(command && { command }) })
  }
  function action(messageId: string, body: string, begin?: BeginSurfacePress, compact = false) {
    if (!parentId || !body.trim()) return null
    const show = () => open(messageId, body)
    return (
      <button
        type="button"
        title={compact ? t('material.message.save') : undefined}
        onPointerDown={(event) => begin?.(event, show)}
        onClick={show}
      >
        {compact && <BookmarkPlus size={15} aria-hidden="true" />}
        <span>{t('material.message.save')}</span>
      </button>
    )
  }
  function fromCommand(text: string, messages: VisibleMessage[], lastIsStable = true) {
    const command = text.trim()
    const match = /^\/(?:save-material|保存资料)(?:\s+([\s\S]*))?$/u.exec(command)
    const named =
      /^将?上一条(回复|消息)保存为[「“]([^」”\n]+)[」”]到[「“]([^」”\n]+)[」”][。！]?$/u.exec(
        command,
      )
    if ((!match && !named) || !parentId) return false
    const [specifiedId = '', slashTitle = '', slashDestination = '', ...extra] = (match?.[1] ?? '')
      .split('|')
      .map((part) => part.trim())
    const last = lastIsStable ? messages.at(-1) : undefined
    const messageId = named
      ? named[1] === '消息' || last?.role === 'assistant'
        ? last?.id
        : undefined
      : specifiedId
    const title = named?.[2]?.trim() || slashTitle
    const destination = named?.[3]?.trim() || slashDestination
    const message = messages.find((entry) => entry.id === messageId && entry.body.trim())
    if (message && title && destination && extra.length === 0) {
      open(message.id, message.body, { messageId: message.id, title, destination })
    } else if (message) {
      open(message.id, message.body)
    } else {
      choose({ parentId, session, messages: messages.filter((entry) => entry.body.trim()) })
    }
    return true
  }
  const drawer =
    selected && selected.parentId === parentId && selected.session === session ? (
      <CaptureDrawer
        key={JSON.stringify([selected.messageId, selected.command])}
        {...selected}
        close={() => select(undefined)}
      />
    ) : chooser && chooser.parentId === parentId && chooser.session === session ? (
      <ContextDrawer title={t('material.message.save')} close={() => choose(undefined)} padded>
        <p>{t('material.message.chooseOrigin')}</p>
        <ul>
          {[...chooser.messages].reverse().map((entry) => (
            <li key={entry.id}>
              <button type="button" onClick={() => open(entry.id, entry.body)}>
                {entry.body.trim().slice(0, 120)}
              </button>
            </li>
          ))}
        </ul>
      </ContextDrawer>
    ) : null
  return { action, drawer, fromCommand }
}

function CaptureDrawer({
  kind,
  parentId,
  messageId,
  session,
  body,
  command,
  close,
}: Props & { close: () => void; command?: MaterialCommand }) {
  const { t } = useI18n()
  const [title, setTitle] = useState(
    () => command?.title ?? body.trim().split('\n')[0]?.slice(0, 80) ?? '',
  )
  const [span, select] = useState({ start: 0, end: body.length })
  const [folder, place] = useState<string | null>(command ? null : '')
  const [revision, refresh] = useState(0)
  const [invalid, setInvalid] = useState<'input' | 'receipt'>()
  const [receipt, setReceipt] = useState<FixedMaterialRef & { title: string }>()
  const [lastAction, setLastAction] = useState<'save' | 'check'>()
  const [missingRequest, setMissingRequest] = useState<string>()
  const sending = useRef(false)
  const read = useBusinessRead<LibraryDirectory>('/api/material-library', revision)
  const destinations = read.data ? libraryDestinations(read.data) : []
  const matches = destinations.filter((entry) => entry.label === command?.destination)
  const commandFolder =
    command?.destination === '/' ? '' : matches.length === 1 ? matches[0]!.id : null
  const destination = folder ?? commandFolder
  const { pending, remember, storageError } = usePendingCommand(
    'teloa:pending-message-material:' + session + ':' + [kind, parentId, messageId].join('/'),
    captureMessageMaterial,
  )
  const write = useWorkbenchWrite(session, 'message-material')
  const damaged =
    pending === 'damaged' ||
    (!!pending &&
      (pending.origin.kind !== kind ||
        pending.origin.parentId !== parentId ||
        pending.origin.messageId !== messageId))
  const request = damaged ? null : pending
  const excerpt = request?.body ?? body.slice(span.start, span.end)
  const rejected =
    lastAction === 'save' &&
    write.status !== undefined &&
    write.status >= 400 &&
    write.status < 500 &&
    write.status !== 408 &&
    write.status !== 429 &&
    write.error !== 'material_request_changed'
  function recheck() {
    if (remember(null)) {
      if (request) {
        setTitle(request.title)
        if (body.slice(request.origin.start, request.origin.end) === request.body) {
          select({ start: request.origin.start, end: request.origin.end })
        }
        place(read.data?.folders.some((f) => f.id === request.folder) ? request.folder! : '')
      }
      write.clearError()
      setMissingRequest(undefined)
      setInvalid(undefined)
      refresh((n) => n + 1)
    }
  }
  async function submit(action: 'save' | 'check' | 'resubmit') {
    if (sending.current || damaged || (!request && !read.data)) return
    if (action === 'check' && !request) return
    if (action === 'resubmit' && (!request || missingRequest !== request.requestId)) return
    if (action === 'save' && (request || destination === null)) return
    const input: CaptureMessageMaterial = request ?? {
      requestId: crypto.randomUUID(),
      title: title.trim(),
      body: excerpt,
      folder: destination || null,
      directoryRevision: read.data!.revision,
      origin: {
        kind,
        parentId,
        messageId,
        ...span,
        digest: contentDigest(new TextEncoder().encode(body)),
      },
    }
    const checked = captureMessageMaterial.safeParse(input)
    if (!checked.success) {
      setInvalid('input')
      return
    }
    if (!request && !remember(checked.data)) return
    sending.current = true
    setInvalid(undefined)
    setMissingRequest(undefined)
    setLastAction(action === 'check' ? 'check' : 'save')
    try {
      const path = '/api/material-library/from-message'
      let saved: unknown
      if (action === 'check') {
        const proof = contentDigest(
          new TextEncoder().encode(
            canonicalJson({ id: null, input: materialFromMessage(checked.data) }),
          ),
        )
        const lookup = path + '/requests/' + input.requestId + '?proof=' + proof
        const result = await write.withRequest(
          lookup,
          { proof },
          () => teamRequest(lookup),
          input.requestId,
        )
        if (result === undefined) return
        const receipt = materialMessageReceipt.safeParse(result)
        if (
          !receipt.success ||
          receipt.data.requestId !== input.requestId ||
          receipt.data.proof !== proof
        ) {
          setInvalid('receipt')
          return
        }
        if (receipt.data.state === 'missing') {
          setMissingRequest(input.requestId)
          return
        }
        const { documentId, version, digest } = receipt.data
        saved = { documentId, version, digest }
      } else {
        saved = await write.send<unknown>(path, checked.data, 'POST', input.requestId)
        if (saved === undefined) return
      }
      const edition = fixedMaterialRef.safeParse(saved)
      if (
        !edition.success ||
        edition.data.version !== 1 ||
        edition.data.digest !== contentDigest(new TextEncoder().encode(checked.data.body))
      ) {
        setInvalid('receipt')
        return
      }
      if (remember(null)) setReceipt({ ...edition.data, title: checked.data.title })
    } finally {
      sending.current = false
    }
  }
  const direct = useRef(false)
  useEffect(() => {
    if (!command || direct.current || !read.data || commandFolder === null) return
    direct.current = true
    if (!pending && title === command.title && destination === commandFolder && excerpt === body)
      void submit('save')
    // The command is frozen at open. An unresolved receipt must be recovered explicitly.
  }, [body, command, commandFolder, destination, excerpt, pending, read.data, title])
  return (
    <ContextDrawer title={t('material.message.save')} close={close} padded canClose={!write.busy}>
      <div className={css.capture}>
        {receipt ? (
          <KnowledgeSaveReceiptCard edition={receipt} />
        ) : damaged ? (
          <div role="alert">
            <p>{t('recovery.nextStep')}</p>
            <button type="button" onClick={recheck}>
              {t('recovery.discard')}
            </button>
          </div>
        ) : (
          <>
            <label>
              {t('library.name')}
              <input
                value={request?.title ?? title}
                readOnly={!!request}
                maxLength={240}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              {t('material.message.passage')}
              <textarea
                readOnly
                value={request?.body ?? body}
                onSelect={(e) => {
                  const { selectionStart: start, selectionEnd: end } = e.currentTarget
                  if (!request && end > start) select({ start, end })
                }}
              />
            </label>
            {!request && (span.start !== 0 || span.end !== body.length) && (
              <>
                <pre className={css.message}>{excerpt}</pre>
                <button type="button" onClick={() => select({ start: 0, end: body.length })}>
                  {t('material.message.whole')}
                </button>
              </>
            )}
            <label>
              {t('material.message.destination')}
              <select
                value={request ? (request.folder ?? '') : (destination ?? '__choose__')}
                disabled={!!request || !read.data}
                onChange={(e) => place(e.target.value)}
              >
                {destination === null && (
                  <option value="__choose__" disabled>
                    {t('material.message.destination')}
                  </option>
                )}
                <option value="">{t('navigation.resources')}</option>
                {request?.folder && !read.data?.folders.some((f) => f.id === request.folder) && (
                  <option value={request.folder}>{request.folder}</option>
                )}
                {read.data &&
                  destinations.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.label}
                    </option>
                  ))}
              </select>
            </label>
            {invalid && (
              <p role="alert">
                {t(invalid === 'receipt' ? 'knowledgeReceipt.invalid' : 'material.message.changed')}
              </p>
            )}
            {write.error && <p role="alert">{write.error}</p>}
            {rejected ? (
              <button type="button" onClick={recheck}>
                {t('task.detail.reviewCurrent')}
              </button>
            ) : (
              <button
                type="button"
                disabled={
                  write.busy ||
                  (!request &&
                    (!read.data || destination === null || !title.trim() || !excerpt.trim()))
                }
                onClick={() => void submit(request ? 'check' : 'save')}
              >
                {t(request ? 'collaboration.action.recover' : 'material.save')}
              </button>
            )}
            {request && missingRequest === request.requestId && (
              <>
                <p role="status">{t('place.missingChange')}</p>
                <button type="button" disabled={write.busy} onClick={() => void submit('resubmit')}>
                  {t('place.retryChange')}
                </button>
              </>
            )}
            {!read.data && <RequestStatus error={read.error} />}
            {read.error && !request && (
              <button type="button" onClick={() => refresh((n) => n + 1)}>
                {t('common.retry')}
              </button>
            )}
          </>
        )}
        {storageError && <p role="alert">{t(storageError)}</p>}
      </div>
    </ContextDrawer>
  )
}
