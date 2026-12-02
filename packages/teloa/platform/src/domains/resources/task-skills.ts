import type { PoolClient } from 'pg'
import type { Context } from 'cordis'
import type { LocalSkillFile, ResourceRef, TaskSkill, TaskSkillDirectory } from '@teloa/protocol'
import { skillPageCharacters, type SkillPassage, type SkillRead } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { readEditionFile } from '../skill-library/index.ts'

/** A task keeps the template version used at dispatch. A receiver in another team never inherits its skills. */
export async function templateSkills(client: PoolClient, team: string, templateVersion: string) {
  const { rows } = await client.query<{
    required: boolean
    reference: ResourceRef
    skill: TaskSkill | null
    program: boolean | null
    unbound: boolean
  }>(
    `SELECT (d.ref->>'required')::boolean AS required,d.ref->'resource' AS reference,
     v.definition->'definition' ? 'program' AS program,
     (v.definition->'definition' ? 'directory' AND b.edition_id IS NULL) AS unbound,
     CASE WHEN v.id IS NOT NULL THEN jsonb_build_object(
       'resourceId',s.id,'source',v.source,'key',v.resource_key,'version',v.version,'digest',v.digest,
       'title',v.definition->>'title','stepCount',CASE WHEN b.edition_id IS NULL
          THEN jsonb_array_length(v.definition#>'{definition,steps}') ELSE 1 END)
       || CASE WHEN b.edition_id IS NULL THEN '{}'::jsonb
          ELSE jsonb_build_object('files',jsonb_array_length(b.files)) END END AS skill
     FROM team_versions t CROSS JOIN LATERAL jsonb_array_elements(t.definition->'dependencies') WITH ORDINALITY AS d(ref,ord)
     LEFT JOIN team_resources s ON s.team_id=$1 AND s.kind='skill'
       AND s.skill_detached_at IS NULL
       AND s.source=d.ref#>>'{resource,source}' AND s.resource_key=d.ref#>>'{resource,key}'
     LEFT JOIN team_versions v ON v.id=s.version_id AND v.version=d.ref#>>'{resource,version}'
     LEFT JOIN bound_team_skill_directories b ON b.resource_id=s.id AND b.team_id=$1 AND v.id IS NOT NULL
     WHERE t.id=$2 AND t.kind='task-template' AND d.ref#>>'{resource,kind}'='skill' ORDER BY d.ord`,
    [team, templateVersion],
  )
  const current = new Map<string, TaskSkill>()
  const unavailable = new Map<string, TaskSkillDirectory['unavailable'][number]>()
  let required = false
  let requiredDirectory = false
  for (const row of rows) {
    if (!row.skill || row.program || row.unbound) {
      const { source, key, version } = row.reference
      const id = JSON.stringify([source, key, version])
      unavailable.set(id, {
        source,
        key,
        version,
        title: row.skill?.title ?? key,
        required: row.required || unavailable.get(id)?.required === true,
        reason: row.unbound
          ? 'skill_directory_unbound'
          : row.program
            ? 'skill_program_unavailable'
            : 'task_skill_unavailable',
      })
      continue
    }
    required ||= row.required
    requiredDirectory ||= row.required && row.skill.files !== undefined
    current.set(row.skill.resourceId, row.skill)
  }
  return {
    required,
    requiredDirectory,
    items: [...current.values()],
    unavailable: [...unavailable.values()],
  }
}

export async function skillStep(
  ctx: Context,
  client: PoolClient,
  team: string,
  templateVersion: string,
  call: SkillRead,
): Promise<SkillPassage> {
  const edition = (
    await client.query<{
      title: string
      text: string | null
      count: number
      directory: boolean
      edition_id: string | null
      files: LocalSkillFile[] | null
    }>(
      `SELECT v.definition->>'title' AS title,(v.definition#>'{definition,steps}')->>($5::int - 1) AS text,
        jsonb_array_length(v.definition#>'{definition,steps}') AS count,
        v.definition->'definition' ? 'directory' AS directory,b.edition_id,b.files
        FROM team_resources r JOIN team_versions v ON v.id=r.version_id
        LEFT JOIN bound_team_skill_directories b ON b.resource_id=r.id AND b.team_id=r.team_id
        WHERE r.id=$1 AND r.team_id=$2 AND r.kind='skill' AND v.version=$3 AND v.digest=$4
          AND r.skill_detached_at IS NULL
          AND NOT (v.definition->'definition' ? 'program')
          AND EXISTS (SELECT 1 FROM team_versions t CROSS JOIN LATERAL jsonb_array_elements(t.definition->'dependencies') d(ref)
            WHERE t.id=$6 AND t.kind='task-template' AND d.ref->'resource' =
              jsonb_build_object('kind','skill','source',r.source,'key',r.resource_key,'version',v.version))
          FOR SHARE OF r,v`,
      [call.resourceId, team, call.version, call.digest, call.step, templateVersion],
    )
  ).rows[0]
  if (!edition) throw new HttpError(404, 'task_skill_unavailable')
  if (edition.directory) {
    if (!edition.edition_id || !edition.files) throw new HttpError(404, 'task_skill_unavailable')
    return readDirectory(ctx, call, edition.title, edition.edition_id, edition.files)
  }
  if (call.section) throw new HttpError(404, 'task_skill_unavailable')
  if (!edition.text) throw new HttpError(416, 'skill_step_unavailable')
  return textPage(call, edition.title, edition.text, edition.count)
}

function textPage(call: SkillRead, title: string, text: string, steps: number): SkillPassage {
  // Offsets count Unicode code points so a page cannot split a supplementary character.
  let index = 0,
    consumed = 0
  const page: string[] = []
  for (const character of text) {
    if (index >= call.offset) page.push(character)
    consumed += character.length
    index++
    if (page.length === skillPageCharacters) break
  }
  if (call.offset !== 0 && !page.length) throw new HttpError(416, 'skill_step_unavailable')
  const next =
    consumed < text.length
      ? {
          step: call.step,
          offset: index,
          ...(call.section === 'file' ? { section: call.section, path: call.path! } : {}),
        }
      : call.step < steps
        ? { step: call.step + 1, offset: 0 }
        : null
  return { ...call, title, text: page.join(''), next }
}

async function readDirectory(
  ctx: Context,
  call: SkillRead,
  title: string,
  id: string,
  files: LocalSkillFile[],
): Promise<SkillPassage> {
  if (call.step !== 1) throw new HttpError(416, 'skill_step_unavailable')
  if (call.section === 'files') {
    if (call.offset >= files.length) throw new HttpError(416, 'skill_step_unavailable')
    const page = files.slice(call.offset, call.offset + 4),
      end = call.offset + page.length
    return {
      ...call,
      title,
      text: JSON.stringify(page),
      encoding: 'json',
      next: end < files.length ? { step: 1, offset: end, section: 'files' } : null,
    }
  }
  const index = files.findIndex((f) => f.path === (call.path ?? 'SKILL.md'))
  if (index === -1) throw new HttpError(404, 'task_skill_unavailable')
  const { bytes } = await readEditionFile(ctx, id, files, index)
  let decoded: string | undefined
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    if (files[index]!.path === 'SKILL.md' || !text.includes('\0')) decoded = text
  } catch {
    /* Binary attachments retain their exact bytes. */
  }
  if (decoded !== undefined) return { ...textPage(call, title, decoded, 1), encoding: 'utf8' }
  if (!call.path) throw new HttpError(409, 'invalid_skill_text')
  if (call.offset >= bytes.length) throw new HttpError(416, 'skill_step_unavailable')
  const end = Math.min(bytes.length, call.offset + 3000)
  return {
    ...call,
    title,
    encoding: 'base64',
    text: bytes.subarray(call.offset, end).toString('base64'),
    next: end < bytes.length ? { step: 1, offset: end, section: 'file', path: call.path } : null,
  }
}
