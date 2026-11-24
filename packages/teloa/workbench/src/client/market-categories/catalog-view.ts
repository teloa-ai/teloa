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
import { marketNavigation, type MarketBrowseKind } from '../MarketModuleNavigation.tsx'
import {
  createClassification,
  matchesCategory,
  type CategoryFilter,
  type ClassifiedRow,
} from './classification.ts'

const resourceKinds: Record<ResourceRef['kind'], MarketBrowseKind> = {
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
const publicationKinds: Record<string, MarketBrowseKind> = {
  solution: 'teams',
  role: 'employees',
  connector: 'apps',
  skill: 'skill',
  dashboard: 'dashboard',
  model: 'model',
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
  savedSkills: LocalSkillSummary[] = [],
  teamApplications: TeamMcpApplication[] = [],
) {
  const classification = createClassification(config),
    filter = classification.filter(requested)
  const counts: ClassifiedRow[] = []
  const search = query.trim().toLocaleLowerCase()
  function include(text: string, tags?: MarketTaxonomy) {
    const data = classification.classify(tags)
    if (search && !text.toLocaleLowerCase().includes(search) && !data.terms.includes(search))
      return false
    counts.push(data)
    return matchesCategory(data, filter)
  }
  const entries = catalog.filter(
    (e) =>
      (kind === 'teams' || kind === 'all') &&
      include([e.title, e.description, e.key, e.source, e.version].join(' '), e.taxonomy),
  )
  const resources =
    kind === 'teams'
      ? []
      : catalog.flatMap((entry) =>
          entry.resources
            .filter(
              (r) =>
                (kind === 'all' || resourceKinds[r.kind] === kind) &&
                include([r.title, r.description, r.key, r.source, r.version].join(' '), r.taxonomy),
            )
            .map((resource) => ({ entry, resource })),
        )
  const publications =
    market?.entries.filter(
      (e) =>
        (kind === 'all' || publicationKinds[e.kind] === kind) &&
        include(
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
            [metadata.id, metadata.title, metadata.version, ...metadata.categories].join(' '),
          ),
        )
      : []
  const mcpApplications =
    kind === 'apps' || kind === 'all'
      ? teamApplications.filter((app) => include([app.title, app.teamName, 'MCP'].join(' ')))
      : []
  return { entries, resources, publications, localSkills, mcpApplications, counts, filter }
}
