import { randomUUID } from 'node:crypto'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import { z } from 'zod'
import {
  changeProjectRule,
  type ChangeProjectRule,
  type ProjectRule,
  type ProjectRuleDirectory,
  type ProjectRuleReceipt,
} from '@teloa/protocol'
import { appendWorkbenchChange } from '../events/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { commitProjectRequest, projectRecord } from './store.ts'

type StoredReceipt = Omit<ProjectRuleReceipt, 'requestId'>

const editions = `SELECT r.id,r.version,r.topic,v.body FROM project_rules r JOIN project_rule_versions v ON v.rule_id=r.id AND v.version=r.version`

export async function activeProjectRules(c: PoolClient, project: string) {
  return (
    await c.query<ProjectRule>(
      editions + ' WHERE r.project_id=$1 AND r.active ORDER BY r.topic_key,r.id',
      [project],
    )
  ).rows
}

async function directory(
  c: PoolClient,
  project: string,
  cursor: string | null,
): Promise<ProjectRuleDirectory> {
  const { rows } = await c.query<ProjectRule>(
    editions +
      ` WHERE r.project_id=$1 AND ($2::uuid IS NULL OR (r.topic_key,r.id)>(
    SELECT x.topic_key,x.id FROM project_rules x WHERE x.project_id=$1 AND x.id=$2))
    ORDER BY r.topic_key,r.id LIMIT 51`,
    [project, cursor],
  )
  const items = rows.slice(0, 50)
  const { rows: counts } = await c.query<{ total: number }>(
    'SELECT count(*)::int AS total FROM project_rules WHERE project_id=$1',
    [project],
  )
  return {
    items,
    next: rows.length > items.length ? items.at(-1)!.id : null,
    total: counts[0]!.total,
  }
}

async function saveRule(
  c: PoolClient,
  owner: TeamScope,
  projectId: string,
  command: ChangeProjectRule,
) {
  const receipt = await commitProjectRequest<StoredReceipt>(
    c,
    owner,
    command.requestId,
    { projectId, rule: command },
    async () => {
      const project = await projectRecord(c, owner, projectId, true)
      if (project.state === 'archived' && command.action !== 'withdraw')
        throw new HttpError(409, 'project_archived')
      const ruleId = command.action === 'create' ? randomUUID() : command.ruleId
      let version = 1
      if (command.action === 'create') {
        const key = command.topic.normalize('NFKC').toLocaleLowerCase('en-US')
        const counts = await c.query<{ total: number; exists: boolean }>(
          'SELECT count(*)::int AS total,coalesce(bool_or(topic_key=$2),false) AS exists FROM project_rules WHERE project_id=$1 AND active',
          [projectId, key],
        )
        if (counts.rows[0]!.exists) throw new HttpError(409, 'project_rule_topic_exists')
        if (counts.rows[0]!.total >= 200) throw new HttpError(409, 'project_rule_limit')
        await c.query(
          'INSERT INTO project_rules(id,project_id,topic,topic_key,version,active) VALUES($1,$2,$3,$4,1,true)',
          [ruleId, projectId, command.topic, key],
        )
      } else {
        const current = (
          await c.query<{ active: boolean; version: number }>(
            'SELECT active,version FROM project_rules WHERE project_id=$1 AND id=$2',
            [projectId, ruleId],
          )
        ).rows[0]
        if (!current) throw new HttpError(404, 'project_rule_not_found')
        if (!current.active || current.version !== command.expectedVersion)
          throw new HttpError(409, 'project_rule_changed')
        version = current.version + 1
        await c.query('UPDATE project_rules SET active=$2,version=$3 WHERE id=$1', [
          ruleId,
          command.action !== 'withdraw',
          version,
        ])
      }
      await c.query(
        'INSERT INTO project_rule_versions(rule_id,version,body,author_id,request_id) VALUES($1,$2,$3,$4,$5)',
        [
          ruleId,
          version,
          command.action === 'withdraw' ? null : command.body,
          owner.userId,
          command.requestId,
        ],
      )
      await appendWorkbenchChange(c, owner.workspace.id, { kind: 'projectChanged', projectId })
      return {
        projectId,
        receipt: { kind: 'project-rule', projectId, ruleId, version, action: command.action },
      }
    },
  )
  return { ...receipt, requestId: command.requestId }
}

export function registerProjectRules(ctx: Context) {
  const path = '/api/projects/:project/rules'
  ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const cursor = url.searchParams.get('cursor')
    if (cursor !== null && !z.uuid().safeParse(cursor).success)
      throw new HttpError(422, 'invalid_project_rule_cursor')
    return ctx.database.transaction(async (c) => {
      const project = await projectRecord(c, owner, params.project!)
      return directory(c, project.id, cursor)
    })
  })
  ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    const parsed = changeProjectRule.safeParse(await jsonBody(request, 128 * 1024))
    if (!parsed.success) throw new HttpError(422, 'invalid_project_rule')
    return ctx.database.transaction((c) => saveRule(c, owner, params.project!, parsed.data))
  })
  ctx.http.route(ctx, 'GET', path + '/requests/:requestId', async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    if (!z.uuid().safeParse(params.requestId).success)
      throw new HttpError(404, 'project_receipt_not_found')
    return ctx.database.transaction(async (c) => {
      const project = await projectRecord(c, owner, params.project!)
      const row = (
        await c.query<{ receipt: StoredReceipt; request_id: string }>(
          "SELECT receipt,request_id FROM project_requests WHERE workspace_id=$1 AND project_id=$2 AND request_id=$3 AND receipt->>'kind'='project-rule'",
          [owner.workspace.id, project.id, params.requestId],
        )
      ).rows[0]
      if (!row) throw new HttpError(404, 'project_receipt_not_found')
      return { ...row.receipt, requestId: row.request_id }
    })
  })
  ctx.http.route(ctx, 'GET', path + '/:rule', async ({ request, params, url }) => {
    const owner = await ctx.identity.require(request)
    if (url.searchParams.has('asEmployee')) throw new HttpError(403, 'owner_required')
    if (!z.uuid().safeParse(params.rule).success) throw new HttpError(404, 'project_rule_not_found')
    return ctx.database.transaction(async (c) => {
      const project = await projectRecord(c, owner, params.project!)
      const row = (
        await c.query<ProjectRule>(editions + ' WHERE r.project_id=$1 AND r.id=$2', [
          project.id,
          params.rule,
        ])
      ).rows[0]
      if (!row) throw new HttpError(404, 'project_rule_not_found')
      return row
    })
  })
}
