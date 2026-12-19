import { useState } from 'react'
import { ChevronDown, ChevronRight, Wrench } from 'lucide-react'
import { MarkdownText, StateDot } from '../platform/primitives.ts'
import { SolarisInteractionCard } from './SolarisInteractionCard.tsx'
import type { SolarisSessionState, SolarisToolCallState, SolarisTurnView } from './SolarisSessionStore.ts'

declare const __SOLARIS_VERSION__: string | undefined
const SOLARIS_VERSION =
  typeof __SOLARIS_VERSION__ === 'string' && __SOLARIS_VERSION__.length > 0 ? __SOLARIS_VERSION__ : '2.0.1'

const LANE_LABELS: Readonly<Record<string, string>> = {
  read_parallel: '只读并发',
  state_serial: '状态串行',
  external_parallel: '外部并发',
  interactive_serial: '交互串行',
  control_serial: '控制串行',
}

function ToolCallRow({ call }: { call: SolarisToolCallState }) {
  const [open, setOpen] = useState(false)
  const laneLabel = call.lane ? LANE_LABELS[call.lane] ?? call.lane : undefined
  return (
    <div
      data-solaris-tool-call={call.callId}
      style={{
        border: '1px solid var(--teloa-design-border, #e5e7eb)',
        borderRadius: 10,
        padding: '8px 10px',
        background: 'var(--teloa-design-subtle, rgba(0,0,0,0.02))',
        fontSize: 12,
      }}
    >
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 8,
          width: '100%',
          background: 'transparent',
          border: 'none',
          color: 'inherit',
          cursor: 'pointer',
          padding: 0,
          textAlign: 'left',
        }}
      >
        {open ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
        <Wrench size={13} aria-hidden="true" />
        <strong style={{ fontFamily: 'monospace' }}>{call.name}</strong>
        {laneLabel && (
          <span
            style={{
              padding: '1px 6px',
              borderRadius: 6,
              background: 'var(--teloa-design-hover, rgba(0,0,0,0.06))',
              fontSize: 11,
            }}
          >
            {laneLabel}
          </span>
        )}
        <span style={{ marginLeft: 'auto', display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <StateDot
            state={
              call.status === 'running' ? 'running' : call.status === 'failed' ? 'error' : 'success'
            }
          />
          <span>{call.progress || (call.status === 'running' ? '执行中…' : call.status === 'failed' ? '失败' : '完成')}</span>
        </span>
      </button>
      {open && (
        <div style={{ marginTop: 8, display: 'grid', gap: 6 }}>
          {call.args !== undefined && (
            <pre style={{ margin: 0, overflowX: 'auto', fontSize: 11 }}>
              {typeof call.args === 'string' ? call.args : JSON.stringify(call.args, null, 2)}
            </pre>
          )}
          {call.output !== undefined && (
            <pre style={{ margin: 0, overflowX: 'auto', fontSize: 11 }}>
              {typeof call.output === 'string' ? call.output : JSON.stringify(call.output, null, 2)}
            </pre>
          )}
        </div>
      )}
    </div>
  )
}

function TurnItem({ turn }: { turn: SolarisTurnView }) {
  const [showReasoning, setShowReasoning] = useState(false)
  const displayText =
    turn.status === 'cancelled'
      ? turn.partialOutput || turn.assistantText
      : turn.assistantText

  return (
    <article
      data-solaris-turn={turn.turnId}
      data-turn-status={turn.status}
      style={{ display: 'grid', gap: 10, paddingBottom: 18 }}
    >
      {turn.userText && (
        <div
          style={{
            justifySelf: 'end',
            maxWidth: '82%',
            padding: '10px 14px',
            borderRadius: 14,
            background: 'var(--teloa-design-subtle, #f3f4f6)',
            whiteSpace: 'pre-wrap',
          }}
        >
          {turn.userText}
        </div>
      )}

      {turn.reasoningText && (
        <div
          style={{
            borderLeft: '2px solid var(--teloa-design-border, #d1d5db)',
            paddingLeft: 10,
            color: 'var(--teloa-design-muted, #6b7280)',
            fontSize: 12,
          }}
        >
          <button
            type="button"
            onClick={() => setShowReasoning(v => !v)}
            style={{
              background: 'transparent',
              border: 'none',
              color: 'inherit',
              cursor: 'pointer',
              padding: 0,
              display: 'inline-flex',
              alignItems: 'center',
              gap: 4,
            }}
          >
            {showReasoning ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
            <span>思考过程</span>
          </button>
          {showReasoning && (
            <p style={{ margin: '6px 0 0', whiteSpace: 'pre-wrap' }}>{turn.reasoningText}</p>
          )}
        </div>
      )}

      {turn.toolCalls.length > 0 && (
        <div style={{ display: 'grid', gap: 6 }}>
          {turn.toolCalls.map(call => (
            <ToolCallRow key={call.callId} call={call} />
          ))}
        </div>
      )}

      {turn.notices.map((notice, idx) => (
        <div
          key={idx}
          role="status"
          style={{
            fontSize: 12,
            color: 'var(--teloa-design-muted, #6b7280)',
            padding: '4px 8px',
            borderRadius: 8,
            background: 'var(--teloa-design-subtle, rgba(0,0,0,0.03))',
          }}
        >
          {notice}
        </div>
      ))}

      {turn.status === 'cancelled' && (
        <div
          data-solaris-partial-output="true"
          style={{
            border: '1px dashed var(--teloa-design-border, #d1d5db)',
            borderRadius: 10,
            padding: 12,
            display: 'grid',
            gap: 6,
          }}
        >
          <span style={{ fontSize: 12, color: 'var(--teloa-design-muted, #6b7280)', fontWeight: 500 }}>
            已停止 · 保留已生成内容
          </span>
          {displayText ? <MarkdownText text={displayText} /> : <p style={{ margin: 0 }}>（停止前暂无输出）</p>}
        </div>
      )}

      {turn.status !== 'cancelled' && displayText && (
        <div style={{ lineHeight: 1.6 }}>
          <MarkdownText text={displayText} />
        </div>
      )}

      {turn.status === 'failed' && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 8,
            padding: '8px 12px',
            borderRadius: 10,
            background: 'rgba(220, 38, 38, 0.08)',
            color: 'var(--teloa-danger, #b91c1c)',
            fontSize: 13,
          }}
        >
          <StateDot state="error" />
          <span>{turn.errorMessage ?? '本轮执行失败'}</span>
        </div>
      )}
    </article>
  )
}

export function SolarisConversationView({
  state,
  onResolveInteraction,
}: {
  state: SolarisSessionState
  onResolveInteraction: (interactionId: string, resolution: Record<string, unknown>) => Promise<void>
}) {
  const pendingInteractions = state.interactions.filter(i => i.status === 'pending')

  return (
    <div
      data-solaris-conversation={state.sessionId}
      style={{
        flex: 1,
        overflowY: 'auto',
        padding: '20px 24px',
        maxWidth: 880,
        width: '100%',
        margin: '0 auto',
        boxSizing: 'border-box',
      }}
    >
      {state.turns.length === 0 && (
        <section style={{ padding: '48px 0', textAlign: 'center', color: 'var(--teloa-design-muted, #6b7280)' }}>
          <h2 style={{ margin: '0 0 8px', color: 'var(--teloa-design-text, inherit)' }}>今天想完成什么？</h2>
          <p style={{ margin: 0, fontSize: 13 }}>
            由 Solaris Agent v{SOLARIS_VERSION} 原生驱动 · 支持工具发现、多员工协作、中途引导与断点分叉
          </p>
        </section>
      )}

      {state.turns.map(turn => (
        <TurnItem key={turn.turnId} turn={turn} />
      ))}

      {pendingInteractions.map(interaction => (
        <SolarisInteractionCard
          key={interaction.interactionId}
          interaction={interaction}
          onResolve={onResolveInteraction}
        />
      ))}

      {state.retryNotice && (
        <p role="status" style={{ fontSize: 12, color: 'var(--teloa-warn, #d97706)' }}>
          {state.retryNotice}
        </p>
      )}
    </div>
  )
}
