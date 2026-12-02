import { randomUUID } from 'node:crypto'
import type { PoolClient } from 'pg'
import type { Context } from 'cordis'
import {
  versionKey,
  resourceKey,
  defaultPresentation,
  viewReferenceIssue,
  type PresentationSettings,
  type ResourceRef,
  type TeamResource,
} from '@teloa/protocol'
import { canonicalJson } from '@teloa/protocol/node'
import type { ParsedPackage, ResourceVersion } from '../catalog/index.ts'
import { HttpError } from '../http/index.ts'

export type Adopted = {
  id: string
  versionId: string
  digest: string
  version: string
  resource: TeamResource
  settings: PresentationSettings | null
  settingsRevision: number
  enabled: boolean
  detachedAt?: Date | null
}
export { templateSkills, skillStep } from './task-skills.ts'
export { bindSkillDirectory } from './skill-directories.ts'
export { programExecutionHost } from './program-execution-host.ts'
export {
  currentProgramPermission,
  mountProgramPermissionRoutes,
  type ProgramPermissionSubject,
} from './program-permissions.ts'
export type DependencyGap = { required: boolean; resource: ResourceRef; neededBy: ResourceRef }
export type ResourcePlan = {
  chosen: ResourceVersion[]
  missing: DependencyGap[]
  unavailablePlugins: ResourceRef[]
  conflicts: ResourceRef[]
  reused: ResourceRef[]
}
export function reference(resource: ResourceRef): ResourceRef {
  return {
    kind: resource.kind,
    source: resource.source,
    key: resource.key,
    version: resource.version,
  }
}
async function adopted(
  client: PoolClient,
  teamId: string,
  includeDetached = false,
): Promise<Adopted[]> {
  const { rows } = await client.query<Adopted>(
    `SELECT r.id,v.id AS "versionId",v.digest,v.version,v.definition AS resource,r.enabled,s.settings,coalesce(s.revision,0) AS "settingsRevision",
         r.skill_detached_at AS "detachedAt"
  FROM team_resources r JOIN team_versions v ON v.id=r.version_id
  LEFT JOIN LATERAL (SELECT revision,settings FROM team_resource_presentations WHERE resource_id=r.id ORDER BY revision DESC LIMIT 1) s ON true
  WHERE r.team_id=$1 AND ($2::boolean OR r.skill_detached_at IS NULL) ORDER BY r.source,r.kind,r.resource_key`,
    [teamId, includeDetached],
  )
  return rows.map(({ detachedAt, ...active }) =>
    includeDetached && detachedAt ? { ...active, detachedAt } : active,
  )
}
export class TeamResources {
  adopted = adopted
  async plan(
    client: PoolClient,
    bundle: ParsedPackage,
    teamId: string | null,
    selected?: ResourceRef[],
  ): Promise<ResourcePlan> {
    const existing = new Map(
      (teamId ? await adopted(client, teamId, true) : []).map((r) => [resourceKey(r.resource), r]),
    )
    const plan: ResourcePlan = {
        chosen: [],
        missing: [],
        conflicts: [],
        reused: [],
        unavailablePlugins: [],
      },
      unseen = new Set<string>()
    const chosen = new Map<string, ResourceVersion>(),
      conflicts = new Map<string, ResourceRef>(),
      unavailablePlugins = new Map<string, ResourceRef>()
    const include = (ref: ResourceRef, neededBy: ResourceRef, required: boolean) => {
      const key = versionKey(ref),
        entry = bundle.resources.get(key),
        prior = existing.get(resourceKey(ref)),
        seen = chosen.get(resourceKey(ref))
      if (ref.kind === 'extension' && (required || entry))
        unavailablePlugins.set(key, reference(ref))
      if (
        (prior &&
          (prior.version !== ref.version ||
            (entry && prior.digest !== entry.digest) ||
            (entry?.settings &&
              canonicalJson(prior.settings ?? defaultPresentation(prior.resource)) !==
                canonicalJson(entry.settings)))) ||
        (seen && versionKey(seen.resource) !== key)
      ) {
        conflicts.set(key, ref)
        return
      }
      if (!entry) {
        if (!prior || prior.detachedAt)
          plan.missing.push({ required, resource: reference(ref), neededBy: reference(neededBy) })
        return
      }
      if (unseen.has(key)) return
      unseen.add(key)
      for (const edge of entry.resource.dependencies) {
        const installed = existing.get(resourceKey(edge.resource))
        if (edge.required || !selected || (installed && !installed.detachedAt))
          include(edge.resource, entry.resource, edge.required)
        else if (!bundle.resources.has(versionKey(edge.resource)))
          plan.missing.push({
            required: false,
            resource: edge.resource,
            neededBy: reference(entry.resource),
          })
      }
      if (prior && !prior.detachedAt) plan.reused.push(reference(ref))
      chosen.set(resourceKey(ref), entry)
    }
    if (selected && selected.some((ref) => !bundle.resources.has(versionKey(ref))))
      throw new HttpError(422, 'selected_resource_missing')
    for (const r of selected ?? bundle.manifest.resources) include(r, r, true)
    plan.chosen = [...chosen.values()]
    plan.unavailablePlugins = [...unavailablePlugins.values()]
    const versions = await client.query<{
      source: string
      kind: ResourceRef['kind']
      key: string
      version: string
      digest: string
    }>(
      `SELECT v.source,v.kind,v.resource_key AS key,v.version,v.digest
      FROM team_versions v JOIN jsonb_to_recordset($1::jsonb) r(source text,kind text,key text,version text) ON (v.source,v.kind,v.resource_key,v.version)=(r.source,r.kind,r.key,r.version)`,
      [JSON.stringify(plan.chosen.map((e) => reference(e.resource)))],
    )
    for (const row of versions.rows)
      if (chosen.get(resourceKey(row))?.digest !== row.digest)
        conflicts.set(versionKey(row), reference(row))
    plan.conflicts = [...conflicts.values()]
    if (teamId && !plan.conflicts.length) {
      const resolve = (ref: ResourceRef) => {
        const prior = existing.get(resourceKey(ref))
        const match =
          chosen.get(resourceKey(ref))?.resource ??
          (prior?.detachedAt ? undefined : prior?.resource)
        return match && versionKey(match) === versionKey(ref) ? match : undefined
      }
      for (const { resource } of plan.chosen) {
        const issue = viewReferenceIssue(resource, resolve)
        if (issue) throw new HttpError(422, issue)
      }
    }
    return plan
  }
  async adopt(client: PoolClient, teamId: string, preparationId: string, entry: ResourceVersion) {
    const resource = entry.resource
    const version = await client.query<{ id: string }>(
      `INSERT INTO team_versions(id,source,kind,resource_key,version,digest,definition) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(source,kind,resource_key,version) DO UPDATE SET digest=team_versions.digest WHERE team_versions.digest=EXCLUDED.digest RETURNING id`,
      [
        randomUUID(),
        resource.source,
        resource.kind,
        resource.key,
        resource.version,
        entry.digest,
        resource,
      ],
    )
    if (!version.rowCount) throw new HttpError(409, 'resource_version_conflict')
    const adopted = await client.query<{ id: string }>(
      `INSERT INTO team_resources(id,team_id,version_id,preparation_id,source,kind,resource_key) VALUES($1,$2,$3,$4,$5,$6,$7)
      ON CONFLICT(team_id,source,kind,resource_key) DO UPDATE SET skill_detached_at=NULL
      WHERE team_resources.skill_detached_at IS NOT NULL AND team_resources.version_id=EXCLUDED.version_id
      RETURNING id`,
      [
        randomUUID(),
        teamId,
        version.rows[0]!.id,
        preparationId,
        resource.source,
        resource.kind,
        resource.key,
      ],
    )
    if (adopted.rowCount && entry.settings)
      await client.query(
        'INSERT INTO team_resource_presentations(resource_id,revision,settings) VALUES($1,1,$2) ON CONFLICT(resource_id,revision) DO NOTHING',
        [adopted.rows[0]!.id, entry.settings],
      )
    if (adopted.rowCount && resource.kind === 'employee-template')
      await client.query(
        'INSERT INTO team_employees(id,team_id,resource_id,identity_id,name) VALUES($1,$2,$3,$4,$5)',
        [randomUUID(), teamId, adopted.rows[0]!.id, randomUUID(), resource.title],
      )
    return { version: version.rows[0]!.id, added: !!adopted.rowCount }
  }
}
declare module 'cordis' {
  interface Context {
    teamResources: TeamResources
  }
}
export function resourcesPlugin(ctx: Context) {
  ctx.set('teamResources', new TeamResources())
}
