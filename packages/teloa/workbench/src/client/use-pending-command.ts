import { useMemo, useState } from 'react'

/** Re-read the exact command when the view moves to another session or object. */
export function usePendingCommand<T extends object>(
  key: string,
  schema: { parse(value: unknown): T },
) {
  const [failure, setFailure] = useState<{ key: string; message: string }>()
  const [revision, refresh] = useState(0)
  const pending = useMemo<T | 'damaged' | null>(() => {
    try {
      const raw = sessionStorage.getItem(key)
      return raw === null ? null : schema.parse(JSON.parse(raw))
    } catch {
      return 'damaged'
    }
  }, [key, schema, revision])
  function remember(command: T | null) {
    try {
      if (command) sessionStorage.setItem(key, JSON.stringify(command))
      else sessionStorage.removeItem(key)
      refresh((value) => value + 1)
      setFailure((current) => (current?.key === key ? undefined : current))
      return true
    } catch {
      setFailure({
        key,
        message: command ? 'error.browserRecoveryWrite' : 'error.browserRecoveryClear',
      })
      return false
    }
  }
  return { pending, remember, storageError: failure?.key === key ? failure.message : '' }
}
