import { z } from 'zod'
import {
  matchesRecordField,
  presentationSettings,
  type DashboardDisplay,
  type PresentationSettings,
  type RecordPredicate,
  type ResourceRef,
  type TeamResource,
} from './definitions.ts'

type RecordField = Extract<TeamResource, { kind: 'record-type' }>['definition']['fields'][number]
function filterFits(field: RecordField, { operator, value }: RecordPredicate) {
  if (operator === 'exists') return typeof value === 'boolean'
  const matches = (input: unknown) => input === null || matchesRecordField(field, input)
  if (operator !== 'in') return matches(value)
  return field.type !== 'multi-enum' && Array.isArray(value) && value.every(matches)
}

export function dashboardDisplayOptions(view?: TeamResource): DashboardDisplay[] {
  const options: DashboardDisplay[] = ['count', 'list', 'table']
  if (view?.kind !== 'business-view') return options
  const { measures, dimension } = view.definition
  if (measures?.length === 1) options.push('number')
  if (dimension?.bucket) options.push('line', 'bar')
  else if (dimension) {
    options.push('bar')
    if (!measures || measures.length === 1) options.push('pie')
  }
  return options
}

/** Check every available fixed dependency, whether carried in the package or already adopted by the team. */
export function viewReferenceIssue(
  resource: TeamResource,
  resolve: (ref: ResourceRef) => TeamResource | undefined,
) {
  const target = (name: string) => {
    const ref = resource.dependencies.find((d) => d.name === name)?.resource
    return ref && resolve(ref)
  }
  if (resource.kind === 'business-view') {
    const { recordType, timeField, dimension, measures } = resource.definition
    const type = target(recordType)
    if (type?.kind !== 'record-type') return
    const fields = new Map(type.definition.fields.map((f) => [f.key, f]))
    for (const filter of resource.definition.filters) {
      const field = fields.get(filter.field)
      if (field && 'values' in field && !filterFits(field, filter)) return 'invalid_view_filter'
    }
    if (typeof timeField === 'object' && fields.get(timeField.field)?.type !== 'datetime')
      return 'invalid_view_time_field'
    if (
      dimension &&
      (!fields.has(dimension.field) ||
        (fields.get(dimension.field)?.type === 'datetime') !== !!dimension.bucket)
    )
      return 'invalid_view_dimension'
    if (measures?.some((m) => m.aggregation !== 'count' && fields.get(m.field)?.type !== 'number'))
      return 'invalid_view_measure'
  }
  if (resource.kind === 'dashboard') {
    const cards = resource.definition.cards.map((card) => ({ card, view: target(card.view) }))
    if (
      cards.some(({ card, view }) => view && !dashboardDisplayOptions(view).includes(card.display))
    )
      return 'invalid_dashboard_chart'
    if (
      resource.definition.timeRange &&
      cards.every(({ view }) => view?.kind === 'business-view' && !view.definition.timeField)
    )
      return 'dashboard_time_field_missing'
  }
}

export {
  presentationSettings,
  type PresentationSettings,
  type PortablePresentation,
} from './definitions.ts'

export const previewPresentation = z.strictObject({
  expectedRevision: z.int().nonnegative(),
  settings: presentationSettings.nullable(),
})
export const savePresentation = previewPresentation.extend({
  requestId: z.uuid(),
  previewDigest: z.string().regex(/^[a-f0-9]{64}$/),
})
export type PresentationPreviewInput = z.infer<typeof previewPresentation>
export type PresentationSaveInput = z.infer<typeof savePresentation>
export interface PresentationEdition {
  revision: number
  settings: PresentationSettings | null
  createdAt: string | null
}
export interface PresentationReview {
  revision: number
  previewDigest: string
  before: PresentationSettings
  after: PresentationSettings
}
export function defaultPresentation(resource: TeamResource): PresentationSettings | null {
  switch (resource.kind) {
    case 'record-type':
      return {
        kind: resource.kind,
        fields: resource.definition.fields.map(({ key, title }) => ({ key, title })),
      }
    case 'business-view': {
      const { columns, filters, distinctBy } = resource.definition
      return { kind: resource.kind, columns, filters, distinctBy }
    }
    case 'dashboard':
      return { kind: resource.kind, cards: resource.definition.cards }
    default:
      return null
  }
}

/** An adopted package retains its exact signed definition. These choices affect only this team's read model. */
export function presentedResource(
  resource: TeamResource,
  settings?: PresentationSettings | null,
): TeamResource {
  if (settings?.kind === 'record-type' && resource.kind === 'record-type') {
    const fields = new Map(resource.definition.fields.map((field) => [field.key, field]))
    return {
      ...resource,
      definition: {
        fields: settings.fields.map(({ key, title }) => ({ ...fields.get(key)!, title })),
      },
    }
  }
  if (settings?.kind === 'business-view' && resource.kind === 'business-view') {
    const { columns, filters, distinctBy } = settings
    return { ...resource, definition: { ...resource.definition, columns, filters, distinctBy } }
  }
  if (settings?.kind === 'dashboard' && resource.kind === 'dashboard')
    return { ...resource, definition: { ...resource.definition, cards: settings.cards } }
  return resource
}

/** Validate against the adopted field catalogue and declared aliases, before preview and again at confirmation. */
export function presentationFits(
  resource: TeamResource,
  settings: PresentationSettings,
  resolve: (ref: ResourceRef) => TeamResource | undefined,
) {
  if (settings.kind === 'record-type' && resource.kind === 'record-type') {
    const fields = new Set(settings.fields.map((f) => f.key))
    return (
      settings.fields.length === fields.size &&
      resource.definition.fields.length === fields.size &&
      resource.definition.fields.every((f) => fields.has(f.key))
    )
  }
  const dependency = (alias: string) => {
    const ref = resource.dependencies.find((d) => d.name === alias)?.resource
    return ref && resolve(ref)
  }
  if (settings.kind === 'dashboard' && resource.kind === 'dashboard') {
    const views = settings.cards.map((c) => dependency(c.view))
    return (
      views.every(
        (v, i) =>
          v?.kind === 'business-view' &&
          dashboardDisplayOptions(v).includes(settings.cards[i]!.display),
      ) &&
      (!resource.definition.timeRange ||
        views.some((v) => v?.kind === 'business-view' && v.definition.timeField))
    )
  }
  if (settings.kind !== 'business-view' || resource.kind !== 'business-view') return false
  const type = dependency(resource.definition.recordType)
  if (type?.kind !== 'record-type') return false
  const fields = new Map(type.definition.fields.map((f) => [f.key, f]))
  if (
    new Set(settings.columns).size !== settings.columns.length ||
    settings.columns.some((c) => !fields.has(c))
  )
    return false
  return settings.filters.every((filter) => {
    const field = fields.get(filter.field)
    return field !== undefined && filterFits(field, filter)
  })
}
