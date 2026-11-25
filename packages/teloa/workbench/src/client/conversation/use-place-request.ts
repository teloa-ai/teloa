import { useRef, useState } from 'react'
import {
  canonicalJson,
  changeConversationPlace,
  type ChangeConversationPlace,
  type ConversationPlaceReceipt,
} from '@teloa/protocol'
import { placeRecoveryChanged, placeRecoveryKey } from './place-recovery.ts'
import { contentDigest } from '../content-digest.ts'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'

type Change = ChangeConversationPlace['change']
type Attempt = { key: string; missing?: boolean; damaged?: boolean; error?: string }

export function usePlaceRequest(
  session: string,
  conversation: string | undefined,
  begin: (id: string) => () => void,
) {
  const key = placeRecoveryKey(session, conversation ?? '')
  const {
    pending,
    remember: persist,
    storageError,
  } = usePendingCommand(key, changeConversationPlace)
  const [attempt, setAttempt] = useState<Attempt>()
  const running = useRef(new Set<string>())
  const status = attempt?.key === key ? attempt : undefined
  const path = '/conversations/' + conversation + '/context'

  function remember(input: ChangeConversationPlace | null) {
    if (!persist(input)) return false
    window.dispatchEvent(new CustomEvent(placeRecoveryChanged, { detail: key }))
    return true
  }

  function result(fields: Omit<Attempt, 'key'>) {
    setAttempt((current) => (current?.key === key ? { key, ...fields } : current))
  }

  async function apply(input: ChangeConversationPlace, first: boolean) {
    if (!conversation || running.current.has(key) || (first && !remember(input))) return false
    running.current.add(key)
    const finish = begin(conversation)
    setAttempt({ key })
    try {
      await teamRequest(path, 'POST', input)
      return remember(null)
    } catch (error) {
      // A definitive rejection lets the owner work with the newly read selection.
      if (error instanceof TeamRequestError && [400, 403, 404, 409, 422].includes(error.status)) {
        remember(null)
      }
      result({ error: (error as Error).message })
      return false
    } finally {
      running.current.delete(key)
      finish()
    }
  }

  async function inspect() {
    if (!conversation || !pending || pending === 'damaged' || running.current.has(key)) return
    running.current.add(key)
    const finish = begin(conversation)
    setAttempt({ key })
    try {
      const { receipt } = await teamRequest<{ receipt: ConversationPlaceReceipt | null }>(
        path + '/requests/' + pending.requestId,
      )
      if (!receipt) {
        result({ missing: true })
        return
      }
      const proof = canonicalJson({
        change: pending.change,
        expectedRevision: pending.expectedRevision,
      })
      if (
        receipt.requestId !== pending.requestId ||
        receipt.proof !== contentDigest(new TextEncoder().encode(proof))
      ) {
        result({ damaged: true })
        return
      }
      remember(null)
    } catch (error) {
      result({ error: (error as Error).message })
    } finally {
      running.current.delete(key)
      finish()
    }
  }
  return {
    pending: !!pending,
    change: pending && pending !== 'damaged' ? pending.change : null,
    damaged: pending === 'damaged' || !!status?.damaged,
    missing: !!status?.missing,
    error: status?.error ?? '',
    storageError,
    inspect,
    save: (expectedRevision: number, change: Change) =>
      pending
        ? Promise.resolve(false)
        : apply({ requestId: crypto.randomUUID(), expectedRevision, change }, true),
    retry: () =>
      pending && pending !== 'damaged' && status?.missing
        ? apply(pending, false)
        : Promise.resolve(false),
    discardDamaged: () => {
      if (!conversation || (pending !== 'damaged' && !status?.damaged)) return
      if (remember(null)) {
        setAttempt({ key })
        begin(conversation)()
      }
    },
  }
}
export type PlaceRequest = ReturnType<typeof usePlaceRequest>
