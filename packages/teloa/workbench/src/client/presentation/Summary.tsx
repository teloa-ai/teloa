import {
  type PresentationSettings,
  type PortablePresentation,
  type TeamPreviewResource,
  type TeamResource,
  versionKey,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { dashboardDisplayLabel } from '../business/dashboard-format.ts'

type Source = TeamResource | TeamPreviewResource
export function PresentationSummary({
  settings,
  resource,
  resources,
}: {
  settings: PresentationSettings
  resource: Source | undefined
  resources: Source[]
}) {
  const { t, list } = useI18n()
  const lookup = (alias: string) => {
    const ref = resource?.dependencies.find((d) => d.name === alias)?.resource
    return ref && resources.find((r) => versionKey(r) === versionKey(ref))
  }
  if (settings.kind === 'record-type')
    return (
      <ol>
        {settings.fields.map((f) => (
          <li key={f.key}>
            {f.title} · {f.key}
          </li>
        ))}
      </ol>
    )
  if (settings.kind === 'dashboard')
    return (
      <ol>
        {settings.cards.map((c, i) => (
          <li key={i}>
            {c.title} · {lookup(c.view)?.title ?? c.view} · {t(dashboardDisplayLabel(c.display))}
            {c.layout &&
              ' · ' +
                t('presentation.cardPlacement', {
                  x: c.layout.x + 1,
                  y: c.layout.y + 1,
                  w: c.layout.w,
                  h: c.layout.h,
                })}
          </li>
        ))}
      </ol>
    )
  const type =
    resource?.kind === 'business-view' && 'definition' in resource
      ? lookup(resource.definition.recordType)
      : undefined
  const fields = new Map(
    type?.kind === 'record-type' && 'definition' in type
      ? type.definition.fields.map((f) => [f.key, f.title])
      : [],
  )
  return (
    <>
      <p>
        {t('presentation.columns')} · {list(settings.columns.map((k) => fields.get(k) ?? k)) || '—'}
      </p>
      <p>
        {t('presentation.unit')} · {t('presentation.' + settings.distinctBy)}
      </p>
      <ul>
        {settings.filters.map((f, i) => (
          <li key={i}>
            {fields.get(f.field) ?? f.field} · {t('presentation.' + f.operator)} ·{' '}
            {JSON.stringify(f.value)}
          </li>
        ))}
      </ul>
    </>
  )
}
export function PackagePresentations({
  items,
  resources,
}: {
  items?: PortablePresentation[] | undefined
  resources: Source[]
}) {
  const { t } = useI18n()
  if (!items?.length) return null
  const known = new Map(resources.map((r) => [versionKey(r), r]))
  return (
    <section>
      <h3>{t('presentation.settings')}</h3>
      {items.map(({ resource, settings }) => {
        const source = known.get(versionKey(resource))
        return (
          <details key={versionKey(resource)}>
            <summary>
              {source?.title ?? resource.key} · {resource.version}
            </summary>
            <PresentationSummary resource={source} resources={resources} settings={settings} />
          </details>
        )
      })}
    </section>
  )
}
