import { useState } from 'react'
import {
  canonicalJson,
  employeeForwardInput,
  employeeForwardReceipt,
  employeeForwardStatus,
  type EmployeeForwardInput,
  type EmployeeForwardReceipt,
  type ProjectMember,
  type VisibleMessage,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { contentDigest } from '../content-digest.ts'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'

type Part = Omit<EmployeeForwardInput['parts'][number], 'digest'>
const defaultPart = (message: VisibleMessage): Part => ({
  messageId: message.id,
  start: 0,
  end: message.body.length,
  files: [],
})

export function EmployeeForward({
  conversation,
  anchor,
  messages,
  people,
  session,
  close,
}: {
  conversation: string
  anchor: VisibleMessage
  messages: VisibleMessage[]
  people: ProjectMember[] | undefined
  session: string
  close: () => void
}) {
  const { t } = useI18n()
  const [recipient, pick] = useState('')
  const [parts, choose] = useState<Part[]>(() => [defaultPart(anchor)])
  const [saved, setSaved] = useState<EmployeeForwardReceipt>()
  const [canRetry, showRetry] = useState(false)
  const [error, setError] = useState('')
  const draft = usePendingCommand(
    ['teloa:pending-employee-forward', session, conversation, anchor.id].join(':'),
    employeeForwardInput,
  )
  const peopleRead = useBusinessRead<{ employees: ProjectMember[] }>(
    people ? null : '/api/projects/participants',
  )
  const candidates = (people ?? peopleRead.data?.employees ?? []).filter(
    (employee) => employee.canReceiveWork,
  )
  const path = '/conversations/' + conversation + '/employee-forwards'
  const write = useWorkbenchWrite(session, 'employee-forward')
  const pending = draft.pending === 'damaged' ? null : draft.pending
  const person = candidates.find((employee) => employee.id === (pending?.employeeId ?? recipient))
  const current = new Map(messages.map((message) => [message.id, message]))
  const displayed = pending?.parts ?? parts
  const options = messages.filter(
    (message, index) =>
      (index >= messages.length - 30 || displayed.some((part) => part.messageId === message.id)) &&
      (message.body.trim() || message.attachments?.length),
  )
  const missingSource = displayed.some((part) => !current.has(part.messageId))

  function update(id: string, edit: (part: Part) => Part) {
    choose((items) => items.map((item) => (item.messageId === id ? edit(item) : item)))
  }

  async function confirm(check: boolean) {
    if (
      write.busy ||
      draft.pending === 'damaged' ||
      (check && !pending) ||
      (!pending && (!person || missingSource))
    )
      return
    const input = employeeForwardInput.safeParse(
      pending ?? {
        requestId: crypto.randomUUID(),
        teamId: person?.teamId,
        employeeId: person?.id,
        parts: parts.map((part) => ({
          ...part,
          digest: contentDigest(new TextEncoder().encode(current.get(part.messageId)?.body ?? '')),
        })),
      },
    )
    if (!input.success) {
      setError(t('error.invalidInput'))
      return
    }
    const command = input.data
    if (!pending && !draft.remember(command)) return
    showRetry(false)
    setError('')
    const proof = contentDigest(new TextEncoder().encode(canonicalJson([conversation, command])))
    const result = await write.withRequest(
      path,
      { proof, check },
      async () => {
        if (!check) return employeeForwardReceipt.parse(await teamRequest(path, 'POST', command))
        try {
          const result = employeeForwardStatus.parse(
            await teamRequest(path + '/' + command.requestId),
          )
          if (result.state === 'accepted') return result.receipt
          if (result.proof === proof && result.requestId === command.requestId) return null
        } catch (error) {
          if (
            error instanceof TeamRequestError &&
            error.status === 404 &&
            error.message === 'employee_forward_not_found'
          )
            return null
          throw error
        }
        throw Error(t('knowledgeReceipt.invalid'))
      },
      command.requestId,
    )
    if (result === null) showRetry(true)
    else if (result) {
      if (
        result.sourceConversationId !== conversation ||
        result.conversationId === conversation ||
        result.requestId !== command.requestId ||
        result.proof !== proof ||
        result.employeeId !== command.employeeId ||
        result.teamId !== command.teamId
      )
        setError(t('knowledgeReceipt.invalid'))
      else if (draft.remember(null)) setSaved(result)
    }
  }

  return (
    <ContextDrawer title={t('employeeForward.open')} close={close} canClose={!write.busy} padded>
      {saved ? (
        <p role="status">
          <a href={'#conversation=' + saved.conversationId + '&message=' + saved.inputMessageId}>
            {t('employeeForward.receipt')}
          </a>
        </p>
      ) : draft.pending === 'damaged' ? (
        <button type="button" onClick={() => draft.remember(null)}>
          {t('recovery.discard')}
        </button>
      ) : (
        <>
          <label>
            {t('employeeForward.recipient')}
            <select
              disabled={!!pending || write.busy}
              value={pending?.employeeId ?? recipient}
              onChange={(e) => pick(e.target.value)}
            >
              <option value="">{t('employeeForward.recipient')}</option>
              {candidates.map((employee) => (
                <option value={employee.id} key={employee.id}>
                  {employee.name} · {employee.teamName}
                </option>
              ))}
            </select>
          </label>
          {peopleRead.error && <RequestStatus error={peopleRead.error} />}
          <fieldset disabled={write.busy || !!pending}>
            <legend>{t('employeeForward.contents')}</legend>
            {options.map((message) => {
              const part = displayed.find((item) => item.messageId === message.id)
              const includeText = part && part.end > part.start
              const label = message.body.trim().slice(0, 70) || message.attachments?.[0]?.name
              return (
                <section key={message.id}>
                  <label>
                    <input
                      type="checkbox"
                      checked={!!part}
                      onChange={(event) => {
                        const checked = event.target.checked
                        choose((items) =>
                          checked
                            ? [...items, defaultPart(message)]
                            : items.filter((item) => item.messageId !== message.id),
                        )
                      }}
                    />
                    {label}
                  </label>
                  {part && (
                    <>
                      {!!message.body.trim() && !!message.attachments?.length && (
                        <label>
                          <input
                            type="checkbox"
                            checked={!!includeText}
                            onChange={(event) => {
                              const end = event.target.checked ? message.body.length : 0
                              update(message.id, (item) => ({ ...item, start: 0, end }))
                            }}
                          />
                          {t('employeeForward.includeText')}
                        </label>
                      )}
                      {includeText && (
                        <>
                          <textarea
                            aria-label={t('material.message.passage')}
                            readOnly
                            value={
                              pending ? message.body.slice(part.start, part.end) : message.body
                            }
                            onSelect={(event) => {
                              const { selectionStart: start, selectionEnd: end } =
                                event.currentTarget
                              if (start < end)
                                update(message.id, (item) => ({ ...item, start, end }))
                            }}
                          />
                          {part.start !== 0 || part.end !== message.body.length ? (
                            <>
                              <pre>{message.body.slice(part.start, part.end)}</pre>
                              <button
                                type="button"
                                onClick={() =>
                                  update(message.id, (item) => ({
                                    ...item,
                                    start: 0,
                                    end: message.body.length,
                                  }))
                                }
                              >
                                {t('material.message.whole')}
                              </button>
                            </>
                          ) : null}
                        </>
                      )}
                      {message.attachments?.map((attachment) => (
                        <label key={attachment.id}>
                          <input
                            type="checkbox"
                            checked={part.files.includes(attachment.id)}
                            onChange={(event) => {
                              const checked = event.target.checked
                              update(message.id, (item) => ({
                                ...item,
                                files: checked
                                  ? [...item.files, attachment.id]
                                  : item.files.filter((id) => id !== attachment.id),
                              }))
                            }}
                          />
                          {attachment.name}
                        </label>
                      ))}
                    </>
                  )}
                </section>
              )
            })}
          </fieldset>
          {pending ? (
            <>
              <button type="button" disabled={write.busy} onClick={() => void confirm(true)}>
                {t('collaboration.action.recover')}
              </button>
              {canRetry && (
                <>
                  <button type="button" disabled={write.busy} onClick={() => void confirm(false)}>
                    {t('place.retryChange')}
                  </button>
                  <button
                    type="button"
                    disabled={write.busy}
                    onClick={() => {
                      if (draft.remember(null)) {
                        pick(pending.employeeId)
                        choose(pending.parts)
                        showRetry(false)
                        write.clearError()
                      }
                    }}
                  >
                    {t('task.detail.reviewCurrent')}
                  </button>
                </>
              )}
            </>
          ) : (
            <button
              type="button"
              disabled={!person || !parts.length || missingSource || write.busy}
              onClick={() => void confirm(false)}
            >
              {t('employeeForward.send')}
            </button>
          )}
          {(error || write.error) && <p role="alert">{error || write.error}</p>}
          {draft.storageError && <p role="alert">{t(draft.storageError)}</p>}
        </>
      )}
    </ContextDrawer>
  )
}
