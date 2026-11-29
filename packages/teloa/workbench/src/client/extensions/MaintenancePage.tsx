import { ArrowLeft } from 'lucide-react'
import { useInstallationChanges } from './use-installation-changes.ts'
import type { TeamDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useRouteQuery } from '../route-query.ts'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { useMarketNavigation } from '../market-categories/directory-navigation.ts'
import { LocalSkillDetails } from '../skills/LocalSkillDetails.tsx'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { RealSkillInstallations } from './RealSkillInstallations.tsx'
import { SkillProgramPermissionPanel } from './SkillProgramPermissionPanel.tsx'
import css from '../MarketPage.module.css'

export function MaintenancePage({
  owner,
  teams,
  back,
}: {
  owner: DirectoryOwner
  teams: Pick<TeamDetail, 'id' | 'name' | 'isExample'>[]
  back: string
}) {
  const { t } = useI18n(),
    route = useRouteQuery('market'),
    edition = route.get('skillEdition'),
    program = route.get('skillProgram'),
    programTeam = route.get('skillTeam')
  const { revision, refresh } = useInstallationChanges(owner)
  function link(id?: string) {
    const next = new URLSearchParams(route)
    next.set('extensionDirectory', 'skills')
    next.delete('skillProgram')
    next.delete('skillTeam')
    if (id) next.set('skillEdition', id)
    else next.delete('skillEdition')
    return '#market?' + next
  }
  const scope = owner.sessionId + ':' + owner.workspace.id
  const navigation = useMarketNavigation(scope, link(), !edition && !program, 'extensionReturn')
  return (
    <section
      className={css.page + ' ' + css.maintenance}
      aria-label={t('market.installation.title')}
    >
      <div className={css.maintenanceShell}>
        <header className={css.maintenanceHeader}>
          <ToolbarIconButton
            label={t('market.back')}
            icon={ArrowLeft}
            onClick={() => {
              location.hash = back
            }}
          />
          <h1>{t('market.installation.title')}</h1>
        </header>
        <nav
          className={css.categories + ' ' + css.maintenanceTabs}
          aria-label={t('market.installation.categoryAria')}
        >
          <button
            type="button"
            aria-current="page"
            onClick={() => {
              location.hash = link()
            }}
          >
            {t('composition.row.skill')}
          </button>
          <button
            type="button"
            onClick={() => {
              location.hash = '#market?type=apps&applicationView=installed'
            }}
          >
            {t('market.apps.title')}
          </button>
        </nav>
        <div className={css.maintenanceBody} ref={navigation.page}>
          <RealSkillInstallations
            revision={revision}
            refresh={refresh}
            browse={back}
            restoreListFocus={navigation.restoreListFocus}
            open={(row) => {
              if (row.editionId) navigation.open(link(row.editionId), row.id)
              else if (row.state === 'program-required' || row.state === 'program-staged') {
                navigation.open(
                  link() +
                    '&' +
                    new URLSearchParams({ skillProgram: row.id, skillTeam: row.teamId }),
                  row.id,
                )
              } else
                navigation.open(
                  '#employees?' + new URLSearchParams({ team: row.teamId, resource: row.id }),
                  row.id,
                )
            }}
          />
        </div>
        {edition && (
          <LocalSkillDetails
            key={edition}
            id={edition}
            back={link()}
            goBack={navigation.back}
            teams={teams.filter((team) => !team.isExample)}
            owner={owner}
          />
        )}
        {!edition && program && programTeam && (
          <SkillProgramPermissionPanel
            key={[owner.sessionId, owner.workspace.id, programTeam, program].join(':')}
            session={owner.sessionId}
            team={programTeam}
            resource={program}
            goBack={navigation.back}
            changed={refresh}
          />
        )}
      </div>
    </section>
  )
}
