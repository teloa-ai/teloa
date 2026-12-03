import { useId, useState } from 'react'
import type { OwnerBasics, OwnerProfile } from '@teloa/protocol'
import { ownerBasics } from '@teloa/protocol'
import { RequestStatus } from '../business/read.tsx'
import { MAIN_LOCALES } from '../i18n/locale.ts'
import { useI18n } from '../i18n/provider.tsx'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { teamRequest } from '../teams-client.ts'
import { personalAvatarInitials } from '../personal-identity.ts'
import type { useOwnerProfile } from './use-owner-profile.ts'
import css from './PersonalProfileSettings.module.css'

function same(a: OwnerBasics, b: OwnerBasics) {
  return (
    a.displayName === b.displayName &&
    a.language === b.language &&
    a.timeZone === b.timeZone &&
    a.workingHours.length === b.workingHours.length &&
    a.workingHours.every((v, i) => {
      const w = b.workingHours[i]!
      return v.start === w.start && v.end === w.end && v.days.join(',') === w.days.join(',')
    })
  )
}
export function PersonalProfileSettings({
  profile,
  scope,
  openMemory,
  nameOnly = false,
}: {
  profile: ReturnType<typeof useOwnerProfile>
  scope: string
  openMemory: () => void
  nameOnly?: boolean
}) {
  const { t, locale } = useI18n(),
    nameField = useId(),
    langList = useId(),
    zoneList = useId()
  const [edit, change] = useState<OwnerProfile & { base: OwnerBasics }>(),
    [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'failed'>('idle')
  const write = useWorkbenchWrite(scope, 'profile')
  const current = profile.data
  if (!current)
    return (
      <>
        <RequestStatus error={profile.error} />
        {profile.error && (
          <button type="button" onClick={profile.refresh}>
            {t('common.retry')}
          </button>
        )}
      </>
    )
  const draft = edit ?? current,
    basics = draft.basics,
    value = ownerBasics.safeParse(basics)
  const dirty = !!edit && (!value.success || !same(value.data, current.basics)),
    conflict = dirty && edit.revision !== current.revision
  function update(patch: Partial<OwnerBasics>) {
    setSaveState('idle')
    const base = edit?.base ?? current!.basics,
      next = { ...basics, ...patch }
    change(
      same(next, base)
        ? undefined
        : { revision: edit?.revision ?? current!.revision, basics: next, base },
    )
  }
  function rebase() {
    if (!edit || !current) return
    setSaveState('idle')
    const base = edit.base,
      local = edit.basics,
      remote = current.basics
    const next = {
      displayName: local.displayName === base.displayName ? remote.displayName : local.displayName,
      timeZone: local.timeZone === base.timeZone ? remote.timeZone : local.timeZone,
      language: local.language === base.language ? remote.language : local.language,
      workingHours: same({ ...base, workingHours: local.workingHours }, base)
        ? remote.workingHours
        : local.workingHours,
    }
    change(
      same(next, remote) ? undefined : { revision: current.revision, basics: next, base: remote },
    )
  }
  async function save() {
    if (!value.success || !dirty || conflict || saveState === 'saving') return
    setSaveState('saving')
    const path = '/api/settings/profile'
    const result = await write.send<{ revision: number }>(
      path,
      { expectedRevision: draft.revision, basics: value.data },
      'PUT',
    )
    // A lost HTTP reply can follow a committed write. Read back its contents before offering a retry.
    const observed = result
      ? undefined
      : await teamRequest<OwnerProfile>(path).catch(() => undefined)
    if (
      result ||
      (observed && observed.revision > draft.revision && same(observed.basics, value.data))
    ) {
      change(undefined)
      setSaveState('saved')
    } else setSaveState('failed')
    profile.refresh()
  }
  const dayNames = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(
      new Date(Date.UTC(2024, 0, i + 1)),
    ),
  )
  const languageNames = new Intl.DisplayNames([locale], { type: 'language' })
  const submit = (
    <button
      type="submit"
      data-teloa-action="primary"
      disabled={
        !value.success || !dirty || conflict || (!!edit && edit.revision > current.revision)
      }
    >
      {t('profile.save')}
    </button>
  )
  return (
    <section
      className={nameOnly ? css.inlineSettings : css.settings}
      aria-label={t('profile.title')}
    >
      {!nameOnly && (
        <header className={css.heading}>
          <h2>{t('profile.title')}</h2>
          <p>{t('ownerProfile.shared')}</p>
        </header>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <fieldset disabled={saveState === 'saving'}>
          <section className={`${css.profile} ${css.profileField}`}>
            <div>
              <label className={css.fieldName} htmlFor={nameField}>
                {t('profile.displayName')}
              </label>
              {nameOnly && <p>{t('ownerProfile.shared')}</p>}
            </div>
            <input
              id={nameField}
              className={css.fieldInput}
              maxLength={80}
              value={basics.displayName ?? ''}
              onChange={(e) => update({ displayName: e.target.value || null })}
            />
            {nameOnly
              ? submit
              : basics.displayName && (
                  <span className={css.avatar} aria-hidden="true">
                    {personalAvatarInitials(basics.displayName)}
                  </span>
                )}
          </section>
          {!nameOnly && (
            <>
              <div className={`${css.profile} ${css.profileField}`}>
                <div>
                  <label className={css.fieldName} htmlFor={zoneList + '-field'}>
                    {t('ownerProfile.timeZone')}
                  </label>
                </div>
                <input
                  id={zoneList + '-field'}
                  className={css.fieldInput}
                  list={zoneList}
                  value={basics.timeZone ?? ''}
                  onChange={(e) => update({ timeZone: e.target.value || null })}
                />
                <datalist id={zoneList}>
                  {['UTC', ...Intl.supportedValuesOf('timeZone')].map((z) => (
                    <option key={z} value={z} />
                  ))}
                </datalist>
              </div>
              <div className={`${css.profile} ${css.profileField}`}>
                <div>
                  <label className={css.fieldName} htmlFor={langList + '-field'}>
                    {t('ownerProfile.language')}
                  </label>
                </div>
                <input
                  id={langList + '-field'}
                  className={css.fieldInput}
                  list={langList}
                  value={basics.language ?? ''}
                  onChange={(e) => update({ language: e.target.value || null })}
                />
                <datalist id={langList}>
                  {MAIN_LOCALES.map((l) => (
                    <option key={l} value={l}>
                      {languageNames.of(l)}
                    </option>
                  ))}
                </datalist>
              </div>
              <section className={css.profile}>
                <div>
                  <strong>{t('ownerProfile.hours')}</strong>
                  <p>{t('ownerProfile.hoursHint')}</p>
                </div>
                <button
                  type="button"
                  disabled={basics.workingHours.length >= 32}
                  onClick={() =>
                    update({
                      timeZone:
                        basics.timeZone ||
                        Intl.DateTimeFormat().resolvedOptions().timeZone ||
                        'UTC',
                      workingHours: [
                        ...basics.workingHours,
                        { days: [1, 2, 3, 4, 5], start: '09:00', end: '18:00' },
                      ],
                    })
                  }
                >
                  {t('ownerProfile.addHours')}
                </button>
                {basics.workingHours.map((w, index) => {
                  const replace = (patch: Partial<typeof w>) =>
                    update({
                      workingHours: basics.workingHours.map((v, i) =>
                        i === index ? { ...w, ...patch } : v,
                      ),
                    })
                  return (
                    <fieldset className={css.hours} key={index}>
                      <legend>
                        {t('ownerProfile.hours')} · {index + 1}
                      </legend>
                      <div className={css.days}>
                        {dayNames.map((label, i) => (
                          <label key={i}>
                            <input
                              type="checkbox"
                              checked={w.days.includes(i + 1)}
                              onChange={(e) =>
                                replace({
                                  days: e.target.checked
                                    ? [...w.days, i + 1].sort((a, b) => a - b)
                                    : w.days.filter((d) => d !== i + 1),
                                })
                              }
                            />
                            {label}
                          </label>
                        ))}
                      </div>
                      <label>
                        {t('ownerProfile.from')}
                        <input
                          type="time"
                          value={w.start}
                          onChange={(e) => replace({ start: e.target.value })}
                        />
                      </label>
                      <label>
                        {t('ownerProfile.until')}
                        <input
                          type="text"
                          inputMode="text"
                          placeholder="18:00"
                          maxLength={5}
                          value={w.end}
                          onChange={(e) => replace({ end: e.target.value })}
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          update({
                            workingHours: basics.workingHours.filter((_, i) => i !== index),
                          })
                        }
                      >
                        {t('ownerProfile.removeHours')}
                      </button>
                    </fieldset>
                  )
                })}
              </section>
            </>
          )}
          {!value.success && <p role="alert">{t('ownerProfile.invalid')}</p>}
          {conflict && (
            <div role="alert">
              <p>{t('error.conflict')}</p>
              <details>
                <summary>{t('ownerProfile.savedValues')}</summary>
                <dl>
                  <dt>{t('profile.displayName')}</dt>
                  <dd>{current.basics.displayName ?? '—'}</dd>
                  <dt>{t('ownerProfile.timeZone')}</dt>
                  <dd>{current.basics.timeZone ?? '—'}</dd>
                  <dt>{t('ownerProfile.language')}</dt>
                  <dd>{current.basics.language ?? '—'}</dd>
                  <dt>{t('ownerProfile.hours')}</dt>
                  <dd>
                    {current.basics.workingHours
                      .map(
                        (w) =>
                          w.days.map((d) => dayNames[d - 1]).join('、') +
                          ' ' +
                          w.start +
                          '–' +
                          w.end,
                      )
                      .join(' / ') || '—'}
                  </dd>
                </dl>
              </details>
              <button type="button" onClick={rebase}>
                {t('resourceDraft.rebase')}
              </button>
              <button
                type="button"
                onClick={() => {
                  change(undefined)
                  setSaveState('idle')
                }}
              >
                {t('business.manual.reload')}
              </button>
            </div>
          )}
          {!nameOnly && (
            <div className={css.actions}>
              {submit}
              <button
                type="button"
                disabled={!dirty}
                onClick={() => {
                  change(undefined)
                  setSaveState('idle')
                }}
              >
                {t('market.common.cancel')}
              </button>
            </div>
          )}
        </fieldset>
      </form>
      {saveState === 'saved' && <p role="status">{t('profile.saved')}</p>}
      {saveState === 'failed' && write.error && <p role="alert">{write.error}</p>}
      {!nameOnly && (
        <section className={css.profile}>
          <div>
            <strong>{t('memory.private')}</strong>
            <p>{t('ownerProfile.private')}</p>
          </div>
          <button type="button" onClick={openMemory}>
            {t('memory.private')}
          </button>
        </section>
      )}
    </section>
  )
}
