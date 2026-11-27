import { useContext, useState } from 'react'
import type { AssistantMode, AssistantModeState } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { DeveloperToolsContext } from '../../display/developer-tools.ts'
import { AgentPresetSeat } from './AgentPresetSeat.tsx'
import { AgentPresetLabel } from './AgentPresetLabel.tsx'
import { presetCopy, presetId, privatePresetRows } from './private-presets.ts'

// The authenticated conversation-context read has already loaded the roster for this Node.
const loaded = async () => {}
const introduced = () => {}
export function PrivateConversationMode({
  state,
  available,
  busy,
  select,
}: {
  state: AssistantModeState
  available: boolean
  busy: boolean
  select(mode: AssistantMode): Promise<string | undefined>
}) {
  const { locale, t } = useI18n()
  const developerTools = useContext(DeveloperToolsContext)
  const copy = presetCopy(locale)
  const [refusal, setRefusal] = useState<{
    preset: ReturnType<typeof privatePresetRows>[number]
    reason: string
  } | null>(null)
  const options = privatePresetRows(copy, available || state.mode === 'creator')
  if (state.locked || (!available && state.mode !== 'creator')) return null
  return (
    <AgentPresetSeat
      main
      developerTools={developerTools}
      t={copy}
      state={{ options, current: presetId(state.mode), busy, error: refusal, introduce: false }}
      load={loaded}
      introduced={introduced}
      dismissRefusal={() => setRefusal(null)}
      select={async (id) => {
        const row = options.find((option) => option.id === id)
        if (!row) return
        const errorCode =
          id === 'cordis' && !available
            ? 'node_creator_capability_required'
            : await select(id === 'cordis' ? 'creator' : 'standard')
        if (errorCode) {
          const reasons: Record<string, string> = {
            node_creator_capability_required: t('place.upgrade'),
            assistant_mode_locked: copy('modeLocked'),
            assistant_mode_changed: copy('modeChanged'),
          }
          setRefusal({ preset: row, reason: reasons[errorCode] ?? t('business.records.readError') })
        }
        return errorCode
      }}
    />
  )
}
export function PrivateConversationModeLabel({ mode }: { mode: AssistantMode }) {
  const { locale } = useI18n(),
    copy = presetCopy(locale)
  return (
    <AgentPresetLabel
      t={copy}
      preset={presetId(mode)}
      options={privatePresetRows(copy, true)}
      load={loaded}
    />
  )
}
