import { publicationText, type WorkspaceSearchObject } from '@teloa/protocol'
import type { TeamCatalog } from '../../catalog/index.ts'

export async function catalogObjects(catalog: TeamCatalog, locale: string) {
  const current = await catalog.list()
  const publications = current.market?.entries ?? []
  const items: WorkspaceSearchObject[] = publications.map((entry) => ({
    kind: 'market',
    id: entry.id,
    title: publicationText(entry.title, locale),
    description: publicationText(entry.summary, locale),
    source: null,
    teamId: null,
    version: entry.version,
    variant: 'publication',
  }))
  for (const team of current.teams) {
    const origin = team.adaptedFrom
    if (
      origin &&
      publications.some(
        (row) =>
          row.id === origin.id && row.version === origin.version && row.digest === origin.digest,
      )
    )
      continue
    items.push({
      kind: 'market',
      id: team.key,
      title: team.title,
      description: team.description,
      teamId: null,
      version: team.version,
      source: team.source,
      variant: 'package',
    })
  }
  return items
}
