import { useState } from 'react'
import { readDraft, saveDraft } from '../conversation/drafts.ts'
import { useI18n } from '../i18n/provider.tsx'
import { usePrepareAssistantDraft } from '../conversation/use-prepare-assistant-draft.ts'
import { useSurfacePress } from '../use-surface-press.ts'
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
  const press = useSurfacePress<HTMLFormElement>(scope + ':' + key)
  const { busy, problem, conflict, prepare, append, cancel, clearProblem } =
    usePrepareAssistantDraft(scope, () => {
      saveDraft(scope, key + '-prepared', 'resource', '1')
      setPrepared(true)
    })
  function change(text: string) {
    setSentence(text)
    setPrepared(false)
    cancel()
    clearProblem()
    saveDraft(scope, key, 'resource', text)
    saveDraft(scope, key + '-prepared', 'resource', '')
  }
  function submit() {
    if (sentence.trim()) void prepare(format(sentence.trim()))
  }
  return (
    <>
      <div className={css.sentenceGroup}>
        <form
          className={css.sentence}
          {...press.surface}
          onSubmit={(e) => {
            e.preventDefault()
            submit()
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
          <button
            type="submit"
            disabled={busy || !sentence.trim()}
            onPointerDown={(event) => press.begin(event, submit)}
          >
            {t('create.sentence.submit')}
          </button>
        </form>
      </div>
      {conflict && (
        <div className={css.notice} role="status">
          <p>{t('companion.quick.kept')}</p>
          <button type="button" onClick={append}>
            {t('mcp.setup.append')}
          </button>
          <button type="button" onClick={cancel}>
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
