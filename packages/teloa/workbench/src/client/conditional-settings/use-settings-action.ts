import { useRef, useState } from 'react'

/** React may deliver a second activation before it renders the disabled button. */
export function useSettingsAction() {
  const pending = useRef(false)
  const [state, setState] = useState<'ready' | 'busy' | 'failed'>('ready')
  async function run(action: () => Promise<void>) {
    if (pending.current) return
    pending.current = true
    setState('busy')
    try {
      await action()
      setState('ready')
    } catch {
      setState('failed')
    } finally {
      pending.current = false
    }
  }
  return { state, run }
}
