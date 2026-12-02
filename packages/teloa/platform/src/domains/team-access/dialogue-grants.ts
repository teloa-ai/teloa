import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  employeeGrantProposalInput,
  readEmployeeGrantProposal,
  type EmployeeGrantProposalReceipt,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { readPrivateProposalMessage, requireConversation } from '../conversations/index.ts'
import { HttpError, jsonBody } from '../http/index.ts'
import { appendWorkbenchChange } from '../events/index.ts'
import type { TeamScope } from '../teams/index.ts'
import type { TeamAccess } from './store.ts'

function exact<T>(rows: T[], error: string): T {
  if (!rows.length) throw new HttpError(404, error)
  if (rows.length > 1) throw new HttpError(409, 'grant_proposal_ambiguous')
  return rows[0]!
}

async function prepare(
  c: PoolClient,
  access: TeamAccess,
  owner: TeamScope,
  conversationId: string,
  messageId: string,
) {
  const body = await readPrivateProposalMessage(c, owner, conversationId, messageId)
  const proposal = readEmployeeGrantProposal(body)
  if (!proposal) throw new HttpError(404, 'grant_proposal_not_found')
  const team = exact(
    (
      await c.query<{ id: string; name: string; revision: number }>(
        `SELECT t.id,t.name,t.lifecycle_revision AS revision FROM teams t JOIN visible_teams valid ON valid.id=t.id
       WHERE t.workspace_id=$1 AND NOT t.is_example AND t.archived_at IS NULL AND (t.id::text=$2 OR t.name=$2)
       LIMIT 2 FOR SHARE OF t`,
        [owner.workspace.id, proposal.team],
      )
    ).rows,
    'grant_proposal_team_not_found',
  )
  const employee = exact(
    (
      await c.query<{ id: string; name: string; identityId: string }>(
        `SELECT e.id,p.name,e.identity_id AS "identityId" FROM team_employees e JOIN current_employee_profiles p ON p.id=e.id
       WHERE e.team_id=$1 AND e.status<>'retired' AND e.retirement_request IS NULL
         AND (e.id::text=$2 OR p.name=$2) LIMIT 2 FOR SHARE OF e`,
        [team.id, proposal.employee],
      )
    ).rows,
    'grant_proposal_employee_not_found',
  )
  const changes = []
  const seen = new Set<string>()
  for (const row of proposal.changes) {
    const app = exact(
      (
        await c.query<{ id: string; name: string; versionId: string }>(
          `SELECT r.id,v.definition->>'title' AS name,v.id AS "versionId" FROM team_resources r JOIN team_versions v ON v.id=r.version_id
         WHERE r.team_id=$1 AND r.kind='application' AND (r.id::text=$2 OR v.definition->>'title'=$2)
         LIMIT 2 FOR UPDATE OF r`,
          [team.id, row.application],
        )
      ).rows,
      'grant_proposal_application_not_found',
    )
    const account = exact(
      (
        await c.query<{ id: string; name: string }>(
          `SELECT id,name FROM team_accounts WHERE workspace_id=$1 AND (team_id IS NULL OR team_id=$2)
         AND kind='account' AND (id::text=$3 OR name=$3) LIMIT 2 FOR SHARE`,
          [owner.workspace.id, team.id, row.account],
        )
      ).rows,
      'grant_proposal_account_not_found',
    )
    const key = canonicalJson([app.id, account.id, row.tool])
    if (seen.has(key)) throw new HttpError(422, 'grant_proposal_duplicate')
    seen.add(key)
    const existing = (
      await c.query<{ id: string }>(
        `SELECT id FROM employee_tool_grants WHERE employee_id=$1 AND application_id=$2 AND account_id=$3 AND tool=$4
         AND revoked_at IS NULL FOR UPDATE`,
        [employee.id, app.id, account.id, row.tool],
      )
    ).rows[0]?.id
    if (row.action === 'revoke' && !existing) throw new HttpError(409, 'grant_proposal_changed')
    const mcp =
      row.action === 'grant'
        ? (await access.inspectGrant(c, owner, team.id, employee.id, app.id, account.id, row.tool))
            .mcp
        : undefined
    changes.push({
      action: row.action,
      app,
      account,
      tool: row.tool,
      existing: existing ?? null,
      mcp: mcp ?? null,
    })
  }
  const proof = sha256(
    canonicalJson({
      origin: [conversationId, messageId, sha256(Buffer.from(body))],
      team,
      employee,
      changes,
    }),
  )
  return {
    changes,
    review: {
      conversationId,
      messageId,
      proof,
      teamId: team.id,
      employeeId: employee.id,
      team: team.name,
      employee: employee.name,
      changes: changes.map((row) => ({
        action: row.action,
        application: row.app.name,
        account: row.account.name,
        tool: row.tool,
      })),
    },
  }
}

export function mountDialogueGrants(ctx: Context, access: TeamAccess) {
  const path = '/conversations/:id/messages/:message/tool-grants'
  ctx.http.route(ctx, 'GET', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const conversation = params.id!,
      message = params.message!
    return ctx.database.retryRolledBackTransaction(async (c) => {
      await requireConversation(c, owner, conversation)
      const existing = (
        await c.query<{ receipt: EmployeeGrantProposalReceipt }>(
          `SELECT receipt FROM dialogue_tool_grant_requests
         WHERE workspace_id=$1 AND conversation_id::text=$2 AND message_id::text=$3`,
          [owner.workspace.id, conversation, message],
        )
      ).rows[0]?.receipt
      if (existing) return { state: 'confirmed', receipt: existing }
      const { review } = await prepare(c, access, owner, conversation, message)
      return { state: 'review', review }
    })
  })
  ctx.http.route(ctx, 'POST', path, async ({ request, params, url }) => {
    const owner = await ctx.identity.requireOwnerView(request, url)
    const input = employeeGrantProposalInput.safeParse(await jsonBody(request))
    if (!input.success) throw new HttpError(422, 'invalid_grant_proposal')
    const conversation = params.id!,
      message = params.message!,
      { requestId, proof } = input.data
    return ctx.database.retryRolledBackTransaction(
      async (c): Promise<EmployeeGrantProposalReceipt> => {
        await requireConversation(c, owner, conversation)
        await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          owner.workspace.id + ':dialogue-tool-grants-request:' + requestId,
        ])
        await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [
          owner.workspace.id + ':dialogue-tool-grants:' + conversation + ':' + message,
        ])
        const existing = (
          await c.query<{ receipt: EmployeeGrantProposalReceipt }>(
            `SELECT receipt FROM dialogue_tool_grant_requests WHERE workspace_id=$1
           AND (request_id=$2 OR (conversation_id::text=$3 AND message_id::text=$4))`,
            [owner.workspace.id, requestId, conversation, message],
          )
        ).rows[0]?.receipt
        if (existing) {
          if (
            existing.requestId === requestId &&
            existing.proof === proof &&
            existing.conversationId === conversation &&
            existing.messageId === message
          )
            return existing
          throw new HttpError(409, 'grant_proposal_changed')
        }
        const { review, changes } = await prepare(c, access, owner, conversation, message)
        if (review.proof !== proof) throw new HttpError(409, 'grant_proposal_changed')
        for (const item of changes)
          if (item.action === 'grant')
            await access.grantIn(
              c,
              owner,
              review.teamId,
              review.employeeId,
              item.app.id,
              item.account.id,
              item.tool,
              item.mcp ?? undefined,
            )
          else await access.revokeIn(c, owner, review.teamId, review.employeeId, item.existing!)
        const receipt = { ...review, requestId }
        await c.query(
          `INSERT INTO dialogue_tool_grant_requests(workspace_id,conversation_id,message_id,request_id,receipt)
         VALUES($1,$2,$3,$4,$5)`,
          [owner.workspace.id, conversation, message, requestId, receipt],
        )
        await appendWorkbenchChange(c, owner.workspace.id, { kind: 'workChanged' })
        return receipt
      },
    )
  })
}
