import { useEffect, useState } from 'react'
import { ArrowUpRight, RefreshCw } from 'lucide-react'
import type { SolarisApiClient } from '../platform/rpc-client.ts'
import type { WorkbenchView } from '../store.ts'

export type SolarisDomainView = Exclude<WorkbenchView, 'home' | 'messages' | 'settings'>

const VIEW_META: Record<SolarisDomainView, { title: string; subtitle: string }> = {
  attention: {
    title: '需要你',
    subtitle: '待确认任务、待审批交互与需人工介入的工作事项',
  },
  team: {
    title: '同事与协作群',
    subtitle: '已上岗数字员工、分身与团队协作群（PostgreSQL 实时数据）',
  },
  spaces: {
    title: '业务空间',
    subtitle: '个人空间与行业业务域配置概览',
  },
  tasks: {
    title: '任务',
    subtitle: '团队交办与追踪中的任务列表，支持直接发起 Solaris 会话协作',
  },
  plans: {
    title: '计划',
    subtitle: '周期与事件触发的自动化工作计划',
  },
  projects: {
    title: '项目',
    subtitle: '跨任务、跨同事的长期协作项目',
  },
  resources: {
    title: '资料与知识库',
    subtitle: '已授权的 Markdown 知识文档与业务参考资料',
  },
  market: {
    title: '官方目录与市场',
    subtitle: 'Teloa 官方行业方案、同事模板与技能目录',
  },
}

type DomainCard = {
  id: string
  title: string
  badge?: string | undefined
  description?: string | undefined
  meta?: string | undefined
  promptHint?: string | undefined
}

function asArray(value: unknown): any[] {
  if (Array.isArray(value)) return value
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    for (const key of ['items', 'entries', 'roles', 'tasks', 'plans', 'groups', 'projects', 'spaces', 'resources']) {
      if (Array.isArray(obj[key])) return obj[key] as any[]
    }
  }
  return []
}

function localizedText(value: unknown, fallback = ''): string {
  if (typeof value === 'string') return value
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>
    const locales = obj.locales as Record<string, unknown> | undefined
    if (typeof locales?.['zh-CN'] === 'string') return locales['zh-CN']
    if (typeof obj.original === 'string') return obj.original
    if (typeof locales?.en === 'string') return locales.en
  }
  return fallback
}

export function SolarisDomainHub({
  view,
  api,
  onStartSession,
}: {
  view: SolarisDomainView
  api: SolarisApiClient
  onStartSession: (title: string, initialPrompt?: string) => void | Promise<void>
}) {
  const [cards, setCards] = useState<DomainCard[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string>()

  const load = async () => {
    setLoading(true)
    setError(undefined)
    if (!api.rpc) {
      setCards([])
      setLoading(false)
      return
    }
    try {
      const next: DomainCard[] = []
      if (view === 'team') {
        const [rolesRaw, groupsRaw] = await Promise.all([
          api.rpc('roles/list', {}).catch(() => []),
          api.rpc('groups/list', {}).catch(() => []),
        ])
        for (const r of asArray(rolesRaw)) {
          next.push({
            id: `role:${r.id}`,
            title: String(r.name ?? r.id),
            badge: r.kind === 'twin' ? '分身' : r.state === 'active' ? '在岗同事' : String(r.state ?? '同事'),
            description: String(r.duty ?? ''),
            meta: Array.isArray(r.scopes) ? `范围：${r.scopes.join(' / ')}` : undefined,
            promptHint: `请以「${r.name}」的职责协助处理当前工作：${r.duty ?? ''}`,
          })
        }
        for (const g of asArray(groupsRaw)) {
          next.push({
            id: `group:${g.id}`,
            title: String(g.name ?? g.id),
            badge: '协作群',
            description: String(g.topic ?? g.description ?? ''),
            meta: g.scope ? `业务范围：${g.scope}` : undefined,
            promptHint: `在协作群「${g.name}」上下文中发起协作同步。`,
          })
        }
      } else if (view === 'tasks') {
        const raw = await api.rpc('tasks/list', {})
        for (const task of asArray(raw)) {
          next.push({
            id: String(task.id),
            title: String(task.title ?? task.id),
            badge: String(task.status ?? 'open'),
            description: String(task.goal ?? ''),
            meta: task.scope ? `范围：${task.scope}` : undefined,
            promptHint: `继续推进任务「${task.title}」：${task.goal ?? ''}`,
          })
        }
      } else if (view === 'plans') {
        const raw = await api.rpc('plans/list', {})
        for (const plan of asArray(raw)) {
          next.push({
            id: String(plan.id),
            title: String(plan.title ?? plan.name ?? plan.id),
            badge: String(plan.state ?? 'paused'),
            description: String(plan.goal ?? plan.summary ?? ''),
            meta: plan.scope ? `范围：${plan.scope}` : undefined,
          })
        }
      } else if (view === 'projects') {
        const raw = await api.rpc('projects/list', {})
        for (const proj of asArray(raw)) {
          next.push({
            id: String(proj.id),
            title: String(proj.title ?? proj.name ?? proj.id),
            badge: String(proj.status ?? 'active'),
            description: String(proj.goal ?? proj.description ?? ''),
          })
        }
      } else if (view === 'resources') {
        const [docsRaw, resRaw] = await Promise.all([
          api.rpc('markdown-knowledge/list', {}).catch(() => []),
          api.rpc('resources/list', {}).catch(() => []),
        ])
        for (const doc of asArray(docsRaw)) {
          next.push({
            id: `doc:${doc.id}`,
            title: String(doc.title ?? doc.id),
            badge: String(doc.category ?? '知识文档'),
            description: typeof doc.markdown === 'string' ? doc.markdown.slice(0, 140) : '',
            meta: Array.isArray(doc.scopeIds) ? `范围：${doc.scopeIds.join(' / ')}` : undefined,
          })
        }
        if (next.length === 0) {
          for (const res of asArray(resRaw)) {
            next.push({
              id: `res:${res.id}`,
              title: String(res.title ?? res.spec?.title ?? res.id),
              badge: String(res.status ?? 'active'),
              meta: Array.isArray(res.scopeIds) ? `范围：${res.scopeIds.join(' / ')}` : undefined,
            })
          }
        }
      } else if (view === 'market') {
        const raw = await api.rpc('market/catalog', {})
        for (const entry of asArray(raw)) {
          const title = localizedText(entry.localized?.title, String(entry.title ?? entry.id))
          const desc = localizedText(entry.localized?.description, String(entry.description ?? ''))
          next.push({
            id: String(entry.id ?? entry.entryId ?? Math.random()),
            title,
            badge: String(entry.kind ?? entry.category ?? '官方目录'),
            description: desc,
            meta: entry.version ? `版本 v${entry.version}` : undefined,
          })
        }
      } else if (view === 'spaces') {
        const raw = await api.rpc('business-spaces/list', {})
        for (const space of asArray(raw)) {
          next.push({
            id: String(space.id ?? space.scope ?? Math.random()),
            title: String(space.title ?? space.name ?? space.scope ?? '业务空间'),
            badge: String(space.kind ?? 'space'),
            meta: space.scope ? `范围：${space.scope}` : undefined,
          })
        }
      } else if (view === 'attention') {
        const raw = await api.rpc('work-attention/list', {})
        for (const item of asArray(raw)) {
          next.push({
            id: String(item.id ?? item.taskId ?? Math.random()),
            title: String(item.title ?? item.summary ?? '待处理事项'),
            badge: String(item.kind ?? item.status ?? '待处理'),
            description: String(item.reason ?? item.detail ?? ''),
          })
        }
      }
      setCards(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : '加载业务数据失败')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load()
  }, [view, api])

  const meta = VIEW_META[view]

  return (
    <section
      aria-label={meta.title}
      data-solaris-domain-hub={view}
      style={{ flex: 1, overflowY: 'auto', padding: 24, display: 'grid', gap: 16, alignContent: 'start' }}
    >
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
        <div>
          <h2 style={{ margin: 0, fontSize: 20 }}>{meta.title}</h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--teloa-design-muted, #6b7280)' }}>
            {meta.subtitle}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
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
          <RefreshCw size={14} />
          <span>刷新</span>
        </button>
      </header>

      {error && (
        <div
          role="alert"
          style={{
            padding: 12,
            borderRadius: 10,
            border: '1px solid #fca5a5',
            background: 'rgba(239,68,68,0.08)',
            fontSize: 13,
          }}
        >
          {error}
        </div>
      )}

      {loading ? (
        <p style={{ fontSize: 13, color: 'var(--teloa-design-muted, #6b7280)' }}>正在加载实时业务数据…</p>
      ) : cards.length === 0 ? (
        <div
          style={{
            padding: 24,
            borderRadius: 12,
            border: '1px dashed var(--teloa-design-border, #d1d5db)',
            fontSize: 13,
            color: 'var(--teloa-design-muted, #6b7280)',
          }}
        >
          当前视图暂无记录，可在 Solaris 会话中直接用自然语言创建或探索业务工具。
        </div>
      ) : (
        <div
          style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))',
            gap: 12,
          }}
        >
          {cards.map(card => (
            <article
              key={card.id}
              style={{
                padding: 14,
                borderRadius: 12,
                border: '1px solid var(--teloa-design-border, #e5e7eb)',
                display: 'grid',
                gap: 8,
                alignContent: 'space-between',
              }}
            >
              <div style={{ display: 'grid', gap: 6 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                  <strong style={{ fontSize: 14 }}>{card.title}</strong>
                  {card.badge && (
                    <span
                      style={{
                        fontSize: 11,
                        padding: '2px 8px',
                        borderRadius: 999,
                        border: '1px solid var(--teloa-design-border, #d1d5db)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {card.badge}
                    </span>
                  )}
                </div>
                {card.description && (
                  <p style={{ margin: 0, fontSize: 13, lineHeight: 1.5, color: 'var(--teloa-design-muted, #6b7280)' }}>
                    {card.description}
                  </p>
                )}
                {card.meta && (
                  <div style={{ fontSize: 12, color: 'var(--teloa-design-muted, #6b7280)' }}>{card.meta}</div>
                )}
              </div>
              <div>
                <button
                  type="button"
                  onClick={() => void onStartSession(card.title, card.promptHint)}
                  style={{
                    display: 'inline-flex',
                    alignItems: 'center',
                    gap: 4,
                    fontSize: 12,
                    padding: '5px 10px',
                    borderRadius: 8,
                    border: '1px solid var(--teloa-design-border, #d1d5db)',
                    background: 'transparent',
                    color: 'inherit',
                    cursor: 'pointer',
                  }}
                >
                  <span>在 Solaris 会话中协作</span>
                  <ArrowUpRight size={13} />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  )
}
