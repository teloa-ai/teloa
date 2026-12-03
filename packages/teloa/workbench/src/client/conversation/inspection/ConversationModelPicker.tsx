import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Cpu } from 'lucide-react'
import type { ConversationModels, ReasoningLevel } from '@teloa/protocol'
import { useI18n } from '../../i18n/provider.tsx'
import { teamRequest } from '../../teams-client.ts'
import { providerCopy } from '../../models/provider-copy.ts'
import { ComposerPopover } from '../ComposerPopover.tsx'
import { rankByName } from '../primitives/rank-by-name.ts'
import { Switch } from '../primitives/Switch.tsx'
import css from './ConversationModelPicker.module.css'

type Pane = 'root' | 'models' | 'effort'
const displayEffort = (value: string) => value[0]!.toUpperCase() + value.slice(1)
export function ConversationModelPicker({
  conversation,
  directory,
  opened,
  open,
  close,
  refresh,
}: {
  conversation: string
  directory: { data?: ConversationModels | undefined; error?: string | undefined }
  opened: boolean
  open: () => void
  close: () => void
  refresh: () => void
}) {
  const { locale, t } = useI18n(),
    copy = providerCopy(locale),
    anchor = useRef<HTMLButtonElement>(null),
    id = useId()
  const [pane, setPane] = useState<Pane>('root'),
    [query, setQuery] = useState(''),
    [busy, setBusy] = useState(false),
    [failed, setFailed] = useState(false)
  const { data, error } = directory,
    choice = data?.choices.find((m) => m.id === (data.accountId ?? data.defaultId))
  const effort = data?.reasoningEffort ?? choice?.defaultEffort,
    effortLabel = effort ? displayEffort(effort) : t('composer.providerDefault')
  useEffect(() => {
    if (!opened) {
      setPane('root')
      setQuery('')
      setFailed(false)
    }
  }, [opened])
  const locked = busy || !!data?.archived
  const finish = () => {
    close()
    anchor.current?.focus({ preventScroll: true })
  }
  async function change(patch: {
    accountId?: string | null
    reasoningEffort?: ReasoningLevel | null
    teamEnabled?: boolean
  }) {
    if (!data || locked) return
    setBusy(true)
    setFailed(false)
    try {
      await teamRequest('/conversations/' + conversation + '/model', 'PUT', {
        accountId: data.accountId,
        expectedRevision: data.revision,
        ...patch,
      })
      refresh()
      if (patch.teamEnabled === undefined) finish()
    } catch {
      setFailed(true)
      refresh()
    } finally {
      setBusy(false)
    }
  }
  const available = data?.choices.filter((m) => m.active || m.id === data.accountId) || []
  const groups = new Map<string, typeof available>()
  for (const item of rankByName(
    available.map((m) => ({ ...m, label: m.model + ' ' + m.provider })),
    query,
  ))
    groups.set(item.provider, [...(groups.get(item.provider) ?? []), item])
  const back = () => {
    setPane('root')
    setQuery('')
  }
  const row = (label: string, value: string, next: Pane) => (
    <button type="button" role="menuitem" className={css.row} onClick={() => setPane(next)}>
      <span>{label}</span>
      <small>{value}</small>
      <ChevronRight size={14} />
    </button>
  )
  return (
    <>
      <button
        type="button"
        ref={anchor}
        data-teloa-select="inline"
        className={css.trigger}
        aria-label={t('composer.model')}
        title={
          [choice?.name, choice?.efforts.length ? effortLabel : null].filter(Boolean).join(' · ') ||
          t('composer.model')
        }
        aria-haspopup="menu"
        aria-expanded={opened}
        aria-controls={opened ? id : undefined}
        onClick={() => {
          if (opened) close()
          else {
            refresh()
            open()
          }
        }}
      >
        <Cpu className={css.icon} size={14} />
        <span>{choice?.name || copy('model')}</span>
        {!!choice?.efforts.length && <small>{effortLabel}</small>}
      </button>
      {opened && (
        <ComposerPopover
          id={id}
          anchor={anchor}
          portalRoot={anchor.current?.closest('[data-guest-workbench]') ?? null}
          label={t('composer.model')}
          width={pane === 'models' ? 326 : 244}
          role="menu"
          focusKey={data ? pane : error ? 'error' : 'loading'}
          close={close}
        >
          <div
            className={css.body}
            aria-busy={busy}
            onKeyDown={(e) => {
              if (
                pane !== 'root' &&
                (e.key === 'Escape' || e.key === 'ArrowLeft' || (e.key === 'Tab' && e.shiftKey))
              ) {
                e.preventDefault()
                e.stopPropagation()
                back()
              }
            }}
          >
            {(error || failed) && (
              <p role="alert">
                {t('composer.modelUnavailable')}{' '}
                <button onClick={refresh}>{t('common.retry')}</button>
              </p>
            )}
            {!data && !error && <p role="status">{t('navigation.reading')}</p>}
            {data &&
              (pane === 'root' ? (
                <>
                  {row(copy('model'), choice?.name ?? t('composer.default'), 'models')}
                  {!!choice?.efforts.length && row(t('composer.effort'), effortLabel, 'effort')}
                  <div className={css.team}>
                    <span>{t('composer.teamToggle')}</span>
                    <Switch
                      label={t('composer.teamToggle')}
                      checked={data.teamEnabled}
                      disabled={locked}
                      onChange={(v) => void change({ teamEnabled: v })}
                    />
                  </div>
                </>
              ) : (
                <>
                  <button className={css.back} type="button" role="menuitem" onClick={back}>
                    <ChevronLeft size={14} />
                    {pane === 'models' ? copy('model') : t('composer.effort')}
                  </button>
                  {pane === 'models' ? (
                    <>
                      {available.length > 4 && (
                        <input
                          type="search"
                          autoComplete="off"
                          value={query}
                          aria-label={t('composer.searchModels')}
                          placeholder={t('composer.searchModels')}
                          onChange={(e) => setQuery(e.target.value)}
                        />
                      )}
                      {!query && (
                        <button
                          type="button"
                          role="menuitemradio"
                          aria-checked={data.accountId === null}
                          className={css.row}
                          disabled={locked}
                          onClick={() => void change({ accountId: null })}
                        >
                          <span>{t('composer.default')}</span>
                          {data.accountId === null && <Check size={14} />}
                        </button>
                      )}
                      {[...groups].map(([provider, items]) => (
                        <div role="group" aria-label={provider} key={provider}>
                          <div className={css.group}>{provider}</div>
                          {items.map((m) => (
                            <button
                              key={m.id}
                              type="button"
                              role="menuitemradio"
                              aria-checked={m.id === data.accountId}
                              disabled={locked || !m.active}
                              className={css.row}
                              title={m.model}
                              onClick={() => void change({ accountId: m.id })}
                            >
                              <span>{m.name}</span>
                              {m.id === data.accountId && <Check size={14} />}
                            </button>
                          ))}
                        </div>
                      ))}
                      {query && !groups.size && <p role="status">{copy('fetchNoMatches')}</p>}
                      <a
                        role="menuitem"
                        className={css.manage}
                        href="#settings?section=models"
                        onClick={close}
                      >
                        {t('firstWork.addModel')}
                      </a>
                    </>
                  ) : (
                    <>
                      {!choice?.defaultEffort && (
                        <button
                          role="menuitemradio"
                          type="button"
                          aria-checked={!data.reasoningEffort}
                          className={css.row}
                          disabled={locked}
                          onClick={() => void change({ reasoningEffort: null })}
                        >
                          <span>{t('composer.providerDefault')}</span>
                          {!data.reasoningEffort && <Check size={14} />}
                        </button>
                      )}
                      {choice?.efforts.map((level) => (
                        <button
                          type="button"
                          key={level}
                          role="menuitemradio"
                          aria-checked={level === effort}
                          disabled={locked}
                          className={css.row}
                          onClick={() =>
                            void change({
                              reasoningEffort: level === choice.defaultEffort ? null : level,
                            })
                          }
                        >
                          <span>{displayEffort(level)}</span>
                          {level === effort && <Check size={14} />}
                        </button>
                      ))}
                    </>
                  )}
                </>
              ))}
          </div>
        </ComposerPopover>
      )}
    </>
  )
}
