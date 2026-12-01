import { useMemo, useState } from 'react'
import type { ResourceDraftReceipt, TeamDetail } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead } from '../business/read.tsx'
import { useMousePress } from '../use-mouse-press.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { authoringLink } from './links.ts'
import { definitionExcerpts } from './excerpt.ts'
import css from './BusinessSetupManualEditor.module.css'
export function ReplyDraft({
  conversation,
  message,
  text,
  scope,
  team,
}: {
  conversation: string
  message: string
  text: string
  scope: string
  team: string | null
}) {
  const { t } = useI18n(),
    fragments = useMemo(() => definitionExcerpts(text), [text]),
    [selection, select] = useState(0),
    [open, show] = useState(false),
    [target, choose] = useState(team ?? '')
  const teams = useBusinessRead<{ teams: Pick<TeamDetail, 'id' | 'name' | 'isExample'>[] }>(
      open ? '/api/teams' : null,
    ),
    write = useWorkbenchWrite(scope + message, 'resource-draft')
  const replyPress = useMousePress()
  const fragment = fragments[selection] ?? fragments[0]
  if (!fragment) return null
  const { title, start, end, digest } = fragment
  async function create() {
    const receipt = await write.send<ResourceDraftReceipt>('/api/resource-drafts', {
      title,
      teamId: target || null,
      origin: 'conversation',
      source: {
        kind: 'assistant-message',
        conversationId: conversation,
        messageId: message,
        start,
        end,
        digest,
      },
    })
    if (receipt) {
      show(false)
      location.hash = authoringLink(target || null, 'conversation', receipt.id)
    }
  }
  return (
    <>
      <button {...replyPress} type="button" onClick={() => show(true)}>
        {t('resourceDraft.reply')}
      </button>
      {open && (
        <ContextDrawer
          title={t('resourceDraft.reply')}
          close={() => show(false)}
          padded
          canClose={!write.busy}
        >
          <div className={css.editor}>
            <h3>{title}</h3>
            {fragments.length > 1 && (
              <label>
                {t('resourceDraft.properties')}
                <select value={selection} onChange={(e) => select(Number(e.target.value))}>
                  {fragments.map((f, i) => (
                    <option key={f.start} value={i}>
                      {f.title}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {t('resourceDraft.target')}
              <select value={target} onChange={(e) => choose(e.target.value)}>
                <option value="">{t('resourceDraft.newTeam')}</option>
                {teams.data?.teams
                  .filter((r) => !r.isExample)
                  .map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
              </select>
            </label>
            <details>
              <summary>{t('resourceDraft.document')}</summary>
              <pre>{text.slice(start, end)}</pre>
            </details>
            <button
              type="button"
              disabled={write.busy || !teams.data}
              onClick={() => void create()}
            >
              {t('resourceDraft.save')}
            </button>
            {(write.error || teams.error) && <p role="alert">{write.error || teams.error}</p>}
          </div>
        </ContextDrawer>
      )}
    </>
  )
}
