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

export function useMessageMaterial(kind: Props['kind'], parentId: string | null, session: string) {
  const { t } = useI18n()
  const [selected, select] = useState<Props>()
  useEffect(() => {
    select(undefined)
  }, [kind, parentId, session])
  function action(messageId: string, body: string, begin?: BeginSurfacePress) {
    if (!parentId || !body.trim()) return null
    const open = () => select({ kind, parentId, messageId, session, body })
    return (
      <button type="button" onPointerDown={(event) => begin?.(event, open)} onClick={open}>
        {t('material.message.save')}
      </button>
    )
  }
  const drawer = selected && selected.parentId === parentId && selected.session === session && (
    <CaptureDrawer key={selected.messageId} {...selected} close={() => select(undefined)} />
  )
  return { action, drawer }
}

function CaptureDrawer({
  kind,
  parentId,
  messageId,
  session,
  body,
  close,
}: Props & { close: () => void }) {
  const { t } = useI18n()
  const [title, setTitle] = useState(() => body.trim().split('\n')[0]?.slice(0, 80) ?? '')
  const [span, select] = useState({ start: 0, end: body.length })
  const [folder, place] = useState('')
  const [revision, refresh] = useState(0)
  const [invalid, setInvalid] = useState<'input' | 'receipt'>()
  const [receipt, setReceipt] = useState<FixedMaterialRef & { title: string }>()
  const [lastAction, setLastAction] = useState<'save' | 'check'>()
  const [missingRequest, setMissingRequest] = useState<string>()
  const sending = useRef(false)
  const read = useBusinessRead<LibraryDirectory>('/api/material-library', revision)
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
    if (action === 'save' && request) return
    const input: CaptureMessageMaterial = request ?? {
      requestId: crypto.randomUUID(),
      title: title.trim(),
      body: excerpt,
      folder: folder || null,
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
                value={request ? (request.folder ?? '') : folder}
                disabled={!!request || !read.data}
                onChange={(e) => place(e.target.value)}
              >
                <option value="">{t('navigation.resources')}</option>
                {request?.folder && !read.data?.folders.some((f) => f.id === request.folder) && (
                  <option value={request.folder}>{request.folder}</option>
                )}
                {read.data &&
                  libraryDestinations(read.data).map((f) => (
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
                  write.busy || (!request && (!read.data || !title.trim() || !excerpt.trim()))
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
