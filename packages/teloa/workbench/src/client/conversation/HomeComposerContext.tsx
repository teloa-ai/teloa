import { environmentLabel } from '../environments/environment-label.ts'
import { useState } from 'react'
import { FolderOpen, FolderUp } from 'lucide-react'
import type {
  ChangeConversationPlace,
  ConversationPlace,
  EnvironmentChoice,
  EnvironmentDirectory,
} from '@teloa/protocol'
import { DirectoryEntryRow, sortDirectoryEntries } from '../files/DirectoryEntryRow.tsx'
import { folderName, PathLabel } from '../files/PathLabel.tsx'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { useBusinessRead } from '../business/read.tsx'
import type { PlaceRequest } from './use-place-request.ts'
import css from './HomeComposerContext.module.css'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { useRegisteredProjectFolders } from '../environments/project-folder-state.ts'

export function HomeComposerContext({
  owner,
  conversation,
  place,
  request,
  changing,
}: {
  owner: DirectoryOwner
  conversation: string
  place: ConversationPlace
  request: PlaceRequest
  changing: boolean
}) {
  const { t } = useI18n()
  const [picker, setPicker] = useState('')
  const current = place.environments.find((e) => e.id === place.environmentId)
  async function save(change: ChangeConversationPlace['change']) {
    if (changing || request.pending) return
    setPicker('')
    await request.save(place.revision, change)
  }
  function name(e: EnvironmentChoice) {
    const label = environmentLabel(t, e, place.environments)
    return e.available
      ? e.online
        ? label
        : label + ' · ' + t('place.offline')
      : label + ' · ' + t('place.revoked')
  }
  const wanted = request.change
  const requestedEnvironment =
    wanted && wanted.kind !== 'team'
      ? place.environments.find((e) => e.id === wanted.environmentId)
      : undefined
  const requestedTarget = !wanted
    ? ''
    : wanted.kind === 'team'
      ? (place.teams.find((team) => team.id === wanted.teamId)?.name ??
        t(wanted.teamId ? 'business.more.team' : 'place.noTeam'))
      : [
          requestedEnvironment ? name(requestedEnvironment) : t('place.environment'),
          wanted.kind === 'directory' ? (wanted.path ?? t('place.reset')) : '',
        ]
          .filter(Boolean)
          .join(' · ')
  return (
    <div className={css.context} data-conversation-place={conversation} aria-busy={changing}>
      <label>
        <span className={css.visuallyHidden}>{t('business.more.team')}</span>
        <select
          data-teloa-select="inline"
          aria-label={t('business.more.team')}
          disabled={changing || request.pending || place.fixed}
          value={place.teamId ?? ''}
          onChange={(e) => void save({ kind: 'team', teamId: e.target.value || null })}
        >
          {!place.fixed && <option value="">{t('place.noTeam')}</option>}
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
            data-teloa-select="inline"
            aria-label={t('place.environment')}
            disabled={changing || request.pending}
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
      ) : !current || !current.available || !current.online ? (
        <span className={css.fixed} role="status">
          {current ? name(current) : t('place.noTarget')}
        </span>
      ) : null}
      {current?.profile && (
        <button
          type="button"
          className={css.workspace}
          aria-label={t('place.workspace')}
          title={place.directory ?? current.profile.directory}
          disabled={changing || request.pending}
          onClick={() => setPicker(current.id)}
        >
          <FolderOpen size={14} />
          <span>
            {place.directory && place.directory !== current.profile.directory
              ? folderName(place.directory)
              : t('place.defaultFolderName')}
          </span>
        </button>
      )}
      {current?.profile &&
        (current.profile.platformHost || current.profile.kind !== 'container') && (
          <HostNotice key={current.id} environment={current} />
        )}
      {request.pending && !changing && (
        <div className={css.notice} role="status">
          <p>
            {t(
              request.damaged
                ? 'recovery.nextStep'
                : request.missing
                  ? 'place.missingChange'
                  : 'place.pendingChange',
            )}
          </p>
          {requestedTarget && !request.damaged && (
            <p>
              <strong>{requestedTarget}</strong>
            </p>
          )}
          {request.error && <p role="alert">{request.error}</p>}
          {request.damaged ? (
            <button type="button" disabled={changing} onClick={request.discardDamaged}>
              {t('recovery.discard')}
            </button>
          ) : (
            <>
              <button type="button" disabled={changing} onClick={() => void request.inspect()}>
                {t('collaboration.action.recover')}
              </button>
              {request.missing && (
                <button type="button" disabled={changing} onClick={() => void request.retry()}>
                  {t('place.retryChange')}
                </button>
              )}
            </>
          )}
        </div>
      )}
      {request.storageError && <p role="alert">{t(request.storageError)}</p>}
      {request.error && !request.pending && (
        <p role="alert" className={css.notice}>
          {request.error === 'context_revision_changed'
            ? t('place.changed')
            : request.error === 'directory_unavailable'
              ? t('place.unavailable')
              : request.error}
        </p>
      )}
      {picker && !request.pending && picker === current?.id && (
        <ContextDrawer
          title={t('place.workspace')}
          close={() => setPicker('')}
          padded
          compact={false}
          className={css.pickerDialog!}
        >
          <DirectoryPicker
            key={picker}
            owner={owner}
            environment={current}
            initial={place.directory}
            busy={changing || request.pending}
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
      <summary title={profile.account + ' · ' + environmentLabel(t, environment)}>
        {profile.account} · {environmentLabel(t, environment)}
      </summary>
      <p className={css.notice}>
        {t(profile.platformHost ? 'place.host' : 'place.machine', { account: profile.account })}
      </p>
    </details>
  )
}

function DirectoryPicker({
  owner,
  environment,
  initial,
  busy,
  select,
}: {
  owner: DirectoryOwner
  environment: EnvironmentChoice
  initial: string | null
  busy: boolean
  select: (path: string | null) => Promise<void>
}) {
  const { t } = useI18n()
  const { read: registered } = useRegisteredProjectFolders(owner, environment.id)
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
    <section className={css.picker} data-environment-directory={environment.id}>
      <p className={css.pickerEnvironment}>
        {environmentLabel(t, environment)}
        {environment.profile?.account && ' · ' + environment.profile.account}
      </p>
      {!!registered.data?.folders.length && (
        <label>
          {t('workspaceSettings.directoryAria')}
          <select
            disabled={!environment.online}
            value={registered.data.folders.find((row) => row.path === path)?.id ?? ''}
            onChange={(e) => {
              const folder = registered.data?.folders.find((row) => row.id === e.target.value)
              if (folder) open(folder.path)
            }}
          >
            <option value="">{t('place.workspace')}</option>
            {registered.data.folders.map((row) => (
              <option key={row.id} value={row.id}>
                {row.title} · {row.path}
              </option>
            ))}
          </select>
        </label>
      )}
      <form
        className={css.pathForm}
        onSubmit={(e) => {
          e.preventDefault()
          open(input)
        }}
      >
        <label>
          {t('place.path')}
          <input value={input} spellCheck={false} onChange={(e) => setInput(e.target.value)} />
        </label>
        <button type="submit" disabled={!environment.online}>
          {t('place.inspect')}
        </button>
      </form>
      {!environment.online ? (
        <p role="status">{t('place.offline')}</p>
      ) : listing.data ? (
        <div className={css.directoryListing}>
          <div className={css.listHeader}>
            {listing.data.parent && (
              <button
                type="button"
                aria-label={t('place.parent')}
                title={t('place.parent')}
                onClick={() => open(listing.data!.parent!)}
              >
                <FolderUp size={16} aria-hidden />
              </button>
            )}
            <PathLabel path={listing.data.path} />
          </div>
          {listing.data.entries.length ? (
            <ul>
              {sortDirectoryEntries(listing.data.entries).map((entry) => (
                <li key={entry.path}>
                  <DirectoryEntryRow
                    entry={entry}
                    open={
                      entry.kind === 'directory' || entry.kind === 'link'
                        ? () => open(entry.path)
                        : undefined
                    }
                  />
                </li>
              ))}
            </ul>
          ) : (
            <p role="status" className={css.directoryState}>
              {t('workingFile.empty')}
            </p>
          )}
          {(pages.length > 0 || listing.data.next) && (
            <div className={css.pickerActions}>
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
            </div>
          )}
        </div>
      ) : (
        <div className={css.directoryState} role="status">
          {listing.error ? (
            <>
              {t('place.unavailable')}{' '}
              <button type="button" onClick={() => open(path)}>
                {t('common.retry')}
              </button>
            </>
          ) : (
            t('workingFile.loading')
          )}
        </div>
      )}
      <footer className={css.pickerActions}>
        <button
          data-teloa-action="secondary"
          type="button"
          disabled={busy}
          onClick={() => void select(null)}
        >
          {t('place.reset')}
        </button>
        {environment.online && listing.data && (
          <button
            type="button"
            data-teloa-action="primary"
            disabled={busy}
            onClick={() => void select(listing.data!.path)}
          >
            {t('place.choose')}
          </button>
        )}
      </footer>
    </section>
  )
}
