import type { DetachTeamSkillReceipt } from '@teloa/protocol'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { TeamRequestError, teamRequest } from '../teams-client.ts'
import { useWorkbenchWrite } from '../use-workbench-write.ts'
import css from '../projects/ProjectWorkspace.module.css'

export type SkillDetachment = {
  team: string
  teamName: string
  resource: string
  version: string
  title: string
}

export function SkillDetach({
  selected,
  session,
  close,
  done,
}: {
  selected: SkillDetachment
  session: string
  close: () => void
  done: () => void
}) {
  const { t } = useI18n()
  const write = useWorkbenchWrite(session, 'team-skill-detach')
  const path = '/api/teams/' + selected.team + '/skills/' + selected.resource + '/detach'
  async function confirm() {
    const versionId = selected.version
    const result = await write.withRequest(path, { versionId }, async (requestId, retrying) => {
      let receipt: DetachTeamSkillReceipt | undefined
      if (retrying) {
        try {
          receipt = await teamRequest<DetachTeamSkillReceipt>(path + '/requests/' + requestId)
        } catch (e) {
          if (
            !(e instanceof TeamRequestError) ||
            e.status !== 404 ||
            e.message !== 'skill_detach_receipt_not_found'
          )
            throw e
        }
      }
      receipt ??= await teamRequest<DetachTeamSkillReceipt>(path, 'POST', { requestId, versionId })
      if (
        receipt.requestId !== requestId ||
        receipt.teamId !== selected.team ||
        receipt.resourceId !== selected.resource ||
        receipt.versionId !== versionId ||
        !Number.isFinite(Date.parse(receipt.detachedAt))
      )
        throw Error(t('place.messageUnconfirmed'))
      return receipt
    })
    if (result) done()
  }
  return (
    <ContextDrawer
      title={t('market.skill.detach')}
      close={close}
      canClose={!write.busy}
      className={css.dialog!}
      padded
    >
      <p>
        {selected.teamName} · {selected.title}
      </p>
      <p>{t('market.skill.detachImpact')}</p>
      {write.error && <p role="alert">{write.error}</p>}
      <button type="button" onClick={close} disabled={write.busy}>
        {t('common.cancel')}
      </button>
      <button type="button" onClick={() => void confirm()} disabled={write.busy}>
        {t('market.skill.detach')}
      </button>
    </ContextDrawer>
  )
}
