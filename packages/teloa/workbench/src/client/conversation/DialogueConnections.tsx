import type { ApplicationConnectionChoice, ApplicationConnectionOption } from '@teloa/protocol'
import { useBusinessRead } from '../business/read.tsx'
import { useI18n } from '../i18n/provider.tsx'

export function DialogueConnections({
  conversation,
  revision,
  selected,
  change,
  disabled,
}: {
  conversation: string
  revision: number
  selected: readonly ApplicationConnectionChoice[]
  change: (values: ApplicationConnectionChoice[]) => void
  disabled: boolean
}) {
  const { locale } = useI18n(),
    zh = locale.startsWith('zh')
  const { data } = useBusinessRead<{
    conversationId: string
    options: ApplicationConnectionOption[]
  }>(`/conversations/${conversation}/application-connections`, revision)
  const options = data?.conversationId === conversation ? data.options : []
  const groups = new Map<string, ApplicationConnectionOption[]>()
  for (const option of options) {
    const existing = groups.get(option.applicationId) ?? []
    existing.push(option)
    groups.set(option.applicationId, existing)
  }
  if (!groups.size && !selected.length) return null
  const current = new Map(selected.map((row) => [row.applicationId, row.connectionId]))
  const invalid = selected.filter(
    (row) =>
      !options.some(
        (option) =>
          option.applicationId === row.applicationId && option.connectionId === row.connectionId,
      ),
  )
  return (
    <details>
      <summary>{zh ? '本轮应用连接' : 'Application connections for this turn'}</summary>
      {[...groups].map(([applicationId, choices]) => (
        <label key={applicationId}>
          {choices[0]!.title}
          <select
            aria-label={choices[0]!.title}
            disabled={disabled}
            value={current.get(applicationId) ?? ''}
            onChange={(e) => {
              const connectionId = e.currentTarget.value
              change([
                ...selected.filter((row) => row.applicationId !== applicationId),
                ...(connectionId ? [{ applicationId, connectionId }] : []),
              ])
            }}
          >
            <option value="">{zh ? '沿用默认' : 'Use default'}</option>
            {choices.map((option) => (
              <option key={option.connectionId} value={option.connectionId}>
                {option.name}
              </option>
            ))}
          </select>
        </label>
      ))}
      {data?.conversationId === conversation && invalid.length > 0 && (
        <button
          type="button"
          disabled={disabled}
          onClick={() => change(selected.filter((value) => !invalid.includes(value)))}
        >
          {zh ? '移除已不可用的连接选择' : 'Clear unavailable connections'}
        </button>
      )}
    </details>
  )
}
