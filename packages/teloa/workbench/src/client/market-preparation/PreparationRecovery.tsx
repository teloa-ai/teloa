import { useEffect, useRef, useState } from 'react'
import type { TeamPreparationReceipt } from '@teloa/protocol'
import { teamApi, TeamRequestError } from '../teams-client.ts'
import { useI18n } from '../i18n/provider.tsx'
import type { PendingPreparation } from './requests.ts'
import css from '../MarketPage.module.css'

export async function findPreparation(id: string, signal?: AbortSignal) {
  try {
    return await teamApi.preparationReceipt(id, signal)
  } catch (error) {
    if (
      error instanceof TeamRequestError &&
      error.status === 404 &&
      error.message === 'preparation_request_not_found'
    )
      return null
    throw error
  }
}

export function PreparationRecovery({
  requests,
  finish,
  busy,
}: {
  requests: PendingPreparation[]
  finish: (id: string) => void
  busy: boolean
}) {
  const { t } = useI18n()
  const [checking, setChecking] = useState(''),
    [message, setMessage] = useState(''),
    [unobserved, setUnobserved] = useState('')
  const [receipt, setReceipt] = useState<TeamPreparationReceipt>()
  const active = useRef<AbortController>()
  useEffect(() => () => active.current?.abort(), [])
  async function check(request: PendingPreparation) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setChecking(request.id)
    setMessage('')
    setUnobserved('')
    try {
      const result = await findPreparation(request.id, controller.signal)
      if (controller.signal.aborted) return
      if (result) {
        setReceipt(result)
        finish(request.id)
      } else {
        setUnobserved(request.id)
        setMessage(t('market.preparation.notRecorded'))
      }
    } catch (e) {
      if (!controller.signal.aborted) setMessage((e as Error).message)
    } finally {
      active.current = undefined
      if (!controller.signal.aborted) setChecking('')
    }
  }
  if (!requests.length && !receipt) return null
  return (
    <section className={css.contextBar} aria-label={t('market.preparation.recovery')}>
      {requests.map((request) => (
        <button
          type="button"
          key={request.id}
          disabled={busy || !!checking}
          onClick={() => void check(request)}
        >
          {t('market.preparation.check')} · {request.label}
        </button>
      ))}
      {receipt && (
        <p role="status">
          {t('market.preparation.confirmed')} ·{' '}
          <a href={'#employees?' + new URLSearchParams({ team: receipt.team.id })}>
            {receipt.team.name}
          </a>{' '}
          · {receipt.version}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      {unobserved && requests.some((r) => r.id === unobserved) && (
        <button
          type="button"
          disabled={busy || !!checking}
          onClick={() => {
            finish(unobserved)
            setUnobserved('')
            setMessage('')
          }}
        >
          {t('market.preparation.dismiss')}
        </button>
      )}
    </section>
  )
}
