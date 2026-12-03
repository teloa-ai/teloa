import { useEffect, useRef, useState } from 'react'
import type { DeploymentSession } from '@teloa/protocol'
import { authenticate, signOut } from './session-client.ts'
import { openDialog } from './dialog-focus.ts'
import { useDialogDismiss } from './use-dialog-dismiss.ts'
import { guestCopy } from './guest-copy.ts'
import { resolveProductLocale } from './i18n/locale.ts'
import base from './conversation/directory/dialog-base.module.css'
import actions from './conversation/directory/ConversationActions.module.css'
import css from './AccountDialog.module.css'

interface Props {
  state: DeploymentSession
  onClose: () => void
  onChange: (state: DeploymentSession) => void
  language: string
}

export function AccountDialog({ state, onClose, onChange, language }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [password, setPassword] = useState('')
  const [proof, setProof] = useState('')
  const [error, setError] = useState('')
  const [working, setWorking] = useState(false)
  const copy = guestCopy(resolveProductLocale(language))
  const setup = state.status === 'setup-required'
  useEffect(() => openDialog(dialog.current), [])
  const dismiss = useDialogDismiss(onClose, !working)
  async function submit(event: React.FormEvent) {
    event.preventDefault()
    if (working) return
    setWorking(true)
    setError('')
    try {
      if (state.status === 'signed-in') {
        await signOut()
        onChange({ status: 'signed-out' })
      } else onChange(await authenticate(password, setup ? proof : undefined))
      onClose()
    } catch {
      setError(copy.form.error)
    } finally {
      setWorking(false)
    }
  }
  const title = state.status === 'signed-in' ? copy.account : setup ? copy.form.setup : copy.login
  return (
    <dialog
      ref={dialog}
      aria-labelledby="account-title"
      className={`${base.dialog} ${actions.dialog} ${css.account}`}
      {...dismiss}
    >
      <form onSubmit={submit} className={actions.content} aria-busy={working}>
        <header className={actions.header}>
          <h2 id="account-title">{title}</h2>
        </header>
        {setup && (
          <>
            <label className={actions.field}>
              {copy.form.code}
              <input
                required
                value={proof}
                autoComplete="off"
                onChange={(e) => setProof(e.currentTarget.value)}
              />
            </label>
            <details className={css.setupHelp}>
              <summary>{copy.form.help}</summary>
              <p>{copy.form.instructions}</p>
              <dl>
                <dt>pnpm</dt>
                <dd>
                  <code>pnpm community:setup-code</code>
                </dd>
                <dt>Docker Compose</dt>
                <dd>
                  <code>
                    docker compose -f deploy/community/compose.yaml exec -T platform node
                    lib/server.js setup-code
                  </code>
                </dd>
              </dl>
              <p>{copy.form.custom}</p>
            </details>
          </>
        )}
        {state.status !== 'signed-in' && (
          <label className={actions.field}>
            {copy.form.password}
            <input
              required
              type="password"
              autoComplete={setup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
            />
          </label>
        )}
        {error && (
          <p role="alert" className={css.error}>
            {error}
          </p>
        )}
        <footer className={actions.footer}>
          <button data-teloa-action="secondary" type="button" disabled={working} onClick={onClose}>
            {copy.form.cancel}
          </button>
          <button type="submit" data-teloa-action="primary" disabled={working}>
            {state.status === 'signed-in' ? copy.form.logout : title}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
