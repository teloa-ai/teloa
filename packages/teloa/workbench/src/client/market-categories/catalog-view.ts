import {
  publicationText,
  type CatalogEntry,
  type LocalSkillSummary,
  type TeamMcpApplication,
  type MarketDirectory,
  type MarketCategoryConfiguration,
  type MarketTaxonomy,
  type ResourceRef,
} from '@teloa/protocol'
import {
  marketKindLabels,
  marketNavigation,
  type MarketBrowseKind,
} from '../MarketModuleNavigation.tsx'
import type { TeloaTranslate } from '../i18n/index.ts'
import {
  createClassification,
  matchesCategory,
  type CategoryFilter,
  type ClassifiedRow,
} from './classification.ts'

export const resourceKinds: Record<ResourceRef['kind'], MarketBrowseKind> = {
  'employee-template': 'employees',
  application: 'apps',
  skill: 'skill',
  material: 'knowledge',
  'data-source': 'data-source',
  'task-template': 'work-template',
  plan: 'plan',
  'record-type': 'object-type',
  'business-view': 'business-view',
  'business-action': 'business-action',
  dashboard: 'dashboard',
  extension: 'plugin',
}
const publicationKinds = new Map<string, MarketBrowseKind>([
  ['solution', 'teams'],
  ['role', 'employees'],
  ['connector', 'apps'],
  ['skill', 'skill'],
  ['dashboard', 'dashboard'],
  ['model', 'model'],
])
export function publicationKind(kind: string) {
  return publicationKinds.get(kind)
}
const filterFields = ['type', 'q', 'industry', 'fn'] as const
export function directoryQuery(raw: URLSearchParams) {
  const result = new URLSearchParams()
  for (const key of filterFields) {
    const v = raw.get(key)
    if (v) result.set(key, v)
  }
  const hireTeam = raw.get('hireTeam')
  if (result.get('type') === 'employees' && hireTeam) result.set('hireTeam', hireTeam)
  if (result.get('type') === 'apps' && raw.get('applicationView') === 'installed') {
    result.set('applicationView', 'installed')
    const after = raw.get('applicationAfter')
    if (after) result.set('applicationAfter', after)
  }
  return result
}
export const marketLink = (params: URLSearchParams) => '#market' + (params.size ? '?' + params : '')
export function directoryKind(key: string | null): MarketBrowseKind {
  return marketNavigation.find((v) => v === key) ?? 'teams'
}
export function marketView(
  catalog: CatalogEntry[],
  market: MarketDirectory | null,
  kind: MarketBrowseKind,
  query: string,
  requested: CategoryFilter,
  config: MarketCategoryConfiguration,
  locale: string,
  t: TeloaTranslate,
  savedSkills: LocalSkillSummary[] = [],
  teamApplications: TeamMcpApplication[] = [],
) {
  const classification = createClassification(config),
    filter = classification.filter(requested)
  const counts: ClassifiedRow[] = []
  const search = query.trim().toLocaleLowerCase()
  const matchingKinds = new Set<MarketBrowseKind | undefined>(
    search
      ? marketNavigation.filter((value) =>
          t(marketKindLabels[value]).toLocaleLowerCase().includes(search),
        )
      : [],
  )
  function include(rowKind: MarketBrowseKind | undefined, text: string, tags?: MarketTaxonomy) {
    const data = classification.classify(tags)
    if (
      search &&
      !matchingKinds.has(rowKind) &&
      !text.toLocaleLowerCase().includes(search) &&
      !data.terms.includes(search)
    )
      return false
    counts.push(data)
    return matchesCategory(data, filter)
  }
  const entries = catalog.filter(
    (e) =>
      (kind === 'teams' || kind === 'all') &&
      include('teams', [e.title, e.description, e.key, e.source, e.version].join(' '), e.taxonomy),
  )
  const resources =
    kind === 'teams'
      ? []
      : catalog.flatMap((entry) =>
          entry.resources
            .filter(
              (r) =>
                (kind === 'all' || resourceKinds[r.kind] === kind) &&
                include(
                  resourceKinds[r.kind],
                  [r.title, r.description, r.key, r.source, r.version, entry.title].join(' '),
                  r.taxonomy,
                ),
            )
            .map((resource) => ({ entry, resource })),
        )
  const publications =
    market?.entries.filter(
      (e) =>
        (kind === 'all' || publicationKind(e.kind) === kind) &&
        include(
          publicationKind(e.kind),
          [
            e.id,
            e.version,
            publicationText(e.title, locale),
            publicationText(e.summary, locale),
          ].join(' '),
          e.taxonomy,
        ),
    ) ?? []
  const localSkills =
    kind === 'skill' || kind === 'all'
      ? savedSkills.filter(({ metadata }) =>
          include(
            'skill',
            [metadata.id, metadata.title, metadata.version, ...metadata.categories].join(' '),
          ),
        )
      : []
  const mcpApplications =
    kind === 'apps' || kind === 'all'
      ? teamApplications.filter((app) =>
          include('apps', [app.title, app.teamName, 'MCP'].join(' ')),
        )
      : []
  const total =
    entries.length +
    resources.length +
    publications.length +
    localSkills.length +
    mcpApplications.length
  return { entries, resources, publications, localSkills, mcpApplications, counts, filter, total }
}
