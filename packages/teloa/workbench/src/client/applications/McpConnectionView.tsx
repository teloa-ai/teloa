import { useEffect, useState } from 'react'
import { Cable } from 'lucide-react'
import type { McpInventoryView, McpObservedTool, McpProbeFailure } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { useMousePress } from '../use-mouse-press.ts'
import { ContextDrawer } from '../ContextDrawer.tsx'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { observeWorkbench } from '../feeds/shared-events.ts'
import css from './McpConnectionView.module.css'
import market from '../MarketPage.module.css'
import { McpConnectionSettings } from './McpConnectionSettings.tsx'

export const mcpToolsPath = (team: string, app: string) =>
  '/api/teams/' +
  encodeURIComponent(team) +
  '/applications/' +
  encodeURIComponent(app) +
  '/mcp-tools'
export function mcpLink(team: string, app: string, filters?: URLSearchParams) {
  const params = new URLSearchParams(filters ?? { type: 'apps' })
  params.set('mcpTeam', team)
  params.set('mcpApplication', app)
  return '#market?' + params
}
function failureText(reason: McpProbeFailure) {
  switch (reason) {
    case 'runtime_credential_missing':
    case 'mcp_access_denied':
      return 'mcp.inventory.access'
    case 'mcp_inventory_incomplete':
      return 'mcp.inventory.incomplete'
    case 'mcp_node_update_required':
      return 'mcp.inventory.updateNode'
    case 'node_offline':
      return 'mcp.inventory.offline'
    default:
      return 'market.catalog.connector.statusError'
  }
}
export function McpToolDetails({ tool }: { tool: McpObservedTool }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <details className={css.definition} onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>{t('mcp.inventory.definition')}</summary>
      {open && (
        <>
          <p>{tool.definition.description}</p>
          <pre tabIndex={0}>{JSON.stringify(tool.definition, null, 2)}</pre>
        </>
      )}
    </details>
  )
}
export function useMcpRevision(owner: DirectoryOwner, team: string, app?: string) {
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    if (!team) return
    const refresh = () => setRevision((n) => n + 1)
    const feed = observeWorkbench(owner, {
      snapshot: refresh,
      refresh,
      clear: refresh,
      notice: (n) => {
        if (
          n.type === 'reset' ||
          (n.type === 'change' &&
            (n.change.kind === 'nodeAvailabilityChanged' ||
              (n.change.kind === 'mcpCatalogChanged' &&
                n.change.teamId === team &&
                (!app || n.change.applicationId === app))))
        )
          refresh()
      },
    })
    feed.watch([])
    return () => feed.close()
  }, [owner, team, app])
  return revision
}
export function McpConnectionView({
  team,
  app,
  owner,
  back,
}: {
  team: string
  app: string
  owner: DirectoryOwner
  back: string
}) {
  const { t, locale } = useI18n(),
    [revision, setRevision] = useState(0)
  const [settings, setSettings] = useState(false)
  const mouse = useMousePress()
  const live = useMcpRevision(owner, team, app)
  const path = mcpToolsPath(team, app),
    read = useBusinessRead<McpInventoryView>(path, revision + live, true)
  const write = useWorkbenchWrite(owner.sessionId + ':' + team + ':' + app, 'mcp-check')
  const row = read.data,
    waiting = row?.lastCheck?.state === 'pending'
  // Poll only the explicit check. Both completion and its expiry have a durable result on reload.
  useEffect(() => {
    if (!waiting) return
    const timer = setTimeout(() => setRevision((n) => n + 1), 500)
    return () => clearTimeout(timer)
  }, [waiting, read])
  async function check() {
    if (await write.send<{ id: string }>(path + '/checks', {})) setRevision((n) => n + 1)
  }
  return (
    <ContextDrawer
      title={row?.title ?? 'MCP'}
      close={() => {
        location.hash = back
      }}
      className={market.detailDrawer ?? ''}
    >
      <section className={css.view}>
        <a href={back}>{t('market.catalog.connector.back')}</a>
        {row ? (
          <>
            <h3 className={css.title}>
              <Cable size={18} aria-hidden="true" />
              MCP
            </h3>
            <span role="status" className={css.status}>
              {t(
                waiting
                  ? 'market.catalog.connector.connecting'
                  : row.lastCheck?.reason
                    ? failureText(row.lastCheck.reason)
                    : !row.online
                      ? 'mcp.inventory.offline'
                      : !row.supported
                        ? 'mcp.inventory.updateNode'
                        : row.verifiedAt
                          ? 'market.catalog.connector.statusConnected'
                          : 'mcp.inventory.unverified',
              )}
            </span>
            {row.verifiedAt && (
              <p className={css.reason}>
                {t('mcp.inventory.lastVerified')} ·{' '}
                <time dateTime={row.verifiedAt}>
                  {new Date(row.verifiedAt).toLocaleString(locale)}
                </time>
              </p>
            )}
            {row.tools.length > 0 && (
              <div className={css.tools}>
                <p className={css.toolsTitle}>{t('market.catalog.connector.tools')}</p>
                <ul className={css.toolList}>
                  {row.tools.map((tool) => (
                    <li key={tool.name} className={css.tool}>
                      <span className={css.toolName} title={tool.title}>
                        {tool.name}
                      </span>
                      <span className={css.toolBadge}>
                        {t(
                          tool.definition.readOnly
                            ? 'market.catalog.connector.toolReadOnly'
                            : 'market.catalog.connector.toolReadWrite',
                        )}
                      </span>
                      <McpToolDetails tool={tool} />
                    </li>
                  ))}
                </ul>
                <p className={css.reason}>{t('mcp.inventory.hints')}</p>
              </div>
            )}
            {(['added', 'changed', 'removed'] as const).map(
              (kind) =>
                row.changes[kind].length > 0 && (
                  <p className={css.reason} key={kind}>
                    {t('mcp.inventory.' + kind)} · {row.changes[kind].join(', ')}
                  </p>
                ),
            )}
            <div className={css.actions}>
              <button
                className={css.btn}
                type="button"
                aria-expanded={settings}
                {...mouse}
                onClick={() => setSettings(!settings)}
              >
                {t('mcp.setup.configure')}
              </button>
              <button
                className={css.btn + ' ' + css.btnPrimary}
                type="button"
                {...mouse}
                disabled={
                  write.busy || waiting || !row.online || !row.supported || !row.connectionId
                }
                onClick={() => void check()}
              >
                {t('market.catalog.connector.testConnection')}
              </button>
              <a
                className={css.btn}
                href={'#employees?' + new URLSearchParams({ team, resource: app })}
              >
                {t('mcp.inventory.connection')}
              </a>
            </div>
            {settings && (
              <McpConnectionSettings
                team={team}
                app={app}
                owner={owner}
                title={row.title}
                revision={revision + live}
                done={() => {
                  setSettings(false)
                  setRevision((n) => n + 1)
                }}
              />
            )}
            {write.error && (
              <p className={css.error} role="alert">
                {write.error}
              </p>
            )}
          </>
        ) : (
          <RequestStatus error={read.error} />
        )}
      </section>
    </ContextDrawer>
  )
}
