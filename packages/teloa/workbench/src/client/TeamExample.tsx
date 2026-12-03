import teamCss from './business/BusinessWorkspace.module.css'
import { useEffect, useRef, useState } from 'react'
import {
  examplePackageRef,
  teamExampleInfo,
  type ExampleEntry,
  type ExamplePackageRef,
} from '@teloa/protocol'
import { teamRequest, TeamRequestError } from './teams-client.ts'
import { businessLink } from './business/route.ts'
import { useI18n } from './i18n/provider.tsx'
import { Button } from './conversation/primitives/Button.tsx'
import { useMousePress } from './use-mouse-press.ts'

export function CreateExampleTeam() {
  const { t } = useI18n(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const pending = useRef<{ requestId: string; package: ExamplePackageRef }>()
  const active = useRef<AbortController>()
  const press = useMousePress()
  useEffect(() => () => active.current?.abort(), [])
  async function open(menu: HTMLDetailsElement | null) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    const origin = location.hash
    const here = () =>
      !controller.signal.aborted && location.hash === origin && (!menu || menu.open)
    setBusy(true)
    setError('')
    try {
      if (!pending.current) {
        const list = await teamRequest<{ examples: ExampleEntry[] }>(
          '/api/team-examples',
          'GET',
          undefined,
          controller.signal,
        )
        if (!here()) return
        const example = list.examples[0]
        if (!example) {
          setError(t('example.unavailable'))
          return
        }
        const selected = examplePackageRef.safeParse(example.package)
        if (!selected.success) throw Error(t('task.directory.responseMismatch'))
        pending.current = { requestId: crypto.randomUUID(), package: selected.data }
      }
      const command = pending.current
      const receipt = teamExampleInfo.safeParse(
        await teamRequest('/api/team-examples', 'POST', command, controller.signal),
      )
      if (!here()) return
      if (!receipt.success) throw Error(t('task.directory.responseMismatch'))
      const result = receipt.data,
        selected = command.package
      if (
        result.package.source !== selected.source ||
        result.package.key !== selected.key ||
        result.package.version !== selected.version ||
        result.package.digest !== selected.digest
      )
        throw Error(t('task.directory.responseMismatch'))
      pending.current = undefined
      location.hash = businessLink(new URLSearchParams(), {
        team: result.teamId,
        board: result.dashboardId,
        section: 'dashboards',
      })
    } catch (e) {
      if (!here()) return
      if (e instanceof TeamRequestError && [404, 410, 422].includes(e.status))
        pending.current = undefined
      setError((e as Error).message)
    } finally {
      active.current = undefined
      if (!controller.signal.aborted) setBusy(false)
    }
  }
  return (
    <>
      <button
        type="button"
        {...press}
        disabled={busy}
        onClick={(event) => void open(event.currentTarget.closest('details'))}
      >
        {t('example.label')}
      </button>
      {error && <p role="alert">{error}</p>}
    </>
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
    <section className={teamCss.exampleActions} aria-label={t('example.label')}>
      <p>{t('example.fiction')}</p>
      <a href={'#market?example=' + encodeURIComponent(team)}>{t('example.create')}</a>{' '}
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => void remove()}>
        {t('example.remove')}
      </Button>
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
