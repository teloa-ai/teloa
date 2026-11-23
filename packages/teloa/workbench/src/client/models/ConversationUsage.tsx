import { useState } from 'react'
import type { ModelAttemptView, MoneyAmount } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'

export function ConversationUsage({
  owner,
  id,
  onSessionRefresh,
}: {
  owner: DirectoryOwner
  id: string
  onSessionRefresh: () => void
}) {
  const { t, locale } = useI18n(),
    [open, setOpen] = useState(false),
    [pages, setPages] = useState<(string | null)[]>([null])
  const { revision } = useWorkChanges(owner, id, onSessionRefresh, true)
  const result = useBusinessRead<{ attempts: ModelAttemptView[]; next: string | null }>(
    open
      ? '/conversations/' + id + '/model-usage' + (pages.at(-1) ? '?before=' + pages.at(-1) : '')
      : null,
    revision,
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
    <>
      <button
        type="button"
        onClick={() => {
          setPages([null])
          setOpen(true)
        }}
      >
        {t('workspaceModel.usage')}
      </button>
      {open && (
        <ContextDrawer title={t('workspaceModel.usage')} close={() => setOpen(false)} padded>
          {result.data ? (
            <>
              {result.data.attempts.length === 0 && <p>{t('workspaceModel.noCalls')}</p>}
              {result.data.attempts.map((a) => {
                const cost = a.estimated
                return (
                  <article key={a.id}>
                    <h3>
                      {t(
                        a.purpose === 'title'
                          ? 'workspaceModel.conversationTitle'
                          : a.purpose === 'suggestions'
                            ? 'composerSuggestion.title'
                            : a.purpose === 'memory'
                              ? 'workspaceModel.extract'
                              : 'workspaceModel.briefing',
                      )}
                    </h3>
                    <p>
                      {a.actualModel ?? a.providerModel} · {t('workspaceModel.attempt')} {a.ordinal}{' '}
                      · {new Date(a.issuedAt).toLocaleString(locale)}
                    </p>
                    <p>
                      Tokens ·{' '}
                      {a.usage
                        ? a.usage.input + ' → ' + a.usage.output
                        : t('workspaceModel.unknown')}
                    </p>
                    <p>
                      {t('workspaceModel.cost')} · {money(a.billed)}
                      {cost && (
                        <>
                          {' '}
                          · {t('workspaceModel.estimate')} · {money(cost)}
                        </>
                      )}
                    </p>
                  </article>
                )
              })}
              {pages.length > 1 && (
                <button onClick={() => setPages((p) => p.slice(0, -1))}>{t('library.back')}</button>
              )}
              {result.data.next && (
                <button onClick={() => setPages((p) => [...p, result.data!.next])}>
                  {t('plan.directory.more')}
                </button>
              )}
            </>
          ) : (
            <RequestStatus error={result.error} />
          )}
        </ContextDrawer>
      )}
    </>
  )
}
