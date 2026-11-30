import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { MaterialRetrievalGroup, TeamLibraryMaterial } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { EmployeeMaterialActions } from './EmployeeMaterialActions.tsx'
import { EmployeeRetrievalBatch } from './EmployeeRetrievalBatch.tsx'
import { createScopedRegistration, editionKey, useMaterialPages } from './search-registration.ts'

const noSubscription = () => () => {}
const noBatch = () => null

interface RegistrationLocation {
  slot: HTMLElement | null
  scope: string
  revision: number
  onRetry: () => void
}
export function EmployeeMaterialRegistration({
  documentId,
  slot,
  scope,
  revision,
  onRetry,
}: RegistrationLocation & { documentId: string }) {
  const { t } = useI18n()
  const selectionKey = 'teloa.material-enrollment-selection/' + scope + '/' + documentId
  const initial = useMemo(() => {
    try {
      return sessionStorage.getItem(selectionKey)
    } catch {
      return null
    }
  }, [selectionKey])
  const [chosen, setChosen] = useState<{ key: string; id: string }>()
  const employee = chosen?.key === selectionKey ? chosen.id : initial
  function choose(id: string) {
    setChosen({ key: selectionKey, id })
    try {
      sessionStorage.setItem(selectionKey, id)
    } catch {
      /* The selection still works in this tab. */
    }
  }
  const groups = useMaterialPages<MaterialRetrievalGroup>(
    documentId
      ? '/api/material-library/' + encodeURIComponent(documentId) + '/retrieval-employees'
      : null,
    revision,
  )
  const first = groups.rows?.[0]
  useEffect(() => {
    if (!employee && first) setChosen({ key: selectionKey, id: first.id })
  }, [employee, selectionKey, first])
  const group = employee ? groups.rows?.find((row) => row.id === employee) : first
  const [confirmed, setConfirmed] = useState<{ key: string; id: string; teamId: string }>()
  const visibleEmployeeId = group?.id,
    visibleTeamId = group?.teamId
  useEffect(() => {
    if (groups.fresh && !groups.error)
      setConfirmed(
        visibleEmployeeId && visibleTeamId
          ? { key: selectionKey, id: visibleEmployeeId, teamId: visibleTeamId }
          : undefined,
      )
  }, [groups.fresh, groups.error, selectionKey, visibleEmployeeId, visibleTeamId])
  // Keep the live request during a roster read error without using the last roster to grant access.
  const retained =
    groups.error && confirmed?.key === selectionKey && confirmed.id === employee
      ? confirmed
      : undefined
  const employeeId = visibleEmployeeId ?? retained?.id,
    teamId = visibleTeamId ?? retained?.teamId
  const registration = useMemo(
    () => (teamId && employeeId ? createScopedRegistration(scope, teamId, employeeId) : null),
    [scope, teamId, employeeId],
  )
  const snapshot = useSyncExternalStore(
    registration?.batch.subscribe ?? noSubscription,
    registration?.batch.getSnapshot ?? noBatch,
  )
  const documents = useMaterialPages<TeamLibraryMaterial>(
    group ? (registration?.path ?? null) : null,
    revision,
  )
  useEffect(() => () => registration?.batch.cancel(), [registration])
  useEffect(() => {
    if (!group) registration?.batch.cancel()
  }, [group, registration])
  const items = documents.rows
  const titles = useMemo(
    () => new Map((items ?? []).map((row) => [editionKey(row), row.title])),
    [items],
  )
  const fresh = groups.fresh && documents.fresh && !!items
  const ready =
    !!registration &&
    !!group &&
    fresh &&
    items.length === group.documents &&
    !registration.batch.blocked()
  const display =
    registration && group && snapshot && (snapshot.storageBlocked || !!snapshot.batchId)
  return (
    <>
      {slot &&
        (!!groups.rows?.length || groups.error) &&
        createPortal(
          <EmployeeMaterialActions
            groups={groups.rows ?? []}
            selected={group ?? null}
            choose={choose}
            ready={ready}
            busy={!!snapshot && (snapshot.running || snapshot.reviewing)}
            {...((groups.error || (registration && documents.error)) && { onRetry })}
            enroll={() => {
              if (ready && group && registration && items) {
                choose(group.id)
                void registration.start(items)
              }
            }}
          />,
          slot,
        )}
      {display && (
        <EmployeeRetrievalBatch
          snapshot={{
            ...snapshot,
            items: fresh ? snapshot.items.filter((item) => titles.has(item.sourceId)) : [],
          }}
          roleName={group.name}
          titles={titles}
          canReview={snapshot.items.some((item) => item.state === 'unknown')}
          checking={!fresh}
          cancel={() => registration.batch.cancel()}
          review={() => void registration.batch.review()}
        />
      )}
      {display && documents.error && (
        <p role="alert">
          {t('library.sourceReadFailed')}{' '}
          <button type="button" onClick={onRetry}>
            {t('common.retry')}
          </button>
        </p>
      )}
    </>
  )
}
