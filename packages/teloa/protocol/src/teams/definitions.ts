import { z } from 'zod'
import { credentialMaterial } from '../models/providers.ts'
import { marketPublication } from './market-publications.ts'
import { marketTaxonomy } from './market-categories.ts'
import { fixedSkillDirectory } from './local-skills.ts'
import { mcpToolName } from './mcp.ts'
import { applicationScopes } from './application-oauth.ts'
import { managedApplicationProgram } from './application-program.ts'
import { applicationCliOperation, validCliOptions } from './application-cli.ts'
import { packageName, fixedVersion as version } from './package-identity.ts'
import { materialContent, materialFormat } from '../materials/index.ts'
import { dashboardTimeRange } from '../records/time-range.ts'

const key = z.string().regex(/^[a-z][a-z0-9._-]{0,95}$/)
const title = z.string().trim().min(1).max(240)
const text = z.string().trim().min(1).max(32000)
export const resourceKinds = [
  'employee-template',
  'skill',
  'material',
  'application',
  'data-source',
  'record-type',
  'business-view',
  'business-action',
  'dashboard',
  'task-template',
  'plan',
  'extension',
] as const
export const resourceKind = z.enum(resourceKinds)
export const resourceRef = z.strictObject({ kind: resourceKind, source: key, key, version })
export type ResourceRef = z.infer<typeof resourceRef>
export const resourceKey = (r: ResourceRef) => [r.source, r.kind, r.key].join('/')
export const versionKey = (r: ResourceRef) => resourceKey(r) + '@' + r.version
const dependency = z.strictObject({ name: key, resource: resourceRef, required: z.boolean() })
const identity = { source: key, key, version, title, description: text }
const common = { ...identity, dependencies: z.array(dependency).max(100) }
const simpleField = z.strictObject({
  key,
  title,
  type: z.enum(['text', 'number', 'boolean', 'datetime', 'list']),
  required: z.boolean(),
})
const choiceField = simpleField.extend({
  type: z.enum(['enum', 'multi-enum']),
  values: z
    .array(
      z
        .string()
        .min(1)
        .max(80)
        .refine((option) => option === option.trim()),
    )
    .min(2)
    .max(32)
    .refine((options) => options.length === new Set(options).size),
})
const referenceField = simpleField.extend({
  type: z.enum(['reference', 'multi-reference']),
  referenceType: key,
})
const factId = z.uuid()
export const recordFields = z
  .array(z.discriminatedUnion('type', [simpleField, choiceField, referenceField]))
  .min(1)
  .max(128)
const fieldValue = z.union([z.string().max(1024), z.number(), z.boolean(), z.null()])
const predicate = z.strictObject({
  field: key,
  operator: z.enum(['eq', 'ne', 'in', 'exists']),
  value: z.union([fieldValue, z.array(fieldValue).max(64)]),
})
const columns = z.array(key).max(64)
const distinctBy = z.enum(['record', 'version'])
export const timeBucket = z.enum(['hour', 'day', 'week', 'month'])
export type BusinessTimeBucket = z.infer<typeof timeBucket>
export const measure = z.discriminatedUnion('aggregation', [
  z.strictObject({ id: key, label: title, aggregation: z.literal('count') }),
  z.strictObject({
    id: key,
    label: title,
    aggregation: z.enum(['sum', 'avg', 'min', 'max']),
    field: key,
  }),
])
export type BusinessViewMeasure = z.infer<typeof measure>
export const dashboardDisplay = z.enum(['count', 'number', 'list', 'table', 'bar', 'pie', 'line'])
export type DashboardDisplay = z.infer<typeof dashboardDisplay>
export const cardLayout = z
  .strictObject({
    x: z.int().min(0).max(11),
    y: z
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER - 12),
    w: z.int().min(1).max(12),
    h: z.int().min(1).max(12),
  })
  .refine((cell) => cell.x + cell.w <= 12, 'Card extends beyond the twelve-column grid')
export type DashboardCardLayout = z.infer<typeof cardLayout>
const cards = z
  .array(
    z.strictObject({
      title,
      view: key,
      display: dashboardDisplay,
      layout: cardLayout.optional(),
    }),
  )
  .min(1)
  .max(64)
  .superRefine((rows, ctx) => {
    const placed: DashboardCardLayout[] = []
    for (const [index, card] of rows.entries()) {
      const cell = card.layout
      if (!cell) continue
      if (
        placed.some(
          (other) =>
            cell.x < other.x + other.w &&
            other.x < cell.x + cell.w &&
            cell.y < other.y + other.h &&
            other.y < cell.y + cell.h,
        )
      )
        ctx.addIssue({
          code: 'custom',
          path: [index, 'layout'],
          message: 'Cards overlap in the dashboard grid',
        })
      placed.push(cell)
    }
  })
export const presentationSettings = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('record-type'),
    fields: z.array(z.strictObject({ key, title })).min(1).max(128),
  }),
  z.strictObject({
    kind: z.literal('business-view'),
    columns,
    filters: z.array(predicate).max(64),
    distinctBy,
  }),
  z.strictObject({ kind: z.literal('dashboard'), cards }),
])
export type PresentationSettings = z.infer<typeof presentationSettings>
const portablePresentation = z.strictObject({
  resource: resourceRef,
  settings: presentationSettings,
})
export type PortablePresentation = z.infer<typeof portablePresentation>
const steps = z.array(text).min(1).max(100)
export type RecordPredicate = z.infer<typeof predicate>
const tool = z.strictObject({
  key: mcpToolName,
  title,
  action: z.enum(['read', 'write']),
  lookup: mcpToolName.optional(),
  cli: applicationCliOperation.optional(),
})
const binding = z.enum(['none', 'bearer', 'environment', 'local-account', 'oauth'])
export const dataSourceMapping = z.strictObject({
  application: key,
  recordType: key,
  readTool: key,
  history: z.enum(['queryable', 'push-only']),
  externalId: key,
  changedAt: key.optional(),
  withdrawn: key.optional(),
  mapping: z.record(key, key),
})
export const resourceDefinition = z.discriminatedUnion('kind', [
  z.strictObject({
    ...common,
    kind: z.literal('employee-template'),
    definition: z.strictObject({ duties: text, scope: text, needsModel: z.boolean() }),
  }),
  z.strictObject({
    ...common,
    kind: z.literal('skill'),
    definition: z
      .strictObject({
        steps: z.array(text).max(100),
        directory: fixedSkillDirectory.optional(),
        program: z
          .strictObject({ artifact: key, digest: z.string().regex(/^[a-f0-9]{64}$/) })
          .optional(),
      })
      .refine((value) =>
        value.directory ? value.steps.length === 0 && !value.program : value.steps.length > 0,
      ),
  }),
  z.strictObject({
    ...common,
    kind: z.literal('material'),
    definition: z.union([
      z.strictObject({ format: materialFormat, body: text }),
      z.strictObject({
        format: materialFormat,
        body: materialContent,
        digest: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    ]),
  }),
  z.strictObject({
    ...common,
    kind: z.literal('application'),
    definition: z
      .strictObject({
        transport: z.enum(['http', 'mcp', 'cli']),
        mcpTransport: z.enum(['streamable-http', 'stdio']).optional(),
        program: managedApplicationProgram.optional(),
        authentication: binding,
        oauthScopes: applicationScopes.optional(),
        tools: z.array(tool).max(100),
      })
      .refine(
        (d) =>
          (d.transport === 'mcp' || d.mcpTransport === undefined) &&
          (!d.program || d.transport === 'cli' || d.mcpTransport === 'stdio') &&
          d.tools.every(
            (t) =>
              !t.cli ||
              (d.transport === 'cli' && !!d.program && validCliOptions(d.program.args, t.cli)),
          ) &&
          (d.oauthScopes === undefined || d.authentication === 'oauth') &&
          (d.authentication !== 'oauth' || (d.transport !== 'cli' && d.mcpTransport !== 'stdio')) &&
          (d.tools.length > 0 ||
            (d.transport === 'mcp' && (d.mcpTransport === 'streamable-http' || !!d.program))) &&
          (d.transport === 'mcp' ||
            d.tools.every(
              (t) => key.safeParse(t.key).success && (!t.lookup || key.safeParse(t.lookup).success),
            )),
      ),
  }),
  z.strictObject({
    ...common,
    kind: z.literal('data-source'),
    definition: dataSourceMapping,
  }),
  z.strictObject({
    ...common,
    kind: z.literal('record-type'),
    definition: z.strictObject({ fields: recordFields }),
  }),
  z.strictObject({
    ...common,
    kind: z.literal('business-view'),
    definition: z.strictObject({
      recordType: key,
      filters: z.array(predicate).max(64),
      columns,
      distinctBy,
      measures: z
        .array(measure)
        .min(1)
        .max(4)
        .refine((items) => new Set(items.map((item) => item.id)).size === items.length)
        .optional(),
      dimension: z
        .strictObject({
          field: key,
          bucket: timeBucket.optional(),
          limit: z.int().min(1).max(50).optional(),
        })
        .optional(),
      timeField: z
        .union([z.literal('source'), z.literal('observed'), z.strictObject({ field: key })])
        .optional(),
      work: z
        .strictObject({
          plan: key,
          match: z.enum(['related-rounds', 'current-round-awaiting-report', 'open-follow-up']),
        })
        .optional(),
    }),
  }),
  z.strictObject({
    ...common,
    kind: z.literal('business-action'),
    definition: z.strictObject({
      template: key.optional(),
      application: key.optional(),
      tool: mcpToolName.optional(),
      confirmation: z.enum(['per-call', 'inherited']),
      reviewer: z.enum(['owner', 'delegated-with-mandate']).optional(),
      parameters: z.array(simpleField).min(1).max(128).optional(),
      conditions: z.array(predicate).max(32).optional(),
    }),
  }),
  z.strictObject({
    ...common,
    kind: z.literal('dashboard'),
    definition: z.strictObject({ cards, timeRange: dashboardTimeRange.optional() }),
  }),
  z.strictObject({
    ...common,
    kind: z.literal('task-template'),
    definition: z.strictObject({
      objective: text,
      followUpOnGaps: key.optional(),
      steps,
      deliverables: z.array(text).min(1).max(64),
      verification: z
        .strictObject({
          sourceVersion: z.literal(true).optional(),
          minimumEvidence: z.int().min(1).max(64).optional(),
        })
        .refine((checks) => checks.sourceVersion === true || checks.minimumEvidence !== undefined)
        .optional(),
    }),
  }),
  z.strictObject({
    ...common,
    kind: z.literal('plan'),
    definition: z.strictObject({
      trigger: z.enum(['record-changed', 'schedule']),
      employee: key,
      template: key,
      filters: z.array(predicate).max(64),
      schedule: z.string().min(1).max(120).optional(),
      onMatch: z.enum(['enter', 'each-change']).optional(),
      rounds: z
        .discriminatedUnion('kind', [
          z.strictObject({ kind: z.literal('event') }),
          z.strictObject({
            kind: z.literal('record'),
            reopenAfter: z.array(predicate).min(1).max(32).optional(),
          }),
        ])
        .optional(),
      maxAgeSeconds: z.int().positive().optional(),
    }),
  }),
  z.strictObject({
    ...common,
    kind: z.literal('extension'),
    definition: z.strictObject({
      runtime: z.literal('dsh'),
      artifact: packageName,
      artifactVersion: version,
      digest: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  }),
])
export type TeamResource = z.infer<typeof resourceDefinition>
export function recordReferenceType(
  type: Extract<TeamResource, { kind: 'record-type' }>,
  name: string,
) {
  if (name === type.key) return type
  const target = type.dependencies.find((d) => d.name === name)?.resource
  return target?.kind === 'record-type' ? target : undefined
}
export function matchesResourceField(type: z.infer<typeof simpleField>['type'], value: unknown) {
  switch (type) {
    case 'datetime':
      return (
        typeof value === 'string' &&
        /^\d{4}-\d\d-\d\dT/.test(value) &&
        Number.isFinite(Date.parse(value))
      )
    case 'text':
      return typeof value === 'string'
    case 'list':
      return Array.isArray(value)
    default:
      return typeof value === type
  }
}
export function orderedRecordChoices(options: string[], value: unknown): string[] | undefined {
  if (!Array.isArray(value) || !value.length) return
  const selected = new Set(value)
  const ordered = options.filter((option) => selected.has(option))
  return ordered.length === value.length ? ordered : undefined
}
export function matchesRecordField(field: z.infer<typeof recordFields>[number], value: unknown) {
  if ('referenceType' in field) {
    if (field.type === 'reference') return factId.safeParse(value).success
    return (
      Array.isArray(value) &&
      value.length >= 1 &&
      value.length <= 32 &&
      new Set(value).size === value.length &&
      value.every((id) => factId.safeParse(id).success)
    )
  }
  if (!('values' in field)) return matchesResourceField(field.type, value)
  if (field.type === 'enum') return typeof value === 'string' && field.values.includes(value)
  // Equality filters use the same ordering as stored record fields.
  return (
    Array.isArray(value) &&
    orderedRecordChoices(field.values, value)?.every((option, i) => option === value[i]) === true
  )
}
const employeeTemplateRef = resourceRef.extend({ kind: z.literal('employee-template') })
export const teamHandoffRule = z
  .strictObject({
    key,
    title,
    description: text,
    criteria: text.max(4000).optional(),
    sender: employeeTemplateRef,
    target: z.strictObject({
      team: z.strictObject({ source: key, key }),
      employee: employeeTemplateRef,
    }),
    when: z.strictObject({
      recordType: resourceRef.extend({ kind: z.literal('record-type') }).optional(),
      taskTemplate: resourceRef.extend({ kind: z.literal('task-template') }).optional(),
      conditions: z
        .array(
          predicate.refine(
            (c) =>
              (c.operator !== 'in' || Array.isArray(c.value)) &&
              (c.operator !== 'exists' || typeof c.value === 'boolean'),
            'invalid_handoff_condition',
          ),
        )
        .max(32),
    }),
    sharing: z.strictObject({
      fields: z
        .array(key)
        .max(64)
        .refine((a) => new Set(a).size === a.length),
      report: z.enum(['none', 'reference', 'body']),
      evidence: z.boolean(),
    }),
    reviewer: z.enum(['sender', 'recipient']),
  })
  .refine(
    (rule) =>
      !!rule.when.recordType || (!rule.when.conditions.length && !rule.sharing.fields.length),
    'record_type_required',
  )
export type TeamHandoffRule = z.infer<typeof teamHandoffRule>
export const editHandoffRule = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().nonnegative(),
  definition: teamHandoffRule,
})
export const bindHandoffRule = z.strictObject({
  requestId: z.uuid(),
  expectedRevision: z.int().positive(),
  employeeId: z.uuid().nullable(),
})
export interface HandoffRuleOffer {
  key: string
  revision: number
  title: string
  goal: string
  criteria: string
  recipient: string
  bound: boolean
  reviewer: TeamHandoffRule['reviewer']
  sharing: TeamHandoffRule['sharing']
}
export interface HandoffRuleCandidate {
  id: string
  name: string
  teamId: string
  teamName: string
  active: boolean
}
export interface InstalledHandoffRule {
  definition: TeamHandoffRule
  revision: number
  employeeId: string | null
  candidates: HandoffRuleCandidate[]
}
export const teamPackage = z.strictObject({
  format: z.literal('teloa.team/v1'),
  ...identity,
  resources: z.array(resourceDefinition).min(1).max(512),
  presentations: z.array(portablePresentation).max(512).optional(),
  handoffs: z.array(teamHandoffRule).max(100).optional(),
})
export type TeamPackage = z.infer<typeof teamPackage>
export const preparationSource = z.discriminatedUnion('kind', [
  marketPublication.extend({ kind: z.literal('market') }),
  z.strictObject({
    kind: z.literal('local-skill'),
    id: z.uuid(),
    digest: z.string().regex(/^[a-f0-9]{64}$/u),
  }),
  z.strictObject({
    kind: z.literal('official'),
    source: key,
    key,
    version,
    bundled: z.literal(true).optional(),
    digest: z
      .string()
      .regex(/^[a-f0-9]{64}$/u)
      .optional(),
  }),
  z.strictObject({ kind: z.literal('file'), document: z.string().min(1).max(900000) }),
])
export const preparationInput = z.strictObject({
  source: preparationSource,
  target: z.discriminatedUnion('mode', [
    z.strictObject({ mode: z.literal('new-team'), name: title }),
    z.strictObject({
      mode: z.literal('add-resources'),
      teamId: z.uuid(),
      selected: z.array(resourceRef).min(1).max(512),
    }),
  ]),
})
export const preparationConfirm = preparationInput.extend({
  requestId: z.uuid(),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  createAnother: z.boolean().default(false),
})
export type PreparationInput = z.infer<typeof preparationInput>
export type PreparationConfirm = z.infer<typeof preparationConfirm>
export const readinessBinding = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('model'), reference: z.uuid().nullable() }),
  z.strictObject({
    type: z.enum(['account', 'connection', 'collector', 'program']),
    reference: z.uuid(),
  }),
])
export const credentialInput = z.strictObject({
  teamId: z.uuid().nullable().optional(),
  name: title,
  value: credentialMaterial,
})
export const credentialRotation = z.discriminatedUnion('action', [
  z.strictObject({
    action: z.literal('rotate'),
    version: z.int().positive(),
    value: credentialMaterial,
  }),
  z.strictObject({ action: z.literal('revoke'), version: z.int().positive() }),
])

const catalogEntry = z.strictObject({
  source: key,
  key,
  version: z.string().regex(/^[0-9]+\.[0-9]+\.[0-9]+(?:-[a-z0-9.-]+)?$/),
  title: z.string().min(1).max(240),
  description: z.string().max(2000),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
  review: z.enum(['bundled', 'reviewed', 'unreviewed']),
  adaptedFrom: marketPublication.optional(),
  taxonomy: marketTaxonomy.optional(),
  archived: z.literal(true).optional(),
  exampleDigest: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  resources: z
    .array(resourceRef.extend({ title, description: text, taxonomy: marketTaxonomy.optional() }))
    .max(512)
    .default([]),
})
export const officialCatalogSchema = z.strictObject({
  format: z.literal('teloa.catalog/v1'),
  revision: z.int().positive(),
  marketContentsDigest: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  marketSnapshotDigest: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  teams: z.array(catalogEntry).max(1000),
})
export type CatalogEntry = z.infer<typeof catalogEntry>
