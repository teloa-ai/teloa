import { useEffect, useRef, useState, type RefObject } from 'react'
import {
  Bold,
  CaseSensitive,
  Code,
  Italic,
  Link,
  List,
  ListOrdered,
  Paperclip,
  Plus,
  Quote,
  SendHorizontal,
  Smile,
  X,
} from 'lucide-react'
import {
  groupFileAccept,
  groupFileLimit,
  type SharedGroupFile,
  type GroupDetail,
  type GroupMessage,
  type GroupPublishedArtifact,
  type MaterialDocument,
} from '@teloa/protocol'
import { useLightDraft } from '../light-dialog-drafts.ts'
import clsx from 'clsx'
import { useGroupFileDraft } from './files/drafts.ts'
import { applyMarkdownCommand, type MarkdownCommand } from '../artifacts/knowledge-markdown-core.ts'
import { groupReplyExcerpt } from './group-reply-excerpt.ts'
import { GroupEmojiPicker } from './GroupEmojiPicker.tsx'
import { GroupArtifactPicker } from './GroupPublishedArtifacts.tsx'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead, RequestStatus } from '../business/read.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from './CollaborationPage.module.css'
type Selection = { documentId: string; version: number; title: string }

const formatTools = [
  ['bold', 'knowledge.ui.060', Bold],
  ['italic', 'knowledge.ui.061', Italic],
  ['link', 'knowledge.ui.064', Link],
  ['ordered-list', 'knowledge.ui.066', ListOrdered],
  ['unordered-list', 'knowledge.ui.065', List],
  ['quote', 'knowledge.ui.062', Quote],
  ['code', 'knowledge.ui.063', Code],
] as const

export function GroupComposer({
  input,
  reply,
  replyId,
  replyError,
  cancelReply,
  group,
  scope,
  draftScope,
  revision,
  sent,
}: {
  input: RefObject<HTMLTextAreaElement>
  reply: GroupMessage | undefined
  replyId: string | null
  replyError: string | undefined
  cancelReply: () => void
  group: GroupDetail
  scope: string
  draftScope: string
  revision: number
  sent: () => void
}) {
  const { t } = useI18n()
  const [body, edit, clear] = useLightDraft<{
    text: string
    refs: Selection[]
    published?: GroupPublishedArtifact[]
  }>('group-compose:' + draftScope + ':' + group.id, () => ({ text: '', refs: [] }))
  const { text, refs, published = [] } = body
  const referenceCount = refs.length + published.length
  const setText = (text: string) => edit((draft) => ({ ...draft, text }))
  const setRefs = (refs: Selection[]) => edit((draft) => ({ ...draft, refs }))
  const [pick, setPick] = useState(false)
  const [formatting, setFormatting] = useState(false),
    [focused, setFocused] = useState(false)
  const [emojiOpener, setEmojiOpener] = useState<HTMLButtonElement | null>(null)
  const caretRevision = useRef(0)
  const [term, setTerm] = useState(''),
    [pages, setPages] = useState<string[]>([])
  const fileInput = useRef<HTMLInputElement>(null),
    dragDepth = useRef(0)
  const [dragging, setDragging] = useState(false),
    [fileError, setFileError] = useState('')
  const draft = useGroupFileDraft(draftScope, group.id, group.revision)
  const fileList = useBusinessRead<{ files: SharedGroupFile[] }>(
    pick ? '/api/groups/' + group.id + '/files' : null,
    revision,
  )
  const replyReady = !replyId || reply?.id === replyId
  const ready = replyReady && draft.items.every((row) => row.state === 'ready')
  const limit = draft.items.length ? groupFileLimit : 12
  useEffect(() => {
    const node = input.current
    if (!node) return
    function resize() {
      if (!node) return
      node.style.height = '0px'
      node.style.height = Math.max(42, Math.min(160, node.scrollHeight)) + 'px'
    }
    resize()
    let width = node.clientWidth
    const observer = new ResizeObserver(() => {
      if (node.clientWidth !== width) {
        width = node.clientWidth
        resize()
      }
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [text])
  function format(command: MarkdownCommand) {
    const node = input.current
    if (!node || write.busy) return
    const placeholder = t(
      command === 'link'
        ? 'knowledge.markdown.placeholder.link'
        : command === 'unordered-list' || command === 'ordered-list'
          ? 'knowledge.markdown.placeholder.listItem'
          : 'knowledge.markdown.placeholder.text',
    )
    const next = applyMarkdownCommand(
      text,
      node.selectionStart,
      node.selectionEnd,
      command,
      placeholder,
    )
    if (next.value.length > node.maxLength) return
    const generation = ++caretRevision.current
    setText(next.value)
    requestAnimationFrame(() => {
      if (
        generation !== caretRevision.current ||
        node !== input.current ||
        !node.isConnected ||
        node.value !== next.value
      )
        return
      node.focus()
      node.setSelectionRange(next.selectionStart, next.selectionEnd)
    })
  }
  function closeEmoji() {
    setEmojiOpener(null)
    if (emojiOpener?.isConnected && !emojiOpener.disabled)
      emojiOpener.focus({ preventScroll: true })
  }
  function insertEmoji(emoji: string) {
    const node = input.current
    if (node && !write.busy && text.length + emoji.length <= node.maxLength) {
      const cursor = node.selectionStart
      setText(text.slice(0, cursor) + emoji + text.slice(cursor))
    }
    closeEmoji()
  }
  function addFiles(files: FileList) {
    if (write.busy) return
    const issue = draft.add(Array.from(files), referenceCount)
    setFileError(issue ? t('collaboration.attachment.' + issue) : '')
  }
  const query = new URLSearchParams({ q: term })
  const cursor = pages.at(-1)
  if (cursor) query.set('before', cursor)
  const list = useBusinessRead<{ items: MaterialDocument[]; next: string | null }>(
    pick ? '/api/materials?' + query : null,
    revision,
  )
  const write = useWorkbenchWrite(scope, 'group')
  async function send() {
    if (!ready || (!text.trim() && !referenceCount && !draft.items.length)) return
    const selected = draft.items.map((row) => row.fileId!),
      keys = new Set(draft.items.map((row) => row.key))
    const result = await write.send('/api/groups/' + group.id + '/messages', {
      body: text.trim(),
      ...(replyId ? { replyToMessageId: replyId } : {}),
      ...(selected.length ? { files: selected } : {}),
      ...(published.length
        ? { publishedArtifacts: published.map(({ id, digest }) => ({ id, digest })) }
        : {}),
      attachments: refs.map((a) => ({ documentId: a.documentId, version: a.version })),
    })
    if (result) {
      draft.remove(keys)
      setFileError('')
      edit({ text: '', refs: [] })
      clear()
      sent()
      input.current?.focus()
    }
  }
  return (
    <>
      <form
        className={clsx(css.composer, dragging && css.composerDropping)}
        aria-busy={write.busy}
        onDragEnter={(e) => {
          if (!write.busy && e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            dragDepth.current++
            setDragging(true)
          }
        }}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) e.preventDefault()
        }}
        onDragLeave={() => {
          dragDepth.current = Math.max(0, dragDepth.current - 1)
          if (!dragDepth.current) setDragging(false)
        }}
        onDrop={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            dragDepth.current = 0
            setDragging(false)
            addFiles(e.dataTransfer.files)
          }
        }}
        onPaste={(e) => {
          if (e.clipboardData.files.length) {
            e.preventDefault()
            addFiles(e.clipboardData.files)
          }
        }}
        onSubmit={(e) => {
          e.preventDefault()
          void send()
        }}
      >
        {formatting && (
          <div className={css.formatToolbar} role="toolbar" aria-label={t('knowledge.ui.073')}>
            {formatTools.map(([command, key, Icon]) => (
              <button
                type="button"
                key={command}
                title={t(key)}
                aria-label={t(key)}
                disabled={write.busy}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => format(command)}
              >
                <Icon size={16} />
              </button>
            ))}
          </div>
        )}
        {referenceCount > 0 && (
          <div className={css.attachmentChips}>
            {refs.map((ref) => (
              <button
                type="button"
                className={css.attachmentChip}
                key={ref.documentId + ':' + ref.version}
                disabled={write.busy}
                onClick={() => setRefs(refs.filter((a) => a !== ref))}
              >
                {ref.title} · v{ref.version}
                <X size={12} />
              </button>
            ))}
            {published.map((copy) => (
              <button
                type="button"
                className={css.attachmentChip}
                key={copy.id}
                disabled={write.busy}
                onClick={() =>
                  edit((current) => ({
                    ...current,
                    published: current.published?.filter((p) => p.id !== copy.id) ?? [],
                  }))
                }
              >
                {copy.title} · v{copy.version} · {copy.targetName}
                <X size={12} />
              </button>
            ))}
          </div>
        )}
        {draft.items.length > 0 && (
          <div className={css.attachmentChips}>
            {draft.items.map((item) => (
              <span
                key={item.key}
                className={clsx(
                  css.attachmentChip,
                  item.state === 'failed' && css.attachmentChipFailed,
                )}
              >
                <Paperclip size={12} />
                <span>{item.name}</span>
                {item.state === 'uploading' && (
                  <small role="status">{t('collaboration.attachment.uploading')}</small>
                )}
                {item.state === 'failed' && (
                  <button type="button" disabled={write.busy} onClick={() => draft.retry(item.key)}>
                    {t('collaboration.attachment.retry')}
                  </button>
                )}
                <button
                  type="button"
                  aria-label={t('collaboration.attachment.remove', { name: item.name })}
                  disabled={write.busy}
                  onClick={() => draft.remove(new Set([item.key]))}
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}
        {draft.items.length > 0 && (
          <p className={css.hint} role="status">
            {t('collaboration.attachment.pending', { count: draft.items.length })}
          </p>
        )}
        {fileError && <p role="alert">{fileError}</p>}
        {dragging && <p role="status">{t('collaboration.attachment.dropHint')}</p>}
        {replyId && (
          <div className={css.replyPreview} role="group" aria-label={t('group.reply.action')}>
            <div>
              {reply ? (
                <>
                  <strong>
                    {t('group.reply.preview', {
                      name:
                        reply.author.kind === 'owner'
                          ? t('collaboration.message.self')
                          : (reply.author.name ?? t('collaboration.message.historicalMember')),
                    })}
                  </strong>
                  <span>
                    {groupReplyExcerpt(reply.body) || t('collaboration.reply.sharedReference')}
                  </span>
                  <small>{t('group.reply.anchor')}</small>
                </>
              ) : (
                <RequestStatus error={replyError} />
              )}
            </div>
            <button
              type="button"
              className={css.iconButton}
              disabled={write.busy}
              aria-label={t('group.reply.cancel')}
              onClick={cancelReply}
            >
              <X size={14} />
            </button>
          </div>
        )}
        <textarea
          ref={input}
          onFocus={() => setFocused(true)}
          onBlur={() => setFocused(false)}
          onPointerDown={() => {
            caretRevision.current++
          }}
          aria-label={t('collaboration.composer.aria')}
          placeholder={t('collaboration.composer.placeholder', { name: group.name })}
          maxLength={16000}
          value={text}
          disabled={write.busy}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            caretRevision.current++
            if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229 || emojiOpener) return
            if ((e.ctrlKey || e.metaKey) && !e.altKey) {
              const key = e.key.toLowerCase()
              const command =
                key === 'b' ? 'bold' : key === 'i' ? 'italic' : key === 'e' ? 'code' : null
              if (command) {
                e.preventDefault()
                format(command)
                return
              }
            }
            if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
              e.preventDefault()
              void send()
            }
          }}
        />
        <footer>
          <input
            type="file"
            ref={fileInput}
            multiple
            accept={groupFileAccept}
            className={css.fileInput}
            tabIndex={-1}
            aria-hidden="true"
            onChange={(e) => {
              if (e.currentTarget.files) addFiles(e.currentTarget.files)
              e.currentTarget.value = ''
            }}
          />
          <button
            type="button"
            className={clsx(css.toolButton, css.addAttachment)}
            aria-label={t('collaboration.attachment.add')}
            title={t('collaboration.attachment.add')}
            disabled={write.busy}
            onClick={() => fileInput.current?.click()}
          >
            <Plus size={16} />
          </button>
          <button
            type="button"
            className={css.toolButton}
            disabled={write.busy}
            title={t('knowledge.ui.073')}
            aria-label={t('knowledge.ui.073')}
            aria-pressed={formatting}
            onClick={() => setFormatting(!formatting)}
          >
            <CaseSensitive size={16} />
          </button>
          <div className={css.emojiAnchor}>
            <button
              type="button"
              className={css.toolButton}
              disabled={write.busy}
              aria-label={t('collaboration.composer.emoji')}
              title={t('collaboration.composer.emoji')}
              aria-haspopup="listbox"
              aria-expanded={!!emojiOpener}
              onClick={(e) => setEmojiOpener(emojiOpener ? null : e.currentTarget)}
            >
              <Smile size={16} />
            </button>
            {emojiOpener && (
              <GroupEmojiPicker
                labelKey="collaboration.composer.emoji"
                onPick={insertEmoji}
                onClose={closeEmoji}
              />
            )}
          </div>
          <button
            type="button"
            className={css.toolButton}
            aria-label={t('group.history.attachEdition')}
            disabled={referenceCount + draft.items.length >= limit || write.busy}
            onClick={() => setPick(true)}
          >
            <Paperclip size={16} />
          </button>
          {focused && !!text.trim() && (
            <span className={css.composerHint} role="status">
              {t('collaboration.composer.enterHint')}
            </span>
          )}
          <button
            type="submit"
            className={css.send}
            aria-label={t('collaboration.composer.send')}
            disabled={
              write.busy || !ready || (!text.trim() && !referenceCount && !draft.items.length)
            }
          >
            <SendHorizontal size={16} />
          </button>
        </footer>
        {write.error && <p role="alert">{write.error}</p>}
      </form>
      {pick && (
        <ContextDrawer title={t('group.history.attachEdition')} close={() => setPick(false)} padded>
          <label className={css.search}>
            <input
              type="search"
              aria-label={t('library.search')}
              value={term}
              maxLength={240}
              onChange={(e) => {
                setTerm(e.target.value)
                setPages([])
              }}
            />
          </label>
          <GroupArtifactPicker
            term={term}
            revision={revision}
            selected={published}
            full={referenceCount + draft.items.length >= limit || write.busy}
            choose={(copy) => {
              edit((current) => ({ ...current, published: [...(current.published ?? []), copy] }))
              setPick(false)
            }}
          />
          {fileList.data?.files
            .filter((file) =>
              file.name.toLocaleLowerCase().includes(term.trim().toLocaleLowerCase()),
            )
            .map((file) => (
              <button
                type="button"
                key={file.id}
                className={css.fileRow}
                disabled={
                  referenceCount + draft.items.length >= groupFileLimit ||
                  draft.items.some((r) => r.fileId === file.id)
                }
                onClick={() => {
                  draft.select(file, referenceCount)
                  setPick(false)
                }}
              >
                <Paperclip size={14} />
                {file.name}
              </button>
            ))}
          {!list.data ? (
            <RequestStatus error={list.error} />
          ) : (
            list.data.items.map((doc) => (
              <button
                type="button"
                key={doc.id}
                className={css.fileRow}
                disabled={
                  referenceCount + draft.items.length >= limit ||
                  refs.some((a) => a.documentId === doc.id && a.version === doc.latest.version)
                }
                onClick={() => {
                  setRefs([
                    ...refs,
                    { documentId: doc.id, version: doc.latest.version, title: doc.latest.title },
                  ])
                  setPick(false)
                }}
              >
                <Paperclip size={14} />
                {doc.latest.title} · v{doc.latest.version}
              </button>
            ))
          )}
          {pages.length > 0 && (
            <button type="button" onClick={() => setPages(pages.slice(0, -1))}>
              {t('collaboration.form.back')}
            </button>
          )}
          {list.data?.next && (
            <button type="button" onClick={() => setPages([...pages, list.data!.next!])}>
              {t('group.messages.moreResults')}
            </button>
          )}
        </ContextDrawer>
      )}
    </>
  )
}
