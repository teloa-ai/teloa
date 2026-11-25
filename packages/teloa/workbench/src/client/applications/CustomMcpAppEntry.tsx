import { useEffect, useRef, useState } from 'react'
import {
  versionKey,
  type PreparationInput,
  type TeamDetail,
  type TeamPreview,
  type TeamPreparationReceipt,
  type TeamResource,
} from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { downloadTemplate } from './download-template.ts'
import { McpAppDescription } from './McpAppDescription.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { teamApi } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { useSurfacePress } from '../use-surface-press.ts'
import { authoringLink } from '../resource-drafts/links.ts'
import css from './CustomMcpAppEntry.module.css'
import drawer from './MarketTemplateCreator.module.css'
import buttons from './McpConnectionView.module.css'

export function CustomMcpAppEntry({
  teams,
  scope,
  close,
  created,
}: {
  teams: Pick<TeamDetail, 'id' | 'name'>[]
  scope: string
  close: () => void
  created: (team: string, app: string) => void
}) {
  const { t } = useI18n(),
    [team, setTeam] = useState(''),
    [key, setKey] = useState(''),
    [title, setTitle] = useState(''),
    [version, setVersion] = useState('1.0.0'),
    [description, setDescription] = useState(''),
    [scopes, setScopes] = useState(''),
    [authentication, setAuthentication] = useState<'none' | 'bearer' | 'oauth'>('none')
  const [review, setReview] = useState<{
      input: PreparationInput
      view: TeamPreview
      resource: TeamResource
    }>(),
    [error, setError] = useState(''),
    [reading, setReading] = useState(false)
  const active = useRef<AbortController>(),
    write = useWorkbenchWrite(scope + ':' + team, 'mcp-application')
  useEffect(() => () => active.current?.abort(), [])
  const [mode, setMode] = useState<'description' | 'template' | 'manual' | 'share'>('description')
  const press = useSurfacePress(scope + ':' + mode)
  if (mode === 'description' || mode === 'template') {
    const advance = () => setMode(mode === 'description' ? 'template' : 'share')
    return (
      <ContextDrawer title={t('market.apps.createApp')} close={close}>
        <section className={drawer.body} {...press.surface}>
          <McpAppDescription key={mode} scope={scope} template={mode === 'template'} />
          <button
            type="button"
            onPointerDown={(event) => press.begin(event, advance)}
            onClick={advance}
          >
            {t(mode === 'description' ? 'create.app.shareTemplate' : 'mcp.setup.fill')}
          </button>
        </section>
      </ContextDrawer>
    )
  }
  async function preview() {
    const resource: TeamResource = {
      kind: 'application',
      source: 'local',
      key,
      version,
      title,
      description: description.trim() || title,
      dependencies: [],
      definition: {
        transport: 'mcp',
        mcpTransport: 'streamable-http',
        authentication,
        ...(authentication === 'oauth'
          ? { oauthScopes: scopes.trim().split(/\s+/).filter(Boolean) }
          : {}),
        tools: [],
      },
    }
    const ref = { kind: resource.kind, source: resource.source, key, version }
    const document = JSON.stringify({
      format: 'teloa.team/v1',
      source: ref.source,
      key,
      version,
      title,
      description: resource.description,
      resources: [resource],
    })
    const input: PreparationInput = {
      source: { kind: 'file', document },
      target:
        mode === 'share'
          ? { mode: 'new-team', name: title }
          : { mode: 'add-resources', teamId: team, selected: [ref] },
    }
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    setReading(true)
    setError('')
    try {
      const view = await teamApi.preview(input, controller.signal)
      if (!controller.signal.aborted) setReview({ input, view, resource })
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message)
    } finally {
      if (!controller.signal.aborted) setReading(false)
    }
  }
  async function adopt() {
    if (!review || review.view.conflicts.length || review.input.source.kind !== 'file') return
    if (mode === 'share') {
      downloadTemplate(review.input.source.document, review.resource)
      return
    }
    const result = await write.send<TeamPreparationReceipt>('/api/team-preparations', {
      ...review.input,
      digest: review.view.digest,
    })
    const app = result?.team.resources.find(
      (r) => versionKey(r.resource) === versionKey(review.resource),
    )
    if (result && app) created(result.teamId, app.id)
  }
  return (
    <ContextDrawer
      padded
      title={t(mode === 'share' ? 'create.app.shareTemplate' : 'market.apps.createApp')}
      close={close}
      canClose={!write.busy}
    >
      {review ? (
        <section className={css.form}>
          <h3>{t('market.skill.adoption.previewTitle')}</h3>
          <p>
            {mode === 'manual' && teams.find((r) => r.id === team)?.name + ' · '}
            {review.resource.title} · {review.resource.version}
          </p>
          <p>{review.resource.description}</p>
          <p>
            MCP · Streamable HTTP ·{' '}
            {t(
              'market.application.auth.' + (authentication === 'oauth' ? 'oauth2' : authentication),
            )}
          </p>
          <code>{review.view.digest}</code>
          {review.view.conflicts.length > 0 && <p role="alert">{t('mcp.setup.conflict')}</p>}
          <div className={buttons.actions}>
            <button
              type="button"
              className={buttons.btn + ' ' + buttons.btnPrimary}
              disabled={write.busy || !!review.view.conflicts.length}
              onClick={() => void adopt()}
            >
              {t(mode === 'share' ? 'export.download' : 'resourceDraft.apply')}
            </button>
            <button
              type="button"
              className={buttons.btn}
              disabled={write.busy}
              onClick={() => {
                setReview(undefined)
                write.clearError()
              }}
            >
              {t('market.skill.adoption.cancel')}
            </button>
          </div>
        </section>
      ) : (
        <form
          className={css.form}
          onSubmit={(e) => {
            e.preventDefault()
            void preview()
          }}
        >
          <fieldset disabled={reading}>
            {mode === 'manual' && (
              <label>
                {t('material.chooseTeam')}
                <select
                  aria-label={t('material.chooseTeam')}
                  required
                  value={team}
                  onChange={(e) => setTeam(e.target.value)}
                >
                  <option value="">—</option>
                  {teams.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              {t('market.skill.import.name')}
              <input
                required
                maxLength={240}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </label>
            <label>
              {t('market.skill.import.id')}
              <input
                required
                value={key}
                placeholder="notes"
                pattern={'[a-z][a-z0-9._\\-]{0,95}'}
                onChange={(e) => setKey(e.target.value)}
              />
            </label>
            <label>
              {t('market.apps.info.version')}
              <input required value={version} onChange={(e) => setVersion(e.target.value)} />
            </label>
            <label>
              {t('mcp.setup.description')}
              <textarea
                value={description}
                maxLength={32000}
                onChange={(e) => setDescription(e.target.value)}
              />
            </label>
            <label>
              {t('market.application.authentication')}
              <select
                aria-label={t('market.application.authentication')}
                value={authentication}
                onChange={(e) => setAuthentication(e.target.value as typeof authentication)}
              >
                <option value="none">{t('market.application.auth.none')}</option>
                <option value="bearer">{t('market.application.auth.bearer')}</option>
                <option value="oauth">{t('market.application.auth.oauth2')}</option>
              </select>
            </label>
            {authentication === 'oauth' && (
              <label>
                {t('market.application.scopes')}
                <input
                  value={scopes}
                  maxLength={1024}
                  onChange={(e) => setScopes(e.target.value)}
                />
              </label>
            )}
          </fieldset>
          <div className={buttons.actions}>
            <button
              className={buttons.btn + ' ' + buttons.btnPrimary}
              disabled={reading}
              type="submit"
            >
              {t('market.skill.adoption.preview')}
            </button>
            {mode === 'share' && (
              <button
                type="button"
                className={buttons.btn}
                disabled={reading}
                onClick={() => setMode('manual')}
              >
                {t('market.skill.adoption.title')}
              </button>
            )}
            {mode === 'manual' && team && (
              <a className={buttons.btn} href={authoringLink(team, 'market')}>
                {t('resourceDraft.ask')}
              </a>
            )}
          </div>
        </form>
      )}
      {(write.error || error) && <p role="alert">{write.error || error}</p>}
    </ContextDrawer>
  )
}
