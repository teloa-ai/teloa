import { useEffect, useRef, useState } from 'react'
import type { DeploymentSession } from '@teloa/protocol'
import { authenticate, signOut } from './session-client.ts'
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
  const zh = language.startsWith('zh'),
    setup = state.status === 'setup-required'
  useEffect(() => {
    const el = dialog.current!
    el.showModal()
    return () => el.close()
  }, [])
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
      setError(zh ? '请核对输入并重试。' : 'Check your details and try again.')
    } finally {
      setWorking(false)
    }
  }
  const title =
    state.status === 'signed-in'
      ? zh
        ? '账号'
        : 'Account'
      : setup
        ? zh
          ? '设置登录密码'
          : 'Set a password'
        : zh
          ? '登录'
          : 'Sign in'
  return (
    <dialog ref={dialog} aria-labelledby="account-title" className={css.dialog} onCancel={onClose}>
      <form onSubmit={submit}>
        <h2 id="account-title">{title}</h2>
        {setup && (
          <>
            <label>
              {zh ? '部署初始化码' : 'Deployment setup code'}
              <input
                required
                value={proof}
                autoComplete="off"
                onChange={(e) => setProof(e.currentTarget.value)}
              />
            </label>
            <details className={css.setupHelp}>
              <summary>{zh ? '如何获取初始化码' : 'How to get the setup code'}</summary>
              <p>
                {zh
                  ? '在部署机器的 Teloa 目录中，按启动方式运行对应的命令。'
                  : 'In the Teloa directory on the deployment machine, use the command for your installation.'}
              </p>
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
              <p>
                {zh
                  ? '如果自定义了状态目录或 Compose 项目名，请使用启动时的同一设置。'
                  : 'If you chose a state directory or Compose project name at startup, use the same setting here.'}
              </p>
            </details>
          </>
        )}
        {state.status !== 'signed-in' && (
          <label>
            {zh ? '密码' : 'Password'}
            <input
              required
              type="password"
              autoComplete={setup ? 'new-password' : 'current-password'}
              value={password}
              onChange={(e) => setPassword(e.currentTarget.value)}
            />
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="button" onClick={onClose}>
            {zh ? '取消' : 'Cancel'}
          </button>
          <button type="submit" disabled={working}>
            {state.status === 'signed-in' ? (zh ? '退出登录' : 'Sign out') : title}
          </button>
        </footer>
      </form>
    </dialog>
  )
}
