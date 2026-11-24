import { useEffect, useMemo, useState } from 'react'
import type { ResourceDraft, ResourceDraftAnswer, ResourceDraftReceipt } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead } from '../business/read.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { definitionExcerpts } from './excerpt.ts'
import css from './BusinessBuilderPanel.module.css'
import fields from './BusinessSetupManualEditor.module.css'

type Question = {
  id: string
  revision: number
  instruction: string
  state: string
  requestId: string
}
export function AssistantPanel({
  scope,
  draft,
  dirty,
  changed,
}: {
  scope: string
  draft: ResourceDraft
  dirty: boolean
  changed: () => void
}) {
  const { t } = useI18n(),
    write = useWorkbenchWrite(scope + draft.id, 'resource-draft')
  const [instruction, setInstruction] = useState(''),
    [systems, setSystems] = useState(''),
    [question, choose] = useState<string>(),
    [selectedExcerpt, selectExcerpt] = useState<{ id: string; start: number }>(),
    [before, page] = useState<string>(),
    [tick, refresh] = useState(0)
  const root = '/api/resource-drafts/' + draft.id
  const firstTeam = draft.origin === 'home' && !draft.targetTeamId
  const brief =
    firstTeam && systems.trim()
      ? [instruction.trim(), t('firstWork.systems'), systems.trim()].join('\n\n')
      : instruction.trim()
  const questions = useBusinessRead<{ items: Question[]; next: string | null }>(
    root + '/questions' + (before ? '?before=' + before : ''),
    tick + draft.revision,
    true,
  )
  const current = question ?? questions.data?.items[0]?.id
  const answer = useBusinessRead<ResourceDraftAnswer>(
    current ? root + '/questions/' + current : null,
    tick,
    true,
  )
  const state = answer.data?.state,
    waiting = state !== undefined && ['queued', 'running', 'accepted'].includes(state)
  useEffect(() => {
    if (!waiting) return
    const timer = window.setInterval(() => refresh((n) => n + 1), 750)
    return () => clearInterval(timer)
  }, [waiting])
  const excerpts = useMemo(() => definitionExcerpts(answer.data?.body ?? ''), [answer.data?.body])
  const excerpt =
    excerpts.find((f) => selectedExcerpt?.id === current && f.start === selectedExcerpt?.start) ??
    excerpts[0]
  async function ask(retry?: ResourceDraftAnswer) {
    const result = await write.send<ResourceDraftAnswer>(
      root + '/questions',
      {
        expectedRevision: retry?.revision ?? draft.revision,
        instruction: retry?.instruction ?? brief,
      },
      'POST',
      retry?.requestId,
    )
    refresh((n) => n + 1)
    if (result) {
      page(undefined)
      choose(result.id)
      if (!retry) {
        setInstruction('')
        setSystems('')
      }
    }
  }
  async function use() {
    if (!answer.data || !excerpt) return
    const { start, end, digest } = excerpt
    const result = await write.send<ResourceDraftReceipt>(
      root,
      {
        title: draft.title,
        expectedRevision: draft.revision,
        source: { kind: 'draft-answer', questionId: answer.data.id, start, end, digest },
      },
      'PUT',
    )
    if (result) changed()
  }
  return (
    <section className={css.panel} aria-label={t('resourceDraft.ask')}>
      <h3>{t('resourceDraft.ask')}</h3>
      {draft.status === 'draft' && (
        <form
          className={fields.editor}
          onSubmit={(e) => {
            e.preventDefault()
            void ask()
          }}
        >
          <label>
            {t('resourceDraft.instructions')}
            <textarea
              value={instruction}
              maxLength={16000}
              onChange={(e) => setInstruction(e.target.value)}
            />
          </label>
          {firstTeam && (
            <label>
              {t('firstWork.systems')}
              <textarea
                value={systems}
                maxLength={16000}
                onChange={(e) => setSystems(e.target.value)}
              />
            </label>
          )}
          {brief.length > 16000 && <p role="alert">{t('firstWork.briefLimit')}</p>}
          <button
            type="submit"
            disabled={dirty || write.busy || !instruction.trim() || brief.length > 16000}
          >
            {t('resourceDraft.ask')}
          </button>
        </form>
      )}
      {!!questions.data?.items.length && (
        <label>
          {t('resourceDraft.answer')}{' '}
          <select value={current ?? ''} onChange={(e) => choose(e.target.value)}>
            {questions.data.items.map((q) => (
              <option key={q.id} value={q.id}>
                {q.instruction.slice(0, 100)} · v{q.revision}
              </option>
            ))}
          </select>
        </label>
      )}
      {questions.data?.next && (
        <button
          type="button"
          onClick={() => {
            choose(undefined)
            page(questions.data?.next ?? undefined)
          }}
        >
          {t('resourceDraft.next')}
        </button>
      )}
      {before && (
        <button
          type="button"
          onClick={() => {
            choose(undefined)
            page(undefined)
          }}
        >
          {t('resourceDraft.latest')}
        </button>
      )}
      {answer.data && (
        <div>
          {answer.data.body ? (
            <>
              <details>
                <summary>{t('resourceDraft.answer')}</summary>
                <pre>{answer.data.body}</pre>
              </details>
              {excerpts.length > 1 && current && (
                <label>
                  {t('resourceDraft.properties')}
                  <select
                    value={excerpt?.start}
                    onChange={(e) => selectExcerpt({ id: current, start: Number(e.target.value) })}
                  >
                    {excerpts.map((f) => (
                      <option key={f.start} value={f.start}>
                        {f.title}
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {draft.status === 'draft' && excerpt && answer.data.revision === draft.revision && (
                <button type="button" disabled={dirty || write.busy} onClick={() => void use()}>
                  {t('resourceDraft.use')}
                </button>
              )}
            </>
          ) : (
            <>
              <p role="status">{waiting ? t('business.builder.creating') : answer.data.state}</p>
              {state === 'not-started' &&
                draft.status === 'draft' &&
                answer.data.revision === draft.revision && (
                  <button
                    type="button"
                    disabled={dirty || write.busy}
                    onClick={() => void ask(answer.data)}
                  >
                    {t('common.retry')}
                  </button>
                )}
            </>
          )}
        </div>
      )}
      {(write.error || answer.error || questions.error) && (
        <p role="alert">{write.error || answer.error || questions.error}</p>
      )}
    </section>
  )
}
