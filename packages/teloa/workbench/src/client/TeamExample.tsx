import { useRef, useState } from 'react'
import type { ExampleEntry, TeamExampleInfo } from '@teloa/protocol'
import { teamRequest } from './teams-client.ts'
import { businessLink } from './business/route.ts'
import { useI18n } from './i18n/provider.tsx'
import { Button } from './conversation/primitives/Button.tsx'

export function OpenExample() {
  const { t } = useI18n(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const request = useRef<string>()
  async function open() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      const list = await teamRequest<{ examples: ExampleEntry[] }>('/api/team-examples')
      const example = list.examples[0]
      if (!example) {
        setError(t('example.unavailable'))
        return
      }
      request.current ??= crypto.randomUUID()
      const result = await teamRequest<TeamExampleInfo>('/api/team-examples', 'POST', {
        requestId: request.current,
        package: example.package,
      })
      request.current = undefined
      location.hash = businessLink(new URLSearchParams(), {
        team: result.teamId,
        board: result.dashboardId,
        section: 'dashboards',
      })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div>
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => void open()}>
        {t('example.open')}
      </Button>
      {error && <p role="alert">{error}</p>}
    </div>
  )
}
export function ExampleTeamActions({ team, onRemoved }: { team: string; onRemoved: () => void }) {
  const { t } = useI18n(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  async function remove() {
    if (busy) return
    setBusy(true)
    setError('')
    try {
      await teamRequest('/api/team-examples/' + team, 'DELETE')
      onRemoved()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section aria-label={t('example.label')}>
      <p>{t('example.fiction')}</p>
      <a href={'#market?example=' + encodeURIComponent(team)}>{t('example.create')}</a>{' '}
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => void remove()}>
        {t('example.remove')}
      </Button>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
