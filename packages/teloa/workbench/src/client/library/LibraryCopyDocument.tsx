import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import {
  canonicalJson,
  copyMaterial,
  materialCopyReceipt,
  type MaterialSource,
} from '@teloa/protocol'
import { contentDigest } from '../content-digest.ts'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { LibrarySourceEditor } from './LibrarySourceEditor.tsx'
import { LibraryReaderHeader } from './LibraryReaderHeader.tsx'
import css from './KnowledgeDocument.module.css'

type Origin = Extract<MaterialSource, { kind: 'edition-copy' }>
type Command = z.infer<typeof copyMaterial>
const draftShape = z.strictObject({ title: z.string().max(240), body: z.string().max(512000) })
const digest = (text: string) => contentDigest(new TextEncoder().encode(text))

export function MaterialCopySource({ origin, link = false }: { origin: Origin; link?: boolean }) {
  const { t } = useI18n()
  const original = origin.title + ' · v' + origin.version
  return (
    <details className={css.copyDetails}>
      <summary>{t('knowledge.ui.015')}</summary>
      {link ? (
        <a
          href={
            '#materials?' +
            new URLSearchParams({ id: origin.documentId, version: String(origin.version) })
          }
        >
          {original}
        </a>
      ) : (
        <p>{original}</p>
      )}
      {origin.location && <p>{origin.location}</p>}
      <p>
        {origin.bytes} B · SHA-256 {origin.digest}
      </p>
    </details>
  )
}

export function LibraryCopyDocument({
  scope,
  origin,
  body,
  format,
  close,
  finish,
}: {
  scope: string
  origin: Origin
  body: string
  format: 'markdown' | 'text'
  close: () => void
  finish: (id: string) => void
}) {
  const { t } = useI18n()
  const key = 'teloa:draft:' + scope + ':material-copy:' + origin.documentId + ':' + origin.version
  const draft = usePendingCommand(key + ':draft', draftShape),
    request = usePendingCommand(key + ':request', copyMaterial)
  const receipt = request.pending && request.pending !== 'damaged' ? request.pending : null
  const [fields, setFields] = useState(
    () =>
      receipt ??
      (draft.pending && draft.pending !== 'damaged'
        ? draft.pending
        : { title: origin.title, body }),
  )
  const [busy, setBusy] = useState(false),
    [missing, setMissing] = useState(false),
    [error, setError] = useState('')
  const alive = useRef(false),
    working = useRef(false)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const damaged =
    draft.pending === 'damaged' ||
    request.pending === 'damaged' ||
    !!(
      receipt &&
      (receipt.source.documentId !== origin.documentId ||
        receipt.source.version !== origin.version ||
        receipt.source.digest !== origin.digest)
    )
  function edit(title: string, body: string) {
    setFields({ title, body })
    draft.remember({ title, body })
  }
  async function act(check: boolean) {
    if (working.current || damaged || (check && !receipt) || (!check && receipt && !missing)) return
    const command: Command = receipt ?? {
      source: {
        kind: 'edition-copy',
        documentId: origin.documentId,
        version: origin.version,
        digest: origin.digest,
      },
      requestId: crypto.randomUUID(),
      format,
      title: fields.title.trim(),
      body: fields.body,
    }
    if (
      !copyMaterial.safeParse(command).success ||
      new TextEncoder().encode(command.body).length > 512000
    ) {
      setError(t('library.copy.invalid'))
      return
    }
    if (!check && !request.remember(command)) return
    working.current = true
    setBusy(true)
    setMissing(false)
    setError('')
    try {
      const proof = digest(canonicalJson({ id: null, input: command }))
      const result = materialCopyReceipt.parse(
        check
          ? await teamRequest('/api/materials/copies/' + command.requestId + '?proof=' + proof)
          : {
              state: 'received',
              ...(await teamRequest<object>('/api/materials', 'POST', command)),
            },
      )
      if (!alive.current) return
      if (result.state === 'missing') {
        setMissing(true)
        return
      }
      if (result.documentId === origin.documentId || result.digest !== digest(command.body))
        throw Error('material_copy_receipt_mismatch')
      request.remember(null)
      draft.remember(null)
      finish(result.documentId)
    } catch (e) {
      if (!alive.current) return
      if (
        !check &&
        e instanceof TeamRequestError &&
        [400, 401, 403, 404, 409, 413, 422].includes(e.status) &&
        e.message !== 'material_request_changed'
      ) {
        request.remember(null)
        setError(e.message)
      } else setError(check ? (e as Error).message : t('business.records.unknown'))
    } finally {
      working.current = false
      if (alive.current) setBusy(false)
    }
  }
  const locked = busy || damaged || !!receipt
  return (
    <section className={css.document} data-library-reader data-material-copy>
      <LibraryReaderHeader title={origin.title}>
        <button type="button" disabled={busy} onClick={close}>
          {t('market.common.cancel')}
        </button>
        {!receipt && (
          <button
            className={css.save}
            disabled={locked || !fields.title.trim() || !fields.body.trim()}
            onClick={() => void act(false)}
          >
            {t('library.copy.save')}
          </button>
        )}
      </LibraryReaderHeader>
      <p className={css.copyBoundary}>{t('library.copy.boundary')}</p>
      {error && <p role="alert">{error}</p>}
      {(draft.storageError || request.storageError) && (
        <p role="alert">{t(draft.storageError || request.storageError)}</p>
      )}
      {damaged ? (
        <div role="alert">
          <p>{t('error.browserRecoveryStorage')}</p>
          <p>{t('recovery.nextStep')}</p>
          <button
            type="button"
            onClick={() => {
              request.remember(null)
              draft.remember(null)
              setFields({ title: origin.title, body })
            }}
          >
            {t('recovery.discard')}
          </button>
        </div>
      ) : (
        receipt && (
          <div>
            <button type="button" disabled={busy} onClick={() => void act(true)}>
              {t('library.copy.check')}
            </button>
            {missing && (
              <button type="button" disabled={busy} onClick={() => void act(false)}>
                {t('library.copy.resubmit')}
              </button>
            )}
          </div>
        )
      )}
      <label className={css.copyTitle}>
        {t('library.copy.name')}
        <input
          value={fields.title}
          maxLength={240}
          readOnly={locked}
          onChange={(e) => edit(e.target.value, fields.body)}
        />
      </label>
      <LibrarySourceEditor
        value={fields.body}
        onChange={(body) => edit(fields.title, body)}
        readOnly={locked}
        markdown={format === 'markdown'}
      />
      <MaterialCopySource origin={origin} />
    </section>
  )
}
