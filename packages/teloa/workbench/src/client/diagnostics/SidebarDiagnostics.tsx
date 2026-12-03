import { useEffect, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import type { DiagnosticRow, ConversationActivity } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useNativeSessionRead } from '../conversation/inspection/use-native-session-read.ts'
import { readDiagnosticRows, downloadConversation } from './download.ts'
import { DiagnosticDownloadButton } from './DiagnosticDownloadButton.tsx'
import css from './SidebarDiagnostics.module.css'

type RecordEntry = ConversationActivity['records'][number]
function RecordRow({ row }: { row: RecordEntry }) {
  const { time } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        <span>{row.type}</span>
        <time>{time(row.time)}</time>
      </summary>
      {open && <pre>{JSON.stringify(row.data, null, 2)}</pre>}
    </details>
  )
}
function NativeEvents({
  conversation,
  revision,
  grouped,
}: {
  conversation: string
  revision: number
  grouped: boolean
}) {
  const { t } = useI18n()
  const read = useNativeSessionRead(conversation, 'activity', revision)
  const [limit, setLimit] = useState(100)
  const records = read.data?.data?.records
  const groups = useMemo(() => {
    const result: { turn: number | null; rows: RecordEntry[] }[] = []
    let count = 0
    let current: (typeof result)[number] | undefined
    for (const row of records?.slice(0, limit) ?? []) {
      if (row.type === 'turn/start' || !current) {
        current = { turn: row.type === 'turn/start' ? ++count : null, rows: [] }
        result.push(current)
      }
      current.rows.push(row)
      if (row.type === 'turn/end') current = undefined
    }
    return result
  }, [records, limit])
  if (!records?.length)
    return (
      <p role="status">
        {t(
          read.error
            ? read.error === 'context_unsupported'
              ? 'place.upgrade'
              : 'composer.contextUnavailable'
            : read.data
              ? 'insights.empty'
              : 'navigation.reading',
        )}
      </p>
    )
  return (
    <div className={css.records}>
      {groups.map((group) =>
        grouped ? (
          <details className={css.group} key={group.rows[0]!.seq} open>
            <summary>
              {group.turn
                ? t('sidebarTools.turn', { n: group.turn })
                : t('sidebarTools.outsideTurn')}
            </summary>
            {group.rows.map((row) => (
              <RecordRow row={row} key={row.seq} />
            ))}
          </details>
        ) : (
          group.rows.map((row) => <RecordRow row={row} key={row.seq} />)
        ),
      )}
      {records.length > limit && (
        <button type="button" onClick={() => setLimit((n) => n + 100)}>
          {t('artifact.publication.more')}
        </button>
      )}
    </div>
  )
}
function ConfirmedEvents({ conversation, revision }: { conversation: string; revision: number }) {
  const { t, dateTime, number } = useI18n()
  const [result, setResult] = useState<{ rows: DiagnosticRow[] } | { error: true }>()
  useEffect(() => {
    const controller = new AbortController()
    void readDiagnosticRows({ conversationId: conversation }, controller.signal).then(
      (rows) => {
        if (!controller.signal.aborted) setResult({ rows })
      },
      () => {
        if (!controller.signal.aborted) setResult({ error: true })
      },
    )
    return () => controller.abort()
  }, [conversation, revision])
  const groups = useMemo(() => {
    const runs = new Map<
      string,
      {
        row: Extract<DiagnosticRow, { kind: 'execution' }>
        events: Extract<DiagnosticRow, { kind: 'event' }>[]
      }
    >()
    if (result && 'rows' in result)
      for (const row of result.rows) {
        if (row.kind === 'execution') runs.set(row.id, { row, events: [] })
        else if (row.kind === 'event') runs.get(row.executionId)?.events.push(row)
      }
    return [...runs.values()]
  }, [result])
  if (!result || 'error' in result)
    return <p role="status">{t(!result ? 'navigation.reading' : 'business.records.readError')}</p>
  const summary = result.rows.at(-1)
  const partial = summary?.kind === 'summary' && (!summary.complete || summary.truncated)
  return (
    <div className={css.records}>
      {partial && <p role="status">{t('sidebarTools.partial')}</p>}
      {!groups.length && <p role="status">{t('insights.empty')}</p>}
      {groups.map(({ row, events }) => (
        <details className={css.group} key={row.id}>
          <summary>
            {dateTime(row.requestedAt)} <span>{number(events.length)}</span>
          </summary>
          {events.map((event) => (
            <div className={css.event} key={event.id}>
              <span>{event.type}</span>
              <span>{number(event.sequence)}</span>
            </div>
          ))}
        </details>
      ))}
    </div>
  )
}
export default function SidebarDiagnostics({
  conversation,
  personal,
}: {
  conversation: string
  personal: boolean
}) {
  const { t } = useI18n()
  const [view, show] = useState<'events' | 'turns' | 'confirmed'>(personal ? 'events' : 'confirmed')
  const [revision, refresh] = useState(0)
  const chosen = personal ? view : 'confirmed'
  return (
    <section className={css.root} data-sidebar-diagnostics>
      <div className={css.bar}>
        <div className={css.views} role="group" aria-label={t('sidebarTools.inspector')}>
          {(personal ? (['events', 'turns', 'confirmed'] as const) : (['confirmed'] as const)).map(
            (mode) => (
              <button
                key={mode}
                type="button"
                aria-pressed={chosen === mode}
                onClick={() => show(mode)}
              >
                {t(
                  mode === 'confirmed'
                    ? 'sidebarTools.confirmed'
                    : mode === 'turns'
                      ? 'sidebarTools.turns'
                      : 'sidebarTools.events',
                )}
              </button>
            ),
          )}
        </div>
        <button
          type="button"
          data-sidebar-page-refresh
          aria-label={t('workingFile.reload')}
          title={t('workingFile.reload')}
          onClick={() => refresh((n) => n + 1)}
        >
          <RefreshCw size={15} />
        </button>
      </div>
      <div className={css.body}>
        {chosen === 'confirmed' ? (
          <ConfirmedEvents
            key={conversation + revision}
            conversation={conversation}
            revision={revision}
          />
        ) : (
          <NativeEvents
            conversation={conversation}
            grouped={chosen === 'turns'}
            revision={revision}
          />
        )}
      </div>
      <footer>
        <DiagnosticDownloadButton id={conversation} download={downloadConversation} />
      </footer>
    </section>
  )
}
