import type { PoolClient } from 'pg'
import {
  presentationFits,
  versionKey,
  type DraftFilePreview,
  type ResourceRef,
  type TeamPackage,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { inspectPortableExport, parseTeamDocument } from '../catalog/index.ts'
import { HttpError } from '../http/index.ts'
import { reference } from '../resources/index.ts'
import type { TeamScope } from '../teams/index.ts'
import { history } from './store.ts'

/** Read only the owner's saved definition. No runtime bindings, documents or employee accounts are resolved for an export. */
export async function buildDraftFile(
  c: PoolClient,
  owner: TeamScope,
  id: string,
  revision: number,
  selected: ResourceRef[],
) {
  const row = await history(c, owner, id, 0, revision)
  const { manifest, resources } = parseTeamDocument(row.document)
  const keep = new Set(selected.map(versionKey))
  if (keep.size !== selected.length || [...keep].some((k) => !resources.has(k)))
    throw new HttpError(422, 'invalid_draft_file_selection')
  const includes = (ref: ResourceRef) => keep.has(versionKey(ref))
  const chosen = manifest.resources.filter(includes)
  const missing: DraftFilePreview['missing'] = chosen.flatMap((r) => {
    const absent = new Map<string, DraftFilePreview['missing'][number]>()
    for (const d of r.dependencies) {
      const key = versionKey(d.resource)
      if (!includes(d.resource) && (!absent.has(key) || d.required))
        absent.set(key, { resource: d.resource, neededBy: reference(r), required: d.required })
    }
    return [...absent.values()]
  })
  const handoffs = manifest.handoffs?.filter((rule) =>
    [rule.sender, rule.when.recordType, rule.when.taskTemplate].every(
      (ref) => !ref || includes(ref),
    ),
  )
  const omittedPresentations: ResourceRef[] = []
  const presentations = manifest.presentations?.filter(({ resource, settings }) => {
    if (!includes(resource)) return false
    if (
      presentationFits(resources.get(versionKey(resource))!.resource, settings, (ref) =>
        includes(ref) ? resources.get(versionKey(ref))?.resource : undefined,
      )
    )
      return true
    omittedPresentations.push(resource)
    return false
  })
  const omittedHandoffs = (manifest.handoffs ?? [])
    .filter((rule) => !handoffs?.includes(rule))
    .map((rule) => rule.title)
  // A selected subset gets its own package identity; the original resource names and versions travel intact.
  const partial = chosen.length !== manifest.resources.length
  const subset = partial
    ? {
        source: 'community',
        key:
          'selection-' +
          sha256(
            canonicalJson({
              source: manifest.source,
              key: manifest.key,
              selected: [...keep].sort(),
            }),
          ).slice(0, 32),
      }
    : {}
  const pkg: TeamPackage = {
    format: manifest.format,
    source: manifest.source,
    key: manifest.key,
    version: manifest.version,
    title: manifest.title,
    description: manifest.description,
    ...subset,
    resources: chosen,
    ...(handoffs?.length ? { handoffs } : {}),
    ...(presentations?.length ? { presentations } : {}),
  }
  inspectPortableExport(pkg)
  const document = canonicalJson(pkg) + '\n',
    parsed = parseTeamDocument(document)
  const preview: DraftFilePreview = {
    revision,
    source: pkg.source,
    key: pkg.key,
    title: pkg.title,
    description: pkg.description,
    version: pkg.version,
    bytes: Buffer.byteLength(document),
    digest: parsed.digest,
    filename: pkg.key + '-' + pkg.version.slice(0, 96) + '.teloa.json',
    resources: [...parsed.resources.values()].map(({ resource, digest }) => ({
      ...resource,
      digest,
    })),
    ...(handoffs?.length ? { handoffs } : {}),
    ...(presentations?.length ? { presentations } : {}),
    missing,
    omittedHandoffs,
    omittedPresentations,
  }
  return { preview, document }
}
