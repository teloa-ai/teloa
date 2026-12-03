import { environmentLabel } from '../../environments/environment-label.ts'
import { useCallback, useContext, useEffect, useRef, useState } from 'react'
import type { AssistantMode, PresetDocument, PrivatePresetSettings } from '@teloa/protocol'
import type { DirectoryOwner } from '../../work/directory-data.ts'
import { RequestStatus, useBusinessRead } from '../../business/read.tsx'
import { observeWorkbench } from '../../feeds/shared-events.ts'
import { DeveloperToolsContext } from '../../display/developer-tools.ts'
import { useI18n } from '../../i18n/provider.tsx'
import { teamRequest } from '../../teams-client.ts'
import { AgentPresetSection } from './AgentPresetSection.tsx'
import { presetCopy, presetId, privatePresetRows } from './private-presets.ts'

const path = '/api/settings/assistant-presets'
const loaded = async () => {}
type Props = { owner: DirectoryOwner; createDraft: () => void; creating: boolean }
export default function PrivatePresetSettingsPage({ owner, createDraft, creating }: Props) {
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((n) => n + 1), [])
  const result = useBusinessRead<PrivatePresetSettings>(path, revision, true)
  useEffect(() => {
    const feed = observeWorkbench(owner, {
      snapshot: refresh,
      refresh,
      clear: refresh,
      notice: (n) => {
        if (
          n.type === 'reset' ||
          (n.type === 'change' &&
            (n.change.kind === 'nodeAvailabilityChanged' ||
              n.change.kind === 'assistantPresetSettingsChanged'))
        )
          refresh()
      },
    })
    feed.watch([])
    return () => feed.close()
  }, [owner, refresh])
  const { t } = useI18n()
  if (!result.data)
    return (
      <>
        <RequestStatus error={result.error} />
        {result.error && (
          <button type="button" onClick={refresh}>
            {t('common.retry')}
          </button>
        )}
      </>
    )
  const { target } = result.data
  return (
    <PresetControls
      key={String(target?.id) + ':' + Boolean(target?.online)}
      settings={result.data}
      refresh={refresh}
      createDraft={createDraft}
      creating={creating}
    />
  )
}

function PresetControls({
  settings,
  refresh,
  createDraft,
  creating,
}: {
  settings: PrivatePresetSettings
  refresh: () => void
  createDraft: () => void
  creating: boolean
}) {
  const { locale, t } = useI18n(),
    copy = presetCopy(locale),
    target = settings.target
  const developerTools = useContext(DeveloperToolsContext)
  const [viewed, setViewed] = useState<PresetDocument | null>(null),
    [problem, setProblem] = useState(''),
    [saving, setSaving] = useState(false)
  const reader = useRef<AbortController>(),
    writing = useRef(false)
  const close = useCallback(() => {
    reader.current?.abort()
    setViewed(null)
  }, [])
  useEffect(() => () => reader.current?.abort(), [])
  const unavailable = !target?.online ? t('place.offline') : t('place.upgrade')
  const rows = privatePresetRows(copy, Boolean(target?.creator) || settings.mode === 'creator').map(
    (row) => ({
      ...row,
      isDefault: row.id === presetId(settings.mode),
      ...(!target?.creator && row.id === 'cordis' ? { broken: unavailable } : {}),
    }),
  )
  async function makeDefault(id: string) {
    if (writing.current) return
    writing.current = true
    setSaving(true)
    setProblem('')
    const mode: AssistantMode = id === 'cordis' ? 'creator' : 'standard'
    try {
      await teamRequest(path, 'PUT', {
        mode,
        expectedRevision: settings.revision,
        environmentId: target?.id ?? null,
      })
    } catch (e) {
      setProblem(
        (e as Error).message === 'assistant_mode_changed'
          ? copy('modeChanged')
          : (e as Error).message === 'node_creator_capability_required'
            ? t('place.upgrade')
            : t('business.records.readError'),
      )
    } finally {
      writing.current = false
      setSaving(false)
      refresh()
    }
  }
  async function view(id: string) {
    close()
    setProblem('')
    if (!target?.canRead) {
      setProblem(unavailable)
      return
    }
    const controller = new AbortController()
    reader.current = controller
    const mode = id === 'cordis' ? 'creator' : 'standard'
    try {
      const result = await teamRequest<PresetDocument>(
        '/api/environments/' + target.id + '/assistant-presets/' + mode,
        'GET',
        undefined,
        controller.signal,
      )
      if (!controller.signal.aborted) setViewed(result)
    } catch {
      if (!controller.signal.aborted) setProblem(t('business.records.readError'))
    }
  }
  return (
    <>
      <AgentPresetSection
        t={copy}
        developerTools={developerTools}
        load={loaded}
        makeDefault={makeDefault}
        view={view}
        closeView={close}
        state={{
          rows,
          saving: saving || creating,
          error: problem || null,
          view: viewed
            ? {
                id: presetId(viewed.mode),
                title: copy(viewed.mode === 'creator' ? 'presetCordisName' : 'presetStandardName'),
                content: viewed.content,
              }
            : null,
        }}
        {...(target?.creator && { startCreatorDraft: createDraft })}
      />
      <p>
        {t('components.target')} · {target ? environmentLabel(t, target) : t('place.noTarget')}
        {target && !target.online ? ' · ' + t('place.offline') : ''}
      </p>
    </>
  )
}
