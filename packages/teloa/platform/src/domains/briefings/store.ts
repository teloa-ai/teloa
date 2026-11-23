import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import type { TeamScope } from '../teams/index.ts'
import { requireFormalTeam } from '../teams/index.ts'
import { HttpError } from '../http/index.ts'
import { readBriefingFacts } from '../work-directory/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'

interface Run {
  id: string
  plan_id: string
  task_id: string
  opened_at: Date
  local_day: string
  selected_teams: string[]
  team_ids: string[]
  team: string
  conversation: string
}
export async function briefingSettings(c: PoolClient, owner: TeamScope) {
  const s = (
    await c.query<{ revision: number; planId: string | null; teamIds: string[] }>(
      'SELECT s.revision,s.plan_id AS "planId",s.team_ids AS "teamIds" FROM briefing_settings s JOIN workspaces w ON w.id=s.workspace_id WHERE w.id=$1 AND w.owner_id=$2',
      [owner.workspace.id, owner.userId],
    )
  ).rows[0]
  const plans = (
    await c.query<{ id: string; name: string; schedule: string; timezone: string }>(
      `SELECT r.id,v.definition->>'title' AS name,v.definition->'definition'->>'schedule' AS schedule,s.timezone
    FROM team_resources r JOIN team_versions v ON v.id=r.version_id JOIN visible_teams t ON t.id=r.team_id AND NOT t.is_example JOIN workspaces w ON w.id=t.workspace_id
    LEFT JOIN work_plan_schedules s ON s.plan_id=r.id WHERE w.id=$1 AND w.owner_id=$2 AND r.kind='plan' AND v.definition->'definition'->>'trigger'='schedule' ORDER BY name,r.id`,
      [owner.workspace.id, owner.userId],
    )
  ).rows
  return { ...(s ?? { revision: 0, planId: null, teamIds: [] }), plans }
}
export async function editBriefing(
  c: PoolClient,
  owner: TeamScope,
  version: number,
  planId: string | null,
  teamIds: string[],
) {
  await c.query('SELECT id FROM workspaces WHERE id=$1 AND owner_id=$2 FOR NO KEY UPDATE', [
    owner.workspace.id,
    owner.userId,
  ])
  const current = await briefingSettings(c, owner)
  if (current.revision !== version) throw new HttpError(409, 'briefing_settings_changed')
  if (planId && !current.plans.some((p) => p.id === planId))
    throw new HttpError(422, 'briefing_schedule_unavailable')
  for (const team of teamIds) await requireFormalTeam(c, owner, team)
  await c.query(
    `INSERT INTO briefing_settings(workspace_id,revision,plan_id,team_ids)VALUES($1,1,$2,$3)ON CONFLICT(workspace_id)DO UPDATE SET
    revision=briefing_settings.revision+1,plan_id=EXCLUDED.plan_id,team_ids=EXCLUDED.team_ids,
    effective_at=CASE WHEN briefing_settings.plan_id IS DISTINCT FROM EXCLUDED.plan_id THEN clock_timestamp() ELSE briefing_settings.effective_at END`,
    [owner.workspace.id, planId, teamIds],
  )
  await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
  return { revision: version + 1, planId, teamIds }
}
async function loadRun(c: PoolClient, owner: TeamScope, id: string) {
  const run = (
    await c.query<Run>(
      `SELECT b.*,s.team_ids,a.team_id AS team,t.conversation_id AS conversation,to_char(b.local_day,'YYYY-MM-DD') AS local_day
    FROM briefing_runs b JOIN briefing_settings s ON s.workspace_id=b.workspace_id AND s.plan_id=b.plan_id JOIN work_assignments a ON a.task_id=b.task_id JOIN work_tasks t ON t.id=b.task_id
    WHERE b.workspace_id=$1 AND b.owner_id=$2 AND b.id::text=$3 FOR SHARE OF b,s`,
      [owner.workspace.id, owner.userId, id],
    )
  ).rows[0]
  if (!run) throw new HttpError(404, 'briefing_run_unavailable')
  const teams = run.selected_teams.filter((t) => run.team_ids.includes(t))
  for (const team of teams) await requireFormalTeam(c, owner, team)
  return { run, teams }
}
export async function prepareBriefing(ctx: Context, c: PoolClient, owner: TeamScope, id: string) {
  const { run, teams } = await loadRun(c, owner, id)
  const facts = await readBriefingFacts(c, owner, teams, run.opened_at, run.task_id)
  const extractedEmployeeMemories = await ctx.memories.extractedCount(
    c,
    owner,
    teams,
    run.opened_at,
  )
  return {
    taskId: run.task_id,
    planId: run.plan_id,
    teamId: run.team,
    conversationId: run.conversation,
    text: JSON.stringify({ day: run.local_day, teams, ...facts, extractedEmployeeMemories }),
  }
}
export async function publishBriefing(
  c: PoolClient,
  owner: TeamScope,
  id: string,
  job: string,
  body: string,
) {
  if (!body.trim() || body.length > 16000) throw new HttpError(422, 'model_output_invalid')
  const { teams } = await loadRun(c, owner, id)
  await c.query(
    'INSERT INTO briefing_deliveries(id,run_id,job_id,body,team_ids)VALUES($1,$2,$3,$4,$5)ON CONFLICT(run_id)DO NOTHING',
    [randomUUID(), id, job, body, teams],
  )
}
export async function submitBriefing(
  ctx: Context,
  c: PoolClient,
  owner: TeamScope,
  id: string,
  request: string,
) {
  const { teams } = await loadRun(c, owner, id)
  const delivery = (
    await c.query<{ id: string; team_ids: string[] }>(
      'SELECT id,team_ids FROM briefing_deliveries WHERE run_id=$1',
      [id],
    )
  ).rows[0]
  if (delivery) {
    if (!delivery.team_ids.every((t) => teams.includes(t)))
      throw new HttpError(404, 'briefing_delivery_unavailable')
    return { deliveryId: delivery.id, runId: id, status: 'delivered' }
  }
  const job = await ctx.auxiliaryModels.submit(c, owner, 'briefing', { runId: id }, request, id)
  return { ...job, runId: id }
}
export async function scheduleBriefing(ctx: Context, c: PoolClient) {
  // One personal delivery per local calendar day, even across repeated ticks, restarts and DST.
  const next = (
    await c.query<{
      id: string
      workspace: string
      owner: string
      plan: string
      task: string
      teams: string[]
      day: string
    }>(`SELECT o.id,s.workspace_id AS workspace,w.owner_id AS owner,o.plan_id AS plan,a.task_id AS task,s.team_ids AS teams,left(o.local_slot,10) AS day
    FROM briefing_settings s JOIN workspaces w ON w.id=s.workspace_id AND NOT w.background_paused JOIN work_plan_occurrences o ON o.plan_id=s.plan_id
    JOIN work_assignments a ON a.occurrence_id=o.id AND a.parent_task IS NULL
    WHERE o.state='assigned' AND o.scheduled_at>=s.effective_at AND o.scheduled_at<=clock_timestamp() AND o.scheduled_at>clock_timestamp()-interval '1 day'
    AND NOT EXISTS(SELECT 1 FROM briefing_runs b WHERE b.workspace_id=s.workspace_id AND b.local_day=left(o.local_slot,10)::date)
    ORDER BY o.scheduled_at DESC,o.id LIMIT 1 FOR UPDATE OF s SKIP LOCKED`)
  ).rows[0]
  if (!next) return
  const saved = await c.query(
    'INSERT INTO briefing_runs(id,workspace_id,owner_id,plan_id,task_id,selected_teams,local_day)VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING',
    [next.id, next.workspace, next.owner, next.plan, next.task, next.teams, next.day],
  )
  if (!saved.rowCount) return
  try {
    await submitBriefing(
      ctx,
      c,
      { userId: next.owner, workspace: { id: next.workspace } },
      next.id,
      next.id,
    )
  } catch (e) {
    if (!(e instanceof HttpError && [403, 404, 409].includes(e.status))) throw e
  }
  await appendWorkbenchChange(c, next.workspace, { kind: 'workChanged' })
}
export async function listBriefings(c: PoolClient, owner: TeamScope) {
  const { rows } = await c.query(
    `SELECT b.id,b.task_id AS "taskId",b.plan_id AS "planId",to_char(b.local_day,'YYYY-MM-DD') AS day,
    d.id AS "deliveryId",d.body,coalesce(CASE WHEN d.id IS NOT NULL THEN 'delivered' END,j.status,'unavailable') AS status,j.reason
    FROM briefing_runs b JOIN briefing_settings s ON s.workspace_id=b.workspace_id AND b.plan_id=s.plan_id
    LEFT JOIN briefing_deliveries d ON d.run_id=b.id LEFT JOIN LATERAL (SELECT status,reason FROM auxiliary_jobs j WHERE j.workspace_id=b.workspace_id AND j.purpose='briefing' AND j.subject_key=b.id::text ORDER BY created_at DESC,id DESC LIMIT 1)j ON true
    WHERE b.workspace_id=$1 AND b.owner_id=$2 AND (d.id IS NULL OR (d.team_ids <@ s.team_ids AND NOT EXISTS(SELECT 1 FROM unnest(d.team_ids) tid WHERE NOT EXISTS(SELECT 1 FROM visible_teams t WHERE t.id=tid AND t.workspace_id=$1 AND NOT t.is_example))))
    ORDER BY b.local_day DESC LIMIT 31`,
    [owner.workspace.id, owner.userId],
  )
  return { items: rows }
}
