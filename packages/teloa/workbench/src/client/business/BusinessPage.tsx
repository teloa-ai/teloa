import { useState } from 'react'
import type { TeamDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { BusinessDashboard } from './BusinessDashboard.tsx'
import { BusinessLedger, RecordDetail } from './BusinessLedger.tsx'
import { BusinessSources } from './BusinessSources.tsx'
import { useBusinessLocation, navigate } from './route.ts'
import { useBusinessRead, RequestStatus } from './read.tsx'
import css from './BusinessWorkspace.module.css'
import { ExampleTeamActions } from '../TeamExample.tsx'

export default function BusinessPage() {
  const { locale, t } = useI18n(),
    zh = locale.startsWith('zh')
  const route = useBusinessLocation()
  const [listRevision, setListRevision] = useState(0)
  const list = useBusinessRead<{ teams: Pick<TeamDetail, 'id' | 'name' | 'isGeneral'>[] }>(
    '/api/teams',
    listRevision,
  )
  const id =
    route.get('team') ?? list.data?.teams.find((v) => !v.isGeneral)?.id ?? list.data?.teams[0]?.id
  const [revision, setRevision] = useState(0)
  const team = useBusinessRead<TeamDetail>(id ? '/api/teams/' + encodeURIComponent(id) : null)
  const section = route.get('section') ?? 'dashboards',
    employee = route.get('employee')
  const refresh = () => setRevision((v) => v + 1)
  return (
    <section className={css.workspace} data-business-workspace>
      <div className={css.scroll}>
        <div className={css.container}>
          <header className={css.header}>
            <div>
              <h1>{team.data?.name ?? t('navigation.v2.business')}</h1>
            </div>
            <div className={css.actions}>
              <label>
                {zh ? '业务团队' : 'Business team'}{' '}
                <select
                  aria-label={zh ? '业务团队' : 'Business team'}
                  value={id ?? ''}
                  onChange={(e) =>
                    navigate(new URLSearchParams(), { team: e.target.value, section: 'dashboards' })
                  }
                >
                  {list.data?.teams.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.name}
                    </option>
                  ))}
                </select>
              </label>
              {team.data && (
                <label>
                  {zh ? '查看范围' : 'Viewing scope'}{' '}
                  <select
                    aria-label={zh ? '查看范围' : 'Viewing scope'}
                    value={employee ?? ''}
                    onChange={(e) =>
                      navigate(route, {
                        team: team.data!.id,
                        employee: e.target.value || null,
                        before: null,
                        historyBefore: null,
                      })
                    }
                  >
                    <option value="">{zh ? '本人' : 'Owner'}</option>
                    {team.data.employees.map((e) => (
                      <option value={e.id} key={e.id}>
                        {e.name}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </div>
          </header>
          {!team.data ? (
            <RequestStatus error={team.error ?? list.error} />
          ) : (
            <>
              {team.data.isExample && !employee && (
                <ExampleTeamActions
                  team={team.data.id}
                  onRemoved={() => {
                    setListRevision((v) => v + 1)
                    navigate(new URLSearchParams(), {
                      team: list.data?.teams.find((v) => v.isGeneral)?.id ?? null,
                      section: 'dashboards',
                    })
                  }}
                />
              )}
              <nav className={css.tabs} aria-label={t('navigation.v2.business')}>
                {(
                  [
                    ['data', t('business.section.data')],
                    ['dashboards', t('business.section.dashboards')],
                    ...(!employee ? [['sources', t('business.source.title')]] : []),
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    aria-current={key === section ? 'page' : undefined}
                    onClick={() =>
                      navigate(new URLSearchParams(), {
                        team: team.data!.id,
                        section: key ?? null,
                        employee,
                      })
                    }
                  >
                    {label}
                  </button>
                ))}
              </nav>
              {route.has('record') ? (
                <RecordDetail
                  key={[id, employee, route.get('record')].join('/')}
                  team={team.data}
                  route={route}
                  revision={revision}
                />
              ) : route.has('view') || section === 'data' ? (
                <BusinessLedger team={team.data} route={route} revision={revision} />
              ) : section === 'sources' && !employee ? (
                <BusinessSources key={id} team={team.data} revision={revision} refresh={refresh} />
              ) : (
                <BusinessDashboard
                  team={team.data}
                  route={route}
                  revision={revision}
                  refresh={refresh}
                />
              )}
            </>
          )}
        </div>
      </div>
    </section>
  )
}
