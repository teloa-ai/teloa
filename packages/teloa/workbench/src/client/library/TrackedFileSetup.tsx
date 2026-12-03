import { environmentLabel } from '../environments/environment-label.ts'
import { useRef, useState } from 'react'
import { FileText } from 'lucide-react'
import {
  confirmTrackedMaterial,
  type TrackedMaterialInput,
  type TrackedMaterialPreview,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { LibraryReaderHeader } from './LibraryReaderHeader.tsx'
import { checkedBody } from './checked-body.ts'
import css from './ResourceManager.module.css'

export function TrackedFileSetup({
  session,
  revision,
  cancel,
  finish,
}: {
  session: string
  revision: number
  cancel: () => void
  finish: (id: string, version: number) => void
}) {
  const { t } = useI18n(),
    key = 'teloa:material-file:' + session
  const [pending, setPending] = useState<TrackedMaterialInput | null>(() => {
    try {
      const p = confirmTrackedMaterial.safeParse(JSON.parse(sessionStorage.getItem(key) ?? 'null'))
      return p.success ? p.data : null
    } catch {
      return null
    }
  })
  const [chosen, setChosen] = useState(pending?.environmentId ?? ''),
    [path, setPath] = useState(pending?.path ?? ''),
    [snapshot, setSnapshot] = useState<TrackedMaterialPreview | null>(null)
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    running = useRef(false)
  const choices = useBusinessRead<{
    nodes: {
      environmentId: string
      name: string | null
      teamId: string | null
      revokedAt: string | null
      online: boolean
    }[]
  }>('/api/nodes', revision, true)
  const nodes = choices.data?.nodes.filter((n) => !n.teamId && !n.revokedAt) ?? []
  const environment =
    chosen || nodes.find((n) => n.online)?.environmentId || nodes[0]?.environmentId || ''
  const target = nodes.find((n) => n.environmentId === environment)
  function remember(input: TrackedMaterialInput | null) {
    setPending(input)
    try {
      if (input) sessionStorage.setItem(key, JSON.stringify(input))
      else sessionStorage.removeItem(key)
    } catch {
      /* Browsers without storage can retry in this tab. */
    }
  }
  async function submit() {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError('')
    const endpoint = '/api/materials/tracked-files'
    try {
      if (!pending && !snapshot) {
        if (!target?.online) throw Error('node_offline')
        const data = await teamRequest<TrackedMaterialPreview>(endpoint + '/preview', 'POST', {
          environmentId: environment,
          path,
        })
        if (!checkedBody(data) || data.environmentId !== environment)
          throw Error('working_file_changed')
        setSnapshot(data)
      } else {
        const input = pending ?? {
          requestId: crypto.randomUUID(),
          environmentId: snapshot!.environmentId,
          path: snapshot!.path,
          version: snapshot!.version,
          digest: snapshot!.digest,
        }
        remember(input)
        const result = await teamRequest<{ documentId: string; version: number }>(
          endpoint,
          'POST',
          input,
        )
        remember(null)
        finish(result.documentId, result.version)
      }
    } catch (e) {
      const code = (e as Error).message
      if (
        [
          'working_file_changed',
          'material_source_changed',
          'invalid_markdown_file',
          'material_file_already_tracked',
        ].includes(code)
      ) {
        remember(null)
        setSnapshot(null)
      }
      setError(
        code === 'node_offline'
          ? t('place.offline')
          : code === 'material_file_already_tracked'
            ? t('tracked.exists')
            : code === 'working_file_changed' || code === 'material_source_changed'
              ? t('library.sourceVersionChanged')
              : code === 'invalid_markdown_file' || code === 'material_too_large'
                ? t('knowledge.local.unsupportedFormat')
                : t('library.sourceUnavailable'),
      )
    } finally {
      running.current = false
      setBusy(false)
    }
  }
  const locked = busy || !!snapshot || !!pending
  return (
    <section className={css.adoption} data-register-markdown>
      <LibraryReaderHeader
        title={t('knowledge.local.track')}
        navigation={
          <button onClick={cancel} disabled={busy}>
            {t('library.back')}
          </button>
        }
      />
      <form
        className={css.editor}
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <label>
          {t('place.environment')}
          <select value={environment} disabled={locked} onChange={(e) => setChosen(e.target.value)}>
            {nodes.map((n) => (
              <option key={n.environmentId} value={n.environmentId}>
                {environmentLabel(t, n, nodes)}
                {n.online ? '' : ' · ' + t('place.offline')}
              </option>
            ))}
          </select>
        </label>
        <label>
          {t('tracked.path')}
          <input
            value={path}
            maxLength={4096}
            disabled={locked}
            onChange={(e) => setPath(e.target.value)}
          />
        </label>
        {choices.error && <RequestStatus error={choices.error} />}
        {choices.data && !target?.online && !pending && (
          <p role="status">{t(nodes.length ? 'place.offline' : 'place.noTarget')}</p>
        )}
        {error && <p role="alert">{error}</p>}
        {snapshot && (
          <>
            <p>{snapshot.path}</p>
            <article>
              <MarkdownPreview markdown={snapshot.body} images={false} />
            </article>
          </>
        )}
        {pending && !snapshot && <p role="status">{t('knowledge.local.unknown')}</p>}
        <button type="submit" disabled={busy || (!pending && (!target?.online || !path.trim()))}>
          <FileText size={16} />
          {pending && !snapshot
            ? t('knowledge.local.retry')
            : snapshot
              ? t('tracked.confirm')
              : t('knowledge.local.save')}
        </button>
        {(pending || snapshot) && (
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              remember(null)
              setSnapshot(null)
              setError('')
            }}
          >
            {t('market.common.cancel')}
          </button>
        )}
      </form>
    </section>
  )
}
