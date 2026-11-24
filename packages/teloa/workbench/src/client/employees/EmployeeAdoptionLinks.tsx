import { versionKey, type ResourceRef, type TeamDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'

export function EmployeeAdoptionLinks({
  team,
  selected,
}: {
  team: TeamDetail
  selected: readonly ResourceRef[]
}) {
  const { t } = useI18n()
  const versions = new Set(
    selected.filter((ref) => ref.kind === 'employee-template').map(versionKey),
  )
  const adopted = new Set(
    team.resources.filter((row) => versions.has(versionKey(row.resource))).map((row) => row.id),
  )
  return (
    <>
      {team.employees
        .filter((person) => adopted.has(person.resourceId))
        .map((person) => (
          <p key={person.id}>
            <a
              href={
                '#employees?' +
                new URLSearchParams({ team: team.id, employee: person.id, profile: 'work' })
              }
            >
              {t('group.grant.openProfile')} · {person.name}
            </a>
          </p>
        ))}
    </>
  )
}
