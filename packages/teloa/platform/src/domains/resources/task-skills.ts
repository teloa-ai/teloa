import type { PoolClient } from 'pg'
import type { ResourceRef, TaskSkill, TaskSkillDirectory } from '@teloa/protocol'
import { skillPageCharacters, type SkillPassage, type SkillRead } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'

/** A task keeps the template version used at dispatch. A receiver in another team never inherits its skills. */
export async function templateSkills(client: PoolClient, team: string, templateVersion: string) {
  const { rows } = await client.query<{
    required: boolean
    reference: ResourceRef
    skill: TaskSkill | null
    program: boolean | null
  }>(
    `SELECT (d.ref->>'required')::boolean AS required,d.ref->'resource' AS reference,
     v.definition->'definition' ? 'program' AS program,
     CASE WHEN v.id IS NOT NULL THEN jsonb_build_object(
       'resourceId',s.id,'source',v.source,'key',v.resource_key,'version',v.version,'digest',v.digest,
       'title',v.definition->>'title','stepCount',jsonb_array_length(v.definition#>'{definition,steps}')) END AS skill
     FROM team_versions t CROSS JOIN LATERAL jsonb_array_elements(t.definition->'dependencies') WITH ORDINALITY AS d(ref,ord)
     LEFT JOIN team_resources s ON s.team_id=$1 AND s.kind='skill'
       AND s.source=d.ref#>>'{resource,source}' AND s.resource_key=d.ref#>>'{resource,key}'
     LEFT JOIN team_versions v ON v.id=s.version_id AND v.version=d.ref#>>'{resource,version}'
     WHERE t.id=$2 AND t.kind='task-template' AND d.ref#>>'{resource,kind}'='skill' ORDER BY d.ord`,
    [team, templateVersion],
  )
  const current = new Map<string, TaskSkill>()
  const unavailable = new Map<string, TaskSkillDirectory['unavailable'][number]>()
  let required = false
  for (const row of rows) {
    if (!row.skill || row.program) {
      const { source, key, version } = row.reference
      const id = JSON.stringify([source, key, version])
      unavailable.set(id, {
        source,
        key,
        version,
        title: row.skill?.title ?? key,
        required: row.required || unavailable.get(id)?.required === true,
        reason: row.program ? 'skill_program_unavailable' : 'task_skill_unavailable',
      })
      continue
    }
    required ||= row.required
    current.set(row.skill.resourceId, row.skill)
  }
  return { required, items: [...current.values()], unavailable: [...unavailable.values()] }
}

export async function skillStep(
  client: PoolClient,
  team: string,
  templateVersion: string,
  call: SkillRead,
): Promise<SkillPassage> {
  const edition = (
    await client.query<{ title: string; text: string | null; count: number }>(
      `SELECT v.definition->>'title' AS title,(v.definition#>'{definition,steps}')->>($5::int - 1) AS text,
        jsonb_array_length(v.definition#>'{definition,steps}') AS count
        FROM team_resources r JOIN team_versions v ON v.id=r.version_id
        WHERE r.id=$1 AND r.team_id=$2 AND r.kind='skill' AND v.version=$3 AND v.digest=$4
          AND NOT (v.definition->'definition' ? 'program')
          AND EXISTS (SELECT 1 FROM team_versions t CROSS JOIN LATERAL jsonb_array_elements(t.definition->'dependencies') d(ref)
            WHERE t.id=$6 AND t.kind='task-template' AND d.ref->'resource' =
              jsonb_build_object('kind','skill','source',r.source,'key',r.resource_key,'version',v.version))
          FOR SHARE OF r,v`,
      [call.resourceId, team, call.version, call.digest, call.step, templateVersion],
    )
  ).rows[0]
  if (!edition) throw new HttpError(404, 'task_skill_unavailable')
  if (!edition.text) throw new HttpError(416, 'skill_step_unavailable')
  // Offsets count Unicode code points so a page cannot split a supplementary character.
  const characters = Array.from(edition.text)
  if (call.offset >= characters.length) throw new HttpError(416, 'skill_step_unavailable')
  const end = Math.min(characters.length, call.offset + skillPageCharacters)
  const next =
    end < characters.length
      ? { step: call.step, offset: end }
      : call.step < edition.count
        ? { step: call.step + 1, offset: 0 }
        : null
  return { ...call, title: edition.title, text: characters.slice(call.offset, end).join(''), next }
}
