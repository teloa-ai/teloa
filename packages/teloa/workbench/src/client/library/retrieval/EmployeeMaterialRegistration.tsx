import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import type { MaterialRetrievalGroup, TeamLibraryMaterial } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { EmployeeMaterialActions } from './EmployeeMaterialActions.tsx'
import { EmployeeRetrievalBatch } from './EmployeeRetrievalBatch.tsx'
import { createScopedRegistration, editionKey, useMaterialPages } from './search-registration.ts'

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
  if (!group && (groups.rows?.length || groups.error) && slot) {
    return createPortal(
      <EmployeeMaterialActions
        groups={groups.rows ?? []}
        selected={null}
        choose={choose}
        ready={false}
        busy={false}
        {...(groups.error && { onRetry })}
      />,
      slot,
    )
  }
  return group && groups.rows ? (
    <SelectedEmployee
      scope={scope}
      slot={slot}
      revision={revision}
      groups={groups.rows}
      group={group}
      choose={choose}
      current={groups.fresh}
      onRetry={onRetry}
    />
  ) : null
}
function SelectedEmployee({
  scope,
  slot,
  revision,
  groups,
  group,
  choose,
  current,
  onRetry,
}: RegistrationLocation & {
  groups: MaterialRetrievalGroup[]
  group: MaterialRetrievalGroup
  choose: (id: string) => void
  current: boolean
}) {
  const { t } = useI18n()
  const registration = useMemo(
    () => createScopedRegistration(scope, group.teamId, group.id),
    [scope, group.teamId, group.id],
  )
  const snapshot = useSyncExternalStore(
    registration.batch.subscribe,
    registration.batch.getSnapshot,
  )
  const documents = useMaterialPages<TeamLibraryMaterial>(registration.path, revision)
  const items = documents.rows
  useEffect(() => () => registration.batch.cancel(), [registration])
  const titles = useMemo(
    () => new Map((items ?? []).map((row) => [editionKey(row), row.title])),
    [items],
  )
  const fresh = current && documents.fresh && !!items
  const visible = fresh ? snapshot.items.filter((item) => titles.has(item.sourceId)) : []
  const canReview = snapshot.items.some((item) => item.state === 'unknown')
  const display = snapshot.storageBlocked || !!snapshot.batchId
  return (
    <>
      {slot &&
        createPortal(
          <EmployeeMaterialActions
            groups={groups}
            selected={group}
            choose={choose}
            ready={fresh && items.length === group.documents && !registration.batch.blocked()}
            busy={snapshot.running || snapshot.reviewing}
            {...(documents.error && { onRetry })}
            enroll={() => {
              if (fresh && items.length === group.documents) {
                choose(group.id)
                void registration.start(items)
              }
            }}
          />,
          slot,
        )}
      {display && (
        <EmployeeRetrievalBatch
          snapshot={{ ...snapshot, items: visible }}
          roleName={group.name}
          titles={titles}
          canReview={canReview}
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
