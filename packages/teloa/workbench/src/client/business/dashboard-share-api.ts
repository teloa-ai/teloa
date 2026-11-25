import {
  businessDashboardPage,
  canonicalJson,
  dashboardShareSnapshot,
  type BusinessDashboardPage,
  type DashboardShareSnapshot,
} from '@teloa/protocol'
import { contentDigest } from '../content-digest.ts'
import { teamRequest } from '../teams-client.ts'

export interface DashboardTarget {
  team: string
  board: string
  employee: string | null
  through: string
  capturedAt: string
  boardDigest: string
  range?: string
}
function digest(value: unknown) {
  return contentDigest(new TextEncoder().encode(canonicalJson(value)))
}
export function displayedTarget(
  page: BusinessDashboardPage,
  team: string,
  employee: string | null,
): DashboardTarget {
  return {
    team,
    board: page.id,
    employee,
    through: page.through,
    boardDigest: digest(page),
    capturedAt: page.timeRange?.at ?? new Date().toISOString(),
    ...(page.timeRange ? { range: page.timeRange.selected } : {}),
  }
}
export async function latestTarget(path: string, previous: DashboardTarget, signal: AbortSignal) {
  const board = businessDashboardPage.parse(await teamRequest(path, 'GET', undefined, signal))
  if (board.id !== previous.board) throw Error('dashboard_share_changed')
  return displayedTarget(board, previous.team, previous.employee)
}
export async function readSnapshot(
  target: DashboardTarget,
  signal: AbortSignal,
): Promise<DashboardShareSnapshot> {
  const query = new URLSearchParams({
    through: target.through,
    rangeAt: target.capturedAt,
    boardDigest: target.boardDigest,
  })
  if (target.range) query.set('range', target.range)
  if (target.employee) query.set('asEmployee', target.employee)
  const snapshot = dashboardShareSnapshot.parse(
    await teamRequest(
      '/api/teams/' + target.team + '/dashboards/' + target.board + '/share?' + query,
      'GET',
      undefined,
      signal,
    ),
  )
  const { digest: proof, ...value } = snapshot
  if (
    snapshot.teamId !== target.team ||
    snapshot.employee !== target.employee ||
    snapshot.capturedAt !== target.capturedAt ||
    snapshot.board.id !== target.board ||
    snapshot.board.through !== target.through ||
    snapshot.boardDigest !== target.boardDigest ||
    digest(snapshot.board) !== target.boardDigest ||
    digest(value) !== proof
  )
    throw Error('dashboard_share_changed')
  return snapshot
}
