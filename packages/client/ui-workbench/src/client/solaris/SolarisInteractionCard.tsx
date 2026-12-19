import { useState } from 'react'
import { Check, ShieldAlert, X } from 'lucide-react'
import type { SolarisInteractionItem } from './SolarisSessionStore.ts'

export function SolarisInteractionCard({
  interaction,
  onResolve,
}: {
  interaction: SolarisInteractionItem
  onResolve: (interactionId: string, resolution: Record<string, unknown>) => Promise<void>
}) {
  const [answer, setAnswer] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()

  if (interaction.status !== 'pending') return null

  const isApproval = interaction.kind === 'tool_approval'
  const payload = interaction.payload
  const toolName = typeof payload.toolName === 'string' ? payload.toolName : '工具调用'
  const summary =
    typeof payload.summary === 'string'
      ? payload.summary
      : typeof payload.question === 'string'
        ? payload.question
        : `需要确认：${toolName}`
  const options = Array.isArray(payload.options)
    ? payload.options.filter((opt): opt is string => typeof opt === 'string')
    : []

  const submit = async (resolution: Record<string, unknown>) => {
    setBusy(true)
    setError(undefined)
    try {
      await onResolve(interaction.interactionId, resolution)
    } catch (err) {
      setError(err instanceof Error ? err.message : '提交确认失败')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      role="region"
      aria-label={isApproval ? '工具执行审批' : '需要你的回复'}
      data-solaris-interaction={interaction.interactionId}
      style={{
        margin: '12px 0',
        padding: 14,
        borderRadius: 12,
        border: '1px solid var(--teloa-design-border, #e5e7eb)',
        background: 'var(--teloa-design-surface, #ffffff)',
        display: 'grid',
        gap: 10,
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 600 }}>
        <ShieldAlert size={16} aria-hidden="true" />
        <span>{isApproval ? `审批请求 · ${toolName}` : '等待你的回复'}</span>
      </div>
      <p style={{ margin: 0, fontSize: 13 }}>{summary}</p>
      {isApproval && payload.arguments !== undefined && (
        <pre
          style={{
            margin: 0,
            padding: 8,
            borderRadius: 8,
            fontSize: 12,
            overflowX: 'auto',
            background: 'var(--teloa-design-subtle, #f3f4f6)',
          }}
        >
          {typeof payload.arguments === 'string'
            ? payload.arguments
            : JSON.stringify(payload.arguments, null, 2)}
        </pre>
      )}
      {isApproval ? (
        <div style={{ display: 'flex', gap: 8 }}>
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit({ approved: true, decision: 'allow' })}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 12px',
              borderRadius: 8,
              border: 'none',
              background: 'var(--teloa-design-primary, #111827)',
              color: 'var(--teloa-design-on-primary, #ffffff)',
              cursor: 'pointer',
            }}
          >
            <Check size={14} />
            <span>允许执行</span>
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void submit({ approved: false, decision: 'deny', reason: '用户拒绝' })}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '6px 12px',
              borderRadius: 8,
              border: '1px solid var(--teloa-design-border, #d1d5db)',
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
            }}
          >
            <X size={14} />
            <span>拒绝</span>
          </button>
        </div>
      ) : (
        <div style={{ display: 'grid', gap: 8 }}>
          {options.length > 0 && (
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {options.map(opt => (
                <button
                  key={opt}
                  type="button"
                  disabled={busy}
                  onClick={() => void submit({ answer: opt })}
                  style={{
                    padding: '5px 10px',
                    borderRadius: 8,
                    border: '1px solid var(--teloa-design-border, #d1d5db)',
                    background: 'var(--teloa-design-subtle, #f9fafb)',
                    cursor: 'pointer',
                  }}
                >
                  {opt}
                </button>
              ))}
            </div>
          )}
          <form
            onSubmit={e => {
              e.preventDefault()
              if (!answer.trim()) return
              void submit({ answer: answer.trim() })
            }}
            style={{ display: 'flex', gap: 8 }}
          >
            <input
              type="text"
              value={answer}
              onChange={e => setAnswer(e.target.value)}
              placeholder="输入你的回复…"
              aria-label="回复内容"
              style={{
                flex: 1,
                padding: '6px 10px',
                borderRadius: 8,
                border: '1px solid var(--teloa-design-border, #d1d5db)',
                background: 'transparent',
                color: 'inherit',
              }}
            />
            <button type="submit" disabled={busy || !answer.trim()}>
              提交回复
            </button>
          </form>
        </div>
      )}
      {error && (
        <p role="alert" style={{ margin: 0, color: 'var(--teloa-danger, #dc2626)', fontSize: 12 }}>
          {error}
        </p>
      )}
    </section>
  )
}
