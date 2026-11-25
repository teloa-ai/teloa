import { ArrowLeft } from 'lucide-react'
import { useState } from 'react'
import type { TeamDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { useRouteQuery } from '../route-query.ts'
import { ToolbarIconButton } from '../skills/ToolbarIconButton.tsx'
import { LocalSkillDetails } from '../skills/LocalSkillDetails.tsx'
import type { DirectoryOwner } from '../work/directory-data.ts'
import { MarketPluginInstallations } from './MarketPluginInstallations.tsx'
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
    skills = route.get('extensionDirectory') === 'skills',
    edition = route.get('skillEdition'),
    program = route.get('skillProgram'),
    programTeam = route.get('skillTeam')
  const [revision, refresh] = useState(0)
  function link(kind: 'skills' | '1', id?: string) {
    const next = new URLSearchParams(route)
    next.set('extensionDirectory', kind)
    next.delete('skillProgram')
    next.delete('skillTeam')
    if (id) next.set('skillEdition', id)
    else next.delete('skillEdition')
    if (kind === 'skills') {
      next.delete('extension')
      next.delete('extensionOwner')
    }
    return '#market?' + next
  }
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
            aria-current={skills ? 'page' : undefined}
            onClick={() => {
              location.hash = link('skills')
            }}
          >
            {t('composition.row.skill')}
          </button>
          <button
            type="button"
            aria-current={!skills ? 'page' : undefined}
            onClick={() => {
              location.hash = link('1')
            }}
          >
            {t('market.apps.title')}
          </button>
        </nav>
        <div className={css.maintenanceBody}>
          {skills ? (
            <RealSkillInstallations
              revision={revision}
              browse={back}
              open={(row) => {
                if (row.editionId) location.hash = link('skills', row.editionId)
                else if (row.state === 'program-required' || row.state === 'program-staged') {
                  location.hash =
                    link('skills') +
                    '&' +
                    new URLSearchParams({ skillProgram: row.id, skillTeam: row.teamId })
                } else
                  location.hash =
                    '#employees?' + new URLSearchParams({ team: row.teamId, resource: row.id })
              }}
            />
          ) : (
            <MarketPluginInstallations page="market" owner={owner} browse={back} />
          )}
        </div>
        {skills && edition && (
          <LocalSkillDetails
            key={edition}
            id={edition}
            back={link('skills')}
            teams={teams.filter((team) => !team.isExample)}
            scope={owner.sessionId + ':' + owner.workspace.id}
          />
        )}
        {skills && !edition && program && programTeam && (
          <SkillProgramPermissionPanel
            key={[owner.sessionId, owner.workspace.id, programTeam, program].join(':')}
            session={owner.sessionId}
            team={programTeam}
            resource={program}
            back={link('skills')}
            changed={() => refresh((r) => r + 1)}
          />
        )}
      </div>
    </section>
  )
}
