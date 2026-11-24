import { useState } from 'react'
import type { RecordAccessGrant, BusinessSourceStatus, TeamDetail } from '@teloa/protocol'
import { useI18n } from '../i18n/provider.tsx'
import { teamRequest } from '../teams-client.ts'
import { EmployeeEntryGrant } from './EmployeeEntryGrant.tsx'
import { RequestStatus, useBusinessRead } from './read.tsx'
import css from '../IndustryReadinessPanel.module.css'

export function EmployeeRecordGrants({
  session,
  team,
  employee,
}: {
  session: string
  team: TeamDetail
  employee: string
}) {
  const { locale } = useI18n(),
    zh = locale.startsWith('zh')
  const types = team.resources.filter((r) => r.resource.kind === 'record-type'),
    prefix = '/api/teams/' + team.id
  const path = prefix + '/employees/' + employee + '/record-grants'
  const [revision, setRevision] = useState(0),
    [type, setType] = useState(types[0]?.id ?? ''),
    [source, setSource] = useState(''),
    [evidence, setEvidence] = useState(false),
    [busy, setBusy] = useState(false),
    [error, setError] = useState('')
  const grants = useBusinessRead<{ grants: (RecordAccessGrant & { id: string })[] }>(path, revision)
  const sources = useBusinessRead<{ sources: (BusinessSourceStatus & { recordTypeId: string })[] }>(
    prefix + '/sources',
  )
  const all = zh ? '该类型的所有来源' : 'All sources of this type'
  const save = async (id?: string) => {
    setBusy(true)
    setError('')
    try {
      if (id) await teamRequest(path + '/' + id, 'DELETE')
      else
        await teamRequest(path, 'POST', { recordTypeId: type, sourceId: source || null, evidence })
      setRevision((v) => v + 1)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  if (!types.length) return null
  return (
    <section className={css.panel}>
      <h3>{zh ? '业务记录授权' : 'Business record grants'}</h3>
      {!sources.data || !grants.data ? (
        <RequestStatus error={sources.error ?? grants.error} />
      ) : (
        <>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <label>
              {zh ? '记录类型' : 'Record type'}{' '}
              <select
                value={type}
                onChange={(e) => {
                  setType(e.target.value)
                  setSource('')
                }}
              >
                {types.map((r) => (
                  <option value={r.id} key={r.id}>
                    {r.resource.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {zh ? '来源范围' : 'Source scope'}{' '}
              <select value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="">{all}</option>
                {sources.data.sources
                  .filter((s) => s.recordTypeId === type)
                  .map((s) => (
                    <option value={s.id} key={s.ruleId}>
                      {s.name}
                    </option>
                  ))}
              </select>
            </label>
            <label>
              <input
                type="checkbox"
                checked={evidence}
                onChange={(e) => setEvidence(e.target.checked)}
              />
              {zh ? '允许读取证据' : 'Allow reading evidence'}
            </label>
            <button type="submit" disabled={busy || !type}>
              {zh ? '保存记录授权' : 'Save record grant'}
            </button>
          </form>
          {type && (
            <EmployeeEntryGrant
              key={session + '/' + team.id + '/' + employee + '/' + type}
              session={session}
              team={team.id}
              employee={employee}
              type={type}
              title={types.find((r) => r.id === type)?.resource.title ?? type}
            />
          )}
          <ul>
            {grants.data.grants.map((g) => (
              <li key={g.id}>
                {types.find((r) => r.id === g.recordTypeId)?.resource.title} ·{' '}
                {g.sourceId ? sources.data!.sources.find((s) => s.id === g.sourceId)?.name : all}
                {g.evidence && <> · {zh ? '含证据' : 'includes evidence'}</>}{' '}
                <button type="button" disabled={busy} onClick={() => void save(g.id)}>
                  {zh ? '撤销记录授权' : 'Revoke record grant'}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
