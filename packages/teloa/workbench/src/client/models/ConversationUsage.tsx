import { useState } from 'react'
import type { ModelAttemptView, MoneyAmount } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { ExecutionDiagnostics, modelStatusKey } from './ExecutionDiagnostics.tsx'

const purposeLabels: Record<ModelAttemptView['purpose'], string> = {
  assistant: 'workspaceModel.assistant',
  employee: 'navigation.team',
  title: 'workspaceModel.conversationTitle',
  suggestions: 'composerSuggestion.title',
  memory: 'workspaceModel.extract',
  briefing: 'workspaceModel.briefing',
}

export function ConversationUsage({
  owner,
  id,
  onSessionRefresh,
  close,
}: {
  owner: DirectoryOwner
  id: string
  onSessionRefresh: () => void
  close: () => void
}) {
  const { revision } = useWorkChanges(owner, id, onSessionRefresh, true)
  return (
    <ModelUsageDrawer
      path={'/conversations/' + id + '/model-usage'}
      revision={revision}
      close={close}
    />
  )
}

export function ModelUsage({ path, revision }: { path: string; revision: number }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {t('workspaceModel.usage')}
      </button>
      {open && <ModelUsageDrawer path={path} revision={revision} close={() => setOpen(false)} />}
    </>
  )
}

function ModelUsageDrawer({
  path,
  revision,
  close,
}: {
  path: string
  revision: number
  close: () => void
}) {
  const { t, locale, number } = useI18n(),
    [attempt, retry] = useState(0),
    [diagnosticId, setDiagnosticId] = useState<string | null>(null),
    [pages, setPages] = useState<(string | null)[]>([null])
  const result = useBusinessRead<{ attempts: ModelAttemptView[]; next: string | null }>(
    path + (pages.at(-1) ? '?before=' + pages.at(-1) : ''),
    revision + attempt,
    true,
  )
  const money = (amount: MoneyAmount | null) =>
    amount
      ? new Intl.NumberFormat(locale, {
          style: 'currency',
          currency: amount.currency,
          maximumFractionDigits: 6,
        }).format(amount.micros / 1_000_000)
      : t('workspaceModel.unknown')
  return (
    <ContextDrawer title={t('workspaceModel.usage')} close={close} padded>
      {result.data ? (
        <>
          {result.data.attempts.length === 0 && <p>{t('workspaceModel.noCalls')}</p>}
          {result.data.attempts.map((a, index, attempts) => {
            const cost = a.estimated
            return (
              <article key={a.id}>
                <h3>{t(purposeLabels[a.purpose])}</h3>
                <p>
                  {a.providerModel} · {t('workspaceModel.attempt')} {a.ordinal} ·{' '}
                  {t(modelStatusKey(a.status))} · {new Date(a.issuedAt).toLocaleString(locale)}
                </p>
                <p>
                  {t('workspaceModel.reportedModel')} ·{' '}
                  {a.actualModel ?? t('workspaceModel.unknown')}
                </p>
                {a.retryDelayMs != null && (
                  <p>
                    {t('workspaceModel.retryWait')} · {number(a.retryDelayMs)} ms
                  </p>
                )}
                <p>
                  Tokens ·{' '}
                  {a.usage ? a.usage.input + ' → ' + a.usage.output : t('workspaceModel.unknown')}
                </p>
                {a.usage?.cacheRead !== undefined && (
                  <p>
                    {t('workspaceModel.cacheRead')} · {number(a.usage.cacheRead)}
                  </p>
                )}
                {a.usage?.cacheWrite !== undefined && (
                  <p>
                    {t('workspaceModel.cacheWrite')} · {number(a.usage.cacheWrite)}
                  </p>
                )}
                <p>
                  {t('workspaceModel.cost')} · {money(a.billed)}
                  {cost && (
                    <>
                      {' '}
                      · {t('workspaceModel.estimate')} · {money(cost)}
                    </>
                  )}
                </p>
                {a.executionId &&
                  attempts.findIndex((other) => other.executionId === a.executionId) === index && (
                    <ExecutionDiagnostics
                      id={a.executionId}
                      revision={revision}
                      expanded={diagnosticId === a.executionId}
                      onToggle={() =>
                        setDiagnosticId((current) =>
                          current === a.executionId ? null : (a.executionId ?? null),
                        )
                      }
                    />
                  )}
              </article>
            )
          })}
        </>
      ) : (
        <RequestStatus error={result.error} retry={() => retry((n) => n + 1)} />
      )}
      {pages.length > 1 && (
        <button type="button" onClick={() => setPages((p) => p.slice(0, -1))}>
          {t('library.back')}
        </button>
      )}
      {result.data?.next && (
        <button type="button" onClick={() => setPages((p) => [...p, result.data!.next])}>
          {t('plan.directory.more')}
        </button>
      )}
    </ContextDrawer>
  )
}
