import { ArrowLeft, ArrowUpRight, Copy } from 'lucide-react'
import { useState } from 'react'
import { presentedResource } from '@teloa/protocol'
import type {
  BusinessEvidence,
  BusinessFact,
  BusinessVersionRead,
  BusinessViewPage,
  TeamDetail,
  WorkFollowUp,
} from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { Coverage } from './BusinessDashboard.tsx'
import { RecordEvidenceForm } from './RecordEvidenceForm.tsx'
import { LocalRecordEditor } from './LocalRecordEditor.tsx'
import {
  LedgerReferenceCell,
  RecordReferenceLinks,
  targetRecordType,
} from './RecordReferenceField.tsx'
import { EvidencePreviewButton } from '../artifacts/ArtifactPanel.tsx'
import { EvidenceList } from '../artifacts/EvidenceList.tsx'
import { ReportPreviewButton } from '../artifacts/ArtifactReader.tsx'
import { ArtifactPublicationPanel } from '../artifacts/ArtifactPublicationPanel.tsx'
import { ContextDrawer } from '../ContextDrawer.tsx'
import { useWorkChanges, type DirectoryOwner } from '../work/directory-data.ts'
import { ReturnedReports } from '../work/handoffs/ReturnedReports.tsx'
import { RecordChangeList } from './BusinessChangeSetPreview.tsx'
import { BusinessRecordActions } from './BusinessRecordActions.tsx'
import { RecordConversationButton } from '../conversation/references/RecordPreparation.tsx'
import ledgerCss from './BusinessLedger.module.css'
import { businessLink, useBusinessNavigate } from './route.ts'
import { valueText } from './record-value.ts'
import { groupLabel } from './dashboard-format.ts'
import { BusinessMeasure } from './BusinessMeasure.tsx'
import { directoryLink } from '../work/directory-route.ts'
import { RequestStatus, scopePath, useBusinessRead } from './read.tsx'
import board from './BusinessDashboardPage.module.css'
import css from './BusinessRecordPage.module.css'
import base from './BusinessWorkspace.module.css'

function EmployeeRound({
  team,
  employee,
  through,
  work,
}: {
  team: string
  employee: string
  through: string
  work: NonNullable<BusinessViewPage['rows'][number]['work']>[number]
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const follow = useBusinessRead<WorkFollowUp>(
    open && work.followUpId
      ? scopePath(
          '/api/teams/' + team + '/assignments/' + work.followUpId + '/delivery/follow-up',
          employee,
          { through },
        )
      : null,
  )
  return (
    <div data-employee-round={work.taskId}>
      {t('delivery.round', { round: work.round })}
      {work.reportVersion && (
        <ReportPreviewButton
          team={team}
          task={work.taskId}
          version={work.reportVersion}
          employee={employee}
          fixed
        />
      )}
      {work.followUpId && (
        <button type="button" data-view-follow-up onClick={() => setOpen(true)}>
          {t('delivery.followUp')}
        </button>
      )}
      {open && (
        <ContextDrawer title={t('delivery.followUp')} close={() => setOpen(false)}>
          {follow.data ? (
            <ul>
              {follow.data.gaps.map((g) => (
                <li key={g.id}>
                  {g.title} · {t('delivery.gap.' + g.status)}
                  {g.reason && <p>{g.reason}</p>}
                  {g.acceptedVersion && work.followUpId && (
                    <ReportPreviewButton
                      team={team}
                      task={work.followUpId}
                      version={g.acceptedVersion}
                      employee={employee}
                      fixed
                    />
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <RequestStatus error={follow.error} />
          )}
        </ContextDrawer>
      )}
    </div>
  )
}
export function BusinessLedger({
  session,
  team,
  route,
  revision,
}: {
  session: string
  team: TeamDetail
  route: URLSearchParams
  revision: number
}) {
  const navigate = useBusinessNavigate()
  const format = useI18n(),
    { t, locale, number } = format
  const zh = locale.startsWith('zh'),
    types = team.resources.filter((r) => r.resource.kind === 'record-type')
  const view = route.get('view'),
    type = route.get('type'),
    employee = route.get('employee')
  const prefix = '/api/teams/' + team.id
  const id = view ?? type
  const directType = !view && types.find((item) => item.id === type)
  const directDefinition = directType && presentedResource(directType.resource, directType.settings)
  const query = useBusinessRead<BusinessViewPage>(
    id
      ? scopePath(prefix + (view ? '/views/' : '/record-types/') + id, employee, {
          through: route.get('through'),
          viewRevision: route.get('viewRevision'),
          typeRevision: route.get('typeRevision'),
          range: route.get('range'),
          rangeAt: route.get('rangeAt'),
          group: route.get('group'),
          before: route.get('before'),
        })
      : null,
    revision,
    !employee,
  )
  if (!id)
    return (
      <section className={board.surface}>
        <header className={board.header}>
          <h2>{t('business.section.data')}</h2>
        </header>
        {types.length ? (
          <div className={board.cards}>
            {types.map((r) => (
              <button
                key={r.id}
                data-record-type={r.id}
                className={board.card}
                type="button"
                onClick={() => navigate(route, { team: team.id, type: r.id })}
              >
                <strong>{r.resource.title}</strong>
                <small>{r.resource.description}</small>
              </button>
            ))}
          </div>
        ) : (
          <p>{t('business.ledger.empty.types')}</p>
        )}
      </section>
    )
  if (!query.data) return <RequestStatus error={query.error} />
  const page = query.data
  const pin = {
    through: page.through,
    viewRevision: String(page.viewRevision),
    typeRevision: String(page.typeRevision),
  }
  const workColumn = page.rows.some((r) => r.work !== undefined)
  return (
    <section className={css.page} aria-label={page.title} data-business-ledger={id}>
      <header className={css.header}>
        <h2>{page.title}</h2>
        <button
          type="button"
          onClick={() =>
            navigate(route, {
              view: null,
              type: null,
              group: null,
              through: route.has('board') ? route.get('through') : null,
              range: route.has('board') ? route.get('range') : null,
              rangeAt: route.has('board') ? route.get('rangeAt') : null,
              before: null,
              viewRevision: null,
              typeRevision: null,
            })
          }
        >
          <ArrowLeft size={14} />
          {route.has('board')
            ? t('business.dashboards.backBoard')
            : view
              ? t('business.dashboards.back')
              : t('business.ledger.backDirectory')}
        </button>
      </header>
      {!employee && directType && directDefinition && directDefinition.kind === 'record-type' && (
        <LocalRecordEditor
          key={session + '/' + team.id + '/' + directType.id}
          session={session}
          team={team}
          typeId={directType.id}
          definition={directDefinition}
          definitionVersionId={directType.versionId}
          canStart={!team.isExample && !team.archivedAt}
          saved={(receipt) =>
            navigate(route, {
              record: receipt.recordId,
              version: receipt.recordVersionId,
              fact: receipt.factId,
              through: null,
              before: null,
              historyBefore: null,
            })
          }
        />
      )}
      <p className={ledgerCss.note}>
        {page.selectedGroup && (
          <span data-selected-group>
            {page.selectedGroup.value === null
              ? t('business.dashboards.groups.missing', {
                  field: page.columnTitles[page.selectedGroup.field] ?? page.selectedGroup.field,
                })
              : (page.columnTitles[page.selectedGroup.field] ?? page.selectedGroup.field) +
                ' · ' +
                groupLabel(page.selectedGroup.value, page.selectedGroup.bucket, format)}
            {' · '}
          </span>
        )}
        {zh ? '可见记录' : 'Visible records'} ·{' '}
        <strong data-view-count>{page.count === null ? '—' : number(page.count)}</strong>
      </p>
      <Coverage view={page} />
      {page.measures?.map((m) => (
        <BusinessMeasure key={m.id} measure={m} />
      ))}
      {route.has('range') && route.get('range') !== 'all' && !page.timeWindow && (
        <p className={ledgerCss.note}>{t('business.dashboards.range.unbound')}</p>
      )}
      <div className={base.tableWrap}>
        <table className={base.table}>
          <thead>
            <tr>
              <th scope="col">{zh ? '来源编号' : 'Source identifier'}</th>
              {page.columns.map((k) => (
                <th scope="col" key={k}>
                  {page.columnTitles[k] ?? k}
                </th>
              ))}
              {workColumn && <th scope="col">{t('delivery.relatedWork')}</th>}
            </tr>
          </thead>
          <tbody>
            {page.rows.map((r) => (
              <tr key={r.factId} data-record={r.recordId}>
                <td>
                  <button
                    type="button"
                    onClick={() =>
                      navigate(route, {
                        team: team.id,
                        ...pin,
                        record: r.recordId,
                        version: r.recordVersionId,
                        fact: r.factId,
                      })
                    }
                  >
                    {r.externalId ?? r.recordId}
                    <ArrowUpRight size={13} />
                  </button>
                </td>
                {page.columns.map((k) => (
                  <td key={k}>
                    {page.referenceColumns && Object.hasOwn(page.referenceColumns, k) ? (
                      <LedgerReferenceCell
                        team={team.id}
                        type={page.referenceColumns[k] ?? undefined}
                        value={r.fields[k]}
                        employee={employee}
                        revision={revision}
                      />
                    ) : (
                      valueText(r.fields[k])
                    )}
                  </td>
                ))}
                {workColumn && (
                  <td>
                    {r.work?.map((w) =>
                      employee ? (
                        <EmployeeRound
                          key={w.taskId}
                          team={team.id}
                          employee={employee}
                          through={page.through}
                          work={w}
                        />
                      ) : (
                        <div key={w.taskId}>
                          <a
                            href={directoryLink('tasks', {
                              team: team.id,
                              item: w.taskId,
                              ...pin,
                              report: w.reportVersion?.toString(),
                            })}
                          >
                            {t('delivery.round', { round: w.round })}
                            {w.reportVersion ? ' · v' + w.reportVersion : ''}
                          </a>
                          {w.followUpId && (
                            <>
                              {' '}
                              ·{' '}
                              <a
                                data-follow-up-link={w.followUpId}
                                href={directoryLink('tasks', {
                                  team: team.id,
                                  item: w.followUpId,
                                  ...pin,
                                })}
                              >
                                {t('delivery.followUp')}
                              </a>
                            </>
                          )}
                        </div>
                      ),
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!page.rows.length && page.count === 0 && <p>{t('business.records.empty')}</p>}
      {route.get('before') && (
        <button type="button" onClick={() => navigate(route, { before: null })}>
          {zh ? '回到第一页' : 'First page'}
        </button>
      )}
      {page.nextBefore && (
        <button type="button" onClick={() => navigate(route, { ...pin, before: page.nextBefore })}>
          {t('business.records.more')}
        </button>
      )}
    </section>
  )
}
export function RecordDetail({
  team,
  route,
  revision: localRevision,
  owner,
  onSessionRefresh,
}: {
  team: TeamDetail
  route: URLSearchParams
  revision: number
  owner: DirectoryOwner
  onSessionRefresh: () => void
}) {
  const navigate = useBusinessNavigate()
  const [attempt, retry] = useState(0)
  const revision = localRevision + attempt + useWorkChanges(owner, null, onSessionRefresh).revision
  const { t, locale, dateTime } = useI18n(),
    zh = locale.startsWith('zh')
  const employee = route.get('employee'),
    record = route.get('record'),
    version = route.get('version')
  const prefix = '/api/teams/' + team.id,
    basePath = prefix + '/records/' + record
  const pinned = useBusinessRead<BusinessVersionRead>(
    version
      ? scopePath(basePath + '/versions/' + version, employee, {
          fact: route.get('fact'),
          includeCurrent: 'yes',
        })
      : null,
    revision,
    true,
  )
  const history = useBusinessRead<{
    current: BusinessFact
    history: BusinessFact[]
    nextBefore: string | null
  }>(scopePath(basePath, employee, { before: route.get('historyBefore') }), revision, true)
  const response = version ? pinned.data?.fact : history.data?.current
  const type = route.get('type'),
    fact = route.get('fact')
  function matchesRecord(entry: BusinessFact | undefined): entry is BusinessFact {
    return (
      !!entry &&
      entry.recordId === record &&
      entry.teamId === team.id &&
      entry.workspaceId === owner.workspace.id &&
      (!type || entry.recordTypeId === type)
    )
  }
  const selected =
    matchesRecord(response) &&
    (!version || (response.recordVersionId === version && (!fact || response.id === fact)))
      ? response
      : undefined
  const [evidenceRevision, setEvidenceRevision] = useState(0)
  const evidence = useBusinessRead<{ evidence: BusinessEvidence[] }>(
    selected
      ? scopePath(basePath + '/versions/' + selected.recordVersionId + '/evidence', employee)
      : null,
    revision + evidenceRevision,
    true,
  )
  const [showReference, setShowReference] = useState(false)
  const [publishFact, setPublishFact] = useState('')
  const back = () =>
    navigate(route, { record: null, version: null, fact: null, task: null, historyBefore: null })
  const wrongHistory =
    history.data &&
    (!matchesRecord(history.data.current) || !history.data.history.every(matchesRecord))
  const wrongEvidence =
    selected &&
    evidence.data?.evidence.some(
      (file) =>
        file.teamId !== team.id ||
        file.recordId !== record ||
        file.recordVersionId !== selected.recordVersionId,
    )
  if (!selected || wrongHistory || wrongEvidence)
    return (
      <>
        <button type="button" onClick={back}>
          {t('business.section.backLedger')}
        </button>
        {response || (version ? pinned.error : history.error) ? (
          <p role="alert">
            {t('business.records.readError')}{' '}
            <button type="button" onClick={() => retry((n) => n + 1)}>
              {t('common.retry')}
            </button>
          </p>
        ) : (
          <RequestStatus />
        )}
      </>
    )
  const recordLabel = selected.externalId ?? selected.recordId
  const recordType = team.resources.find((r) => r.id === selected.recordTypeId)
  const editDefinition = recordType && presentedResource(recordType.resource, recordType.settings)
  const definition = recordType?.resource
  const labels =
    definition?.kind === 'record-type'
      ? Object.fromEntries(definition.definition.fields.map((f) => [f.key, f.title]))
      : {}
  const first =
    definition?.kind === 'record-type'
      ? definition.definition.fields.find((f) => f.type === 'text')?.key
      : null
  const link = new URL(
    businessLink(new URLSearchParams(), {
      team: team.id,
      section: 'data',
      employee,
      type: selected.recordTypeId,
      record: selected.recordId,
      version: selected.recordVersionId,
      fact: selected.id,
    }),
    location.href,
  ).href
  return (
    <section className={css.page} data-record-detail={selected.recordId}>
      <header className={css.header}>
        <div>
          <h2>{first ? valueText(selected.fields[first] ?? recordLabel) : recordLabel}</h2>
          <p>
            {selected.author && (
              <span data-record-origin="local">
                {t('business.records.collection.local')} ·{' '}
                {selected.author.kind === 'owner'
                  ? t('business.task.self')
                  : (team.employees.find((e) => e.id === selected.author?.id)?.name ??
                    selected.author.id)}{' '}
                ·{' '}
              </span>
            )}
            {recordLabel} · v{selected.version}
            {!employee && selected.author?.kind === 'owner' && selected.author.adoptedChangeId && (
              <>
                <dt>{t('business.changes.title')}</dt>
                <dd>
                  <a href={businessLink(route, { change: selected.author.adoptedChangeId })}>
                    {t('business.changes.review')}
                  </a>
                </dd>
              </>
            )}
            {!employee && selected.author?.kind === 'employee' && (
              <>
                {' '}
                ·{' '}
                <a href={directoryLink('tasks', { team: team.id, item: selected.author.taskId })}>
                  {t('business.tasks.openTask')}
                </a>
              </>
            )}
            {selected.withdrawn && <> · {zh ? '来源已撤回' : 'Withdrawn at source'}</>}
          </p>
        </div>
        <div className={css.actions}>
          {!employee && (
            <button type="button" onClick={() => setPublishFact(selected.id)}>
              {t('artifact.recordPublication.entry')}
            </button>
          )}
          {!employee && !team.isExample && !team.archivedAt && (
            <RecordConversationButton
              session={owner.sessionId + ':' + owner.workspace.id}
              reference={{
                teamId: team.id,
                typeId: selected.recordTypeId,
                recordId: selected.recordId,
                versionId: selected.recordVersionId,
                factId: selected.id,
              }}
            />
          )}
          <button type="button" onClick={back}>
            <ArrowLeft size={14} />
            {t('business.section.backLedger')}
          </button>
          <button
            type="button"
            onClick={() => {
              if (navigator.clipboard)
                void navigator.clipboard.writeText(link).catch(() => setShowReference(true))
              else setShowReference(true)
            }}
          >
            <Copy size={14} />
            {zh ? '复制记录引用' : 'Copy reference'}
          </button>
        </div>
      </header>
      {!employee && selected.author && recordType && editDefinition?.kind === 'record-type' && (
        <LocalRecordEditor
          key={owner.sessionId + '/' + selected.recordId + '/' + (version ?? 'current')}
          session={owner.sessionId}
          team={team}
          typeId={recordType.id}
          definition={editDefinition}
          editionScope={version ?? 'current'}
          definitionVersionId={recordType.versionId}
          record={selected}
          canStart={
            !team.archivedAt &&
            !team.isExample &&
            (!version || pinned.data?.isCurrent === true) &&
            history.data?.current.recordVersionId === selected.recordVersionId
          }
          saved={(receipt) =>
            navigate(route, {
              version: receipt.recordVersionId,
              fact: receipt.factId,
              through: null,
              before: null,
              historyBefore: null,
            })
          }
        />
      )}
      {!employee && publishFact === selected.id && (
        <ContextDrawer
          title={t('artifact.recordPublication.entry')}
          close={() => setPublishFact('')}
        >
          <ArtifactPublicationPanel
            key={selected.id}
            source={{
              kind: 'record',
              teamId: team.id,
              recordId: selected.recordId,
              factId: selected.id,
            }}
            title={first ? valueText(selected.fields[first] ?? recordLabel) : recordLabel}
            version={selected.version}
            files={evidence.data?.evidence ?? []}
            fields={Object.fromEntries(
              Object.keys(selected.fields).map((key) => [key, labels[key] ?? key]),
            )}
          />
        </ContextDrawer>
      )}
      {showReference && (
        <input
          readOnly
          aria-label={zh ? '记录引用' : 'Record reference'}
          onFocus={(e) => e.target.select()}
          value={link}
        />
      )}
      <dl className={css.facts}>
        {Object.entries(selected.fields).map(([k, v]) => {
          const field =
            definition?.kind === 'record-type' &&
            definition.definition.fields.find((f) => f.key === k)
          return (
            <div key={k}>
              <dt>{labels[k] ?? k}</dt>
              <dd>
                {field && 'referenceType' in field && definition?.kind === 'record-type' ? (
                  <RecordReferenceLinks
                    team={team.id}
                    type={targetRecordType(team, definition, field.referenceType)?.id}
                    employee={employee}
                    value={v}
                    revision={revision}
                  />
                ) : (
                  valueText(v)
                )}
              </dd>
            </div>
          )
        })}
        <div>
          <dt>{t('business.dashboards.range.source')}</dt>
          <dd>
            {selected.occurredAt
              ? dateTime(new Date(selected.occurredAt))
              : zh
                ? '未知'
                : 'Unknown'}
          </dd>
        </div>
        <div>
          <dt>{t('business.dashboards.range.observed')}</dt>
          <dd>{dateTime(new Date(selected.observedAt))}</dd>
        </div>
      </dl>
      {!employee && (
        <BusinessRecordActions fact={selected} showTasks={!team.isExample} revision={revision} />
      )}
      {!employee && !team.isExample && (
        <RecordChangeList key={selected.id} team={team.id} fact={selected.id} revision={revision} />
      )}
      <ReturnedReports
        key={selected.recordId + (employee ?? '')}
        team={team.id}
        record={selected.recordId}
        employee={employee}
        revision={revision}
      />
      <h3>{zh ? '本版证据' : 'Evidence for this version'}</h3>
      {!employee && (
        <RecordEvidenceForm
          key={selected.recordVersionId}
          path={basePath + '/versions/' + selected.recordVersionId + '/evidence'}
          onSaved={() => setEvidenceRevision((v) => v + 1)}
        />
      )}
      {evidence.data ? (
        <EvidenceList
          entries={evidence.data.evidence.map((file) => ({
            kind: 'text',
            title: file.title,
            source: recordLabel + ' · v' + selected.version,
            body: 'SHA-256 ' + file.digest + ' · ' + file.bytes + ' B',
          }))}
          actions={(index) => {
            const e = evidence.data!.evidence[index]!
            return (
              <>
                <a
                  download={e.title}
                  href={scopePath(prefix + '/evidence/' + e.id + '/content', employee)}
                >
                  {e.title}
                </a>{' '}
                <EvidencePreviewButton
                  key={e.id}
                  file={e}
                  employee={employee}
                  revision={revision}
                />
              </>
            )
          }}
        />
      ) : evidence.error === 'record_not_visible' ? (
        <p>{zh ? '没有证据读取权限' : 'Evidence access is restricted'}</p>
      ) : (
        <RequestStatus error={evidence.error} />
      )}
      <h3>{t('business.records.history')}</h3>
      {history.data ? (
        <div className={css.history}>
          <ol>
            {history.data.history.map((v) => (
              <li key={v.id}>
                <button
                  type="button"
                  onClick={() => navigate(route, { version: v.recordVersionId, fact: v.id })}
                >
                  v{v.version} · {v.sourceRevision && v.sourceRevision + ' · '}
                  {dateTime(new Date(v.observedAt))}
                </button>
              </li>
            ))}
          </ol>
          {history.data.nextBefore && (
            <button
              onClick={() => navigate(route, { historyBefore: history.data?.nextBefore ?? null })}
              type="button"
            >
              {t('business.records.more')}
            </button>
          )}
        </div>
      ) : (
        <RequestStatus error={history.error} />
      )}
    </section>
  )
}
