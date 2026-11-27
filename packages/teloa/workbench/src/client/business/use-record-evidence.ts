import { recordEvidencePage } from '@teloa/protocol'
import { scopePath, useBusinessRead } from './read.tsx'

export function useRecordEvidence(
  teamId: string,
  recordId: string | null | undefined,
  recordVersionId: string | null | undefined,
  employeeId: string | null,
  revision: number,
  keepSamePath = false,
) {
  const path =
    recordId && recordVersionId
      ? scopePath(
          '/api/teams/' +
            teamId +
            '/records/' +
            recordId +
            '/versions/' +
            recordVersionId +
            '/evidence',
          employeeId,
        )
      : null
  const read = useBusinessRead(path, revision, keepSamePath, recordEvidencePage)
  const page = read.data
  if (
    page &&
    (page.teamId !== teamId ||
      page.recordId !== recordId ||
      page.recordVersionId !== recordVersionId ||
      page.employeeId !== employeeId)
  )
    return { data: undefined, error: 'invalid_business_response', failure: 'unreadable' as const }
  return read
}
