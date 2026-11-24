import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, Library } from 'lucide-react'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { useBusinessRead } from '../business/read.tsx'
import { readDraft, saveDraft } from '../conversation/drafts.ts'
import { useI18n } from '../i18n/provider.tsx'
import { ApplicationDrafts } from './ApplicationDrafts.tsx'
import { teamRequest } from '../teams-client.ts'
import css from './CreateEntry.module.css'

/** The original market entry prepares text in the personal composer. Sending it is a separate user action. */
export function McpAppDescription({
  scope,
  template = false,
}: {
  scope: string
  template?: boolean
}) {
  const { t } = useI18n(),
    key = template ? 'market-share-application' : 'market-custom-mcp'
  const [sentence, setSentence] = useState(() => readDraft(scope, key, 'resource'))
  const [prepared, setPrepared] = useState(() => !!readDraft(scope, key + '-prepared', 'resource'))
  const [busy, setBusy] = useState(false),
    [problem, setProblem] = useState('')
  const [conflict, setConflict] = useState<{ id: string; text: string }>()
  const [revision, setRevision] = useState(0)
  const [other, setOther] = useState(false)
  const otherDrafts = useBusinessRead<{ total: number }>(
    template && !other ? '/api/resource-drafts?resource=other-template' : null,
    revision,
  )
  const group = other ? 'other-template' : template ? 'application-template' : 'remote-mcp'
  const pending = useRef<AbortController>()
  useEffect(() => () => pending.current?.abort(), [])
  function change(text: string) {
    setSentence(text)
    setPrepared(false)
    setConflict(undefined)
    setProblem('')
    saveDraft(scope, key, 'resource', text)
    saveDraft(scope, key + '-prepared', 'resource', '')
  }
  function open(id: string, text: string) {
    saveDraft(scope, id, 'full', text)
    saveDraft(scope, key + '-prepared', 'resource', '1')
    setPrepared(true)
    location.hash = 'conversation=' + id
  }
  async function prepare() {
    if (!sentence.trim() || pending.current) return
    const controller = new AbortController()
    pending.current = controller
    setBusy(true)
    setProblem('')
    try {
      const { id } = await teamRequest<{ id: string }>(
        '/conversations/assistant',
        'POST',
        {},
        controller.signal,
      )
      if (controller.signal.aborted) return
      const text =
        (template
          ? t('market.apps.appPrompt')
          : t('create.sentence.prompt.entity', { entity: t('create.entity.app') })) +
        '\n' +
        t('mcp.setup.prompt') +
        '\n' +
        sentence.trim()
      const prior = readDraft(scope, id, 'full')
      if (prior && prior !== text) {
        setConflict({ id, text })
        return
      }
      open(id, text)
    } catch (e) {
      if (!controller.signal.aborted) setProblem((e as Error).message)
    } finally {
      if (!controller.signal.aborted) {
        setBusy(false)
        pending.current = undefined
      }
    }
  }
  return (
    <section className={css.entry} aria-label={t('create.entity.app')}>
      {template && (other || !!otherDrafts.data?.total) && (
        <ToolbarIconButton
          label={
            other
              ? t('market.create.current')
              : t('market.create.others', { count: otherDrafts.data?.total ?? 0 })
          }
          icon={other ? ArrowLeft : Library}
          onClick={() => setOther(!other)}
        />
      )}
      {!other && (
        <div className={css.sentenceGroup}>
          <form
            className={css.sentence}
            onSubmit={(e) => {
              e.preventDefault()
              void prepare()
            }}
          >
            <label>
              {t('create.sentence.label')}
              <textarea
                rows={5}
                aria-label={t('create.sentence.label')}
                maxLength={2000}
                value={sentence}
                disabled={busy}
                placeholder={t('create.sentence.placeholder.app')}
                onChange={(e) => change(e.target.value)}
              />
            </label>
            <button type="submit" disabled={busy || !sentence.trim()}>
              {t('create.sentence.submit')}
            </button>
          </form>
        </div>
      )}
      {conflict && (
        <div className={css.notice} role="status">
          <p>{t('companion.quick.kept')}</p>
          <button
            type="button"
            onClick={() => {
              const current = readDraft(scope, conflict.id, 'full')
              open(
                conflict.id,
                current && current !== conflict.text
                  ? current + '\n\n' + conflict.text
                  : conflict.text,
              )
            }}
          >
            {t('mcp.setup.append')}
          </button>
          <button type="button" onClick={() => setConflict(undefined)}>
            {t('market.common.cancel')}
          </button>
        </div>
      )}
      {prepared && (
        <p className={css.notice} role="status">
          {t('create.sentence.prepared')}
          <button type="button" className={css.clearDraft} onClick={() => change('')}>
            {t('recovery.discard')}
          </button>
        </p>
      )}
      {problem && (
        <p role="alert" className={css.alert}>
          {problem}
        </p>
      )}
      <ApplicationDrafts
        key={group + ':' + revision}
        group={group}
        template={template && !other}
        refresh={() => setRevision((n) => n + 1)}
      />
    </section>
  )
}
