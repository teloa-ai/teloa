import { useState } from 'react'
import {
  employeeGrantProposalInput,
  employeeGrantProposalReceipt,
  employeeGrantProposalStatus,
  readEmployeeGrantProposal,
  type EmployeeGrantProposalReceipt,
  type VisibleMessage,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { usePendingCommand } from '../use-pending-command.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { teamRequest } from '../teams-client.ts'
import { ConversationObjectCard } from './ConversationObjectCard.tsx'

export function EmployeeGrantProposal(props: {
  conversation: string
  message: VisibleMessage
  session: string
  writable: boolean
}) {
  const proposal =
    props.message.role === 'assistant' && readEmployeeGrantProposal(props.message.body)
  return proposal ? <GrantReview {...props} target={proposal.employee} /> : null
}

function GrantReview({
  conversation,
  message,
  session,
  target,
  writable,
}: {
  conversation: string
  message: VisibleMessage
  session: string
  target: string
  writable: boolean
}) {
  const { t } = useI18n()
  const [open, show] = useState(false),
    [revision, retry] = useState(0)
  const [saved, setSaved] = useState<EmployeeGrantProposalReceipt>()
  const [missing, setMissing] = useState(false)
  const [invalid, setInvalid] = useState(false)
  const path = '/conversations/' + conversation + '/messages/' + message.id + '/tool-grants'
  const result = useBusinessRead(open ? path : null, revision, true, employeeGrantProposalStatus)
  const write = useWorkbenchWrite(session, 'dialogue-tool-grants')
  const same = (value: { conversationId: string; messageId: string }) =>
    value.conversationId === conversation && value.messageId === message.id
  const current = result.data?.state === 'confirmed' ? result.data.receipt : result.data?.review
  const matching = current && same(current) ? current : undefined
  const known = saved ?? (result.data?.state === 'confirmed' ? matching : undefined)
  const review = known ?? matching
  const { pending, remember, storageError } = usePendingCommand(
    ['teloa:pending-dialogue-tool-grants', session, conversation, message.id].join(':'),
    employeeGrantProposalInput,
  )
  const title = t('roleGrant.dialogue.title')
  async function confirm(check: boolean) {
    if (
      write.busy ||
      pending === 'damaged' ||
      (check && !pending) ||
      (!check && (!writable || !matching || known))
    )
      return
    const command = pending ?? { requestId: crypto.randomUUID(), proof: matching!.proof }
    if (!pending && !remember(command)) return
    setInvalid(false)
    const result = await write.withRequest(
      path,
      { command, check },
      async () => {
        if (check) {
          const status = employeeGrantProposalStatus.parse(await teamRequest(path))
          if (status.state === 'review' && same(status.review)) return null
          if (status.state === 'confirmed') return status.receipt
          throw Error(t('knowledgeReceipt.invalid'))
        }
        return employeeGrantProposalReceipt.parse(await teamRequest(path, 'POST', command))
      },
      command.requestId,
    )
    if (result === null) {
      setMissing(true)
      retry((n) => n + 1)
    } else if (
      result &&
      same(result) &&
      result.proof === command.proof &&
      result.requestId === command.requestId
    ) {
      if (remember(null)) setSaved(result)
    } else if (result) {
      setInvalid(true)
      retry((n) => n + 1)
    }
  }
  return (
    <>
      <ConversationObjectCard
        id={message.id + ':tool-grants'}
        label={title + ' · ' + target}
        title={title}
        subtitle={review?.employee ?? target}
        state={known ? t('status.completed') : ''}
        open={() => show(true)}
      />
      {open && (
        <ContextDrawer title={title} close={() => show(false)} canClose={!write.busy} padded>
          {review ? (
            <>
              <p>
                {review.team} · {review.employee}
              </p>
              <ul>
                {review.changes.map((entry, index) => (
                  <li key={index}>
                    {t(
                      entry.action === 'grant'
                        ? 'roleGrant.dialogue.grant'
                        : 'roleGrant.dialogue.revoke',
                    )}{' '}
                    {entry.application} · {entry.tool} · {entry.account}
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <RequestStatus
              error={result.error ?? (current ? t('knowledgeReceipt.invalid') : undefined)}
              retry={() => retry((n) => n + 1)}
            />
          )}
          {pending === 'damaged' ? (
            <button type="button" onClick={() => remember(null)}>
              {t('recovery.discard')}
            </button>
          ) : pending ? (
            <>
              <button type="button" disabled={write.busy} onClick={() => void confirm(true)}>
                {t('collaboration.action.recover')}
              </button>
              {writable &&
                !known &&
                missing &&
                (pending.proof === matching?.proof ? (
                  <button type="button" disabled={write.busy} onClick={() => void confirm(false)}>
                    {t('place.retryChange')}
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={write.busy}
                    onClick={() => {
                      if (remember(null)) {
                        setMissing(false)
                        write.clearError()
                      }
                    }}
                  >
                    {t('task.detail.reviewCurrent')}
                  </button>
                ))}
            </>
          ) : matching && !known && writable ? (
            <button type="button" disabled={write.busy} onClick={() => void confirm(false)}>
              {t('roleGrant.dialogue.confirm')}
            </button>
          ) : null}
          {known && <p role="status">{t('status.completed')}</p>}
          {invalid && <p role="alert">{t('knowledgeReceipt.invalid')}</p>}
          {write.error && <p role="alert">{write.error}</p>}
          {storageError && <p role="alert">{t(storageError)}</p>}
        </ContextDrawer>
      )}
    </>
  )
}
