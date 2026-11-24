import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type {
  EmployeeWork,
  EmployeeWorkState,
  EmployeeWorkEvent,
  StartWorkInput,
  ContinueWorkInput,
  CancelWorkInput,
} from '@teloa/sdk/contract'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { retireTurns } from '../work-queue/index.ts'
import { closeAssignmentAttention } from '../assignments/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import { roleVersionLabel, type CallerIdentity } from './callers.ts'
import type { TeamScope } from '../teams/index.ts'

const head = `SELECT w.id,w.employee_id AS "employeeId",coalesce(ed.id,w.employee_version) AS "employeeVersionId",${roleVersionLabel} AS "employeeVersion",
  w.title,w.current_task AS "taskId",w.created_at AS "createdAt",w.updated_at AS "updatedAt",w.revision AS version,w.round,w.state,w.result_version AS "resultVersion"
  FROM employee_api_works w JOIN team_versions v ON v.id=w.employee_version
  JOIN employee_api_grants grant_info ON grant_info.employee_id=w.employee_id AND grant_info.caller_id=w.caller_id
  LEFT JOIN employee_profile_editions ed ON ed.id=grant_info.role_version_id`
type WorkRow = Omit<EmployeeWork, 'createdAt' | 'updatedAt' | 'links'> & {
  taskId: string
  createdAt: Date
  updatedAt: Date
}
type EventRow = {
  id: string
  version: number
  round: number
  state: EmployeeWorkState
  resultVersion: number | null
  updatedAt: Date
}
const eventColumns =
  'id,revision AS version,round,state,result_version AS "resultVersion",happened_at AS "updatedAt"'
function project(row: WorkRow, at?: EventRow): EmployeeWork {
  const self = '/api/v1/works/' + row.id,
    point = at ?? row
  return {
    id: row.id,
    employeeId: row.employeeId,
    employeeVersion: row.employeeVersion,
    employeeVersionId: row.employeeVersionId,
    title: row.title,
    createdAt: row.createdAt.toISOString(),
    state: point.state,
    round: point.round,
    version: point.version,
    resultVersion: point.resultVersion,
    updatedAt: point.updatedAt.toISOString(),
    links: { self, result: self + '/result', events: self + '/events' },
  }
}
function envelope(row: WorkRow, at: EventRow): EmployeeWorkEvent {
  return {
    specversion: '1.0',
    id: at.id,
    source: '/api/v1/works',
    type: 'ai.teloa.work.changed.v1',
    subject: row.id,
    time: at.updatedAt.toISOString(),
    datacontenttype: 'application/json',
    data: {
      id: row.id,
      version: at.version,
      round: at.round,
      state: at.state,
      resultVersion: at.resultVersion,
    },
  }
}
const closed = (state: EmployeeWorkState) => state === 'succeeded' || state === 'cancelled'
type Command =
  | { action: 'start'; body: StartWorkInput }
  | { action: 'continue'; id: string; body: ContinueWorkInput }
  | { action: 'cancel'; id: string; body: CancelWorkInput }
export class ExternalWorks {
  constructor(private readonly ctx: Context) {}
  private async row(client: PoolClient, caller: string, id: string) {
    const row = (
      await client.query<WorkRow>(head + ' WHERE w.id=$1 AND w.caller_id=$2', [id, caller])
    ).rows[0]
    if (!row) throw new HttpError(404, 'external_work_not_found')
    return row
  }
  private async event(client: PoolClient, id: string, version: number) {
    const row = (
      await client.query<EventRow>(
        'SELECT ' + eventColumns + ' FROM employee_api_events WHERE work_id=$1 AND revision=$2',
        [id, version],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'work_event_not_found')
    return row
  }
  async get(client: PoolClient, caller: string, id: string) {
    return project(await this.row(client, caller, id))
  }
  async result(client: PoolClient, caller: string, id: string, version?: number) {
    const work = await this.row(client, caller, id)
    const result = (
      await client.query<{
        version: number
        round: number
        text: string
        review: 'accepted' | 'unreviewed'
        createdAt: Date
      }>(
        `SELECT v.version,v.round,r.body AS text,v.review,v.released_at AS "createdAt"
       FROM employee_api_results v JOIN work_report_versions r ON r.id=v.report_id WHERE v.work_id=$1 AND v.version=$2`,
        [id, version ?? work.resultVersion],
      )
    ).rows[0]
    if (!result) throw new HttpError(404, 'result_not_available')
    return {
      workId: id,
      ...result,
      createdAt: result.createdAt.toISOString(),
      sha256: sha256(result.text),
    }
  }
  async events(client: PoolClient, caller: string, id: string, after: number) {
    const work = await this.row(client, caller, id)
    const rows = await client.query<EventRow>(
      'SELECT ' +
        eventColumns +
        ' FROM employee_api_events WHERE work_id=$1 AND revision>$2 ORDER BY revision LIMIT 100',
      [id, after],
    )
    return {
      items: rows.rows.map((e) => ({ cursor: e.version, event: envelope(work, e) })),
      nextCursor: rows.rows.at(-1)?.version ?? after,
    }
  }
  async notification(client: PoolClient, caller: string, work: string, revision: number) {
    return envelope(await this.row(client, caller, work), await this.event(client, work, revision))
  }
  async command(
    client: PoolClient,
    caller: CallerIdentity,
    requestId: string,
    command: Command,
    actor: 'caller' | 'owner' = 'caller',
  ) {
    // Authentication locks this caller, serializing admission and retries across platform processes.
    const digest = sha256(canonicalJson(command))
    const old = (
      await client.query<{ work_id: string; revision: number; digest: string }>(
        'SELECT work_id,revision,digest FROM employee_api_requests WHERE caller_id=$1 AND request_id=$2 AND actor=$3',
        [caller.id, requestId, actor],
      )
    ).rows[0]
    if (old) {
      if (old.digest !== digest) throw new HttpError(409, 'request_id_changed')
      return project(
        await this.row(client, caller.id, old.work_id),
        await this.event(client, old.work_id, old.revision),
      )
    }
    let work: string
    if (command.action === 'start') {
      work = randomUUID()
      await this.startRound(client, caller, work, command.body)
    } else {
      work = command.id
      // Work completions lock the task before they update its public version.
      const locked = await client.query(
        'SELECT t.id FROM employee_api_works w JOIN work_tasks t ON t.id=w.current_task WHERE w.caller_id=$1 AND w.id=$2 FOR UPDATE OF t',
        [caller.id, work],
      )
      if (!locked.rowCount) throw new HttpError(404, 'external_work_not_found')
      const current = await this.row(client, caller.id, work)
      if (command.body.expectedVersion !== current.version)
        throw new HttpError(409, 'work_version_changed')
      if (command.action === 'continue') {
        if (!closed(current.state)) throw new HttpError(409, 'round_still_open')
        await this.startRound(
          client,
          caller,
          work,
          { employeeId: current.employeeId, input: command.body.input, title: current.title },
          current,
        )
      } else if (!closed(current.state) && current.state !== 'cancel_requested') {
        await retireTurns(client, current.taskId, null, 'caller_cancelled')
        await client.query("UPDATE work_tasks SET state='cancelled' WHERE id=$1", [current.taskId])
        await closeAssignmentAttention(this.ctx, client, caller, current.taskId)
        await appendWorkbenchChange(client, caller.workspace.id, { kind: 'workChanged' })
      }
    }
    const receipt = await this.get(client, caller.id, work)
    await client.query(
      'INSERT INTO employee_api_requests(caller_id,request_id,digest,work_id,revision,actor) VALUES($1,$2,$3,$4,$5,$6)',
      [caller.id, requestId, digest, work, receipt.version, actor],
    )
    return receipt
  }
  private async startRound(
    client: PoolClient,
    caller: CallerIdentity,
    id: string,
    input: StartWorkInput,
    previous?: WorkRow,
  ) {
    const employee = (
      await client.query<{ teamId: string; versionId: string; active: boolean }>(
        `SELECT e.team_id AS "teamId",g.version_id AS "versionId",(e.status='active' AND e.retirement_request IS NULL AND res.enabled AND res.version_id=g.version_id AND e.role_version_id IS NOT DISTINCT FROM g.role_version_id) AS active
       FROM employee_api_grants g JOIN team_employees e ON e.id=g.employee_id JOIN team_resources res ON res.id=e.resource_id
       JOIN visible_teams t ON t.id=e.team_id AND t.workspace_id=$3 WHERE g.caller_id=$1 AND e.id=$2 FOR SHARE OF e,res`,
        [caller.id, input.employeeId, caller.workspace.id],
      )
    ).rows[0]
    if (!employee) throw new HttpError(404, 'employee_not_offered')
    if (!employee.active) throw new HttpError(409, 'caller_employee_changed')
    const used = (
      await client.query<{ used: number }>(
        "SELECT count(*)::int AS used FROM employee_api_works WHERE caller_id=$1 AND state NOT IN ('succeeded','cancelled')",
        [caller.id],
      )
    ).rows[0]!.used
    if (used >= caller.maxConcurrent) throw new HttpError(429, 'caller_concurrency_limit')
    const title = input.title ?? Array.from(input.input.trim()).slice(0, 120).join('')
    let goal = input.input
    if (previous?.resultVersion) {
      const prior = await this.result(client, caller.id, id, previous.resultVersion)
      goal +=
        '\n\n' +
        JSON.stringify({
          previouslyDeliveredVersion: prior.version,
          excerpt: Array.from(prior.text).slice(0, 1500).join(''),
        })
    }
    const task = await this.ctx.assignments.direct(
      client,
      caller,
      employee.teamId,
      input.employeeId,
      title,
      { kind: 'external', projectId: null, goal, criteria: '' },
      undefined,
      { kind: caller.delivery },
    )
    const round = (previous?.round ?? 0) + 1
    if (previous) {
      await client.query(
        `UPDATE employee_api_works SET current_task=$2,round=$3,state='queued',revision=revision+1,updated_at=clock_timestamp() WHERE id=$1`,
        [id, task.taskId, round],
      )
    } else {
      await client.query(
        'INSERT INTO employee_api_works(id,caller_id,employee_id,employee_version,title,current_task) VALUES($1,$2,$3,$4,$5,$6)',
        [id, caller.id, input.employeeId, employee.versionId, title, task.taskId],
      )
    }
    await client.query('INSERT INTO employee_api_rounds(task_id,work_id,round) VALUES($1,$2,$3)', [
      task.taskId,
      id,
      round,
    ])
  }
  private async forOwner(client: PoolClient, scope: TeamScope, task: string, lock: boolean) {
    const row = (
      await client.query<
        {
          id: string
          name: string
          workId: string
          round: number
          currentTaskId: string
          conversationId: string
          active: boolean
        } & Pick<CallerIdentity, 'delivery' | 'permissions' | 'maxConcurrent'>
      >(
        `SELECT c.id,c.name,c.delivery,c.permissions,c.max_concurrent AS "maxConcurrent",r.work_id AS "workId",r.round,w.current_task AS "currentTaskId",
       t.conversation_id AS "conversationId",(c.revoked_at IS NULL AND c.expires_at>clock_timestamp() AND 'execute'=ANY(c.permissions)) AS active
       FROM employee_api_rounds r JOIN employee_api_works w ON w.id=r.work_id JOIN employee_api_callers c ON c.id=w.caller_id
       JOIN workspaces s ON s.id=c.workspace_id JOIN work_tasks t ON t.id=r.task_id WHERE r.task_id::text=$1 AND s.id=$2 AND s.owner_id=$3` +
          (lock ? ' FOR UPDATE OF c' : ''),
        [task, scope.workspace.id, scope.userId],
      )
    ).rows[0]
    if (!row) throw new HttpError(404, 'external_work_not_found')
    return row
  }
  async ownerView(client: PoolClient, scope: TeamScope, task: string) {
    const row = await this.forOwner(client, scope, task, false),
      work = await this.get(client, row.id, row.workId)
    const versions = await client.query<{
      version: number
      reportVersion: number
      round: number
      taskId: string
    }>(
      `SELECT d.version,r.version AS "reportVersion",d.round,r.task_id AS "taskId" FROM employee_api_results d
       JOIN work_report_versions r ON r.id=d.report_id WHERE d.work_id=$1 AND d.round=$2 ORDER BY d.version DESC`,
      [row.workId, row.round],
    )
    return {
      callerName: row.name,
      workId: row.workId,
      version: work.version,
      round: row.round,
      currentRound: work.round,
      currentTaskId: row.currentTaskId,
      conversationId: row.conversationId,
      state: work.state,
      delivery: row.delivery,
      resultVersion: work.resultVersion,
      versions: versions.rows,
      canContinue: row.active && closed(work.state),
    }
  }
  async ownerContinue(
    client: PoolClient,
    scope: TeamScope,
    task: string,
    requestId: string,
    body: ContinueWorkInput,
  ) {
    const row = await this.forOwner(client, scope, task, true)
    if (!row.active) throw new HttpError(403, 'caller_dispatch_revoked')
    await this.command(
      client,
      { ...scope, ...row },
      requestId,
      { action: 'continue', id: row.workId, body },
      'owner',
    )
    return this.ownerView(client, scope, task)
  }
}

/** Recheck immediately before an unissued Node turn consumes its employee account. */
export async function requireExternalDispatch(client: PoolClient, task: string) {
  const valid = await client.query(
    `SELECT 1 FROM employee_api_rounds r JOIN employee_api_works w ON w.id=r.work_id AND w.current_task=r.task_id
    JOIN employee_api_callers c ON c.id=w.caller_id JOIN employee_api_grants g ON g.caller_id=c.id AND g.employee_id=w.employee_id
    JOIN team_employees e ON e.id=g.employee_id JOIN team_resources v ON v.id=e.resource_id AND v.version_id=g.version_id
    WHERE r.task_id=$1 AND e.role_version_id IS NOT DISTINCT FROM g.role_version_id AND c.revoked_at IS NULL AND c.expires_at>clock_timestamp() AND 'execute'=ANY(c.permissions) AND e.status='active' AND v.enabled`,
    [task],
  )
  if (!valid.rowCount) throw new HttpError(403, 'caller_dispatch_revoked')
}
