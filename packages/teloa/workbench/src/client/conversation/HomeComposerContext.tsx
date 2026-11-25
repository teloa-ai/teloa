import { useState } from 'react'
import { FolderOpen, FolderUp } from 'lucide-react'
import type {
  ChangeConversationPlace,
  ConversationPlace,
  EnvironmentChoice,
  EnvironmentDirectory,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from './HomeComposerContext.module.css'

export function HomeComposerContext({
  conversation,
  session,
  place,
  beginChange,
  changing,
}: {
  conversation: string
  session: string
  place: ConversationPlace
  beginChange: (conversation: string) => () => void
  changing: boolean
}) {
  const { t } = useI18n()
  const command = useWorkbenchWrite(session, 'place')
  const [picker, setPicker] = useState('')
  const current = place.environments.find((e) => e.id === place.environmentId)
  async function save(change: ChangeConversationPlace['change']) {
    if (changing || command.busy) return
    const finish = beginChange(conversation)
    try {
      const result = await command.send<{ revision: number }>(
        '/conversations/' + conversation + '/context',
        { expectedRevision: place.revision, change },
      )
      if (result) setPicker('')
    } finally {
      finish()
    }
  }
  function name(e: EnvironmentChoice) {
    const label = e.profile?.name ?? e.id.slice(0, 8)
    return e.available
      ? e.online
        ? label
        : label + ' · ' + t('place.offline')
      : label + ' · ' + t('place.revoked')
  }
  return (
    <div className={css.context} data-conversation-place={conversation}>
      <label>
        <span className={css.visuallyHidden}>{t('business.more.team')}</span>
        <select
          aria-label={t('business.more.team')}
          disabled={changing || command.busy || place.fixed}
          value={place.teamId ?? ''}
          onChange={(e) => void save({ kind: 'team', teamId: e.target.value || null })}
        >
          <option value="">{t('business.scope.general')}</option>
          {place.teams.map((team) => (
            <option key={team.id} value={team.id}>
              {team.name}
            </option>
          ))}
        </select>
      </label>
      {place.environments.length > 1 ? (
        <label>
          <span className={css.visuallyHidden}>{t('place.environment')}</span>
          <select
            aria-label={t('place.environment')}
            disabled={changing || command.busy}
            value={place.environmentId ?? ''}
            onChange={(e) => void save({ kind: 'environment', environmentId: e.target.value })}
          >
            {place.environments.map((env) => (
              <option key={env.id} value={env.id} disabled={!env.available}>
                {name(env)}
              </option>
            ))}
          </select>
        </label>
      ) : (
        <span className={css.fixed} aria-label={t('place.environment')}>
          {current ? name(current) : t('place.noTarget')}
        </span>
      )}
      {current?.profile && (
        <button
          type="button"
          aria-label={t('place.workspace')}
          title={place.directory ?? current.profile.directory}
          disabled={changing || command.busy}
          onClick={() => setPicker(current.id)}
        >
          <FolderOpen size={14} />
          {place.directory ?? current.profile.directory}
        </button>
      )}
      {current?.profile &&
        (current.profile.platformHost || current.profile.kind !== 'container') && (
          <HostNotice key={current.id} environment={current} />
        )}
      {command.error && (
        <p role="alert" className={css.notice}>
          {command.error === 'context_revision_changed'
            ? t('place.changed')
            : command.error === 'directory_unavailable'
              ? t('place.unavailable')
              : command.error}
        </p>
      )}
      {picker && picker === current?.id && (
        <ContextDrawer
          title={t('place.workspace')}
          close={() => setPicker('')}
          padded
          compact={false}
        >
          <DirectoryPicker
            key={picker}
            environment={current}
            initial={place.directory}
            busy={changing || command.busy}
            select={(path) => save({ kind: 'directory', environmentId: current.id, path })}
          />
        </ContextDrawer>
      )}
    </div>
  )
}

export function HostNotice({ environment }: { environment: EnvironmentChoice }) {
  const { t } = useI18n(),
    key = 'teloa:host-notice:' + environment.id
  const [open, setOpen] = useState(() => {
    try {
      return !localStorage.getItem(key)
    } catch {
      return true
    }
  })
  const profile = environment.profile!
  return (
    <details
      open={open}
      onToggle={(e) => {
        const expanded = e.currentTarget.open
        setOpen(expanded)
        if (!expanded) {
          try {
            localStorage.setItem(key, 'seen')
          } catch {
            /* Still available for this visit. */
          }
        }
      }}
    >
      <summary>
        {profile.account} · {profile.name}
      </summary>
      <p className={css.notice}>
        {t(profile.platformHost ? 'place.host' : 'place.machine', { account: profile.account })}
      </p>
    </details>
  )
}

function DirectoryPicker({
  environment,
  initial,
  busy,
  select,
}: {
  environment: EnvironmentChoice
  initial: string | null
  busy: boolean
  select: (path: string | null) => Promise<void>
}) {
  const { t } = useI18n()
  const [path, setPath] = useState(initial ?? ''),
    [input, setInput] = useState(initial ?? ''),
    [pages, setPages] = useState<string[]>([]),
    [revision, setRevision] = useState(0)
  const params = new URLSearchParams()
  if (path) params.set('path', path)
  if (pages.length) params.set('after', pages.at(-1)!)
  const listing = useBusinessRead<EnvironmentDirectory>(
    environment.online ? '/api/environments/' + environment.id + '/directories?' + params : null,
    revision,
  )
  const open = (value: string) => {
    setInput(value)
    setPath(value)
    setPages([])
    setRevision((n) => n + 1)
  }
  return (
    <section data-environment-directory={environment.id}>
      <p>
        {environment.profile?.name} · {environment.profile?.account}
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          open(input)
        }}
      >
        <label>
          {t('place.path')} <input value={input} onChange={(e) => setInput(e.target.value)} />
        </label>
        <button type="submit" disabled={!environment.online}>
          {t('place.inspect')}
        </button>
      </form>
      {!environment.online ? (
        <p role="status">{t('place.offline')}</p>
      ) : listing.data ? (
        <>
          <p>{listing.data.path}</p>
          {listing.data.parent && (
            <button type="button" onClick={() => open(listing.data!.parent!)}>
              <FolderUp size={14} />
              {t('place.parent')}
            </button>
          )}
          <ul>
            {listing.data.entries.map((entry) => (
              <li key={entry.name}>
                {entry.kind === 'directory' || entry.kind === 'link' ? (
                  <button type="button" onClick={() => open(entry.path)}>
                    {entry.name}
                  </button>
                ) : (
                  entry.name
                )}
              </li>
            ))}
          </ul>
          {pages.length > 0 && (
            <button type="button" onClick={() => setPages((p) => p.slice(0, -1))}>
              {t('library.back')}
            </button>
          )}
          {listing.data.next && (
            <button type="button" onClick={() => setPages((p) => [...p, listing.data!.next!])}>
              {t('artifact.publication.more')}
            </button>
          )}
          <button type="button" disabled={busy} onClick={() => void select(listing.data!.path)}>
            {t('place.choose')}
          </button>
        </>
      ) : (
        <RequestStatus
          error={listing.error === 'directory_unavailable' ? t('place.unavailable') : listing.error}
        />
      )}
      <button type="button" disabled={busy} onClick={() => void select(null)}>
        {t('place.reset')}
      </button>
    </section>
  )
}
