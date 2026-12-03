import { useEffect, useState } from 'react'
import { File, Folder, MessageSquare, UserRound } from 'lucide-react'
import { formatFileMention, type ActiveAtToken } from './file-reference-grammar.ts'
import {
  conversationMention,
  type ConversationDirectoryItem,
  type ConversationPlace,
  type EnvironmentDirectory,
  type GroupParticipant,
} from '@teloa/protocol'
import type { LexicalEditor } from 'lexical'
import { useBusinessRead } from '../../business/read.tsx'
import { useI18n } from '../../i18n/provider.tsx'
import { rankByName } from '../primitives/rank-by-name.ts'
import { replaceMention } from './editor-reference.ts'

export interface ReferenceScope {
  conversation: string
  place: ConversationPlace
}
export interface MenuRow {
  name: string
  label: string
  group: string
  icon: (props: { size: number }) => React.ReactNode
  run: () => void
  description?: string
  alias?: string
  drill?: () => void
  disabled?: boolean
}

export function useReferenceRows(
  editor: LexicalEditor,
  token: ActiveAtToken | undefined,
  scope: ReferenceScope | undefined,
  employees: readonly GroupParticipant[] | undefined,
) {
  const { t, locale } = useI18n()
  const env = scope?.place.environments.find((row) => row.id === scope.place.environmentId)
  const root = scope?.place.directory ?? env?.profile?.directory
  const query = token?.query
  const [settled, setSettled] = useState(query)
  useEffect(() => {
    if (!query || query.endsWith('/')) {
      setSettled(query)
      return
    }
    const timer = setTimeout(() => setSettled(query), 100)
    return () => clearTimeout(timer)
  }, [query])
  const ready = query !== undefined && (query === '' || query.endsWith('/') || query === settled)
  const path =
    ready && token && root && env?.online && env.available && env.composerCommands
      ? '/api/environments/' +
        env.id +
        '/directories?' +
        new URLSearchParams({ path: root, referenceQuery: token.query })
      : null
  const files = useBusinessRead<EnvironmentDirectory>(path, scope?.place.revision)
  const findSessions =
    !!scope && !!token && !token.quoted && !token.query.includes('/') && token.query.length <= 240
  const sessions = useBusinessRead<{ items: ConversationDirectoryItem[] }>(
    ready && findSessions
      ? '/api/work/conversations?' +
          new URLSearchParams({ query: token!.query, kind: 'assistant', limit: '50' })
      : null,
  )
  const rows: MenuRow[] = []
  if (token) {
    for (const file of files.data?.entries ?? []) {
      if (file.kind !== 'file' && file.kind !== 'directory') continue
      const directory = file.kind === 'directory'
      const formatted = formatFileMention({ kind: file.kind, path: file.path }, token.quoted)
      if (!formatted) continue
      const value = directory && formatted.startsWith('@"') ? formatted + '"' : formatted
      const label = file.name + (directory ? '/' : '')
      const parent = file.path.slice(0, Math.max(0, file.path.lastIndexOf('/')))
      rows.push({
        name: 'file:' + file.path,
        label,
        group: t('trigger.files'),
        icon: directory ? Folder : File,
        description: query?.includes('/') ? '' : parent,
        run: () =>
          replaceMention(editor, token.prefix, value, {
            label,
            appearance: directory ? 'folder' : 'file',
          }),
        ...(directory && { drill: () => replaceMention(editor, token.prefix, formatted) }),
      })
    }
    for (const session of sessions.data?.items ?? []) {
      if (session.id === scope?.conversation) continue
      const label =
        session.title?.trim() ||
        t(session.isPrimary ? 'trigger.main' : 'navigation.newConversation')
      rows.push({
        name: 'chat:' + session.id,
        label,
        group: t('trigger.sessions'),
        icon: MessageSquare,
        description: new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric' }).format(
          new Date(session.updatedAt),
        ),
        run: () =>
          replaceMention(editor, token.prefix, conversationMention(session.id, label), {
            label,
            appearance: 'session',
          }),
      })
    }
    if (!token.quoted && !token.query.includes('/')) {
      const people = (employees ?? []).map((person) => ({
        name: person.name,
        label: person.name + ' · ' + person.teamName,
        person,
      }))
      for (const { person, label } of rankByName(people, token.query).slice(0, 12)) {
        const name =
          people.filter((other) => other.name === person.name).length === 1
            ? person.name
            : person.name + '（' + person.teamName + '）'
        rows.push({
          name: 'employee:' + person.id,
          label,
          group: t('employeeForward.mention'),
          icon: UserRound,
          run: () => replaceMention(editor, token.prefix, '@' + name + ' '),
        })
      }
    }
  }
  const dir = token?.query.slice(0, token.query.lastIndexOf('/') + 1) ?? ''
  function up() {
    if (!token || !dir) return
    const parent = dir.slice(0, -1).split('/').slice(0, -1).join('/')
    replaceMention(
      editor,
      token.prefix,
      '@' + (token.quoted ? '"' : '') + (parent ? parent + '/' : ''),
    )
  }
  const fileError = !scope
    ? undefined
    : !root || !env?.available
      ? t('place.noTarget')
      : !env.online
        ? t('place.offline')
        : !env.composerCommands
          ? t('place.upgrade')
          : files.error
            ? t('place.unavailable')
            : undefined
  const loading =
    !ready ||
    (path && !files.data && !files.error) ||
    (findSessions && !sessions.data && !sessions.error)
  return {
    rows,
    dir,
    up,
    error: fileError || (sessions.error ? t('trigger.sessionsUnavailable') : undefined),
    empty: loading ? t('navigation.reading') : t('trigger.noResults'),
  }
}
