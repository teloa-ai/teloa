import { environmentLabel } from '../environments/environment-label.ts'
import { useState } from 'react'
import {
  isLoopbackModelOrigin,
  ollamaOrigin,
  type ComponentTarget,
  type LocalModelPage,
  type LocalModelSource,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useDeploymentComponents } from '../components/use-deployment-components.ts'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { LocalModelsView } from './LocalModelsView.tsx'
import { meetsOllamaMinimum, type LocalModelsOverview } from './local-model-view.ts'
import css from './LocalModelsSettings.module.css'

function overview(source: LocalModelSource, page: LocalModelPage): LocalModelsOverview {
  return {
    runtime: {
      state: 'running',
      version: page.version,
      outdated: !meetsOllamaMinimum(page.version),
      address: {
        baseURL: source.address,
        custom: source.custom,
        local: isLoopbackModelOrigin(source.address),
      },
    },
    hardware: page.nodeMemory
      ? {
          totalMemGb: Math.round((page.nodeMemory.bytes / 1024 ** 3) * 10) / 10,
          unified: page.nodeMemory.unified,
          diskFreeBytes: null,
        }
      : null,
    rows: [],
    pull: null,
    offCatalog: page.models.map((row) => ({
      name: row.name,
      sizeBytes: row.bytes,
      family: null,
      parameterSize: row.parameterSize,
      loaded: row.loaded,
      runtimeContextLength: row.contextLength,
      status: 'unverified',
    })),
  }
}
const reasons = {
  node_offline: 'localModels.inventory.offline',
  node_model_inventory_capability_required: 'localModels.inventory.update',
  model_service_unavailable: 'localModels.inventory.unreachable',
  model_service_denied: 'localModels.inventory.denied',
  invalid_model_inventory: 'localModels.inventory.invalid',
  model_source_changed: 'localModels.inventory.changed',
  invalid_model_address: 'localModels.address.invalid',
  model_inventory_busy: 'localModels.inventory.busy',
  model_inventory_timed_out: 'localModels.inventory.unreachable',
} as const
function TargetModels({
  target,
  source,
  path,
  refresh,
}: {
  target: ComponentTarget
  source: LocalModelSource
  path: string
  refresh: () => void
}) {
  const { t } = useI18n()
  const [cursors, setCursors] = useState<(string | null)[]>([null]),
    [attempt, setAttempt] = useState(0),
    [writeError, setWriteError] = useState(''),
    [busy, setBusy] = useState(false)
  const params = new URLSearchParams({ revision: String(source.revision) })
  if (cursors.at(-1)) params.set('after', cursors.at(-1)!)
  const live = useBusinessRead<LocalModelPage>(
    target.online ? path + '/local-models?' + params : null,
    attempt,
  )
  const message = writeError || (!target.online ? 'node_offline' : live.error)
  function reread() {
    setWriteError('')
    setAttempt((value) => value + 1)
    refresh()
  }
  async function save(address: string | null) {
    if (busy) return
    if (address !== null && !ollamaOrigin(address)) {
      setWriteError('invalid_model_address')
      return
    }
    setBusy(true)
    setWriteError('')
    try {
      await teamRequest(path + '/local-model-source', 'PUT', {
        address,
        expectedRevision: source.revision,
      })
      reread()
    } catch (e) {
      setWriteError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <LocalModelsView
        embedded
        source={source}
        overview={live.data && target.online ? overview(source, live.data) : undefined}
        error={
          message
            ? t(reasons[message as keyof typeof reasons] ?? 'business.records.readError')
            : undefined
        }
        installHelp={
          message === 'model_service_unavailable' && isLoopbackModelOrigin(source.address)
        }
        installedLabel={t('localModels.inventory.installed')}
        busy={busy}
        loading={target.online && !live.data && !live.error}
        onRefresh={reread}
        onAddress={(value) => void save(value)}
      />
      {target.online && live.data?.models.some((row) => row.loaded === null) && (
        <p role="status">{t('localModels.inventory.loadUnknown')}</p>
      )}
      {target.online && live.data?.models.length === 0 && (
        <p role="status">{t('localModels.inventory.empty')}</p>
      )}
      {(cursors.length > 1 || live.data?.next) && (
        <div className={css.actions}>
          {cursors.length > 1 && (
            <button type="button" onClick={() => setCursors((prev) => prev.slice(0, -1))}>
              {t('workspaceSearch.previous')}
            </button>
          )}
          {live.data?.next && (
            <button type="button" onClick={() => setCursors((prev) => [...prev, live.data!.next])}>
              {t('workspaceSearch.next')}
            </button>
          )}
        </div>
      )}
    </>
  )
}
function EnvironmentModels({ target }: { target: ComponentTarget }) {
  const { t } = useI18n(),
    [revision, setRevision] = useState(0)
  const path = '/api/environments/' + encodeURIComponent(target.environmentId)
  const saved = useBusinessRead<LocalModelSource>(path + '/local-model-source', revision, true)
  const refresh = () => setRevision((n) => n + 1)
  if (!saved.data)
    return (
      <>
        <RequestStatus error={saved.error} />
        {saved.error && (
          <button type="button" onClick={refresh}>
            {t('common.retry')}
          </button>
        )}
      </>
    )
  return (
    <TargetModels
      key={saved.data.revision}
      target={target}
      path={path}
      source={saved.data}
      refresh={refresh}
    />
  )
}
export function NodeLocalModels({ owner }: { owner: DirectoryOwner }) {
  const { t } = useI18n(),
    { data, error, refresh } = useDeploymentComponents(owner)
  const [chosen, setChosen] = useState<string>()
  if (!data)
    return (
      <>
        <RequestStatus error={error} />
        {error && (
          <button type="button" onClick={refresh}>
            {t('common.retry')}
          </button>
        )}
      </>
    )
  const targets = data.targets.filter((n) => !n.revoked)
  if (!targets.length)
    return (
      <section className={css.page}>
        <h2>{t('localModels.title')}</h2>
        <p role="status">{t('place.noTarget')}</p>
        <a href="#settings?section=locations">{t('workspaceSettings.title')}</a>
      </section>
    )
  const target = chosen
    ? targets.find((row) => row.environmentId === chosen)
    : (targets.find((row) => !row.teamId) ?? targets[0])
  return (
    <section className={css.localSection}>
      <header className={css.environmentHeader}>
        <h2>{t('localModels.title')}</h2>
        <label>
          {t('place.environment')}
          <select value={target?.environmentId ?? ''} onChange={(e) => setChosen(e.target.value)}>
            {!target && <option value="">{t('place.unavailable')}</option>}
            {targets.map((n) => (
              <option key={n.environmentId} value={n.environmentId}>
                {n.teamName ?? t('components.personal')} · {environmentLabel(t, n, targets)}
                {n.online ? '' : ' · ' + t('place.offline')}
              </option>
            ))}
          </select>
        </label>
      </header>
      <div className={css.localCard}>
        {target && <EnvironmentModels key={target.environmentId} target={target} />}
      </div>
    </section>
  )
}
