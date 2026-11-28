import { useRef, useState } from 'react'
import { useI18n } from '../i18n/provider.tsx'
import { useMousePress } from '../use-mouse-press.ts'
import type { PendingPublication, usePublicationRequests } from './publication-requests.ts'

export function PublicationRecovery({
  item,
  requests,
  onResolved,
  disabled = false,
}: {
  item: PendingPublication
  requests: ReturnType<typeof usePublicationRequests>
  onResolved: (copyId: string) => void
  disabled?: boolean
}) {
  const { t } = useI18n()
  const active = useRef(false)
  const checkPress = useMousePress()
  const retryPress = useMousePress()
  const [working, setWorking] = useState(false),
    [missing, setMissing] = useState(false),
    [error, setError] = useState('')
  async function handle(resubmit: boolean) {
    if (active.current || disabled || (resubmit && !missing)) return
    active.current = true
    setWorking(true)
    setError('')
    setMissing(false)
    try {
      const id = resubmit ? await requests.run(item) : await requests.check(item)
      if (id) onResolved(id)
      else setMissing(true)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      active.current = false
      setWorking(false)
    }
  }
  return (
    <>
      {error && <p role="alert">{error}</p>}
      {missing && <p role="status">{t('artifact.publication.noReceipt')}</p>}
      <button
        type="button"
        {...checkPress}
        disabled={working || disabled}
        onClick={() => void handle(false)}
      >
        {t(
          item.kind === 'publish'
            ? 'artifact.publication.recover'
            : 'artifact.directory.recoverWithdrawal',
        )}
      </button>
      {missing && (
        <button
          type="button"
          {...retryPress}
          disabled={working || disabled}
          onClick={() => void handle(true)}
        >
          {t(
            item.kind === 'publish'
              ? 'artifact.publication.sendAgain'
              : 'artifact.publication.withdrawAgain',
          )}
        </button>
      )}
    </>
  )
}
