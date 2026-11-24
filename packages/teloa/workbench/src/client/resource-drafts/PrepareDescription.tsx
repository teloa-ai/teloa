import { useEffect, useRef, useState } from 'react'
import { readDraft, saveDraft } from '../conversation/drafts.ts'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import css from '../applications/CreateEntry.module.css'

/** Preserve the original create entry: the user reviews the description in their personal composer before sending it. */
export function PrepareDescription({
  scope,
  storageKey: key,
  placeholder,
  format,
}: {
  scope: string
  storageKey: string
  placeholder: string
  format: (sentence: string) => string
}) {
  const { t } = useI18n()
  const [sentence, setSentence] = useState(() => readDraft(scope, key, 'resource'))
  const [prepared, setPrepared] = useState(() => !!readDraft(scope, key + '-prepared', 'resource'))
  const [busy, setBusy] = useState(false),
    [problem, setProblem] = useState('')
  const [conflict, setConflict] = useState<{ id: string; text: string }>()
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
      const text = format(sentence.trim())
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
    <>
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
              placeholder={placeholder}
              onChange={(e) => change(e.target.value)}
            />
          </label>
          <button type="submit" disabled={busy || !sentence.trim()}>
            {t('create.sentence.submit')}
          </button>
        </form>
      </div>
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
    </>
  )
}
