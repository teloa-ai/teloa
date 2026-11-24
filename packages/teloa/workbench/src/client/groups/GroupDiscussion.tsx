import { useMessageMaterial } from '../library/MessageMaterial.tsx'
import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { QuoteRegion, SideLauncher } from '../side-chats/selection.tsx'
import { SideConversations } from '../side-chats/SideConversations.tsx'
import clsx from 'clsx'
import { ArrowLeft, FileText, Search, Settings2, UsersRound } from 'lucide-react'
import type { GroupAttachment, GroupDetail, GroupHistoryPage, GroupMessage } from '@teloa/protocol'
import { RequestStatus, scopePath, useBusinessRead } from '../business/read.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { EmployeeAvatar } from '../EmployeeAvatar.tsx'
import { GroupReplyDraft } from './replies/GroupReplyDraft.tsx'
import { GroupAttachmentPreview, GroupTaskPicker } from './GroupMessageTools.tsx'
import { GroupComposer } from './GroupComposer.tsx'
import { groupLink } from './route.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from './CollaborationPage.module.css'

export function GroupDiscussion({
  group,
  message,
  revision,
  scope,
  draftScope,
  session,
  refresh,
  settings,
  showMembers,
  membersOpen,
}: {
  group: GroupDetail
  message: string | null
  revision: number
  scope: string
  session: string
  draftScope: string
  refresh: () => void
  settings: () => void
  showMembers: () => void
  membersOpen: boolean
}) {
  const { t, locale } = useI18n(),
    root = '/api/groups/' + group.id
  const [employee, setEmployee] = useState<string | null>(null),
    [anchor, setAnchor] = useState(message),
    [search, setSearch] = useState(''),
    [query, setQuery] = useState(''),
    [pages, setPages] = useState<string[]>([])
  const messageMaterial = useMessageMaterial('group', employee ? null : group.id, session)
  const [openFile, setOpenFile] = useState<GroupAttachment | null>(null),
    [taskMessage, setTaskMessage] = useState(''),
    [notice, setNotice] = useState('')
  const historyPath = scopePath(root + '/messages', employee, {
    q: query,
    before: pages.at(-1) ?? null,
    throughMessage: pages.length ? null : anchor,
  })
  const read = useBusinessRead<GroupHistoryPage>(historyPath, revision)
  const transcript = useRef<HTMLElement>(null)
  const filePress = useRef<{
    pointer: number
    history: string
    bounds: DOMRect
    attachment: GroupAttachment
  }>()
  function withinPress(event: PointerEvent<HTMLElement>) {
    const press = filePress.current
    if (!press || press.pointer !== event.pointerId || press.history !== historyPath) return false
    const { left, right, top, bottom } = press.bounds
    return (
      event.clientX >= left &&
      event.clientX <= right &&
      event.clientY >= top &&
      event.clientY <= bottom
    )
  }
  function beginFilePress(event: PointerEvent<HTMLButtonElement>, attachment: GroupAttachment) {
    if (
      event.pointerType !== 'mouse' ||
      event.button !== 0 ||
      !event.isPrimary ||
      !transcript.current
    )
      return
    // The transcript stays mounted while an access check removes all message text and buttons.
    filePress.current = {
      pointer: event.pointerId,
      history: historyPath,
      bounds: event.currentTarget.getBoundingClientRect(),
      attachment,
    }
    transcript.current.setPointerCapture(event.pointerId)
  }
  const write = useWorkbenchWrite(scope, 'group')
  const [draftSource, setDraftSource] = useState<GroupMessage>(),
    [focusedMessage, focusMessage] = useState(message ?? '')
  useEffect(() => {
    if (focusedMessage && read.data?.messages.some((m) => m.id === focusedMessage)) {
      const node = document.querySelector<HTMLElement>(
        '[data-group-message="' + focusedMessage + '"]',
      )
      if (node) {
        node.focus()
        node.scrollIntoView({ block: 'nearest' })
        focusMessage('')
      }
    }
  }, [focusedMessage, read.data])
  function changeReader(id: string) {
    setAnchor(null)
    filePress.current = undefined
    setDraftSource(undefined)
    focusMessage('')
    setEmployee(id || null)
    setPages([])
    setTaskMessage('')
    setOpenFile(null)
    setNotice('')
  }
  const absent = employee && !group.members.some((m) => m.id === employee)
  return (
    <SideConversations
      key={group.id + (employee ?? 'owner')}
      parent={employee ? undefined : group.id}
      group
      access=""
      session={scope}
    >
      <div className={css.discussion}>
        <header className={css.groupHeader}>
          <div className={css.heading}>
            <button
              type="button"
              className={clsx(css.iconButton, css.mobileBack)}
              aria-label={t('collaboration.action.back')}
              onClick={() => {
                location.hash = groupLink()
              }}
            >
              <ArrowLeft size={16} />
            </button>
            <button
              type="button"
              className={clsx(css.avatar, css.groupAvatar)}
              aria-label={t('collaboration.form.edit')}
              onClick={settings}
            >
              <UsersRound size={16} />
            </button>
            <div>
              <h1>
                <button type="button" className={css.groupTitle} onClick={settings}>
                  {group.name}
                </button>
              </h1>
              <span className={css.groupContext}>
                {t('collaboration.members.savedCount', { count: group.members.length + 1 })}
              </span>
            </div>
          </div>
          <div className={css.actions}>
            {!employee && <SideLauncher />}
            <button
              type="button"
              className={css.labelButton}
              aria-label={t('group.panel.members')}
              aria-expanded={membersOpen}
              onClick={showMembers}
            >
              <UsersRound size={16} />
              {group.members.length + 1}
            </button>
            <form
              className={css.messageSearch}
              role="search"
              onSubmit={(e) => {
                e.preventDefault()
                setQuery(search.trim())
                setAnchor(null)
                setPages([])
              }}
            >
              <input
                aria-label={t('group.messages.search')}
                placeholder={t('group.messages.search')}
                value={search}
                maxLength={240}
                onChange={(e) => setSearch(e.target.value)}
              />
              <button
                type="submit"
                className={css.iconButton}
                aria-label={t('group.messages.find')}
              >
                <Search size={16} />
              </button>
            </form>
            <button
              type="button"
              className={css.iconButton}
              aria-label={t('collaboration.settings.aria')}
              onClick={settings}
            >
              <Settings2 size={16} />
            </button>
          </div>
        </header>
        <div className={css.discussionBody}>
          <label className={css.scope}>
            {t('group.history.reader')}
            <select
              aria-label={t('group.history.reader')}
              value={employee ?? ''}
              onChange={(e) => changeReader(e.target.value)}
            >
              <option value="">{t('collaboration.message.self')}</option>
              {absent && (
                <option value={employee!}>{t('collaboration.message.historicalMember')}</option>
              )}
              {group.members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.teamName} · {m.name}
                </option>
              ))}
            </select>
          </label>
          <section
            ref={transcript}
            className={css.transcript}
            aria-label={t('collaboration.composer.aria')}
            onPointerMove={(event) => {
              if (filePress.current?.pointer === event.pointerId && !withinPress(event))
                filePress.current = undefined
            }}
            onPointerUp={(event) => {
              const press = filePress.current
              if (press?.pointer !== event.pointerId) return
              if (withinPress(event)) setOpenFile(press.attachment)
              filePress.current = undefined
            }}
            onPointerCancel={(event) => {
              if (filePress.current?.pointer === event.pointerId) filePress.current = undefined
            }}
            onLostPointerCapture={(event) => {
              if (filePress.current?.pointer === event.pointerId) filePress.current = undefined
            }}
          >
            <div>
              {read.data?.hasMore && (
                <button
                  type="button"
                  className={css.historyButton}
                  onClick={() => setPages([...pages, read.data!.messages[0]!.position])}
                >
                  {t('group.messages.older')}
                </button>
              )}
              {(pages.length > 0 || anchor) && (
                <button
                  type="button"
                  className={css.historyButton}
                  onClick={() => {
                    if (pages.length) setPages(pages.slice(0, -1))
                    else location.hash = groupLink(group.id)
                  }}
                >
                  {t('group.messages.newer')}
                </button>
              )}
              {query && (
                <button
                  type="button"
                  className={css.historyButton}
                  onClick={() => {
                    setSearch('')
                    setQuery('')
                    setPages([])
                  }}
                >
                  {t('group.messages.closeSearch')}
                </button>
              )}
            </div>
            {read.error ? (
              <p role="alert">{t('group.history.unavailable')}</p>
            ) : !read.data ? (
              <RequestStatus />
            ) : (
              read.data.messages.map((m) => {
                const mine = m.author.kind === 'owner',
                  author = mine
                    ? t('collaboration.message.self')
                    : (m.author.name ?? t('collaboration.message.historicalMember'))
                return (
                  <article
                    key={m.id}
                    className={clsx(css.message, mine && css.ownMessage)}
                    data-group-message={m.id}
                    data-teloa-message-id={m.id}
                    aria-label={author}
                    tabIndex={-1}
                  >
                    {mine ? (
                      <span className={css.avatar} aria-hidden>
                        {author.slice(0, 1)}
                      </span>
                    ) : (
                      <EmployeeAvatar size="md" />
                    )}
                    <div>
                      <header>
                        <strong>{author}</strong>
                        <time className={css.messageTime} dateTime={m.createdAt}>
                          {new Date(m.createdAt).toLocaleString(locale)}
                        </time>
                      </header>
                      {m.body && (
                        <QuoteRegion
                          origin={{ kind: 'message', messageId: m.id }}
                          text={m.body}
                          actions={messageMaterial.action(m.id, m.body)}
                        >
                          <div className={css.markdown}>
                            <MarkdownPreview markdown={m.body} images={false} />
                          </div>
                        </QuoteRegion>
                      )}
                      {m.attachments.map((a) => (
                        <div className={css.referenceCard} key={a.id}>
                          <button
                            type="button"
                            onPointerDown={(event) => beginFilePress(event, a)}
                            onClick={() => setOpenFile(a)}
                          >
                            <FileText size={14} />
                            {a.title} · v{a.version}
                          </button>
                          {!employee && (
                            <button
                              type="button"
                              disabled={write.busy}
                              onClick={async () => {
                                if (await write.send(root + '/attachments/' + a.id, {}, 'DELETE'))
                                  refresh()
                              }}
                            >
                              {t('group.history.withdraw')}
                            </button>
                          )}
                        </div>
                      ))}
                      {!employee && (
                        <div className={css.messageActions}>
                          {!!m.body.trim() && (
                            <button
                              type="button"
                              className={css.replyButton}
                              onClick={() => setDraftSource(m)}
                            >
                              {t('reply.entry')}
                            </button>
                          )}
                          <button
                            type="button"
                            className={css.replyButton}
                            onClick={() => {
                              setNotice('')
                              setTaskMessage(m.id)
                            }}
                          >
                            {t('group.history.shareTask')}
                          </button>
                        </div>
                      )}
                    </div>
                  </article>
                )
              })
            )}
            {read.data?.messages.length === 0 && query && <p>{t('group.messages.noResults')}</p>}
            {write.error && <p role="alert">{write.error}</p>}
            {notice && <p role="status">{notice}</p>}
          </section>
          {!employee && (
            <GroupComposer
              group={group}
              scope={scope}
              revision={revision}
              sent={() => {
                setPages([])
                setSearch('')
                setQuery('')
                setAnchor(null)
                refresh()
              }}
            />
          )}
        </div>
        {openFile && (
          <GroupAttachmentPreview
            root={root}
            attachment={openFile}
            employee={employee}
            revision={revision}
            close={() => setOpenFile(null)}
          />
        )}
        {messageMaterial.drawer}
        {!employee && draftSource && (
          <GroupReplyDraft
            key={group.id + ':' + draftSource.id}
            group={group.id}
            name={group.name}
            source={draftSource}
            scope={draftScope}
            revision={revision}
            close={() => setDraftSource(undefined)}
            view={(message, position) => {
              setDraftSource(undefined)
              setQuery('')
              setAnchor(null)
              setPages([String(BigInt(position) + 1n)])
              focusMessage(message)
              refresh()
            }}
          />
        )}
        {taskMessage && !employee && (
          <GroupTaskPicker
            root={root}
            scope={scope}
            messageId={taskMessage}
            members={group.members}
            revision={revision}
            close={() => setTaskMessage('')}
            done={() => {
              setTaskMessage('')
              setNotice(t('group.history.sharedTask'))
              refresh()
            }}
          />
        )}
      </div>
    </SideConversations>
  )
}
