import { createRoot } from 'react-dom/client'
import { createPortal } from 'react-dom'
import { mountGuestWorkbench } from './client/guest.tsx'
import { readSession } from './client/session-client.ts'
import { endWorkbenchSession } from './client/feeds/shared-events.ts'
import { forgetGroupFileDrafts } from './client/groups/files/state.ts'
import { forgetDrafts } from './client/conversation/drafts.ts'
import { forgetPreferenceJournal } from './client/memory/preference-storage.ts'
import { AccountDialog } from './client/AccountDialog.tsx'
import type { DeploymentSession } from '@teloa/protocol'

const language = navigator.language || 'en'
document.documentElement.lang = language
const workbench = document.getElementById('workbench')!
const accountRoot = createRoot(document.getElementById('account')!)
let current: DeploymentSession | undefined
let sessionRead = 0
function update(state: DeploymentSession) {
  sessionRead++
  const changed =
    current?.status === 'signed-in' &&
    (state.status !== 'signed-in' || state.sessionId !== current.sessionId)
  if (changed && current?.status === 'signed-in') {
    endWorkbenchSession(current)
    const draftScope = current.sessionId + ':' + current.workspace.id
    forgetDrafts(draftScope)
    forgetGroupFileDrafts(draftScope)
    forgetPreferenceJournal(draftScope)
    const prefix = 'teloa:pending:' + current.sessionId + ':' + current.workspace.id + ':'
    try {
      for (const key of Object.keys(sessionStorage)) {
        const command = key.startsWith('teloa:pending-') && key.split(':')[2] === current.sessionId
        if (key.startsWith(prefix) || command) sessionStorage.removeItem(key)
      }
    } catch {
      /* Storage is optional. */
    }
  }
  current = state
  shell.update({
    account: state.status === 'signed-in' ? { displayName: null, principal: state } : null,
    ...(changed ? { prompt: '' } : {}),
  })
}
function refreshSession(endedSessionId?: string) {
  if (current?.status === 'signed-in' && current.sessionId === endedSessionId)
    update({ status: 'signed-out' })
  const read = ++sessionRead
  void readSession()
    .then((state) => {
      if (sessionRead === read) update(state)
    })
    .catch(() => {
      if (read === sessionRead && current === undefined) shell.update({ account: null })
    })
}
async function openAccount() {
  const state = await readSession()
  return new Promise<void>((resolve) => {
    accountRoot.render(
      createPortal(
        <AccountDialog
          language={document.documentElement.lang || language}
          state={state}
          onChange={update}
          onClose={() => {
            accountRoot.render(null)
            resolve()
          }}
        />,
        workbench.querySelector('[data-guest-workbench]') ?? workbench,
      ),
    )
  })
}
const shell = mountGuestWorkbench(workbench, {
  product: 'Free',
  sessionPending: true,
  onLocaleChange: (locale) => {
    document.documentElement.lang = locale
  },
  onPromptChange: () => {},
  onStart: openAccount,
  onAccount: openAccount,
  onSessionRefresh: refreshSession,
})
refreshSession()
