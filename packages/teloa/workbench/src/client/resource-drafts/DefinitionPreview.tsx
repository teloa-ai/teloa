import { versionKey, type TeamResource } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { ApplicationProgramNotice } from '../applications/ApplicationProgramNotice.tsx'
import { dashboardDisplayLabel } from '../business/dashboard-format.ts'
import css from './BusinessBuilderPanel.module.css'

export function DefinitionPreview({
  resource,
  definitions,
}: {
  resource: TeamResource
  definitions: ReadonlyMap<string, TeamResource>
}) {
  const { t, list } = useI18n()
  function dependency(alias: string) {
    const ref = resource.dependencies.find((d) => d.name === alias)?.resource
    return ref && definitions.get(versionKey(ref))
  }
  const title = (alias: string) => dependency(alias)?.title ?? alias
  function content() {
    switch (resource.kind) {
      case 'employee-template':
        return (
          <dl>
            <div>
              <dt>{t('business.manual.duty')}</dt>
              <dd>{resource.definition.duties}</dd>
            </div>
            <div>
              <dt>{t('project.staffing.scope')}</dt>
              <dd>{resource.definition.scope}</dd>
            </div>
          </dl>
        )
      case 'record-type':
        return (
          <dl>
            {resource.definition.fields.map((f) => (
              <div key={f.key}>
                <dt>{f.title}</dt>
                <dd>
                  {'values' in f || 'referenceType' in f
                    ? t(`business.plan.type.${f.type}`)
                    : f.type === 'list'
                      ? t('market.industry.business.viewKind.list')
                      : t(`market.industry.business.fieldType.${f.type}`)}
                  {'values' in f && ' · ' + list(f.values)}
                  {'referenceType' in f &&
                    ' · ' +
                      (f.referenceType === resource.key ? resource.title : title(f.referenceType))}
                  {f.required && ' · ' + t('business.plan.required')}
                </dd>
              </div>
            ))}
          </dl>
        )
      case 'dashboard':
        return (
          <dl>
            {resource.definition.timeRange && (
              <div>
                <dt>{t('business.dashboards.range.label')}</dt>
                <dd>
                  {list(
                    resource.definition.timeRange.options.map((o) =>
                      t('business.dashboards.range.' + o),
                    ),
                  )}
                  {' · '}
                  {t('business.dashboards.range.initial', {
                    range: t('business.dashboards.range.' + resource.definition.timeRange.default),
                  })}
                </dd>
              </div>
            )}
            {resource.definition.cards.map((card, i) => (
              <div key={i}>
                <dt>{card.title}</dt>
                <dd>
                  {title(card.view)} ·{' '}
                  {t(
                    card.display === 'count'
                      ? 'market.industry.business.chart.number'
                      : card.display === 'list'
                        ? 'market.industry.business.viewKind.list'
                        : card.display === 'table'
                          ? 'market.industry.business.chart.table'
                          : dashboardDisplayLabel(card.display),
                  )}
                  {card.layout &&
                    ' · ' +
                      t('presentation.cardPlacement', {
                        x: card.layout.x + 1,
                        y: card.layout.y + 1,
                        w: card.layout.w,
                        h: card.layout.h,
                      })}
                </dd>
              </div>
            ))}
          </dl>
        )
      case 'business-view': {
        const record = dependency(resource.definition.recordType)
        const field = (k: string) =>
          record?.kind === 'record-type'
            ? (record.definition.fields.find((f) => f.key === k)?.title ?? k)
            : k
        const clock = resource.definition.timeField
        return (
          <>
            <p>
              {title(resource.definition.recordType)} ·{' '}
              {list(resource.definition.columns.map(field))}
            </p>
            {clock && (
              <p>
                {t('business.dashboards.range.clock')} ·{' '}
                {typeof clock === 'string'
                  ? t('business.dashboards.range.' + clock)
                  : field(clock.field)}
              </p>
            )}
            {resource.definition.dimension && (
              <p>
                {t(
                  resource.definition.dimension.bucket
                    ? 'market.industry.business.viewKind.trend'
                    : 'market.industry.business.viewKind.distribution',
                )}{' '}
                · {field(resource.definition.dimension.field)}
                {resource.definition.dimension.bucket &&
                  ' · ' + t('business.dashboards.groups.' + resource.definition.dimension.bucket)}
              </p>
            )}
            {resource.definition.filters.length > 0 && (
              <ul>
                {resource.definition.filters.map((f, i) => (
                  <li key={i}>
                    {field(f.field)} · {f.operator} · {JSON.stringify(f.value)}
                  </li>
                ))}
              </ul>
            )}
            {resource.definition.measures && (
              <dl>
                {resource.definition.measures.map((m) => (
                  <div key={m.id}>
                    <dt>{m.label}</dt>
                    <dd>
                      {t(
                        m.aggregation === 'count'
                          ? 'presentation.count'
                          : 'business.dashboards.measure.' + m.aggregation,
                      )}
                      {m.aggregation !== 'count' && ' · ' + field(m.field)}
                    </dd>
                  </div>
                ))}
              </dl>
            )}
          </>
        )
      }
      case 'material':
        return <p style={{ whiteSpace: 'pre-wrap' }}>{resource.definition.body}</p>
      case 'application':
        return (
          <>
            <p>
              {resource.definition.transport.toUpperCase()} · {resource.definition.authentication}
            </p>
            {resource.definition.program && (
              <ApplicationProgramNotice
                program={resource.definition.program}
                tools={resource.definition.tools}
              />
            )}
            <ul>
              {resource.definition.tools.map((tool) => (
                <li key={tool.key}>
                  {tool.title} · {tool.action}
                </li>
              ))}
            </ul>
          </>
        )
      case 'task-template':
        return (
          <>
            <p>{resource.definition.objective}</p>
            <ol>
              {resource.definition.steps.map((step, i) => (
                <li key={i}>{step}</li>
              ))}
            </ol>
            <h4>{t('task.detail.artifact')}</h4>
            <ul>
              {resource.definition.deliverables.map((v, i) => (
                <li key={i}>{v}</li>
              ))}
            </ul>
          </>
        )
      case 'skill':
        if (resource.definition.directory) {
          const { metadata, digest, fileCount } = resource.definition.directory
          return (
            <>
              <p>
                {metadata.id} · {metadata.version} · {t('market.skill.files')} · {fileCount}
              </p>
              <small>SHA-256 {digest}</small>
              <p>{t('task.skill.directoryRequired')}</p>
            </>
          )
        }
        return (
          <ol>
            {resource.definition.steps.map((step, i) => (
              <li key={i}>{step}</li>
            ))}
          </ol>
        )
      case 'data-source':
        return (
          <>
            <p>
              {title(resource.definition.application)} → {title(resource.definition.recordType)}
            </p>
            <dl>
              {Object.entries(resource.definition.mapping).map(([to, from]) => (
                <div key={to}>
                  <dt>{from}</dt>
                  <dd>{to}</dd>
                </div>
              ))}
            </dl>
          </>
        )
      case 'business-action':
        return (
          <p>
            {list(
              [resource.definition.template, resource.definition.application]
                .filter((v): v is string => !!v)
                .map(title),
            )}{' '}
            · {resource.definition.tool ?? resource.definition.confirmation}
          </p>
        )
      case 'plan':
        return (
          <p>
            {title(resource.definition.employee)} · {title(resource.definition.template)} ·{' '}
            {resource.definition.schedule ?? resource.definition.trigger}
          </p>
        )
      case 'extension':
        return (
          <p>
            {resource.definition.artifact} · {resource.definition.artifactVersion}
          </p>
        )
    }
  }
  return (
    <div className={css.fieldPreview}>
      {content()}
      <details>
        <summary>{t('resourceDraft.properties')}</summary>
        <pre>{JSON.stringify(resource.definition, null, 2)}</pre>
      </details>
    </div>
  )
}
