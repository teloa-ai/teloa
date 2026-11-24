import { useEffect, useRef, useState } from 'react'
import type {
  LocalSkillDetail,
  TeamDetail,
  TeamPreparationReceipt,
  TeamPreview,
  PreparationInput,
} from '@teloa/protocol'
import { teamApi } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import { useI18n } from '../i18n/provider.tsx'
import css from './SkillAdoptionPanel.module.css'

export type SkillAdoptionTarget = Pick<TeamDetail, 'id' | 'name'>
export function LocalSkillAdoption({
  skill,
  teams,
  scope,
}: {
  skill: LocalSkillDetail
  teams: SkillAdoptionTarget[]
  scope: string
}) {
  const { t } = useI18n()
  const [team, setTeam] = useState(''),
    [review, setReview] = useState<TeamPreview>(),
    [reviewing, setReviewing] = useState(false)
  const [error, setError] = useState(''),
    [saved, setSaved] = useState<TeamPreparationReceipt>()
  const active = useRef<AbortController>()
  const write = useWorkbenchWrite(scope + ':' + skill.id + ':' + team, 'skill-adoption')
  useEffect(() => () => active.current?.abort(), [])
  function changeTeam(id: string) {
    active.current?.abort()
    setReviewing(false)
    setTeam(id)
    setReview(undefined)
    setSaved(undefined)
    setError('')
    write.clearError()
  }
  const input: PreparationInput = {
    source: { kind: 'local-skill', id: skill.id, digest: skill.digest },
    target: { mode: 'add-resources', teamId: team, selected: [skill.resource] },
  }
  async function preview() {
    active.current?.abort()
    const controller = new AbortController()
    active.current = controller
    setReviewing(true)
    setError('')
    try {
      const result = await teamApi.preview(input, controller.signal)
      if (!controller.signal.aborted) setReview(result)
    } catch (e) {
      if (!controller.signal.aborted) setError((e as Error).message)
    } finally {
      if (!controller.signal.aborted) setReviewing(false)
    }
  }
  async function adopt() {
    if (!review || review.conflicts.length || review.missing.some((m) => m.required)) return
    const receipt = await write.send<TeamPreparationReceipt>('/api/team-preparations', {
      ...input,
      digest: review.digest,
    })
    if (receipt) {
      setSaved(receipt)
      setReview(undefined)
    }
  }
  const resource = saved?.team.resources.find(
    (r) =>
      r.resource.kind === 'skill' &&
      r.resource.key === skill.resource.key &&
      r.resource.source === skill.resource.source &&
      r.resource.version === skill.resource.version,
  )
  return (
    <section className={css.panel} aria-label={t('market.skill.adoption.title')}>
      <div className={css.heading}>
        <h3>{t('market.skill.adoption.title')}</h3>
      </div>
      <label>
        {t('material.chooseTeam')}{' '}
        <select value={team} disabled={write.busy} onChange={(e) => changeTeam(e.target.value)}>
          <option value="">—</option>
          {teams.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      {saved && resource ? (
        <p role="status">
          <a
            href={
              '#employees?' + new URLSearchParams({ team: saved.teamId, resource: resource.id })
            }
          >
            {saved.team.name} · {skill.metadata.title} · {skill.metadata.version}
          </a>
        </p>
      ) : review ? (
        <div className={css.preview}>
          <h4>{t('market.skill.adoption.previewTitle')}</h4>
          <ul>
            <li>
              <strong>
                {teams.find((x) => x.id === team)?.name} · {skill.metadata.title}
              </strong>
              <span>{t('market.skill.adoption.version', { version: skill.metadata.version })}</span>
              <small>SHA-256 {skill.digest}</small>
              {review.reused.length > 0 && <span>{t('market.skill.existingDefinition')}</span>}
              {review.conflicts.length > 0 && (
                <span role="alert">{t('market.skill.editionConflict')}</span>
              )}
            </li>
          </ul>
          <div className={css.buttons}>
            <button
              type="button"
              disabled={
                write.busy || !!review.conflicts.length || review.missing.some((m) => m.required)
              }
              onClick={() => void adopt()}
            >
              {t('market.skill.adoption.apply')}
            </button>
            <button type="button" disabled={write.busy} onClick={() => changeTeam(team)}>
              {t('market.skill.adoption.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <div className={css.buttons}>
          <button type="button" disabled={!team || reviewing} onClick={() => void preview()}>
            {t('market.skill.adoption.preview')}
          </button>
        </div>
      )}
      {(write.error || error) && <p role="alert">{write.error || error}</p>}
    </section>
  )
}
