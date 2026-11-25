import { useEffect, useRef, useState } from 'react'
import { z } from 'zod'
import { type DashboardShareSnapshot, type GroupSummary } from '@teloa/protocol'
import { useLightDraft } from '../light-dialog-drafts.ts'
import { contentDigest } from '../content-digest.ts'
import { useI18n } from '../i18n/provider.tsx'
import { transferGroupFile } from '../groups/files/drafts.ts'
import { teamRequest, TeamRequestError } from '../teams-client.ts'
import { usePendingCommand } from '../use-pending-command.ts'
import { useBusinessRead } from './read.tsx'
import { dashboardShareEdition } from './dashboard-share-files.ts'
import { readSnapshot, type DashboardTarget } from './dashboard-share-api.ts'
import css from './BusinessDashboardShare.module.css'

const hash = z.hex().length(64)
const pendingDelivery = z.strictObject({
  group: z.uuid(),
  name: z.string(),
  revision: z.int().nonnegative(),
  requestId: z.uuid(),
  snapshot: hash,
  through: z.string().regex(/^\d+$/),
  capturedAt: z.iso.datetime({ offset: true }),
  boardDigest: hash,
  range: z.string().optional(),
  body: z.string().min(1).max(16000),
  files: z.array(z.uuid()).min(1).max(2),
})
type Delivery = z.infer<typeof pendingDelivery>
const receipt = z.object({ id: z.uuid(), position: z.string().regex(/^[1-9]\d*$/) })
async function received(command: Delivery, signal: AbortSignal) {
  try {
    receipt.parse(
      await teamRequest(
        '/api/groups/' + command.group + '/message-requests/' + command.requestId,
        'GET',
        undefined,
        signal,
      ),
    )
    return true
  } catch (reason) {
    if (
      reason instanceof TeamRequestError &&
      reason.status === 404 &&
      reason.message === 'group_message_receipt_not_found'
    )
      return false
    throw reason
  }
}
// An upload can finish even when its HTTP reply is lost. The same draft and bytes reuse the ticket.
function uploadId(
  batch: string,
  group: string,
  revision: number,
  snapshot: string,
  digest: string,
) {
  const hex = contentDigest(
    new TextEncoder().encode([batch, group, revision, snapshot, digest].join('/')),
  )
  const variant = ((parseInt(hex[16]!, 16) & 3) | 8).toString(16)
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    '4' + hex.slice(13, 16),
    variant + hex.slice(17, 20),
    hex.slice(20, 32),
  ].join('-')
}
type Format = 'png' | 'csv' | 'both'
type Notice =
  | 'dashboardShare.sent'
  | 'dashboardShare.failed'
  | 'dashboardShare.pending'
  | 'dashboardShare.groupChanged'
  | 'dashboardShare.readFailed'
export function DashboardShareGroup({
  scope,
  target,
  snapshot,
  teamName,
  makeFile,
  verify,
}: {
  scope: string
  target: DashboardTarget
  snapshot: DashboardShareSnapshot | undefined
  teamName: string
  makeFile: (kind: 'png' | 'csv') => Promise<File>
  verify: (signal: AbortSignal) => Promise<void>
}) {
  const { t } = useI18n()
  const [{ groupId, format, batch }, edit, clear] = useLightDraft<{
    groupId: string
    format: Format
    batch: string
  }>('dashboard-share:' + scope + ':' + target.team + ':' + target.board, () => ({
    groupId: '',
    format: 'png',
    batch: crypto.randomUUID(),
  }))
  const choose = (groupId: string) => edit((draft) => ({ ...draft, groupId }))
  const selectFormat = (format: Format) => edit((draft) => ({ ...draft, format }))
  const [notice, setNotice] = useState<Notice | null>(null),
    [busy, setBusy] = useState(false),
    [sent, setSent] = useState(false),
    [revision, refresh] = useState(0)
  const work = useRef<AbortController | null>(null)
  const recovery = usePendingCommand(
    'teloa:draft:' + scope + ':dashboard-share:' + target.team + ':' + target.board,
    pendingDelivery,
  )
  const saved = recovery.pending
  const pending = saved && saved !== 'damaged' ? saved : null
  const list = useBusinessRead<{ groups: GroupSummary[] }>(
    '/api/groups?team=' + target.team,
    revision,
  )
  const selected = list.data?.groups.find((group) => group.id === groupId)
  const raw = snapshot?.raw.state === 'ready'
  const key = pending?.requestId
  const remember = recovery.remember
  useEffect(() => () => work.current?.abort(), [])
  useEffect(() => {
    if (!pending || work.current) return
    const read = new AbortController()
    void received(pending, read.signal).then(
      (found) => {
        if (read.signal.aborted || work.current) return
        if (found) {
          setSent(true)
          setNotice('dashboardShare.sent')
          remember(null)
          clear()
        } else setNotice('dashboardShare.pending')
      },
      () => {
        if (!read.signal.aborted && !work.current) setNotice('dashboardShare.pending')
      },
    )
    return () => read.abort()
  }, [key])
  async function send() {
    if (work.current || saved === 'damaged' || sent) return
    const controller = new AbortController(),
      signal = controller.signal
    work.current = controller
    setBusy(true)
    setNotice(null)
    try {
      let command = pending
      if (command) {
        if (await received(command, signal)) {
          setSent(true)
          setNotice('dashboardShare.sent')
          remember(null)
          clear()
          return
        }
        const verified = await readSnapshot(
          {
            team: target.team,
            board: target.board,
            employee: null,
            through: command.through,
            capturedAt: command.capturedAt,
            boardDigest: command.boardDigest,
            ...(command.range ? { range: command.range } : {}),
          },
          signal,
        )
        if (verified.digest !== command.snapshot) throw Error('dashboard_share_changed')
      } else {
        if (!selected || !snapshot || (!raw && format !== 'png')) return
        await verify(signal)
        const files: string[] = []
        const formats = format === 'both' ? (['png', 'csv'] as const) : [format]
        for (const kind of formats) {
          const file = await makeFile(kind)
          signal.throwIfAborted()
          files.push(
            await transferGroupFile(
              selected.id,
              file,
              (digest) => uploadId(batch, selected.id, selected.revision, snapshot.digest, digest),
              selected.revision,
              signal,
            ),
          )
        }
        const body = [
          snapshot.board.title,
          teamName,
          dashboardShareEdition(snapshot.board),
          snapshot.board.timeRange?.selected ?? 'all',
          snapshot.capturedAt,
          'SHA-256 ' + snapshot.digest,
        ].join('\n')
        command = {
          group: selected.id,
          name: selected.name,
          revision: selected.revision,
          requestId: crypto.randomUUID(),
          files,
          body,
          through: snapshot.board.through,
          capturedAt: snapshot.capturedAt,
          boardDigest: snapshot.boardDigest,
          snapshot: snapshot.digest,
          ...(snapshot.board.timeRange ? { range: snapshot.board.timeRange.selected } : {}),
        }
        if (!remember(command)) return
      }
      signal.throwIfAborted()
      receipt.parse(
        await teamRequest(
          '/api/groups/' + command.group + '/messages',
          'POST',
          {
            requestId: command.requestId,
            body: command.body,
            files: command.files,
            reviewedAudience: { teamId: target.team, revision: command.revision },
          },
          signal,
        ),
      )
      if (!signal.aborted) {
        setSent(true)
        setNotice('dashboardShare.sent')
        remember(null)
        clear()
      }
    } catch (reason) {
      if (signal.aborted) return
      if (reason instanceof TeamRequestError && reason.message === 'group_changed') {
        remember(null)
        choose('')
        refresh((n) => n + 1)
        setNotice('dashboardShare.groupChanged')
      } else
        setNotice(
          reason instanceof Error && reason.message === 'dashboard_share_changed'
            ? 'dashboardShare.readFailed'
            : 'dashboardShare.failed',
        )
    } finally {
      if (!signal.aborted) setBusy(false)
      if (work.current === controller) work.current = null
    }
  }
  if (!snapshot && !saved && !notice) return null
  const locked = !!saved || busy || sent
  return (
    <section className={css.group}>
      <h3>{t('dashboardShare.group')}</h3>
      <p className={css.hint}>{t('dashboardShare.groupBoundary')}</p>
      {saved === 'damaged' || recovery.storageError ? (
        <p role="alert">{t('dashboardShare.pending')}</p>
      ) : null}
      {pending ? (
        <p>
          {pending.name} · {pending.snapshot.slice(0, 12)}
        </p>
      ) : null}
      {notice && <p role={notice === 'dashboardShare.sent' ? 'status' : 'alert'}>{t(notice)}</p>}
      {list.error ? (
        <p role="alert">
          {t('dashboardShare.groupsFailed')}{' '}
          <button type="button" onClick={() => refresh((n) => n + 1)}>
            {t('business.ledger.retry')}
          </button>
        </p>
      ) : !list.data ? (
        <p role="status">{t('dashboardShare.groupsLoading')}</p>
      ) : list.data.groups.length ? (
        <>
          <label>
            {t('dashboardShare.group')}
            <select
              value={pending?.group ?? groupId}
              disabled={locked}
              onChange={(e) => choose(e.target.value)}
            >
              <option value="">{t('dashboardShare.chooseGroup')}</option>
              {list.data.groups.map((group) => (
                <option key={group.id} value={group.id}>
                  {group.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {t('dashboardShare.contents')}
            <select
              value={format}
              disabled={locked}
              onChange={(e) =>
                selectFormat(
                  e.target.value === 'both' ? 'both' : e.target.value === 'csv' ? 'csv' : 'png',
                )
              }
            >
              <option value="png">PNG</option>
              {raw && (
                <>
                  <option value="csv">CSV</option>
                  <option value="both">PNG + CSV</option>
                </>
              )}
            </select>
          </label>
        </>
      ) : (
        <p role="status">{t('dashboardShare.noGroups')}</p>
      )}
      {pending || list.data?.groups.length ? (
        <button
          type="button"
          disabled={
            busy ||
            sent ||
            saved === 'damaged' ||
            (!pending && (!selected || !snapshot || (!raw && format !== 'png')))
          }
          onClick={() => void send()}
        >
          {t(pending ? 'dashboardShare.retrySend' : 'dashboardShare.send')}
        </button>
      ) : null}
    </section>
  )
}
