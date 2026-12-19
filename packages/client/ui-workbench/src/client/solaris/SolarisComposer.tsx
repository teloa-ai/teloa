import { useState, type KeyboardEvent } from 'react'
import { ArrowUp, CornerDownRight, Square, Zap } from 'lucide-react'

export function SolarisComposer({
  running,
  disabled,
  models,
  selectedModel,
  onSelectModel,
  effort,
  onSelectEffort,
  permissionMode,
  onSelectPermissionMode,
  suggestion,
  onSubmit,
  onSteer,
  onInterrupt,
  onCancel,
}: {
  running: boolean
  disabled?: boolean
  models: readonly string[]
  selectedModel: string
  onSelectModel: (model: string) => void
  effort: 'low' | 'medium' | 'high'
  onSelectEffort: (effort: 'low' | 'medium' | 'high') => void
  permissionMode: 'auto' | 'confirm' | 'readonly'
  onSelectPermissionMode: (mode: 'auto' | 'confirm' | 'readonly') => void
  suggestion?: string | null
  onSubmit: (text: string) => Promise<void>
  onSteer: (text: string) => Promise<void>
  onInterrupt: (text: string) => Promise<void>
  onCancel: () => Promise<void>
}) {
  const [draft, setDraft] = useState('')
  const [busy, setBusy] = useState(false)

  const dispatch = async (mode: 'submit' | 'steer' | 'interrupt') => {
    const trimmed = draft.trim()
    if (!trimmed || busy || disabled) return
    setBusy(true)
    try {
      setDraft('')
      if (mode === 'steer') await onSteer(trimmed)
      else if (mode === 'interrupt') await onInterrupt(trimmed)
      else await onSubmit(trimmed)
    } finally {
      setBusy(false)
    }
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Tab' && !draft && suggestion) {
      event.preventDefault()
      setDraft(suggestion)
      return
    }
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault()
      void dispatch(running ? 'steer' : 'submit')
    }
  }

  return (
    <div
      data-solaris-composer="true"
      style={{
        padding: '12px 24px 20px',
        maxWidth: 880,
        width: '100%',
        margin: '0 auto',
        boxSizing: 'border-box',
      }}
    >
      <div
        style={{
          border: '1px solid var(--teloa-design-border, #d1d5db)',
          borderRadius: 14,
          background: 'var(--teloa-design-surface, #ffffff)',
          padding: 12,
          display: 'grid',
          gap: 10,
        }}
      >
        <textarea
          aria-label="工作对话"
          rows={3}
          value={draft}
          disabled={disabled}
          onChange={e => setDraft(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            suggestion
              ? `${suggestion}（按 Tab 采纳建议）`
              : running
                ? '输入补充引导（回车发送 Steer）或点击打断/停止…'
                : '输入消息，支持 @员工、#群组 或 /技能…'
          }
          style={{
            width: '100%',
            resize: 'none',
            border: 'none',
            outline: 'none',
            background: 'transparent',
            color: 'inherit',
            font: 'inherit',
            boxSizing: 'border-box',
          }}
        />
        <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
          <select
            aria-label="选择模型"
            value={selectedModel}
            onChange={e => onSelectModel(e.target.value)}
            style={{
              padding: '4px 8px',
              borderRadius: 8,
              border: '1px solid var(--teloa-design-border, #d1d5db)',
              background: 'transparent',
              color: 'inherit',
              fontSize: 12,
            }}
          >
            {models.length === 0 && <option value="">未配置模型</option>}
            {models.map(m => (
              <option key={m} value={m}>
                {m}
              </option>
            ))}
          </select>

          <select
            aria-label="推理深度"
            value={effort}
            onChange={e => onSelectEffort(e.target.value as 'low' | 'medium' | 'high')}
            style={{
              padding: '4px 8px',
              borderRadius: 8,
              border: '1px solid var(--teloa-design-border, #d1d5db)',
              background: 'transparent',
              color: 'inherit',
              fontSize: 12,
            }}
          >
            <option value="low">快速</option>
            <option value="medium">均衡</option>
            <option value="high">深度推理</option>
          </select>

          <select
            aria-label="执行权限模式"
            value={permissionMode}
            onChange={e => onSelectPermissionMode(e.target.value as 'auto' | 'confirm' | 'readonly')}
            style={{
              padding: '4px 8px',
              borderRadius: 8,
              border: '1px solid var(--teloa-design-border, #d1d5db)',
              background: 'transparent',
              color: 'inherit',
              fontSize: 12,
            }}
          >
            <option value="auto">自动执行</option>
            <option value="confirm">写入需审批</option>
            <option value="readonly">只读模式</option>
          </select>

          <div style={{ marginLeft: 'auto', display: 'flex', alignItems: 'center', gap: 6 }}>
            {running ? (
              <>
                <button
                  type="button"
                  disabled={!draft.trim() || busy}
                  onClick={() => void dispatch('steer')}
                  title="在不中止当前轮次的前提下注入补充引导"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '6px 10px', borderRadius: 8 }}
                >
                  <CornerDownRight size={14} />
                  <span>引导</span>
                </button>
                <button
                  type="button"
                  disabled={!draft.trim() || busy}
                  onClick={() => void dispatch('interrupt')}
                  title="打断当前步骤并切换为新指令"
                  style={{ display: 'inline-flex', alignItems: 'center', gap: 4, padding: '6px 10px', borderRadius: 8 }}
                >
                  <Zap size={14} />
                  <span>插话</span>
                </button>
                <button
                  type="button"
                  onClick={() => void onCancel()}
                  aria-label="停止生成"
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    padding: '6px 10px',
                    borderRadius: 8,
                    border: 'none',
                    background: 'var(--teloa-danger, #dc2626)',
                    color: '#fff',
                    cursor: 'pointer',
                  }}
                >
                  <Square size={13} />
                  <span>停止</span>
                </button>
              </>
            ) : (
              <button
                type="button"
                aria-label="发送"
                disabled={!draft.trim() || busy || disabled}
                onClick={() => void dispatch('submit')}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 4,
                  padding: '6px 12px',
                  borderRadius: 8,
                  border: 'none',
                  background: 'var(--teloa-design-primary, #111827)',
                  color: 'var(--teloa-design-on-primary, #ffffff)',
                  cursor: 'pointer',
                }}
              >
                <ArrowUp size={15} />
                <span>发送</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
