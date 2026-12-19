import { useState } from 'react'
import { CheckSquare, Cpu, GitBranch, History, Minimize2, Network, RotateCcw } from 'lucide-react'
import { computeKvCacheHitRate, type SolarisSessionState } from './SolarisSessionStore.ts'

export type SolarisRailTab = 'tasks' | 'subagents' | 'usage' | 'timeline'

export function SolarisRightRail({
  state,
  onCompact,
  onRewind,
  onFork,
}: {
  state: SolarisSessionState
  onCompact: () => Promise<void>
  onRewind: (safePointId: string) => Promise<void>
  onFork: (safePointId?: string) => Promise<void>
}) {
  const [tab, setTab] = useState<SolarisRailTab>('tasks')
  const [busy, setBusy] = useState(false)
  const hitRate = computeKvCacheHitRate(state.usage)

  const run = async (fn: () => Promise<void>) => {
    setBusy(true)
    try {
      await fn()
    } finally {
      setBusy(false)
    }
  }

  return (
    <aside
      aria-label="Solaris 运行时面板"
      data-solaris-right-rail="true"
      style={{
        width: 300,
        borderLeft: '1px solid var(--teloa-design-border, #e5e7eb)',
        background: 'var(--teloa-design-surface, #ffffff)',
        display: 'flex',
        flexDirection: 'column',
        flexShrink: 0,
      }}
    >
      <div
        role="tablist"
        aria-label="Solaris 面板页签"
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(4, 1fr)',
          borderBottom: '1px solid var(--teloa-design-border, #e5e7eb)',
          fontSize: 12,
        }}
      >
        {(
          [
            ['tasks', '任务板', CheckSquare],
            ['subagents', '子代理', Network],
            ['usage', '上下文', Cpu],
            ['timeline', '安全点', History],
          ] as const
        ).map(([id, label, Icon]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            onClick={() => setTab(id)}
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 4,
              padding: '10px 4px',
              border: 'none',
              borderBottom: tab === id ? '2px solid var(--teloa-design-primary, #111827)' : '2px solid transparent',
              background: 'transparent',
              color: 'inherit',
              cursor: 'pointer',
              fontWeight: tab === id ? 600 : 400,
            }}
          >
            <Icon size={13} aria-hidden="true" />
            <span>{label}</span>
          </button>
        ))}
      </div>

      <div style={{ flex: 1, overflowY: 'auto', padding: 14, fontSize: 13 }}>
        {tab === 'tasks' && (
          <div style={{ display: 'grid', gap: 8 }}>
            <strong>TaskBoard（{state.taskBoard.length}）</strong>
            {state.taskBoard.length === 0 ? (
              <p style={{ margin: 0, color: 'var(--teloa-design-muted, #6b7280)' }}>暂无任务板条目</p>
            ) : (
              state.taskBoard.map(item => (
                <div
                  key={item.id}
                  style={{
                    padding: 8,
                    borderRadius: 8,
                    border: '1px solid var(--teloa-design-border, #e5e7eb)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <span>{item.title}</span>
                    <span style={{ fontSize: 11, color: 'var(--teloa-design-muted, #6b7280)' }}>{item.status}</span>
                  </div>
                  {item.notes && <p style={{ margin: '4px 0 0', fontSize: 12 }}>{item.notes}</p>}
                </div>
              ))
            )}
          </div>
        )}

        {tab === 'subagents' && (
          <div style={{ display: 'grid', gap: 8 }}>
            <strong>对话与委派树（{state.subagents.length}）</strong>
            {state.subagents.map(node => (
              <div
                key={node.conversationId}
                style={{
                  padding: 8,
                  borderRadius: 8,
                  border: '1px solid var(--teloa-design-border, #e5e7eb)',
                  marginLeft: node.parentConversationId ? 14 : 0,
                }}
              >
                <div style={{ fontWeight: 500 }}>{node.title ?? node.conversationId}</div>
                <div style={{ fontSize: 11, color: 'var(--teloa-design-muted, #6b7280)' }}>
                  {node.profileKey ?? 'main'} · {node.status}
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === 'usage' && (
          <div style={{ display: 'grid', gap: 10 }}>
            <strong>上下文与 KV Cache</strong>
            {typeof state.usage.contextBudget === 'number' && state.usage.contextBudget > 0 && (
              <div
                style={{
                  display: 'grid',
                  gap: 4,
                  padding: 8,
                  borderRadius: 8,
                  border: '1px solid var(--teloa-design-border, #e5e7eb)',
                  fontSize: 12,
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                  <span>上下文窗口预算</span>
                  <strong>
                    {Math.min(
                      100,
                      Math.round(
                        (state.usage.budgetRatio ??
                          (state.usage.contextTokens ?? 0) / state.usage.contextBudget) * 100,
                      ),
                    )}
                    %
                  </strong>
                </div>
                <div
                  style={{
                    height: 6,
                    borderRadius: 999,
                    background: 'var(--teloa-design-border, #e5e7eb)',
                    overflow: 'hidden',
                  }}
                >
                  <div
                    style={{
                      height: '100%',
                      width: `${Math.min(
                        100,
                        Math.max(
                          2,
                          Math.round(
                            (state.usage.budgetRatio ??
                              (state.usage.contextTokens ?? 0) / state.usage.contextBudget) * 100,
                          ),
                        ),
                      )}%`,
                      background: 'var(--teloa-design-primary, #111827)',
                    }}
                  />
                </div>
                <div style={{ fontSize: 11, color: 'var(--teloa-design-muted, #6b7280)' }}>
                  {(state.usage.contextTokens ?? 0).toLocaleString()} /{' '}
                  {state.usage.contextBudget.toLocaleString()} tokens
                </div>
              </div>
            )}
            <div style={{ display: 'grid', gap: 6, fontSize: 12 }}>
              <div>Prefix KV Cache 命中率：<strong>{hitRate}%</strong></div>
              <div>输入 Tokens：{state.usage.input.toLocaleString()}</div>
              <div>缓存命中 Read：{state.usage.cacheRead.toLocaleString()}</div>
              <div>缓存写入 Write：{state.usage.cacheWrite.toLocaleString()}</div>
              <div>输出 Tokens：{state.usage.output.toLocaleString()}</div>
              <div>推理 Reasoning：{state.usage.reasoning.toLocaleString()}</div>
            </div>
            {state.usage.byPurpose && state.usage.byPurpose.length > 0 && (
              <div
                style={{
                  display: 'grid',
                  gap: 6,
                  padding: 8,
                  borderRadius: 8,
                  border: '1px solid var(--teloa-design-border, #e5e7eb)',
                  fontSize: 12,
                }}
              >
                <strong>按用途归因</strong>
                {state.usage.byPurpose.map(item => (
                  <div key={item.purpose} style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                    <span>{item.purpose}</span>
                    <span style={{ color: 'var(--teloa-design-muted, #6b7280)' }}>
                      {item.attempts} 次 · {item.totalTokens.toLocaleString()} tok
                    </span>
                  </div>
                ))}
              </div>
            )}
            {state.usage.compactionSpans && state.usage.compactionSpans.length > 0 && (
              <div style={{ display: 'grid', gap: 6 }}>
                <strong style={{ fontSize: 12 }}>
                  &lt;unit_spine&gt; 压缩锚点索引（{state.usage.compactionSpans.length}）
                </strong>
                <div style={{ fontSize: 11, color: 'var(--teloa-design-muted, #6b7280)' }}>
                  支持零模型本地 recall_context（BM25F 检索 / 区间浏览 / 字节切片）
                </div>
                {state.usage.compactionSpans.map(span => (
                  <div
                    key={span.summaryId || `${span.startUnitId}-${span.endUnitId}`}
                    style={{
                      padding: 8,
                      borderRadius: 8,
                      border: '1px solid var(--teloa-design-border, #e5e7eb)',
                      display: 'grid',
                      gap: 4,
                      fontSize: 12,
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6 }}>
                      <strong>{span.summaryId || 'compact'}</strong>
                      <span style={{ fontSize: 11, color: 'var(--teloa-design-muted, #6b7280)' }}>
                        {span.startUnitId}..{span.endUnitId} · {span.unitCount} 单元
                      </span>
                    </div>
                    {span.summaryPreview && (
                      <p
                        style={{
                          margin: 0,
                          fontSize: 11,
                          color: 'var(--teloa-design-muted, #6b7280)',
                          display: '-webkit-box',
                          WebkitLineClamp: 2,
                          WebkitBoxOrient: 'vertical',
                          overflow: 'hidden',
                        }}
                      >
                        {span.summaryPreview}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
            <button
              type="button"
              disabled={busy || state.compacting}
              onClick={() => void run(onCompact)}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: 6,
                padding: '7px 10px',
                borderRadius: 8,
                border: '1px solid var(--teloa-design-border, #d1d5db)',
                background: 'transparent',
                color: 'inherit',
                cursor: 'pointer',
              }}
            >
              <Minimize2 size={13} />
              <span>{state.compacting ? '正在压缩…' : '立即压缩上下文'}</span>
            </button>
          </div>
        )}

        {tab === 'timeline' && (
          <div style={{ display: 'grid', gap: 8 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>安全点（{state.safePoints.length}）</strong>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(() => onFork())}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 12 }}
              >
                <GitBranch size={12} />
                <span>分叉会话</span>
              </button>
            </div>
            {state.safePoints.length === 0 ? (
              <p style={{ margin: 0, color: 'var(--teloa-design-muted, #6b7280)' }}>暂无可回退安全点</p>
            ) : (
              state.safePoints.map(point => (
                <div
                  key={point.id}
                  style={{
                    padding: 8,
                    borderRadius: 8,
                    border: '1px solid var(--teloa-design-border, #e5e7eb)',
                    display: 'grid',
                    gap: 6,
                  }}
                >
                  <div style={{ fontWeight: 500, fontSize: 12 }}>{point.label ?? point.id}</div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void run(() => onRewind(point.id))}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}
                    >
                      <RotateCcw size={11} />
                      <span>回退</span>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void run(() => onFork(point.id))}
                      style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11 }}
                    >
                      <GitBranch size={11} />
                      <span>从此分叉</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}
      </div>
    </aside>
  )
}
