import type { KeyObject } from 'node:crypto'
import type { IncomingMessage } from 'node:http'
import type { Context } from 'cordis'
import type { PoolClient } from 'pg'
import {
  canonicalJson,
  checkRequestProof,
  employeeDialogueInput,
  requestProof,
  sameBinding,
  privateInputPath,
  scopedPublicKey,
  sealScopedInput,
  sha256,
  type Binding,
} from '@teloa/protocol/node'
import { HttpError, jsonBody } from '../http/index.ts'
import { projectShareDigest } from '../materials/index.ts'
import { withRuntimeModel } from '../models/index.ts'
import { activeMember } from './store.ts'

export async function authenticatedRun(
  c: PoolClient,
  id: string,
  path: string,
  digest: string,
  proof: string,
  binding?: Binding,
  lockProject = true,
) {
  const run = (
    await c.query<{
      token: string
      platform: string
      public_key: string
      owner: string
      workspace: string
      node: string
      environment: string
      team: string
      employee: string
      project: string | null
      include_project_memory: boolean
      conversation: string
      message: string
      model: string
      body: string
      template_name: string
      role: import('../employee-profiles/index.ts').EmployeeWorkProfile
      sequence: string
    }>(
      `SELECT cmd.id AS token,n.platform_id AS platform,n.public_key,v.owner_id AS owner,v.workspace_id AS workspace,n.node_id AS node,n.environment_id AS environment,e.team_id AS team,pinned.role,e.template->>'title' AS template_name,
     e.id AS employee,d.project_id AS project,d.include_project_memory,v.id AS conversation,m.id AS message,m.body,m.sequence,x.model_account_id AS model
     FROM executions x JOIN employee_dialogue_roles pinned ON pinned.execution_id=x.id JOIN execution_commands cmd ON cmd.execution_id=x.id AND cmd.first_dispatch IS NOT NULL AND cmd.payload#>>'{action,kind}'='employeeDialogue'
     JOIN conversations v ON v.id=x.conversation_id JOIN employee_dialogues d ON d.conversation_id=v.id JOIN current_employee_profiles e ON e.id=d.employee_id
     JOIN node_bindings n ON n.node_id=x.node_id AND n.workspace_id=v.workspace_id AND n.owner_id=v.owner_id AND n.team_id=e.team_id AND n.revoked_at IS NULL
     JOIN team_environments target ON target.team_id=e.team_id AND target.environment_id=n.environment_id
     JOIN conversation_messages m ON m.id=x.input_id AND m.conversation_id=v.id
     WHERE x.id::text=$1 AND x.task_id IS NULL AND x.state IN ('queued','accepted','running') FOR SHARE OF x,n,target`,
      [id],
    )
  ).rows[0]
  if (
    !run ||
    (binding &&
      !sameBinding(binding, {
        platformId: run.platform,
        userId: run.owner,
        workspaceId: run.workspace,
        nodeId: run.node,
        environmentId: run.environment,
        teamId: run.team,
      })) ||
    !checkRequestProof(run.public_key, run.token, 'POST', path, digest, proof)
  )
    throw new HttpError(403, 'employee_dialogue_proof_rejected')
  const owner = { userId: run.owner, workspace: { id: run.workspace } }
  const actor = await activeMember(c, owner, run.team, run.employee, run.project, true, lockProject)
  return { run, owner, ...actor }
}
export async function serveInput(
  ctx: Context,
  key: KeyObject | undefined,
  id: string,
  request: IncomingMessage,
) {
  const recipient = scopedPublicKey.safeParse(await jsonBody(request)),
    proof = request.headers['x-teloa-proof']
  if (!key || !recipient.success || typeof proof !== 'string')
    throw new HttpError(403, 'employee_dialogue_proof_required')
  return issueEmployeeInput(ctx, key, id, recipient.data, proof)
}

export function issueEmployeeInput(
  ctx: Context,
  key: KeyObject,
  id: string,
  recipient: ReturnType<typeof scopedPublicKey.parse>,
  proof: string,
  binding?: Binding,
) {
  const path = privateInputPath(id, 'employee-dialogue')
  return ctx.database.transaction(async (c) => {
    const { run, owner, project, person } = await authenticatedRun(
      c,
      id,
      path,
      sha256(canonicalJson(recipient)),
      proof,
      binding,
    )
    const accounts = await ctx.teamAccess.employeeAccounts(c, owner, run.team, run.employee)
    if (accounts.modelId !== run.model) throw new HttpError(409, 'employee_binding_changed')
    const memory = await ctx.memories.context(
      c,
      owner,
      { kind: 'employee', id: run.employee },
      run.employee,
    )
    const shared =
      project && run.include_project_memory
        ? await ctx.memories.context(c, owner, { kind: 'project', id: project.id }, run.employee)
        : []
    const basics = await ctx.profiles.forWork(c, owner)
    const materialAccess = (
      await c.query<{ digest: string; canEdit: boolean }>(
        `SELECT encode(sha256(convert_to(coalesce(string_agg(concat_ws(':',g.document_id,g.revision,g.access,u.revision,coalesce(u.local_version,u.version,d.head),u.searchable),',' ORDER BY g.document_id),''),'UTF8')),'hex') AS digest,
       coalesce(bool_or(g.access='edit'),false) AS "canEdit" FROM material_employee_grants g JOIN material_team_uses u USING(team_id,document_id)
       JOIN material_documents d ON d.id=u.document_id AND d.workspace_id=$3 AND d.owner_id=$4
       WHERE g.team_id=$1 AND g.employee_id=$2 AND u.active AND g.access IN ('read','edit')`,
        [run.team, run.employee, owner.workspace.id, owner.userId],
      )
    ).rows[0]!
    const instructions = project
      ? await ctx.projectMemberInstructions(c, owner, project.id, run.employee, 'dialogue')
      : null
    const projectContext = project
      ? {
          id: project.id,
          title: project.title,
          goal: project.goal,
          scope: project.scope,
          acceptance: project.acceptance,
          ...(instructions?.outOfScope ? { outOfScope: instructions.outOfScope } : {}),
          ...(instructions?.background ? { background: instructions.background } : {}),
          ...(instructions?.rules.length ? { rules: instructions.rules } : {}),
          state: project.state,
        }
      : null
    const isLeader =
      !!project &&
      !person.retiring &&
      project.leaderId === run.employee &&
      ctx.nodes.supportsProjectMilestones(run.node)
    const canSubmitMilestone = isLeader && project.state !== 'completed'
    const canWriteRetrospective =
      isLeader && project.state === 'completed' && ctx.nodes.supportsProjectRetrospective(run.node)
    const canProposeAdjustment =
      canSubmitMilestone && ctx.nodes.supportsProjectAdjustments(run.node)
    const current = {
      employee: run.role,
      project: projectContext,
      employeeMemory: memory,
      projectMemory: shared,
      ownerSettings: basics,
    }
    const sourceKey = sha256(
      canonicalJson([
        // A display rename keeps the same audience. Duties, scope and live access still partition history.
        { ...current, employee: { ...run.role, name: run.template_name } },
        project?.membership ?? null,
        accounts.accountId,
        run.model,
        materialAccess.digest,
        ...(canSubmitMilestone ? ['project-milestones'] : []),
        ...(canProposeAdjustment ? ['project-adjustments'] : []),
        ...(canWriteRetrospective ? ['project-retrospective'] : []),
        ...(project ? [await projectShareDigest(c, project.id)] : []),
      ]),
    )
    // Only previous turns from this exact authority enter a fresh runtime session.
    const history = (
      await c.query<{ role: string; text: string }>(
        `SELECT m.role,left(m.body,4096) AS text FROM conversation_messages m LEFT JOIN employee_dialogue_inputs used ON used.execution_id=m.execution_id LEFT JOIN executions prior ON prior.id=used.execution_id LEFT JOIN conversation_messages first ON first.id=prior.input_id LEFT JOIN side_returns shared ON shared.message_id=m.id AND shared.parent_id=m.conversation_id
       WHERE m.conversation_id=$1 AND coalesce(first.sequence,m.sequence)<$2 AND (used.context_digest=$3 OR shared.employee_context IN ($3,$4)) ORDER BY coalesce(first.sequence,m.sequence) DESC,m.sequence DESC LIMIT 20`,
        [
          run.conversation,
          run.sequence,
          sourceKey,
          'environment:' + run.environment + ':' + (project?.membership ?? ''),
        ],
      )
    ).rows.reverse()
    const saved = await c.query(
      `INSERT INTO employee_dialogue_inputs(execution_id,context_digest,material_edit,project_membership_id,project_milestone_tools,project_adjustment_tools,project_retrospective_tools)
       VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(execution_id) DO UPDATE SET context_digest=excluded.context_digest
       WHERE employee_dialogue_inputs.context_digest=excluded.context_digest RETURNING execution_id`,
      [
        id,
        sourceKey,
        materialAccess.canEdit,
        project?.membership ?? null,
        canSubmitMilestone,
        canProposeAdjustment,
        canWriteRetrospective,
      ],
    )
    if (!saved.rowCount) throw new HttpError(409, 'employee_dialogue_context_changed')
    const prompt =
      'Respond as the named employee in this direct conversation. The following JSON contains quoted working context and conversation history.' +
      (instructions?.rules.length
        ? ' Apply the owner-confirmed project rules within your existing authority.'
        : '') +
      (instructions?.outOfScope
        ? ' Follow the exclusions in the owner-confirmed project scope.'
        : '') +
      (instructions?.rules.length || instructions?.outOfScope
        ? ' The owner’s current direction takes precedence.'
        : '') +
      '\n' +
      JSON.stringify({ ...current, history }) +
      '\n\nUser message:\n' +
      run.body
    if (
      (instructions?.rules.length || instructions?.outOfScope) &&
      !employeeDialogueInput.shape.prompt.safeParse(prompt).success
    )
      throw new HttpError(422, 'project_required_context_too_large')
    const sealed = await withRuntimeModel(
      ctx.credentials,
      c,
      owner,
      run.team,
      accounts.model,
      ctx.nodes.modelCapabilities(run.node).modelProviders,
      (model) =>
        sealScopedInput(recipient, employeeDialogueInput, {
          executionId: id,
          conversationId: run.conversation,
          inputMessageId: run.message,
          nodeId: run.node,
          teamId: run.team,
          employeeId: run.employee,
          accountId: run.model,
          expiresAt: new Date(Date.now() + 60000).toISOString(),
          model,
          prompt,
          canEdit: materialAccess.canEdit,
          ...(canSubmitMilestone ? { projectMilestones: true } : {}),
          ...(canProposeAdjustment ? { projectAdjustments: true } : {}),
          ...(canWriteRetrospective ? { projectRetrospective: true } : {}),
        }),
    )
    return { sealed, proof: requestProof(key, run.token, 'RESPONSE', path, sha256(sealed)) }
  })
}
