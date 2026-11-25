import {
  canonicalJson,
  dashboardShareLimits as limits,
  type BusinessDashboardPage,
  type BusinessViewPage,
  type DashboardShareSnapshot,
} from '@teloa/protocol'
import { sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

type Raw = DashboardShareSnapshot['raw']
type Section = Extract<Raw, { state: 'ready' }>['sections'][number]

function digestWire(value: unknown) {
  return sha256(canonicalJson(JSON.parse(JSON.stringify(value))))
}

export async function captureDashboard(
  teamId: string,
  employee: string | null,
  capturedAt: string,
  board: BusinessDashboardPage,
  expected: string,
  nextRows: (
    widget: number,
    before: string | null,
  ) => Promise<{ typeId: string; page: BusinessViewPage }>,
): Promise<DashboardShareSnapshot> {
  const boardDigest = digestWire(board)
  if (boardDigest !== expected) throw new HttpError(409, 'dashboard_share_changed')
  let raw: Raw = { state: 'limit' }
  const total = board.cards.reduce((n, card) => n + card.view.knownCount, 0)
  if (board.cards.length <= limits.sections && total <= limits.rows) {
    const sections: Section[] = []
    let bytes = 0
    for (const [index, card] of board.cards.entries()) {
      const rows: Section['rows'] = []
      let before: string | null = null,
        typeId: string
      do {
        const current = await nextRows(index, before)
        typeId = current.typeId
        for (const row of current.page.rows) {
          const record = {
            recordId: row.recordId,
            versionId: row.recordVersionId,
            factId: row.factId,
            fields: row.fields,
          }
          bytes += Buffer.byteLength(JSON.stringify(record)) + 1
          if (bytes > limits.bytes) break
          rows.push(record)
        }
        before = current.page.nextBefore
      } while (before !== null && bytes <= limits.bytes)
      if (bytes > limits.bytes) break
      if (rows.length !== card.view.knownCount) throw new HttpError(409, 'dashboard_share_changed')
      sections.push({
        widget: index,
        viewId: card.view.viewId,
        typeId,
        columns: card.view.columns,
        rows,
      })
    }
    if (sections.length === board.cards.length) raw = { state: 'ready', sections }
  }
  const snapshot = { teamId, employee, capturedAt, board, boardDigest, raw }
  return { ...snapshot, digest: digestWire(snapshot) }
}
