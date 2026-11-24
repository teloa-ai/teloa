import { useEffect, useMemo, useState } from 'react'
import type { MaterialEnrollmentReceipt, TeamLibraryMaterial } from '@teloa/protocol'
import { teamRequest } from '../../teams-client.ts'
import { createEmployeeRetrievalBatch } from './employee-retrieval-batch.ts'

export async function readMaterialPages<T>(path: string, signal?: AbortSignal) {
  const items: T[] = []
  let next: string | null = null
  do {
    const page: { items: T[]; next: string | null } = await teamRequest(
      path + (next ? (path.includes('?') ? '&' : '?') + new URLSearchParams({ before: next }) : ''),
      'GET',
      undefined,
      signal,
    )
    items.push(...page.items)
    if (next && page.next && page.next <= next) throw new Error('Invalid material page cursor')
    next = page.next
  } while (next)
  return items
}
export function useMaterialPages<T>(path: string | null, revision: number) {
  const selection = useMemo(() => ({ path }), [path])
  const [last, setLast] = useState<{
    selection: typeof selection
    revision: number
    rows?: T[]
    error?: boolean
  }>()
  useEffect(() => {
    if (!selection.path) return
    const controller = new AbortController()
    void readMaterialPages<T>(selection.path, controller.signal).then(
      (rows) => {
        if (!controller.signal.aborted) setLast({ selection, revision, rows })
      },
      () => {
        if (!controller.signal.aborted) setLast({ selection, revision, error: true })
      },
    )
    return () => controller.abort()
  }, [selection, revision])
  const result = last?.selection === selection ? last : undefined
  return {
    rows: result?.rows,
    fresh: !!result && result.revision === revision,
    error: !!result?.error,
  }
}
export const editionKey = (m: TeamLibraryMaterial) => m.documentId + '/' + m.version
export function createScopedRegistration(scope: string, team: string, employee: string) {
  const base = '/api/teams/' + encodeURIComponent(team) + '/materials'
  const path = base + '?' + new URLSearchParams({ asEmployee: employee })
  type PlannedEdition = Pick<TeamLibraryMaterial, 'documentId' | 'version' | 'useRevision'>
  let planned = new Map<string, PlannedEdition>()
  const key = 'teloa.material-enrollment/' + scope + '/' + team + '/' + employee
  const batch = createEmployeeRetrievalBatch(
    {
      status: async () =>
        new Set(
          (await readMaterialPages<TeamLibraryMaterial>(path))
            .filter((row) => row.searchable)
            .map(editionKey),
        ),
      enroll: async (source) => {
        const target = planned.get(source)
        if (!target) throw new Error('Unplanned material')
        const receipt = await teamRequest<MaterialEnrollmentReceipt>(
          base + '/' + target.documentId + '/search-enrollment',
          'PUT',
          {
            employeeId: employee,
            expectedVersion: target.version,
            expectedRevision: target.useRevision,
          },
        )
        if (
          receipt.documentId !== target.documentId ||
          receipt.version !== target.version ||
          !Number.isSafeInteger(receipt.revision) ||
          !['added', 'present'].includes(receipt.outcome)
        )
          throw new Error('Unconfirmed material enrollment')
        return receipt.outcome
      },
    },
    {
      identity: key,
      read: () => sessionStorage.getItem(key),
      write: (value) => sessionStorage.setItem(key, value),
    },
  )
  return {
    batch,
    path,
    start(rows: readonly TeamLibraryMaterial[]) {
      if (batch.blocked()) return
      planned = new Map(
        rows.map((row) => {
          const { documentId, version, useRevision } = row
          return [editionKey(row), { documentId, version, useRevision }]
        }),
      )
      return batch.start({
        roleId: employee,
        resources: rows.map((row) => ({ sourceId: editionKey(row) })),
      })
    },
  }
}
