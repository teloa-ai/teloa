import { useEffect, useState } from 'react'
import { Check, KeyRound, RefreshCw } from 'lucide-react'
import type { SolarisApiClient, SolarisModelSnapshot } from '../platform/rpc-client.ts'

export function SolarisModelSettings({ api }: { api: SolarisApiClient }) {
  const [snapshot, setSnapshot] = useState<SolarisModelSnapshot>()
  const [keyDrafts, setKeyDrafts] = useState<Record<string, string>>({})
  const [ollamaModels, setOllamaModels] = useState<string[]>([])
  const [statusMessage, setStatusMessage] = useState<string>()
  const [busy, setBusy] = useState(false)

  const refresh = async () => {
    setBusy(true)
    try {
      const next = await api.getModels()
      setSnapshot(next)
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : '读取模型配置失败')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    void refresh()
  }, [api])

  const saveCredential = async (ref: string) => {
    const val = keyDrafts[ref]?.trim()
    if (!val) return
    setBusy(true)
    setStatusMessage(undefined)
    try {
      await api.setCredential(ref, val)
      setKeyDrafts(prev => ({ ...prev, [ref]: '' }))
      await refresh()
      setStatusMessage(`已安全保存 ${ref}`)
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : '保存凭据失败')
    } finally {
      setBusy(false)
    }
  }

  const discoverOllama = async () => {
    setBusy(true)
    try {
      const result = await api.discoverOllama()
      setOllamaModels(result.models.map(m => m.name))
      setStatusMessage(
        result.reachable ? `已发现 ${result.models.length} 个本机 Ollama 模型` : '本机 Ollama 未运行',
      )
    } catch (error) {
      setStatusMessage(error instanceof Error ? error.message : 'Ollama 探测失败')
    } finally {
      setBusy(false)
    }
  }

  const allModels = (snapshot?.groups ?? []).flatMap(g =>
    g.models.map(m => `${g.id}/${m.id}`),
  )

  return (
    <section
      aria-label="Solaris 模型与提供商设置"
      data-solaris-model-settings="true"
      style={{ display: 'grid', gap: 16, maxWidth: 720 }}
    >
      <header style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <h2 style={{ margin: 0 }}>模型与提供商（Solaris Agent）</h2>
          <p style={{ margin: '4px 0 0', fontSize: 13, color: 'var(--teloa-design-muted, #6b7280)' }}>
            配置 BYOK API 密钥（加密存储）或本机 Ollama 模型，并实时热更新 Solaris 运行时
          </p>
        </div>
        <button type="button" disabled={busy} onClick={() => void refresh()}>
          <RefreshCw size={14} /> 刷新
        </button>
      </header>

      {statusMessage && (
        <p role="status" style={{ margin: 0, fontSize: 13 }}>
          {statusMessage}
        </p>
      )}

      {snapshot && (
        <div style={{ display: 'grid', gap: 8 }}>
          <label style={{ display: 'grid', gap: 4, fontSize: 13 }}>
            <span>默认模型</span>
            <select
              aria-label="默认模型"
              value={snapshot.defaultModel ?? ''}
              onChange={e =>
                void api
                  .updateDefaultModel({ defaultModel: e.target.value })
                  .then(setSnapshot)
              }
              style={{ padding: '6px 10px', borderRadius: 8 }}
            >
              {allModels.map(ref => (
                <option key={ref} value={ref}>
                  {ref}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}

      <div style={{ display: 'grid', gap: 12 }}>
        {(snapshot?.groups ?? []).map(group => (
          <div
            key={group.id}
            style={{
              padding: 12,
              borderRadius: 10,
              border: '1px solid var(--teloa-design-border, #e5e7eb)',
              display: 'grid',
              gap: 8,
            }}
          >
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <strong>{group.label}</strong>
              <span style={{ fontSize: 12, color: 'var(--teloa-design-muted, #6b7280)' }}>
                {group.requiresCredential
                  ? group.hasCredential
                    ? '已配置密钥'
                    : '未配置密钥'
                  : '本机免密钥'}
              </span>
            </div>
            <div style={{ fontSize: 12, color: 'var(--teloa-design-muted, #6b7280)' }}>
              {group.baseUrl}
            </div>
            {group.requiresCredential ? (
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  type="password"
                  placeholder={`输入 ${group.credentialRef}`}
                  aria-label={`${group.label} API 密钥`}
                  value={keyDrafts[group.credentialRef] ?? ''}
                  onChange={e =>
                    setKeyDrafts(prev => ({ ...prev, [group.credentialRef]: e.target.value }))
                  }
                  style={{ flex: 1, padding: '6px 10px', borderRadius: 8 }}
                />
                <button
                  type="button"
                  disabled={busy || !(keyDrafts[group.credentialRef] ?? '').trim()}
                  onClick={() => void saveCredential(group.credentialRef)}
                >
                  <KeyRound size={13} /> 保存
                </button>
              </div>
            ) : (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <button type="button" disabled={busy} onClick={() => void discoverOllama()}>
                  探测本机 Ollama 模型
                </button>
                {ollamaModels.length > 0 && (
                  <span style={{ fontSize: 12 }}>
                    <Check size={12} /> {ollamaModels.join(', ')}
                  </span>
                )}
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  )
}
