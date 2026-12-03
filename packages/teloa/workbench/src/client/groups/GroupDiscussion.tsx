import { groupFileIsImage } from '@teloa/protocol'
import { useMessageMaterial } from '../library/MessageMaterial.tsx'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { useSurfacePress } from '../use-surface-press.ts'
import { useLightDraft } from '../light-dialog-drafts.ts'
import { QuoteRegion, SideLauncher } from '../side-chats/selection.tsx'
import { SideConversations } from '../side-chats/SideConversations.tsx'
import clsx from 'clsx'
import {
  ArrowLeft,
  FileStack,
  FileText,
  ListPlus,
  ListTree,
  Megaphone,
  MessageCircle,
  Reply,
  Search,
  Settings2,
  UsersRound,
} from 'lucide-react'
import type {
  GroupAttachment,
  GroupDetail,
  GroupHistoryPage,
  GroupHistoryQuery,
  GroupMessage,
  GroupPublishedArtifact,
  SharedGroupFile,
} from '@teloa/protocol'
import { RequestStatus, scopePath, useBusinessRead } from '../business/read.tsx'
import { MarkdownPreview } from '../artifacts/knowledge-markdown.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { EmployeeAvatar } from '../EmployeeAvatar.tsx'
import { GroupReplyDraft } from './replies/GroupReplyDraft.tsx'
import { GroupAttachmentPreview, GroupTaskPicker } from './GroupMessageTools.tsx'
import { GroupTaskForm } from './GroupTaskForm.tsx'
import { GroupFilesPanel } from './files/GroupFilesPanel.tsx'
import { GroupFilePreview } from './files/GroupFilePreview.tsx'
import { GroupReactionBar } from './GroupReactionBar.tsx'
import { groupReplyExcerpt } from './group-reply-excerpt.ts'
import { GroupComposer } from './GroupComposer.tsx'
import { GroupArtifactReader } from './GroupPublishedArtifacts.tsx'
import { GroupWorkResults } from './GroupWorkResults.tsx'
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
  showDirectory,
  showMembers,
  membersOpen,
  employee,
  changeEmployee,
  showOverview,
  overviewOpen,
}: {
  group: GroupDetail
  message: string | null
  revision: number
  scope: string
  session: string
  draftScope: string
  refresh: () => void
  settings: () => void
  showDirectory: () => void
  showMembers: () => void
  membersOpen: boolean
  employee: string | null
  changeEmployee: (id: string | null) => void
  showOverview: () => void
  overviewOpen: boolean
}) {
  const { t, locale } = useI18n(),
    root = '/api/groups/' + group.id
  const [cursor, setCursor] = useState<
      Pick<GroupHistoryQuery, 'before' | 'after' | 'throughMessage'>
    >(message ? { throughMessage: message } : {}),
    [search, setSearch] = useState(''),
    [query, setQuery] = useState('')
  const composerInput = useRef<HTMLTextAreaElement>(null)
  const [replyId, selectReply, clearReply] = useLightDraft<string | null>(
    'group-reply:' + draftScope + ':' + group.id,
    () => null,
  )
  const reply = useBusinessRead<GroupHistoryPage>(
    !employee && replyId
      ? root + '/messages?throughMessage=' + encodeURIComponent(replyId) + '&limit=1'
      : null,
    revision,
  )
  const replyMessage = reply.data?.messages.find((item) => item.id === replyId)
  const messageMaterial = useMessageMaterial('group', employee ? null : group.id, session)
  const [openFile, setOpenFile] = useState<GroupAttachment | null>(null),
    [assignmentSource, setAssignmentSource] = useState<GroupMessage>(),
    [taskMessage, setTaskMessage] = useState(''),
    [notice, setNotice] = useState('')
  const [fileShelf, setFileShelf] = useState(false),
    [openUpload, setOpenUpload] = useState<SharedGroupFile | null>(null)
  const [results, setResults] = useState(false),
    [artifact, setArtifact] = useState<{
      message: string
      reference: GroupPublishedArtifact
    } | null>(null)
  const historyPath = scopePath(root + '/messages', employee, {
    q: query,
    before: cursor.before ?? null,
    after: cursor.after ?? null,
    throughMessage: cursor.throughMessage ?? null,
  })
  const read = useBusinessRead<GroupHistoryPage>(historyPath, revision)
  const press = useSurfacePress(historyPath)
  const write = useWorkbenchWrite(scope, 'group')
  const [draftSource, setDraftSource] = useState<GroupMessage>(),
    [focusedMessage, focusMessage] = useState(message ?? '')
  const lastMessageFocus = useRef<string | null>(null)
  useEffect(() => {
    function trackFocus(event: FocusEvent) {
      if (event.target instanceof HTMLElement && event.target !== document.body)
        lastMessageFocus.current = event.target.dataset.groupMessage ?? null
    }
    function releaseFocus(event: PointerEvent) {
      if (event.target instanceof Element && !event.target.closest('[data-group-message]'))
        lastMessageFocus.current = null
    }
    document.addEventListener('focusin', trackFocus)
    document.addEventListener('pointerdown', releaseFocus, true)
    return () => {
      document.removeEventListener('focusin', trackFocus)
      document.removeEventListener('pointerdown', releaseFocus, true)
    }
  }, [])
  useLayoutEffect(() => {
    // History disappears while current access is checked again. Restore a focused row only
    // when that row is visible again and the reader has not moved to another control.
    const target =
      focusedMessage || (document.activeElement === document.body && lastMessageFocus.current)
    if (!target || !read.data?.messages.some((m) => m.id === target)) return
    const node = document.querySelector<HTMLElement>('[data-group-message="' + target + '"]')
    if (!node) return
    node.focus({ preventScroll: true })
    lastMessageFocus.current = target
    if (focusedMessage) {
      node.scrollIntoView({ block: 'nearest' })
      focusMessage('')
    }
  }, [focusedMessage, read.data])
  function openTask(messageId: string) {
    setNotice('')
    setTaskMessage(messageId)
  }
  async function withdrawAttachment(id: string) {
    if (await write.send(root + '/attachments/' + id, {}, 'DELETE')) refresh()
  }
  function changeReader(id: string) {
    setCursor({})
    lastMessageFocus.current = null
    press.clear()
    setDraftSource(undefined)
    focusMessage('')
    changeEmployee(id || null)
    setTaskMessage('')
    setAssignmentSource(undefined)
    setOpenFile(null)
    setFileShelf(false)
    setOpenUpload(null)
    setResults(false)
    setArtifact(null)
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
              onClick={showDirectory}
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
            {!employee && <SideLauncher className={css.iconButton} />}
            {!employee && (
              <button
                type="button"
                className={css.labelButton}
                aria-label={t('overview.title')}
                title={t('overview.title')}
                aria-expanded={overviewOpen}
                onClick={showOverview}
              >
                <ListTree size={16} aria-hidden />
                <span className={css.headerLabel} aria-hidden>
                  {t('overview.title')}
                </span>
              </button>
            )}
            <button
              type="button"
              className={css.iconButton}
              aria-label={t('collaboration.view.results')}
              title={t('collaboration.view.results')}
              onClick={() => setResults(true)}
            >
              <FileStack size={16} />
            </button>
            {!employee && (
              <button
                type="button"
                className={css.iconButton}
                aria-label={t('collaboration.view.materials')}
                title={t('collaboration.view.materials')}
                onClick={() => setFileShelf(true)}
              >
                <FileText size={16} />
              </button>
            )}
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
            <button
              type="button"
              className={css.iconButton}
              aria-label={t('collaboration.settings.aria')}
              onClick={settings}
            >
              <Settings2 size={16} />
            </button>
            <form
              className={css.messageSearch}
              role="search"
              onSubmit={(e) => {
                e.preventDefault()
                setQuery(search.trim())
                setCursor({})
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
          </div>
        </header>
        <details
          className={css.announcement}
          key={group.id + '/' + (employee ?? 'owner')}
          hidden={!read.data?.announcement}
        >
          {read.data?.announcement && (
            <>
              <summary>
                <Megaphone size={14} aria-hidden />
                <strong>{t('collaboration.form.announcement')}</strong>
                <span>{read.data.announcement}</span>
              </summary>
              <p>{read.data.announcement}</p>
            </>
          )}
        </details>
        <div className={css.discussionBody}>
          <label className={css.scope}>
            {t('group.history.reader')}
            <select
              aria-label={t('group.history.reader')}
              data-teloa-select="inline"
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
            {...press.surface}
            className={css.transcript}
            aria-label={t('collaboration.composer.aria')}
          >
            <div>
              {read.data?.hasOlder && (
                <button
                  type="button"
                  className={css.historyButton}
                  onClick={() => setCursor({ before: read.data!.messages[0]!.position })}
                >
                  {t('group.messages.older')}
                </button>
              )}
              {read.data?.hasNewer && (
                <button
                  type="button"
                  className={css.historyButton}
                  onClick={() => setCursor({ after: read.data!.messages.at(-1)!.position })}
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
                    setCursor({})
                  }}
                >
                  {t('group.messages.closeSearch')}
                </button>
              )}
              {(read.error || read.data?.messages.length === 0) &&
                Object.keys(cursor).length > 0 && (
                  <button
                    type="button"
                    className={css.historyButton}
                    onClick={() => {
                      setSearch('')
                      setQuery('')
                      setCursor({})
                      focusMessage('')
                      if (message) location.hash = groupLink(group.id)
                    }}
                  >
                    {t('group.history.latestMessages')}
                  </button>
                )}
            </div>
            {read.error ? (
              <p role="alert">{t('group.history.unavailable')}</p>
            ) : !read.data ? (
              <RequestStatus />
            ) : !read.data.messages.length ? (
              (query || !Object.keys(cursor).length) && (
                <div className={css.historyEmpty} role="status">
                  {query ? (
                    <Search size={22} aria-hidden />
                  ) : (
                    <MessageCircle size={22} aria-hidden />
                  )}
                  <p>{t(query ? 'group.messages.noResults' : 'group.history.empty')}</p>
                </div>
              )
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
                    data-teloa-message="true"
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
                      {m.replyTo && (
                        <button
                          type="button"
                          className={css.messageReplyContext}
                          onClick={() => {
                            if (!m.replyTo) return
                            setSearch('')
                            setQuery('')
                            setCursor({ throughMessage: m.replyTo.id })
                            focusMessage(m.replyTo.id)
                          }}
                        >
                          <Reply size={12} aria-hidden />
                          <span>
                            {t('group.reply.preview', {
                              name:
                                m.replyTo.author.kind === 'owner'
                                  ? t('collaboration.message.self')
                                  : (m.replyTo.author.name ??
                                    t('collaboration.message.historicalMember')),
                            })}
                          </span>
                          <span>
                            {groupReplyExcerpt(m.replyTo.excerpt) ||
                              t('collaboration.reply.sharedReference')}
                          </span>
                        </button>
                      )}
                      {m.body && (
                        <QuoteRegion
                          origin={{ kind: 'message', messageId: m.id }}
                          text={m.body}
                          actions={messageMaterial.action(m.id, m.body, press.begin)}
                        >
                          <div className={css.markdown}>
                            <MarkdownPreview markdown={m.body} images={false} />
                          </div>
                        </QuoteRegion>
                      )}
                      {m.hasWithdrawnFile && (
                        <span className={css.referenceUnavailable}>
                          {t('collaboration.attachment.withdrawn')}
                        </span>
                      )}
                      {m.files?.map((file) => (
                        <div className={css.referenceCard} key={file.id}>
                          <button
                            type="button"
                            aria-label={
                              groupFileIsImage(file.mediaType)
                                ? t('collaboration.attachment.open', { name: file.name })
                                : file.name
                            }
                            onPointerDown={(event) => press.begin(event, () => setOpenUpload(file))}
                            onClick={() => setOpenUpload(file)}
                          >
                            <FileText size={14} />
                            {file.name}
                          </button>
                        </div>
                      ))}
                      {m.attachments.map((a) => (
                        <div className={css.referenceCard} key={a.id}>
                          <button
                            type="button"
                            onPointerDown={(event) => press.begin(event, () => setOpenFile(a))}
                            onClick={() => setOpenFile(a)}
                          >
                            <FileText size={14} />
                            {a.title} · v{a.version}
                          </button>
                          {!employee && (
                            <button
                              type="button"
                              disabled={write.busy}
                              onPointerDown={(event) =>
                                press.begin(event, () => void withdrawAttachment(a.id))
                              }
                              onClick={() => void withdrawAttachment(a.id)}
                            >
                              {t('group.history.withdraw')}
                            </button>
                          )}
                        </div>
                      ))}
                      {m.publishedArtifacts?.map((reference) => (
                        <div className={css.referenceCard} key={reference.id}>
                          <button
                            type="button"
                            onPointerDown={(event) =>
                              press.begin(event, () => setArtifact({ message: m.id, reference }))
                            }
                            onClick={() => setArtifact({ message: m.id, reference })}
                          >
                            <FileText size={14} />
                            {reference.title} · v{reference.version} · {reference.targetName}
                          </button>
                        </div>
                      ))}
                      {(!employee || !!m.reactions?.length) && (
                        <div className={css.messageActions}>
                          <GroupReactionBar
                            messageId={m.id}
                            items={m.reactions ?? []}
                            readOnly={!!employee}
                            busy={write.busy}
                            change={async (emoji, active) => {
                              if (
                                await write.send(root + '/messages/' + m.id + '/reactions', {
                                  emoji,
                                  active,
                                })
                              )
                                refresh()
                            }}
                          />
                          {!employee && (
                            <>
                              <button
                                type="button"
                                className={css.replyButton}
                                onClick={() => {
                                  selectReply(m.id)
                                  composerInput.current?.focus()
                                }}
                              >
                                <Reply size={12} />
                                {t('group.reply.action')}
                              </button>
                              {!!m.body.trim() && (
                                <button
                                  type="button"
                                  className={css.replyButton}
                                  onPointerDown={(event) =>
                                    press.begin(event, () => setDraftSource(m))
                                  }
                                  onClick={() => setDraftSource(m)}
                                >
                                  {t('reply.entry')}
                                </button>
                              )}
                              <button
                                type="button"
                                className={css.replyButton}
                                onPointerDown={(event) => press.begin(event, () => openTask(m.id))}
                                onClick={() => openTask(m.id)}
                              >
                                {t('group.history.shareTask')}
                              </button>
                              <button
                                type="button"
                                className={css.replyButton}
                                aria-label={t('collaboration.task.create')}
                                title={t('collaboration.task.create')}
                                onPointerDown={(e) => press.begin(e, () => setAssignmentSource(m))}
                                onClick={() => setAssignmentSource(m)}
                              >
                                <ListPlus size={13} />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </article>
                )
              })
            )}
            {write.error && <p role="alert">{write.error}</p>}
            {notice && <p role="status">{notice}</p>}
          </section>
          {!employee && (
            <GroupComposer
              input={composerInput}
              replyId={replyId}
              reply={replyMessage}
              replyError={reply.error}
              cancelReply={() => {
                selectReply(null)
                clearReply()
              }}
              key={draftScope + '/' + group.id}
              draftScope={draftScope}
              group={group}
              scope={scope}
              revision={revision}
              sent={() => {
                selectReply(null)
                clearReply()
                setSearch('')
                setQuery('')
                setCursor({})
                refresh()
              }}
            />
          )}
        </div>
        {fileShelf && !employee && !openUpload && (
          <GroupFilesPanel
            root={root}
            scope={scope}
            revision={revision}
            refresh={refresh}
            close={() => setFileShelf(false)}
            preview={setOpenUpload}
            members={() => {
              setFileShelf(false)
              if (!membersOpen) showMembers()
            }}
          />
        )}
        {openUpload && (
          <GroupFilePreview
            key={JSON.stringify([root, employee, openUpload.id, openUpload.digest])}
            root={root}
            file={openUpload}
            employee={employee}
            revision={revision}
            close={() => setOpenUpload(null)}
          />
        )}
        {openFile && (
          <GroupAttachmentPreview
            root={root}
            attachment={openFile}
            employee={employee}
            revision={revision}
            close={() => setOpenFile(null)}
          />
        )}
        {results && (
          <GroupWorkResults
            root={root}
            employee={employee}
            revision={revision}
            preview={(reference) => setArtifact({ message: reference.messageId, reference })}
            source={(id) => {
              setResults(false)
              setSearch('')
              setQuery('')
              setCursor({ throughMessage: id })
              focusMessage(id)
            }}
            close={() => setResults(false)}
          />
        )}
        {artifact && (
          <GroupArtifactReader
            key={artifact.message + '/' + artifact.reference.id}
            root={root}
            message={artifact.message}
            reference={artifact.reference}
            employee={employee}
            revision={revision}
            close={() => setArtifact(null)}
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
            view={(message) => {
              setDraftSource(undefined)
              setQuery('')
              setCursor({ throughMessage: message })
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
        {assignmentSource && !employee && (
          <GroupTaskForm
            key={assignmentSource.id}
            group={group}
            message={assignmentSource}
            scope={scope}
            draftScope={draftScope}
            revision={revision}
            close={() => setAssignmentSource(undefined)}
          />
        )}
      </div>
    </SideConversations>
  )
}
