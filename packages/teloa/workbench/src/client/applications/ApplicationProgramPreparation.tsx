import {
  applicationLockMaxBytes,
  type ApplicationLockReview,
  type ApplicationProgramPermissionDetail,
  type ManagedApplicationProgram,
} from '@teloa/protocol'
import { RequestStatus, useBusinessRead } from '../business/read.tsx'
import { ResourceFileUpload } from '../files/ResourceFileUpload.tsx'
import { useI18n } from '../i18n/provider.tsx'
import { ProgramPermissionPanel } from '../programs/ProgramPermissionPanel.tsx'
import { ProgramHostStatus } from '../programs/ProgramHostStatus.tsx'
import css from './ApplicationProgramNotice.module.css'

export function ApplicationProgramPreparation({
  team,
  teamName,
  session,
  resource,
  version,
  definitionDigest,
  program,
  revision,
  refresh,
}: {
  team: string
  teamName: string
  session: string
  resource: string
  version: string
  definitionDigest: string
  program: ManagedApplicationProgram
  revision: number
  refresh: () => void
}) {
  const { t, number } = useI18n()
  const path =
    '/api/teams/' +
    team +
    '/applications/' +
    resource +
    '/versions/' +
    version +
    '/locks/' +
    program.dependencyLock.sha256
  const { data, error } = useBusinessRead<ApplicationLockReview>(path, revision, true)
  const permission = useBusinessRead<ApplicationProgramPermissionDetail>(
    '/api/teams/' + team + '/applications/' + resource + '/permissions',
    revision,
    true,
  )
  const target = permission.data
  const title = t('market.catalog.connector.lockFile')
  return (
    <>
      <section className={css.notice} aria-label={title}>
        <h3>{title}</h3>
        <p>{program.dependencyLock.path}</p>
        {!data && <RequestStatus error={error} />}
        {data?.state === 'damaged' && <p role="status">{t('program.damaged')}</p>}
        {data?.state === 'verified' && (
          <>
            <p role="status">
              {t('market.catalog.connector.lockVerified', { count: number(data.packages) })}
            </p>
            <a href={path + '/file'} download>
              {t('program.download')}
            </a>
          </>
        )}
        {data && (
          <ResourceFileUpload
            key={path}
            path={path}
            accept=".json,application/json"
            label={title}
            limit={applicationLockMaxBytes}
            sizeMessage={t('market.catalog.connector.lockSize')}
            explain={(code) => {
              if (code === 'application_lock_digest_mismatch') return t('program.wrongFile')
              if (
                [
                  'invalid_application_lock',
                  'application_lock_program_mismatch',
                  'incomplete_application_lock',
                ].includes(code)
              )
                return t('market.catalog.connector.lockInvalid')
              return code
            }}
            reload={refresh}
          />
        )}
        {error && (
          <button type="button" onClick={refresh}>
            {t('market.skill.list.refresh')}
          </button>
        )}
      </section>
      {target && target.versionId === version && target.digest === definitionDigest ? (
        <>
          <ProgramPermissionPanel
            kind="application"
            session={session}
            edit
            reload={refresh}
            item={{
              id: resource,
              team: { id: team, name: teamName },
              versionId: version,
              artifact: {
                name: program.package,
                version: program.version,
                digest: definitionDigest,
              },
              environment: { id: target.environmentId, nodeId: target.nodeId },
              permission: target.current,
              file: { state: data?.state ?? 'required' },
            }}
          />
          <section className={css.notice} aria-label={t('program.host.check')}>
            <ProgramHostStatus team={team} host={target.executionHost} kind="application" />
          </section>
        </>
      ) : (
        <RequestStatus error={permission.error ?? (target ? t('error.conflict') : undefined)} />
      )}
    </>
  )
}
