import { useCallback, useState } from 'react'
import { renderReview } from '../team-editions/review-renderer.tsx'
import { defaultDisplayPreferences } from '../../../packages/teloa/protocol/src/workbench/display.ts'
import { workbenchStyle } from '../../../packages/teloa/workbench/src/client/display/workbench-display.ts'
import settings from '../../../packages/teloa/workbench/src/client/SettingsShell.module.css'
import '../../../packages/teloa/workbench/src/client/conversation/design-platform.css'
import { AgentPresetSeat } from '../../../packages/teloa/workbench/src/client/models/presets/AgentPresetSeat.tsx'
import { AgentPresetLabel } from '../../../packages/teloa/workbench/src/client/models/presets/AgentPresetLabel.tsx'
import { CreatePluginMenuItem } from '../../../packages/teloa/workbench/src/client/models/presets/CreatePluginMenuItem.tsx'
import {
  AgentPresetSection,
  type AgentPresetRow,
  type AgentPresetSectionState,
} from '../../../packages/teloa/workbench/src/client/models/presets/AgentPresetSection.tsx'
import {
  zh,
  type PresetTranslate,
} from '../../../packages/teloa/workbench/src/client/models/presets/locales.ts'

const labels = {
  'codeBlock.title': '代码',
  'codeBlock.wrap': '换行',
  'codeBlock.unwrap': '取消换行',
  ...zh,
}
const t: PresetTranslate = (key, params) =>
  labels[key].replace(/\{(\w+)\}/g, (match, name: string) => params?.[name] ?? match)
const rows: AgentPresetRow[] = [
  { id: 'standard', origin: 'builtin', isDefault: true },
  { id: 'cordis', origin: 'builtin', isDefault: false },
  { id: 'ptc', origin: 'builtin', isDefault: false },
  {
    id: 'teloa-standard',
    origin: 'builtin',
    isDefault: false,
    name: '业务标准',
    description: '处理一般业务工作。',
  },
  {
    id: 'review',
    origin: 'custom',
    isDefault: false,
    name: '复核草稿',
    description: '核对提交的文本。',
  },
]
type Variant = 'ready' | 'custom' | 'broken' | 'saving' | 'no-creator' | 'developer' | 'reference'
const calls: string[] = []
const load = async () => {}
const referenceRows: AgentPresetRow[] = [
  {
    id: 'teloa-standard',
    origin: 'builtin',
    name: '标准模式',
    description: '分析资料、使用工具并交付工作成果。',
    isDefault: true,
  },
  ...['ptc', 'minimal', 'cordis'].map((id) => ({
    id,
    origin: 'builtin' as const,
    isDefault: false,
  })),
]
function Sample({ variant }: { variant: Variant }) {
  const [selection, setSelection] = useState(
    variant === 'reference' ? 'teloa-standard' : 'standard',
  )
  const [view, setView] = useState<AgentPresetSectionState['view']>(null)
  const closeView = useCallback(() => setView(null), [])
  const list = (variant === 'reference' ? referenceRows : rows).map((row): AgentPresetRow => {
    const r = { ...row, isDefault: row.id === selection }
    if (r.id === 'cordis' && variant === 'custom')
      return { ...r, origin: 'custom', name: '自定义同名项' }
    if (r.id === 'cordis' && variant === 'broken') return { ...r, broken: '依赖尚未就绪' }
    return r
  })
  return (
    <AgentPresetSection
      state={{ rows: list, error: null, saving: variant === 'saving', view }}
      t={t}
      load={load}
      developerTools={variant === 'developer' || variant === 'reference'}
      closeView={closeView}
      makeDefault={async (id) => {
        calls.push('default:' + id)
        setSelection(id)
      }}
      view={async (id) => {
        calls.push('view:' + id)
        setView({ id, title: id, content: '- id: ' + id })
      }}
      close={() => calls.push('close')}
      {...(variant === 'no-creator' ? {} : { startCreatorDraft: () => calls.push('creator') })}
    />
  )
}
function show(variant: Variant) {
  const sample = <Sample key={variant} variant={variant} />
  renderReview(
    variant !== 'reference' ? (
      sample
    ) : (
      <main
        data-guest-workbench=""
        data-theme="light"
        style={{
          ...workbenchStyle('light', defaultDisplayPreferences),
          fontFamily: 'var(--teloa-design-font)',
        }}
      >
        <div className={settings.shell}>
          <div
            className={settings.content}
            data-teloa-settings-page="agent-presets"
            style={{ padding: '0 20px', overflow: 'visible' }}
          >
            {sample}
          </div>
        </div>
      </main>
    ),
  )
}

type ConversationVariant = 'main' | 'side' | 'custom' | 'broken' | 'unavailable' | 'no-creator'
const loadSeat = async () => {
  calls.push('load:offer')
}
const loadHeader = async () => {
  calls.push('load:header')
}
const loadAddMenu = async () => {
  calls.push('load:add-menu')
}
function ConversationSample({ variant }: { variant: ConversationVariant }) {
  const [selection, setSelection] = useState('standard')
  const [refusal, setRefusal] = useState<{ preset: AgentPresetRow; reason: string } | null>(null)
  const options = rows.map((row): AgentPresetRow => {
    if (row.id === 'cordis' && variant === 'broken') return { ...row, broken: '依赖尚未就绪' }
    if (row.id === 'cordis' && variant === 'custom')
      return { ...row, origin: 'custom', name: '同名插件' }
    return row
  })
  const main = variant !== 'side'
  return (
    <>
      <AgentPresetSeat
        main={main}
        developerTools={false}
        state={{ options, current: selection, error: refusal, busy: false, introduce: false }}
        load={loadSeat}
        t={t}
        introduced={() => {}}
        dismissRefusal={() => setRefusal(null)}
        select={async (id) => {
          const row = options.find((option) => option.id === id)!
          if (row.broken) {
            setRefusal({ preset: row, reason: row.broken })
            return row.broken
          }
          calls.push('select:' + id)
          setSelection(id)
        }}
      />
      <header>
        <AgentPresetLabel
          {...(main && { preset: 'teloa-standard' })}
          options={options}
          load={loadHeader}
          t={t}
        />
      </header>
      {main && (
        <div role="menu" aria-label="插件">
          <CreatePluginMenuItem
            t={t}
            roster={{ status: variant === 'unavailable' ? 'unavailable' : 'ready', options }}
            load={loadAddMenu}
            onDismiss={() => calls.push('dismiss')}
            {...(variant !== 'no-creator' && { startCreatorDraft: () => calls.push('creator') })}
          />
        </div>
      )}
    </>
  )
}
function conversation(variant: ConversationVariant) {
  renderReview(<ConversationSample key={variant} variant={variant} />)
}
Object.assign(window, { presetFixture: { show, calls, conversation } })
