import {
  dashboardDisplayOptions,
  teamPackage,
  versionKey,
  resourceKey,
  presentationFits,
  type PresentationSettings,
  type ResourceRef,
  type TeamPackage,
  type TeamResource,
  type TeamHandoffRule,
} from '@teloa/protocol'
import { canonicalJson, sha256 } from '@teloa/protocol/node'
import { HttpError } from '../http/index.ts'
import { directoryReference } from '../skill-library/index.ts'

export type ResourceVersion = {
  resource: TeamResource
  digest: string
  settings?: PresentationSettings
}
export type ParsedPackage = {
  manifest: TeamPackage
  digest: string
  resources: Map<string, ResourceVersion>
}
function invalid(code: string): never {
  throw new HttpError(422, code)
}
function checkAliases(r: TeamResource) {
  const aliases = new Map(r.dependencies.map((d) => [d.name, d.resource]))
  if (aliases.size !== r.dependencies.length) invalid('duplicate_dependency_name')
  function ref(name: string, kind: ResourceRef['kind']) {
    if (aliases.get(name)?.kind !== kind) invalid('unbound_resource_reference')
  }
  switch (r.kind) {
    case 'skill': {
      const fixed = r.definition.directory
      if (
        fixed &&
        (versionKey(r) !== versionKey(directoryReference(fixed.metadata)) ||
          r.title !== fixed.metadata.title)
      )
        invalid('skill_directory_identity_mismatch')
      break
    }
    case 'material':
      if ('digest' in r.definition && sha256(r.definition.body) !== r.definition.digest)
        invalid('material_digest_mismatch')
      break
    case 'data-source':
      ref(r.definition.application, 'application')
      ref(r.definition.recordType, 'record-type')
      break
    case 'task-template':
      if (r.definition.followUpOnGaps) ref(r.definition.followUpOnGaps, 'task-template')
      break
    case 'business-view':
      ref(r.definition.recordType, 'record-type')
      if (r.definition.work) ref(r.definition.work.plan, 'plan')
      break
    case 'dashboard':
      for (const card of r.definition.cards) ref(card.view, 'business-view')
      break
    case 'business-action':
      if (
        r.definition.reviewer === 'delegated-with-mandate' &&
        (!r.definition.application || r.definition.confirmation !== 'per-call')
      )
        invalid('invalid_action_reviewer')
      if (
        r.definition.parameters &&
        new Set(r.definition.parameters.map((p) => p.key)).size !== r.definition.parameters.length
      )
        invalid('duplicate_action_parameter')
      if (r.definition.template) ref(r.definition.template, 'task-template')
      if (r.definition.application) ref(r.definition.application, 'application')
      if (
        (!r.definition.template && !r.definition.application) ||
        !!r.definition.application !== !!r.definition.tool
      )
        invalid('incomplete_business_action')
      break
    case 'plan':
      ref(r.definition.employee, 'employee-template')
      ref(r.definition.template, 'task-template')
      if ((r.definition.trigger === 'schedule') !== !!r.definition.schedule)
        invalid('invalid_plan_trigger')
      break
    case 'record-type':
      if (new Set(r.definition.fields.map((f) => f.key)).size !== r.definition.fields.length)
        invalid('duplicate_record_field')
      break
    case 'application': {
      const tools = new Map(r.definition.tools.map((t) => [t.key, t]))
      if (
        tools.size !== r.definition.tools.length ||
        r.definition.tools.some((t) => t.lookup && tools.get(t.lookup)?.action !== 'read')
      )
        invalid('invalid_application_tools')
    }
  }
}
export function validateHandoffRules(
  rules: TeamHandoffRule[],
  resources: ReadonlyMap<string, Pick<ResourceVersion, 'resource'>>,
) {
  const seen = new Set<string>()
  for (const rule of rules) {
    if (seen.has(rule.key)) invalid('duplicate_handoff_rule')
    seen.add(rule.key)
    if (
      !resources.has(versionKey(rule.sender)) ||
      (rule.when.taskTemplate && !resources.has(versionKey(rule.when.taskTemplate)))
    )
      invalid('handoff_rule_resource_missing')
    if (rule.when.recordType) {
      const record = resources.get(versionKey(rule.when.recordType))?.resource
      if (record?.kind !== 'record-type') invalid('handoff_rule_resource_missing')
      const fields = new Set(record.definition.fields.map((f) => f.key))
      if (
        [...rule.sharing.fields, ...rule.when.conditions.map((c) => c.field)].some(
          (f) => !fields.has(f),
        )
      )
        invalid('handoff_rule_field_missing')
    }
  }
}
export function parseTeamDocument(document: string): ParsedPackage {
  if (Buffer.byteLength(document) > 900000) throw new HttpError(413, 'package_too_large')
  let value: unknown
  try {
    value = JSON.parse(document)
  } catch {
    invalid('invalid_package_json')
  }
  const parsed = teamPackage.safeParse(value)
  if (!parsed.success) invalid('invalid_team_package')
  const manifest = parsed.data,
    resources = new Map<string, ResourceVersion>(),
    identities = new Set<string>()
  for (const resource of manifest.resources) {
    const key = resourceKey(resource)
    if (identities.has(key)) invalid('duplicate_resource_identity')
    identities.add(key)
    checkAliases(resource)
    resources.set(versionKey(resource), { resource, digest: sha256(canonicalJson(resource)) })
  }
  const visiting = new Set<string>(),
    done = new Set<string>()
  function visit(key: string) {
    if (done.has(key)) return
    if (visiting.has(key)) invalid('circular_resource_dependency')
    visiting.add(key)
    for (const dependency of resources.get(key)?.resource.dependencies ?? [])
      if (resources.has(versionKey(dependency.resource))) visit(versionKey(dependency.resource))
    visiting.delete(key)
    done.add(key)
  }
  for (const key of resources.keys()) visit(key)
  for (const { resource } of resources.values()) {
    const target = (name: string) => {
      const ref = resource.dependencies.find((d) => d.name === name)?.resource
      return ref && resources.get(versionKey(ref))?.resource
    }
    if (resource.kind === 'business-view' && typeof resource.definition.timeField === 'object') {
      const type = target(resource.definition.recordType),
        field = resource.definition.timeField.field
      if (
        type?.kind === 'record-type' &&
        !type.definition.fields.some((f) => f.key === field && f.type === 'datetime')
      )
        invalid('invalid_view_time_field')
    }
    if (resource.kind === 'business-view' && resource.definition.dimension) {
      const type = target(resource.definition.recordType)
      const { field, bucket } = resource.definition.dimension
      if (type?.kind === 'record-type') {
        const declared = type.definition.fields.find((f) => f.key === field)
        if (!declared || (declared.type === 'datetime') !== !!bucket)
          invalid('invalid_view_dimension')
      }
    }
    if (
      resource.kind === 'dashboard' &&
      resource.definition.cards.some((card) => {
        const view = target(card.view)
        return view && !dashboardDisplayOptions(view).includes(card.display)
      })
    )
      invalid('invalid_dashboard_chart')
    if (
      resource.kind === 'dashboard' &&
      resource.definition.timeRange &&
      resource.definition.cards.every((c) => {
        const view = target(c.view)
        return view?.kind === 'business-view' && !view.definition.timeField
      })
    )
      invalid('dashboard_time_field_missing')
  }
  for (const { resource, settings } of manifest.presentations ?? []) {
    const entry = resources.get(versionKey(resource))
    if (
      !entry ||
      entry.settings ||
      !presentationFits(entry.resource, settings, (ref) => resources.get(versionKey(ref))?.resource)
    )
      invalid('invalid_team_presentation')
    entry.settings = settings
  }
  validateHandoffRules(manifest.handoffs ?? [], resources)
  return { manifest, resources, digest: sha256(document) }
}
