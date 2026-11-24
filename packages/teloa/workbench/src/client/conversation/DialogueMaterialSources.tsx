import { useEffect, useMemo, useState } from 'react'
import type {
  DialogueMaterialSource,
  DialogueMaterialSourcePage,
  DialogueMaterialExcerptPage,
  VisibleMessage,
} from '@teloa/protocol'
import { teamRequest } from '../teams-client.ts'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { MaterialExcerptContent } from '../library/RetrievalExcerpt.tsx'
import css from '../library/RetrievalCitation.module.css'

function address(conversation: string, message: string, source?: string) {
  const route = new URLSearchParams(location.hash.slice(1))
  route.set('conversation', conversation)
  route.set('message', message)
  if (source) route.set('materialSource', source)
  else route.delete('materialSource')
  return '#' + route
}
function useSourcePages<T extends { next: string | null }>(
  path: string | null,
  session: string,
  revision: number,
) {
  const scope = useMemo(() => ({ path, session }), [path, session, revision])
  const [read, setRead] = useState<{ scope: typeof scope; pages: T[]; failed: boolean }>()
  useEffect(() => {
    if (!scope.path) return
    const controller = new AbortController()
    async function load() {
      const pages: T[] = []
      let after: string | null = null
      do {
        const suffix = after
          ? (scope.path!.includes('?') ? '&' : '?') + 'after=' + encodeURIComponent(after)
          : ''
        const page: T = await teamRequest(scope.path! + suffix, 'GET', undefined, controller.signal)
        if (
          page.next !== null &&
          (!/^[1-9]\d{0,18}$/.test(page.next) || (after && BigInt(page.next) <= BigInt(after)))
        )
          throw Error('invalid_source_cursor')
        pages.push(page)
        after = page.next
      } while (after && !controller.signal.aborted)
      if (!controller.signal.aborted) setRead({ scope, pages, failed: false })
    }
    void load().catch(() => {
      if (!controller.signal.aborted) setRead({ scope, pages: [], failed: true })
    })
    return () => controller.abort()
  }, [scope])
  return {
    current: !!path && read?.scope === scope,
    failed: read?.scope === scope && read.failed,
    pages:
      path && read?.scope.path === path && read.scope.session === session ? read.pages : undefined,
  }
}
type SourceGroup = { first: DialogueMaterialSource; passages: DialogueMaterialSource[] }

export function useDialogueMaterialSources(
  conversation: string | undefined,
  messages: VisibleMessage[],
  session: string,
  revision: number,
) {
  const { t } = useI18n()
  const [activation, refresh] = useState(0)
  useEffect(() => {
    const revisit = () => refresh((n) => n + 1)
    window.addEventListener('focus', revisit)
    document.addEventListener('visibilitychange', revisit)
    return () => {
      window.removeEventListener('focus', revisit)
      document.removeEventListener('visibilitychange', revisit)
    }
  }, [])
  const from = messages[0]?.cursor,
    through = messages.at(-1)?.cursor
  const path =
    conversation && from && through && document.visibilityState !== 'hidden'
      ? '/conversations/' +
        conversation +
        '/material-sources?' +
        new URLSearchParams({ from, through })
      : null
  const sources = useSourcePages<DialogueMaterialSourcePage>(path, session, revision + activation)
  const byMessage = useMemo(() => {
    const result = new Map<string, Map<string, SourceGroup>>()
    for (const page of sources.pages ?? []) {
      if (page.conversationId !== conversation) return new Map<string, Map<string, SourceGroup>>()
      for (const entry of page.items) {
        const editions = result.get(entry.messageId) ?? new Map<string, SourceGroup>()
        const key = entry.documentId + ':' + entry.version + ':' + entry.digest
        const group = editions.get(key) ?? { first: entry, passages: [] }
        group.passages.push(entry)
        editions.set(key, group)
        result.set(entry.messageId, editions)
      }
    }
    return result
  }, [conversation, sources.pages])
  const route = new URLSearchParams(location.hash.slice(1))
  const message = route.get('message'),
    source = route.get('materialSource')
  const open = !!(conversation && route.get('conversation') === conversation && message && source)
  const groups = open ? [...(byMessage.get(message!)?.values() ?? [])] : []
  const selected = sources.current
    ? groups.find((group) => group.passages.some((p) => p.id === source))
    : undefined
  const details = useSourcePages<DialogueMaterialExcerptPage>(
    selected
      ? '/conversations/' + conversation + '/messages/' + message + '/material-sources/' + source
      : null,
    session,
    revision + activation,
  )
  const parts =
    details.current &&
    selected &&
    details.pages?.every(
      (page) =>
        page.conversationId === conversation &&
        page.messageId === message &&
        page.sourceId === source,
    )
      ? details.pages
          .flatMap((page) => page.items)
          .sort((a, b) => a.start - b.start || a.end - b.end)
      : []
  const valid =
    selected &&
    parts.length > 0 &&
    parts.every(
      (p) =>
        p.documentId === selected.first.documentId &&
        p.version === selected.first.version &&
        p.digest === selected.first.digest &&
        selected.passages.some((ref) => ref.start === p.start && ref.end === p.end),
    )
  function links(reply: string) {
    const editions = byMessage.get(reply)
    if (!conversation || !editions?.size) return null
    return (
      <section
        className={css.links}
        aria-label={t('retrieval.citation.sources')}
        data-dialogue-source-links={reply}
      >
        <span>{t('retrieval.citation.sources')}</span>
        {[...editions].map(([key, { first }]) => (
          <button
            key={key}
            type="button"
            onClick={() => {
              location.hash = address(conversation, reply, first.id)
            }}
          >
            {sources.current ? (
              <>
                {first.title}
                <small>v{first.version}</small>
              </>
            ) : (
              t('retrieval.citation.loading')
            )}
          </button>
        ))}
      </section>
    )
  }
  const unavailable =
    sources.current && (!selected || details.failed || (details.current && !valid))
  const drawer = open && (
    <ContextDrawer
      title={t('retrieval.citation.original')}
      close={() => {
        location.hash = address(conversation!, message!)
      }}
    >
      <MaterialExcerptContent
        data={valid ? parts[0] : undefined}
        additional={valid ? parts.slice(1) : []}
        error={unavailable ? t('retrieval.citation.unavailable') : undefined}
      />
    </ContextDrawer>
  )
  return { links, drawer }
}
