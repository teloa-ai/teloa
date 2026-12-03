import { createPortal } from 'react-dom'
import clsx from 'clsx'
import { useEffect, useRef, useState, type RefObject } from 'react'
import type { BackgroundCommand, BackgroundStatus, DeploymentSession } from '@teloa/protocol'
import { Pause, Play, RotateCw, UserRound } from 'lucide-react'
import { Menu, MenuItemButton } from '../conversation/primitives/Menu.tsx'
import { useToast } from '../Toast.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { observeWorkbench } from '../feeds/shared-events.ts'
import { useBusinessRead, usePollAfterRead } from '../business/read.tsx'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import css from '../WorkbenchFrame.module.css'

export function WorkbenchAccountMenu({
  owner,
  initials,
  accountLabel,
  accountPending,
  openAccount,
  statusHost,
  closeNavigation,
  navigationToggle,
}: {
  owner: Extract<DeploymentSession, { status: 'signed-in' }>
  initials: string
  accountLabel: string
  accountPending: boolean
  openAccount: () => void
  statusHost: HTMLElement | null
  closeNavigation: () => void
  navigationToggle: RefObject<HTMLButtonElement>
}) {
  const { t } = useI18n()
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const [revision, setRevision] = useState(0)
  const [busy, setBusy] = useState(false)
  const errorToast = useRef<number>()
  const trigger = useRef<HTMLButtonElement>(null)
  const resumeButton = useRef<HTMLButtonElement>(null)
  const command = useRef<BackgroundCommand>()
  const path = '/api/background-control'
  const status = useBusinessRead<BackgroundStatus>(path, revision, true)
  const [data, setConfirmed] = useState<BackgroundStatus>()
  useEffect(() => {
    const observed = status.data
    // Ignore older reads after a command receipt, but accept updated counts for the same version.
    if (observed)
      setConfirmed((current) =>
        current && current.version > observed.version ? current : observed,
      )
  }, [status.data])
  const refresh = () => setRevision((current) => current + 1)
  const inFlight = data ? data.modelCalls + data.applications + data.sourceReads : 0
  useEffect(() => {
    const feed = observeWorkbench(owner, {
      snapshot: refresh,
      refresh,
      clear: refresh,
      notice: (n) => {
        if (n.type === 'reset' || (n.type === 'change' && n.change.kind === 'backgroundChanged'))
          refresh()
      },
    })
    return () => feed.close()
  }, [owner])
  usePollAfterRead(status, revision, !!data?.paused && inFlight > 0, 1500, setRevision)
  async function change(action: BackgroundCommand['action']) {
    if (!data || busy || data.paused === (action === 'pause')) return
    const previous = command.current
    const pending =
      previous?.action === action && previous.expectedVersion === data.version
        ? previous
        : {
            requestId: crypto.randomUUID(),
            expectedVersion: data.version,
            action,
            reason: '',
          }
    command.current = pending
    setBusy(true)
    if (errorToast.current !== undefined) toast.dismiss(errorToast.current)
    try {
      const receipt = await teamRequest<BackgroundStatus>(path, 'POST', pending)
      if (action === 'resume' && document.activeElement === resumeButton.current) {
        const visibleToggle = navigationToggle.current?.getClientRects().length
          ? navigationToggle.current
          : trigger.current
        visibleToggle?.focus()
      }
      setConfirmed((current) => (current && current.version >= receipt.version ? current : receipt))
      command.current = undefined
    } catch (e) {
      if (e instanceof TeamRequestError && e.status < 500) command.current = undefined
      errorToast.current = toast.show({ tone: 'error', message: t('background.changeFailed') })
    } finally {
      setBusy(false)
      refresh()
    }
  }
  return (
    <>
      {data?.paused &&
        statusHost &&
        createPortal(
          <div className={css.backgroundControl}>
            <span role="status">
              {inFlight ? t('background.stopping', { count: inFlight }) : t('background.paused')}
              {data.needsReview ? ' · ' + t('background.review', { count: data.needsReview }) : ''}
            </span>
            <button
              ref={resumeButton}
              type="button"
              className={css.hubTab}
              aria-label={t('background.resume')}
              title={t('background.resume')}
              disabled={busy}
              onClick={() => void change('resume')}
            >
              <Play size={14} aria-hidden />
              <span>{t('background.resumeShort')}</span>
            </button>
          </div>,
          statusHost,
        )}
      <Menu
        portal
        autoFocus
        side="top"
        align="start"
        open={open}
        onClose={() => setOpen(false)}
        anchor={
          <button
            ref={trigger}
            type="button"
            className={clsx(css.profileButton, css.avatar)}
            aria-label={accountLabel}
            title={accountLabel}
            aria-haspopup="menu"
            aria-expanded={open}
            onClick={() => setOpen((value) => !value)}
          >
            {initials || <UserRound size={16} aria-hidden />}
          </button>
        }
      >
        <MenuItemButton
          icon={<UserRound size={16} />}
          disabled={accountPending}
          onSelect={() => {
            setOpen(false)
            trigger.current?.focus()
            closeNavigation()
            openAccount()
          }}
        >
          {accountLabel}
        </MenuItemButton>
        {status.error && (
          <MenuItemButton icon={<RotateCw size={16} />} onSelect={refresh}>
            {t('background.changeFailed')} · {t('common.retry')}
          </MenuItemButton>
        )}
        {!data?.paused && (
          <MenuItemButton
            icon={<Pause size={16} />}
            disabled={!data || busy}
            onSelect={() => {
              setOpen(false)
              closeNavigation()
              void change('pause')
            }}
          >
            {t('background.pause')}
          </MenuItemButton>
        )}
      </Menu>
    </>
  )
}
