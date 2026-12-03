import { environmentLabel } from '../environments/environment-label.ts'
import { ComponentGroup } from './ComponentGroup.tsx'
import { EnvironmentPlugins } from './EnvironmentPlugins.tsx'
import { useState } from 'react'
import type { ComponentTarget, ModuleState } from '@teloa/protocol'
import { RequestStatus } from '../business/read.tsx'
import { Menu } from '../conversation/primitives/Menu.tsx'
import {
  IconChevronDownOutlineRegular,
  IconSearchOutlineRegular,
} from '../conversation/primitives/icons/index.tsx'
import { useDeploymentComponents } from './use-deployment-components.ts'
import { useI18n } from '../i18n/provider.tsx'
import type { MessageKey } from '../i18n/messages.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { ComponentCard, CardFacts } from './ComponentCard.tsx'
import css from './PluginInventorySettingsTab.module.css'
import shell from '../SettingsShell.module.css'

const moduleLabel: Record<ModuleState, MessageKey> = {
  pending: 'extension.pendingEnable',
  loading: 'extension.loading',
  active: 'extension.running',
  failed: 'extension.failed',
  disposed: 'extension.inactive',
  unregistered: 'components.notRegistered',
}
type Row = {
  key: string
  label: string
  identity: string
  version: string | null
  status: string
  failed?: boolean
}

export function ComponentsPage({ owner }: { owner: DirectoryOwner }) {
  const { locale, t } = useI18n()
  const { data, error, refresh, revision } = useDeploymentComponents(owner)
  const [choice, setChoice] = useState<string>()
  const [menu, setMenu] = useState(false)
  const [query, setQuery] = useState('')
  const [expanded, setExpanded] = useState<string | null>(null)
  const [view, setView] = useState<'target' | 'platform'>('target')
  const [platformOpen, setPlatformOpen] = useState(true)
  const [targetOpen, setTargetOpen] = useState(true)
  const search = query.trim().toLocaleLowerCase(locale)
  const rows = (values: Row[], target?: ComponentTarget) => {
    const matched = values.filter((r) =>
      [r.label, r.identity, r.version, r.status].some((v) =>
        v?.toLocaleLowerCase(locale).includes(search),
      ),
    )
    return matched.length ? (
      <ul className={css.cards}>
        {matched.map((row) => (
          <ComponentCard
            key={row.key}
            rowKey={row.key}
            moduleName={row.identity}
            title={row.label}
            description={row.version ?? undefined}
            entryId={row.identity}
            failed={row.failed ?? false}
            ariaLabel={row.label + ', ' + row.status}
            trailing={<span>{row.status}</span>}
            expanded={expanded}
            onToggle={(key) => setExpanded((old) => (old === key ? null : key))}
          >
            <CardFacts
              moduleName={row.identity}
              moduleLabel={t('components.module')}
              entryId={null}
              facts={[
                [t('components.version'), row.version ?? t('components.unknown')],
                ...(target
                  ? ([
                      ['Node', target.nodeId],
                      [t('components.target'), target.environmentId],
                    ] as const)
                  : []),
              ]}
            />
          </ComponentCard>
        ))}
      </ul>
    ) : (
      <p className={css.status}>{t('components.empty')}</p>
    )
  }
  const targets = data?.targets ?? []
  const target = choice
    ? targets.find((n) => n.nodeId === choice)
    : (targets.find((n) => !n.revoked && !n.teamId) ?? targets[0])
  const name = (n: ComponentTarget) =>
    (n.teamName ?? t('components.personal')) + ' · ' + environmentLabel(t, n, targets)
  const connection = (n: ComponentTarget) =>
    t(n.revoked ? 'place.revoked' : n.online ? 'nodePair.online' : 'place.offline')
  const observation = target?.observation
  const installed = observation?.components
  const reported = t(observation?.current ? 'components.current' : 'components.previous')
  const targetRows: Row[] = []
  if (target && installed) {
    targetRows.push({
      key: target.nodeId + '/node',
      label: 'Teloa Node',
      identity: '@teloa/node',
      version: installed.nodeVersion,
      status: reported,
    })
    if (installed.runtime) {
      const { adapter, engine } = installed.runtime
      targetRows.push({
        key: target.nodeId + '/adapter',
        label: t('components.adapter'),
        identity: adapter.name,
        version: adapter.version,
        status: reported,
      })
      if (engine)
        targetRows.push({
          key: target.nodeId + '/engine',
          label: t('components.engine'),
          identity: engine.name,
          version: engine.version,
          status: reported,
        })
    }
  }
  return (
    <section className={shell.componentStatus} aria-label={t('settings.systemComponents')}>
      <header className={shell.sectionHeading}>
        <h2>{t('settings.systemComponents')}</h2>
      </header>
      <div className={css.section}>
        <div className={css.toolbar}>
          <div className={css.viewPicker} role="group" aria-label={t('settings.systemComponents')}>
            {(['target', 'platform'] as const).map((scope) => (
              <button
                key={scope}
                type="button"
                aria-pressed={view === scope}
                onClick={() => {
                  setView(scope)
                  setExpanded(null)
                  setQuery('')
                  setMenu(false)
                }}
              >
                {t(scope === 'target' ? 'components.target' : 'components.platform')}
              </button>
            ))}
          </div>
          <div className={shell.documentAction}>
            <button type="button" onClick={refresh}>
              {t('components.refresh')}
            </button>
          </div>
        </div>
        {!data ? (
          <RequestStatus error={error} />
        ) : (
          <div className={css.catalog}>
            <label className={css.search}>
              <IconSearchOutlineRegular aria-hidden="true" />
              <input
                type="search"
                value={query}
                placeholder={t('components.search')}
                aria-label={t('components.search')}
                onChange={(e) => setQuery(e.currentTarget.value)}
              />
            </label>
            {view === 'target' ? (
              <>
                <ComponentGroup
                  title={t('components.target')}
                  open={!!search || targetOpen}
                  toggle={() => setTargetOpen(!targetOpen)}
                  subtitle={
                    target
                      ? connection(target) +
                        (observation
                          ? ' · ' +
                            reported +
                            ' · ' +
                            t('components.lastSeen') +
                            ' ' +
                            new Date(observation.at).toLocaleString(locale)
                          : '')
                      : undefined
                  }
                  tools={
                    targets.length > 0 && (
                      <Menu
                        open={menu}
                        onClose={() => setMenu(false)}
                        align="end"
                        portal
                        items={targets.map((n) => ({ id: n.nodeId, label: name(n) }))}
                        selectedId={target?.nodeId}
                        onSelect={(id) => {
                          setMenu(false)
                          setChoice(id)
                          setExpanded(null)
                        }}
                        anchor={
                          <button
                            type="button"
                            className={css.switcher}
                            aria-label={t('components.choose')}
                            aria-haspopup="menu"
                            aria-expanded={menu}
                            onClick={() => setMenu((v) => !v)}
                          >
                            <span className={css.switcherLabel}>
                              {target ? name(target) : t('components.choose')}
                            </span>
                            <IconChevronDownOutlineRegular aria-hidden="true" />
                          </button>
                        }
                      />
                    )
                  }
                >
                  {!target ? (
                    <p className={css.status}>{t('place.noTarget')}</p>
                  ) : !installed ? (
                    <p role="status" className={css.status}>
                      {t('components.unknown')}
                    </p>
                  ) : (
                    <>
                      {rows(targetRows, target)}
                      {!search && !installed.runtime?.engine && (
                        <p className={css.status}>
                          {t('components.engine')} · {t('components.unknown')}
                        </p>
                      )}
                    </>
                  )}
                </ComponentGroup>
                {target && (
                  <EnvironmentPlugins
                    key={target.nodeId}
                    node={target.nodeId}
                    revision={revision}
                    search={search}
                  />
                )}
              </>
            ) : (
              <ComponentGroup
                title={t('components.platform')}
                open={!!search || platformOpen}
                toggle={() => setPlatformOpen(!platformOpen)}
                subtitle={
                  'Teloa ' +
                  data.platform.version +
                  ' · ' +
                  data.platform.framework.name +
                  ' ' +
                  data.platform.framework.version
                }
              >
                {rows(
                  data.platform.modules.map((m) => ({
                    key: 'platform/' + m.name,
                    label: m.name,
                    identity: m.name,
                    version: data.platform.version,
                    status: t(moduleLabel[m.state]),
                    failed: m.state === 'failed',
                  })),
                )}
              </ComponentGroup>
            )}
          </div>
        )}
      </div>
    </section>
  )
}
