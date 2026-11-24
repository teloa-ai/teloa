import { useState } from 'react'

/** The owning view is keyed by session and object. Store the exact command before dispatch. */
export function usePendingCommand<T extends object>(
  key: string,
  schema: { parse(value: unknown): T },
) {
  const [storageError, setStorageError] = useState('')
  const [pending, setPending] = useState<T | 'damaged' | null>(() => {
    try {
      const raw = sessionStorage.getItem(key)
      return raw === null ? null : schema.parse(JSON.parse(raw))
    } catch {
      return 'damaged'
    }
  })
  function remember(command: T | null) {
    try {
      if (command) sessionStorage.setItem(key, JSON.stringify(command))
      else sessionStorage.removeItem(key)
      setPending(command)
      setStorageError('')
      return true
    } catch {
      setStorageError(command ? 'error.browserRecoveryWrite' : 'error.browserRecoveryClear')
      return false
    }
  }
  return { pending, remember, storageError }
}
