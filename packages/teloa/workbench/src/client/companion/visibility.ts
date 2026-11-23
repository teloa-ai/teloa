import { useEffect, useState } from 'react'

export function useCompanionVisibility(workspace?: string) {
  const key = workspace ? 'teloa:companion-visible:' + workspace : null
  const read = () => {
    try {
      return key !== null && localStorage.getItem(key) === 'true'
    } catch {
      return false
    }
  }
  const [current, setCurrent] = useState({ key, value: read() })
  useEffect(() => {
    const sync = () => setCurrent({ key, value: read() })
    const storage = (event: StorageEvent) => {
      if (event.key === key || event.key === null) sync()
    }
    sync()
    window.addEventListener('storage', storage)
    return () => window.removeEventListener('storage', storage)
  }, [key])
  return [
    current.key === key && current.value,
    (value: boolean) => {
      if (!key) return
      try {
        localStorage.setItem(key, String(value))
      } catch {
        /* Keep this tab's preference. */
      }
      setCurrent({ key, value })
    },
  ] as const
}
