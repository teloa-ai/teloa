import { useState } from 'react'
import type { EnvironmentPlugin, PluginObservation } from '@teloa/protocol'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { ComponentGroup } from './ComponentGroup.tsx'
import { ComponentCard, CardFacts } from './ComponentCard.tsx'
import css from './PluginInventorySettingsTab.module.css'

const origins = ['all', 'builtin', 'teloa', 'extra'] as const
export function EnvironmentPlugins({
  node,
  revision,
  search,
}: {
  node: string
  revision: number
  search: string
}) {
  const { locale, t } = useI18n()
  const { data, error } = useBusinessRead<{ observation: PluginObservation | null }>(
    '/api/deployment/components/' + encodeURIComponent(node) + '/plugins',
    revision,
  )
  const [source, setSource] = useState<(typeof origins)[number]>('all')
  const [mode, setMode] = useState<'standard' | 'creator'>('standard')
  const [sessions, setSessions] = useState(true)
  const [global, setGlobal] = useState(true)
  const [expanded, setExpanded] = useState<string | null>(null)
  if (!data) return <RequestStatus error={error} />
  if (!data.observation) return <p className={css.status}>{t('plugins.unknown')}</p>
  const { inventory, at, current } = data.observation
  const selected = inventory.creator ? mode : 'standard'
  const enabledInCreator = new Set(
    inventory.rows
      .filter((p) => p.scope === 'creator' && p.state === 'enabled' && p.module)
      .map((p) => p.module),
  )
  function cards(scope: EnvironmentPlugin['scope']) {
    const visible = inventory.rows
      .filter((p) => p.scope === scope && (source === 'all' || p.origin === source))
      .map((p) => {
        const display = locale.startsWith('zh') ? (p.zh ?? p.en) : p.en
        const title = display?.title ?? p.id
        const configured = t(`plugins.${p.state}`)
        const inPreset =
          scope === 'global' &&
          p.state === 'disabled' &&
          p.module !== null &&
          enabledInCreator.has(p.module)
        const status = inPreset ? t('plugins.inPreset') : configured
        const origin = t(`plugins.${p.origin}`)
        return { p, title, description: display?.description, origin, configured, status, inPreset }
      })
      .filter(({ p, title, description, origin, configured, status }) =>
        [p.id, p.module, title, description, origin, configured, status].some((value) =>
          value?.toLocaleLowerCase(locale).includes(search),
        ),
      )
    if (!visible.length)
      return (
        <p className={css.status}>
          {t(
            scope === 'standard' && !inventory.rows.some((row) => row.scope === 'standard')
              ? 'plugins.headless'
              : 'components.empty',
          )}
        </p>
      )
    return (
      <ul className={css.cards}>
        {visible.map(({ p, title, description, origin, configured, status, inPreset }) => {
          const key = scope + '/' + p.id
          return (
            <ComponentCard
              key={key}
              rowKey={key}
              moduleName={p.module ?? p.id}
              title={title}
              entryId={p.id}
              description={description}
              failed={p.state === 'unavailable'}
              ariaLabel={title + ', ' + status}
              expanded={expanded}
              onToggle={(id) => setExpanded((old) => (old === id ? null : id))}
              trailing={
                p.state === 'enabled' ? null : (
                  <span className={css.badge} data-preset={inPreset || undefined}>
                    {status}
                  </span>
                )
              }
            >
              <CardFacts
                moduleName={p.module ?? t('plugins.local')}
                moduleLabel={t('components.module')}
                entryId={p.id}
                facts={[
                  [t('plugins.source'), origin],
                  [t('plugins.config'), configured],
                  ...(inPreset ? [[t('plugins.inPreset'), t('plugins.creator')] as const] : []),
                ]}
              />
            </ComponentCard>
          )
        })}
      </ul>
    )
  }
  return (
    <>
      <div className={css.toolbar}>
        <label className={css.filter}>
          {t('plugins.source')}
          <select
            value={source}
            onChange={(e) => {
              setSource(origins.find((item) => item === e.currentTarget.value) ?? 'all')
              setExpanded(null)
            }}
          >
            {origins.map((value) => (
              <option key={value} value={value}>
                {t(`plugins.${value}`)}
              </option>
            ))}
          </select>
        </label>
        <span className={css.status}>
          {t(current ? 'components.current' : 'components.previous')} ·{' '}
          {new Date(at).toLocaleString(locale)}
        </span>
      </div>
      <ComponentGroup
        title={t('plugins.session')}
        open={!!search || sessions}
        toggle={() => setSessions(!sessions)}
        tools={
          <select
            className={css.switcher}
            aria-label={t('plugins.preset')}
            value={selected}
            onChange={(e) => {
              setMode(e.currentTarget.value === 'creator' ? 'creator' : 'standard')
              setExpanded(null)
              setSessions(true)
            }}
          >
            <option value="standard">{t('task.detail.standardMode')}</option>
            {inventory.creator && <option value="creator">{t('plugins.creator')}</option>}
          </select>
        }
      >
        {cards(selected)}
      </ComponentGroup>
      <ComponentGroup
        title={t('plugins.global')}
        open={!!search || global}
        toggle={() => setGlobal(!global)}
      >
        {cards('global')}
      </ComponentGroup>
    </>
  )
}
