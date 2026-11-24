import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  versionKey,
  editHandoffRule,
  bindHandoffRule,
  type TeamHandoffRule,
  type HandoffRuleCandidate,
  type InstalledHandoffRule,
} from '@teloa/protocol'
import { validateHandoffRules } from '../catalog/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { requireFormalTeam, requireTeam, type TeamScope } from '../teams/index.ts'
import { once } from './requests.ts'

type Stored = Pick<InstalledHandoffRule, 'definition' | 'revision' | 'employeeId'>
export class TeamHandoffRules {
  constructor(private readonly ctx: Context) {}
  async adopt(c: PoolClient, team: string, rules: readonly TeamHandoffRule[]) {
    for (const rule of rules)
      await c.query('INSERT INTO team_handoff_rules(team_id,rule_key,definition)VALUES($1,$2,$3)', [
        team,
        rule.key,
        rule,
      ])
  }
  async portable(c: PoolClient, team: string) {
    return (
      await c.query<{ definition: TeamHandoffRule }>(
        'SELECT definition FROM team_handoff_rules WHERE team_id=$1 ORDER BY rule_key FOR SHARE',
        [team],
      )
    ).rows.map((r) => r.definition)
  }
  async stored(c: PoolClient, team: string, key: string) {
    return (
      await c.query<Stored>(
        'SELECT definition,revision,employee_id AS "employeeId" FROM team_handoff_rules WHERE team_id=$1 AND rule_key=$2 FOR SHARE',
        [team, key],
      )
    ).rows[0]
  }
  async candidates(c: PoolClient, owner: TeamScope, team: string, rule: TeamHandoffRule) {
    const to = rule.target
    return (
      await c.query<HandoffRuleCandidate>(
        `SELECT e.id,e.name,e.team_id AS "teamId",t.name AS "teamName",(e.status='active' AND e.retirement_request IS NULL) AS active
      FROM team_employees e JOIN visible_teams t ON t.id=e.team_id AND NOT t.is_example
      JOIN team_resources r ON r.team_id=e.team_id AND r.id=e.resource_id JOIN team_versions v ON v.id=r.version_id
      WHERE t.workspace_id=$1 AND t.id<>$2 AND r.kind='employee-template' AND r.source=$3 AND r.resource_key=$4 AND v.version=$5
      AND EXISTS(SELECT 1 FROM team_preparations p WHERE p.team_id=t.id AND p.mode='new-team' AND p.source=$6 AND p.package_key=$7)
      ORDER BY t.name,e.name,e.id FOR SHARE OF e,r`,
        [
          owner.workspace.id,
          team,
          to.employee.source,
          to.employee.key,
          to.employee.version,
          to.team.source,
          to.team.key,
        ],
      )
    ).rows
  }
  async list(c: PoolClient, owner: TeamScope, team: string): Promise<InstalledHandoffRule[]> {
    await requireTeam(c, owner, team)
    const rows = (
      await c.query<Stored>(
        'SELECT definition,revision,employee_id AS "employeeId" FROM team_handoff_rules WHERE team_id=$1 ORDER BY rule_key',
        [team],
      )
    ).rows
    const items: InstalledHandoffRule[] = []
    for (const rule of rows)
      items.push({ ...rule, candidates: await this.candidates(c, owner, team, rule.definition) })
    return items
  }
  async change(
    c: PoolClient,
    owner: TeamScope,
    team: string,
    key: string,
    input: typeof editHandoffRule._output | typeof bindHandoffRule._output,
  ) {
    await requireFormalTeam(c, owner, team)
    return once(c, owner, input.requestId, { team, key, ruleChange: input }, async () => {
      await c.query('SELECT id FROM teams WHERE id=$1 FOR NO KEY UPDATE', [team])
      const previous = await this.stored(c, team, key)
      if ((previous?.revision ?? 0) !== input.expectedRevision)
        throw new HttpError(409, 'handoff_rule_changed')
      if ('definition' in input) {
        if (input.definition.key !== key) throw new HttpError(422, 'handoff_rule_key_mismatch')
        const adopted = await this.ctx.teamResources.adopted(c, team)
        validateHandoffRules(
          [input.definition],
          new Map(adopted.map((r) => [versionKey(r.resource), r])),
        )
        if (
          !previous &&
          (
            await c.query('SELECT 1 FROM team_handoff_rules WHERE team_id=$1 OFFSET 99 LIMIT 1', [
              team,
            ])
          ).rowCount
        )
          throw new HttpError(422, 'too_many_handoff_rules')
        await c.query(
          `INSERT INTO team_handoff_rules(team_id,rule_key,definition)VALUES($1,$2,$3)
          ON CONFLICT(team_id,rule_key) DO UPDATE SET definition=EXCLUDED.definition,revision=team_handoff_rules.revision+1,employee_id=NULL`,
          [team, key, input.definition],
        )
      } else {
        if (!previous) throw new HttpError(404, 'handoff_rule_missing')
        if (
          input.employeeId &&
          !(await this.candidates(c, owner, team, previous.definition)).some(
            (candidate) => candidate.active && candidate.id === input.employeeId,
          )
        )
          throw new HttpError(422, 'handoff_target_unavailable')
        await c.query(
          'UPDATE team_handoff_rules SET employee_id=$3,revision=revision+1 WHERE team_id=$1 AND rule_key=$2',
          [team, key, input.employeeId],
        )
      }
      return {
        key,
        revision: input.expectedRevision + 1,
        employeeId: 'employeeId' in input ? input.employeeId : null,
      }
    })
  }
}
declare module 'cordis' {
  interface Context {
    teamHandoffRules: TeamHandoffRules
  }
}
export const handoffRulesPlugin = {
  inject: ['database', 'teamResources', 'http', 'identity'],
  apply(ctx: Context) {
    const rules = new TeamHandoffRules(ctx),
      root = '/api/teams/:team/handoff-rules'
    ctx.set('teamHandoffRules', rules)
    ctx.http.route(ctx, 'GET', root, async ({ request, params }) => {
      const owner = await ctx.identity.require(request)
      return ctx.database.transaction(async (c) => ({
        items: await rules.list(c, owner, params.team!),
      }))
    })
    for (const bind of [true, false])
      ctx.http.route(
        ctx,
        'POST',
        root + '/:key' + (bind ? '/binding' : ''),
        async ({ request, params }) => {
          const owner = await ctx.identity.require(request),
            input = (bind ? bindHandoffRule : editHandoffRule).safeParse(await jsonBody(request))
          if (!input.success) throw new HttpError(422, 'invalid_handoff_rule')
          return ctx.database.transaction((c) =>
            rules.change(c, owner, params.team!, params.key!, input.data),
          )
        },
      )
  },
}
